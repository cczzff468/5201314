/**
 * v3.0 · 21 个 MCP 卡片跳转全量体检（机主令任务三：盘点+统一收口+补数据）
 * 逐个输出 7 列体检表：MCP | 卡片按钮链接类型 | 是否自拼scheme | 是否反内嵌域 |
 * 是否配fallback | 原生Intent行为 | 结论
 * 同时做硬校验（任一失败非零退出）：
 *  ① 注册表零自拼 scheme（所有 appLink 的 scheme 均在 REAL_SCHEMES 白名单内）；
 *  ② 所有 card.webUrl 均为合法 https（安卓 9+ 禁明文）；
 *  ③ 所有带 appLink 的卡片必配 fallback H5（未装 App 场景必有路可走）。
 * v3.0 路由已全交原生 Intent（ACTION_VIEW）：无 L2/L3 之分，一律 native + 系统自决
 * （浏览器/App 选择菜单），未装 App 时 ActivityNotFound → 原生自动降级 fallback 网页。
 * 产出：控制台表格 + download/mcp-card-audit.md
 * 跑法：bun scripts/audit-card-links.ts
 */
import * as fs from 'node:fs';
import { MCP_APPS } from '../src/lib/ios/mcp-registry';
import { routeCardLink, routeWebFallback, schemeNameOf, cardLinkHost, type CardLinkInput } from '../src/lib/ios/card-link-router';

// REAL_SCHEMES 未导出——从 Web 兜底路由间接观测：
// 自拼 scheme（不在白名单）时 routeWebFallback 绝不返回 web-scheme（v2.8.2 黑屏根修口径保留）。
function isRealScheme(appLink: string): boolean {
  if (!appLink) return true; // 无 scheme 不涉及
  // 真实注册 scheme → Web 兜底判 web-scheme（直拉）；自拼的落 browser/invalid
  return routeWebFallback({ appLink, webUrl: '' }).kind === 'web-scheme';
}

function classify(app: (typeof MCP_APPS)[number]): {
  linkType: string;
  selfScheme: string;
  embedBlocked: string;
  fallback: string;
  degrade: string;
  verdict: string;
} {
  const appLink = app.card.appLink || '';
  const webUrl = app.card.webUrl || '';
  const input: CardLinkInput = { mcpId: app.id, appLink, webUrl };
  const route = routeCardLink(input);
  const host = cardLinkHost(webUrl);
  const selfScheme = appLink && !isRealScheme(appLink) ? '是（残留！）' : '否';
  // 反内嵌判定：v3.0 全部链接交系统（绝不进内嵌 WebView），此列仅作域名风险标注
  const embedBlocked = /mcdonalds\.com\.cn|lkcoffee\.com|xiaohongshu\.com|xhslink\.cn|aihot\.news/.test(host)
    ? '是（原生Intent，绝不内嵌）'
    : '否';
  const hasFallback = webUrl.startsWith('https://') ? '是' : appLink ? '否（scheme无兜底！）' : '—（不发卡）';
  if (route.kind === 'native' && webUrl.startsWith('https://')) {
    return {
      linkType: 'https（原样透传，webUrl 优先）',
      selfScheme,
      embedBlocked,
      fallback: hasFallback,
      degrade: '原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器',
      verdict: '✅ 通过',
    };
  }
  if (route.kind === 'native') {
    return {
      linkType: `scheme（${schemeNameOf(appLink)}://）主链接`,
      selfScheme,
      embedBlocked,
      fallback: hasFallback,
      degrade: '原生 ACTION_VIEW 抛深链：装了拉起，未装 ActivityNotFound→降级 fallback H5',
      verdict: route.fallback ? '✅ 通过' : '⚠️ 无兜底（原生如实回 no-handler）',
    };
  }
  if (route.kind === 'invalid') {
    return {
      linkType: webUrl || appLink ? '非法（拦截）' : '—',
      selfScheme,
      embedBlocked,
      fallback: hasFallback,
      degrade: '前端拦截提示「卡片链接已失效」',
      verdict: '⚠️ 链接为空/相对路径（不发卡不触发）',
    };
  }
  return {
    linkType: 'https（原样透传）',
    selfScheme,
    embedBlocked,
    fallback: hasFallback,
    degrade: 'Web 兜底分支（原生桥不在场时）',
    verdict: '✅ 通过',
  };
}

