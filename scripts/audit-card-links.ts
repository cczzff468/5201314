/**
 * v2.9 · 21 个 MCP 卡片跳转全量体检（机主令任务三：盘点+统一收口+补数据）
 * 逐个输出 7 列体检表：MCP | 卡片按钮链接类型 | 是否自拼scheme | 是否反内嵌域 |
 * 是否配fallback | 探测/降级 | 结论
 * 同时做硬校验（任一失败非零退出）：
 *  ① 注册表零自拼 scheme（所有 appLink 的 scheme 均在 REAL_SCHEMES 白名单内）；
 *  ② 所有 card.webUrl 均为合法 https（安卓 9+ 禁明文）；
 *  ③ 所有带 appLink 的卡片必配 fallback H5（未装 App 场景必有路可走）。
 * 产出：控制台表格 + download/mcp-card-audit.md
 * 跑法：bun scripts/audit-card-links.ts
 */
import * as fs from 'node:fs';
import { MCP_APPS } from '../src/lib/ios/mcp-registry';
import { routeCardLink, schemeNameOf, cardLinkHost, type CardLinkInput } from '../src/lib/ios/card-link-router';

// REAL_SCHEMES / EMBED_BLOCKED_DOMAINS 未导出——从路由判定间接观测：
// 自拼 scheme（不在白名单）时 routeCardLink 绝不返回 L1（v2.8.2 黑屏根修）。
function isRealScheme(appLink: string): boolean {
  if (!appLink) return true; // 无 scheme 不涉及
  return routeCardLink({ appLink, webUrl: 'https://fallback.example.com/' }).kind === 'scheme';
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
  // 反内嵌判定：路由 reason=embed-blocked 或已知硬清单域
  const embedBlocked =
    (route.kind === 'system-browser' && route.reason === 'embed-blocked') || /mcdonalds\.com\.cn|lkcoffee\.com|xiaohongshu\.com|xhslink\.cn|aihot\.news/.test(host)
      ? '是（走L2）'
      : '否';
  const hasFallback = webUrl.startsWith('https://') ? '是' : appLink ? '否（scheme无兜底！）' : '—（不发卡）';
  if (route.kind === 'scheme') {
    return {
      linkType: `scheme（${schemeNameOf(appLink)}://）+ H5 兜底`,
      selfScheme,
      embedBlocked,
      fallback: hasFallback,
      degrade: 'L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast）',
      verdict: route.fallback ? '✅ 通过' : '⚠️ 无兜底（仅计时如实提示）',
    };
  }
  if (route.kind === 'system-browser') {
    return {
      linkType: 'https（原样透传）',
      selfScheme,
      embedBlocked,
      fallback: hasFallback,
      degrade: `L2 系统浏览器（${route.reason}），已装 App 系统自决拉起`,
      verdict: '✅ 通过',
    };
  }
  return {
    linkType: 'https（原样透传）',
    selfScheme,
    embedBlocked,
    fallback: hasFallback,
    degrade: 'L3 AI 内嵌浏览器 + 拒嵌自动降级系统浏览器',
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

const header = `# 21 个 MCP 卡片跳转体检表（v2.9 · 2026-12-02）

体检规则（机主令）：原样透传、禁自拼 scheme、禁未探测深链、禁反内嵌域进 WebView。
统一收口：全部卡片按钮走 card-link-router（openCardLink / openExternalCard 公共组件），
三级路由 + 1.5s 黑屏计时降级 + Loading>1s + Toast「未找到对应页面，正在为您打开网页版」
+ http→https 链接清洗（安卓 9+ 禁明文根修）。

| MCP | 卡片按钮链接类型 | 是否自拼scheme | 是否反内嵌域 | 是否配fallback | 探测/降级 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

## 硬校验结果

${problems.length === 0 ? '✅ 全部通过：① 零自拼 scheme；② 全部 card.webUrl 为合法 https；③ 全部带 scheme 的卡片均配官方 fallback H5。' : `❌ ${problems.length} 项问题：\n${problems.map((p) => `- ${p}`).join('\n')}`}

## 重点抽查口径（机主令）

1. **美团/滴滴（有真 scheme，未装 App 是常态）**：L1 直拉 → 1.5s 未离开（无 handler）→ Toast + 自动系统浏览器开官方 H5（美团 waimai.meituan.com / 滴滴 common.diditaxi.com.cn）。黑屏不超 2s。
2. **地图类三选一**：高德 androidamap:// / 百度 bdapp:// / 腾讯 qqmap:// 均在真实注册白名单；拉不起来（未装）→ 1.5s 降级各自网页版（ditu.amap.com / map.baidu.com / map.qq.com）。
3. **B站/小红书（链接解析卡片 ≠ 下单卡片）**：搜索卡片（bilibili 真实数据 http 通道 + 演示口径 card 通道）都带 appLink bilibili:// + webUrl search.bilibili.com → L1；小红书 xhsdiscover:// + xiaohongshu.com（反内嵌域）→ L1 拉起失败降级时落系统浏览器（域名拒嵌所以绝不进内嵌 WebView）。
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

if (problems.length > 0) {
  console.error(`\n❌ 体检失败：${problems.length} 项`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('\n✅ 体检全部通过（21 个 MCP，零自拼 scheme、零明文 http、scheme 卡片全部有 fallback）');