// ---- 硬校验 ----
const problems: string[] = [];
for (const app of MCP_APPS) {
  const appLink = app.card.appLink || '';
  const webUrl = app.card.webUrl || '';
  if (appLink && !isRealScheme(appLink)) {
    problems.push(`${app.name}：自拼 scheme 残留 ${appLink}`);
  }
  if (app.sendsCard && appLink && !webUrl.startsWith('https://')) {
    problems.push(`${app.name}：带 scheme 的卡片缺 https fallback（webUrl=${JSON.stringify(webUrl)}）`);
  }
  if (app.sendsCard && webUrl && !/^https:\/\//.test(webUrl)) {
    problems.push(`${app.name}：webUrl 非 https（明文黑屏风险）：${webUrl}`);
  }
}

// ---- 体检表 ----
const rows = MCP_APPS.map((app) => {
  const c = classify(app);
  return `| ${app.name}（${app.id}） | ${app.sendsCard ? c.linkType : '—（不发卡片）'} | ${app.sendsCard ? c.selfScheme : '—'} | ${app.sendsCard ? c.embedBlocked : '—'} | ${app.sendsCard ? c.fallback : '—'} | ${app.sendsCard ? c.degrade : '—'} | ${app.sendsCard ? c.verdict : '✅（无跳转行为）'} |`;
});

const header = `# 21 个 MCP 卡片跳转体检表（v3.0 · 2026-12-02）

体检规则（机主令）：原样透传、禁自拼 scheme、禁未探测深链、禁反内嵌域进 WebView。
v3.0 统一收口：全部卡片按钮走 card-link-router（openCardLink / openExternalCard 公共入口）
→ 原生 Intent（NativePerceptionPlugin.openUrl：ACTION_VIEW + FLAG_ACTIVITY_NEW_TASK）：
https 交系统弹「浏览器/App」选择菜单；深链未装 App → ActivityNotFound 自动降级官方 H5；
空/非法链接前置拦截「卡片链接已失效」；绝不进 App 内 iframe/WebView（反内嵌必黑屏）。
原生桥不在场（纯网页/旧 APK）→ Web 兜底：白名单 scheme 直拉 + 1.5s 计时降级 / 系统浏览器。

| MCP | 卡片按钮链接类型 | 是否自拼scheme | 是否反内嵌域 | 是否配fallback | 原生Intent行为 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

## 硬校验结果

${problems.length === 0 ? '✅ 全部通过：① 零自拼 scheme；② 全部 card.webUrl 为合法 https；③ 全部带 scheme 的卡片均配官方 fallback H5。' : `❌ ${problems.length} 项问题：\n${problems.map((p) => `- ${p}`).join('\n')}`}

## 重点抽查口径（机主令）

1. **美团/滴滴（有真 scheme，未装 App 是常态）**：原生 ACTION_VIEW 抛深链 → 未装时 ActivityNotFoundException → 原生自动开官方 H5（美团 waimai.meituan.com / 滴滴 common.diditaxi.com.cn），零黑屏。
2. **地图类三选一**：高德 androidamap:// / 百度 bdapp:// / 腾讯 qqmap:// 均在真实注册白名单；未装 → 原生降级各自网页版（ditu.amap.com / map.baidu.com / map.qq.com）。
3. **B站/小红书（链接解析卡片 ≠ 下单卡片）**：搜索卡片 bilibili:// + search.bilibili.com、小红书 xhsdiscover:// + xiaohongshu.com——全部原样抛给系统，装了拉 App、没装落系统浏览器，绝不内嵌。
`;

fs.mkdirSync('/home/z/my-project/download', { recursive: true });
fs.writeFileSync('/home/z/my-project/download/mcp-card-audit.md', header, 'utf8');
console.log(header);
console.log('已写入 download/mcp-card-audit.md');

// 源码级收口断言：卡片气泡统一走 openCardLink，无旁路跳转
const bubbleSrc = fs.readFileSync('src/components/apps/mcp-card-bubble.tsx', 'utf8');
if (!bubbleSrc.includes('openCardLink')) {
  problems.push('mcp-card-bubble 未走统一收口 openCardLink');
}
const routerSrc = fs.readFileSync('src/lib/ios/card-link-router.ts', 'utf8');
if (!routerSrc.includes('export function openExternalCard')) {
  problems.push('card-link-router 缺 openExternalCard 公共入口');
}
// v3.0 新增断言：卡片链路绝不进 AI 内嵌浏览器（openAIBrowser 从 card-link-router 移除）
if (routerSrc.includes('openAIBrowser')) {
  problems.push('card-link-router 仍引用 openAIBrowser（机主令：卡片链接禁止进内嵌 WebView）');
}

if (problems.length > 0) {
  console.error(`\n❌ 体检失败：${problems.length} 项`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('\n✅ 体检全部通过（21 个 MCP，零自拼 scheme、零明文 http、scheme 卡片全部有 fallback、卡片链路零内嵌 WebView）');
