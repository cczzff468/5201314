/**
 * v2.8.2 · 三级路由（card-link-router）单测
 * 覆盖：L1 真实 scheme 直拉 / 自拼 scheme 拒直拉 / L2 反内嵌域·外卖类·App Links 域
 * 系统浏览器 / L3 其余进 WebView / linkOverride 优先级 / 域名子域匹配。
 * v2.9 追加：sanitizeCardLink 链接清洗（http→https / 裸域名补头 / 相对路径不猜拼）。
 * 跑法：bun scripts/test-card-link-router.ts
 */
import { routeCardLink, schemeNameOf, cardLinkHost, sanitizeCardLink } from '../src/lib/ios/card-link-router';

let pass = 0;
let fail = 0;
function t(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++;
  else {
    fail++;
    console.error(`✗ ${name}\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`);
  }
}

// ---- 工具函数 ----
t('schemeNameOf 提取 imeituan', schemeNameOf('imeituan://www.meituan.com/track?channel=paotui'), 'imeituan');
t('schemeNameOf https 返回 https（但不在白名单，路由层挡住不直拉）', schemeNameOf('https://a.com'), 'https');
t('cardLinkHost 去 www', cardLinkHost('https://www.mcdonalds.com.cn/index/Food/food'), 'mcdonalds.com.cn');
t('cardLinkHost 非法URL空', cardLinkHost('not-a-url'), '');

// ---- L1：真实注册 scheme + https 兜底 → 直拉 ----
const paotui = routeCardLink({ mcpId: 'paotui', appLink: 'imeituan://www.meituan.com/track?channel=paotui', webUrl: 'https://waimai.meituan.com/' });
t('美团跑腿：真实scheme走L1', [paotui.level, paotui.kind], [1, 'scheme']);
t('美团跑腿：L1兜底为webUrl', (paotui as { fallback: string }).fallback, 'https://waimai.meituan.com/');

const didi = routeCardLink({ mcpId: 'didi', appLink: 'diditaxi://gulf?neednav=1', webUrl: 'https://common.diditaxi.com.cn/' });
t('滴滴：真实scheme走L1', [didi.level, didi.kind], [1, 'scheme']);

const xhs = routeCardLink({ mcpId: 'xiaohongshu', appLink: 'xhsdiscover://', webUrl: 'https://www.xiaohongshu.com/search_result?keyword=x' });
t('小红书：真实scheme仍L1直拉', [xhs.level, xhs.kind], [1, 'scheme']);

// ---- L1 拒绝：自拼 scheme（黑屏根修核心用例） ----
const mcd = routeCardLink({ mcpId: 'mcd', appLink: 'mcdonalds://', webUrl: 'https://www.mcdonalds.com.cn/index/Food/food' });
t('麦当劳：自拼scheme拒直拉，反内嵌域走L2系统浏览器', [mcd.level, mcd.kind, (mcd as { reason: string }).reason], [2, 'system-browser', 'embed-blocked']);

const mcdNoScheme = routeCardLink({ mcpId: 'mcd', webUrl: 'https://www.mcdonalds.com.cn/index/Food/food' });
t('麦当劳无scheme：外卖类+反内嵌域L2', [mcdNoScheme.level, mcdNoScheme.kind], [2, 'system-browser']);

const train = routeCardLink({ mcpId: 'train12306', appLink: 'cn.12306://', webUrl: 'https://www.12306.cn/index/' });
t('12306：自拼scheme拒直拉，购票外卖类走L2', [train.level, train.kind, (train as { reason: string }).reason], [2, 'system-browser', 'takeout-rule']);

const luckin = routeCardLink({ mcpId: 'luckin', appLink: 'luckincoffee://', webUrl: 'https://www.luckincoffee.com/' });
t('瑞幸：自拼scheme拒直拉，外卖类L2', [luckin.level, (luckin as { reason: string }).reason], [2, 'takeout-rule']);

// 自拼 scheme 且无 https 兜底 → 不直拉（交给 webview 渲染「App专属协议」提示卡）
const fakeOnly = routeCardLink({ appLink: 'mcdonalds://order?id=1' });
t('自拼scheme无兜底：不直拉', [fakeOnly.level, fakeOnly.kind], [3, 'webview']);

// 真实 scheme 无 https 兜底 → 仍 L1（2s 探测后静默）
const realOnly = routeCardLink({ appLink: 'bilibili://search?keyword=x' });
t('真实scheme无兜底：仍L1', [realOnly.level, realOnly.kind], [1, 'scheme']);

// ---- L2：App Links 实测域 ----
const weread = routeCardLink({ mcpId: 'weread', appLink: 'weread://', webUrl: 'https://weread.qq.com/web/search/global?keyword=x' });
t('微信读书：scheme白名单L1优先', [weread.level, weread.kind], [1, 'scheme']);
const wereadH5 = routeCardLink({ mcpId: 'weread', webUrl: 'https://weread.qq.com/web/search/global?keyword=x' });
t('微信读书H5：assetlinks实测域走L2', [wereadH5.level, (wereadH5 as { reason: string }).reason], [2, 'app-link']);
const didaH5 = routeCardLink({ mcpId: 'dida', webUrl: 'https://dida365.com/' });
t('滴答H5：assetlinks实测域走L2', [didaH5.level, (didaH5 as { reason: string }).reason], [2, 'app-link']);
const mapH5 = routeCardLink({ mcpId: 'baidu_map', webUrl: 'https://map.baidu.com/search/x' });
t('百度地图H5：assetlinks域L2', [mapH5.level, (mapH5 as { reason: string }).reason], [2, 'app-link']);
const subDomain = routeCardLink({ mcpId: 'baidu_map', webUrl: 'https://sub.map.baidu.com/x' });
t('子域命中：sub.map.baidu.com走L2', [subDomain.level], [2]);

// ---- L2：反内嵌域（子域命中） ----
const xhsH5 = routeCardLink({ mcpId: 'xiaohongshu', webUrl: 'https://www.xiaohongshu.com/explore?x=1' });
t('小红书H5：XFO=DENY反内嵌L2', [xhsH5.level, (xhsH5 as { reason: string }).reason], [2, 'embed-blocked']);
const aihot = routeCardLink({ mcpId: 'aihot', webUrl: 'https://aihot.news/' });
t('AIHOT：XFO=SAMEORIGIN反内嵌L2', [aihot.level, (aihot as { reason: string }).reason], [2, 'embed-blocked']);
const lk = routeCardLink({ mcpId: 'luckin', webUrl: 'https://www.lkcoffee.com/' });
t('瑞幸官网：反内嵌域优先于外卖类判定', [lk.level, (lk as { reason: string }).reason], [2, 'embed-blocked']);

// ---- L3：其余 http(s) 进内嵌浏览器 ----
const weather = routeCardLink({ mcpId: 'weather', webUrl: 'https://tianqi.moji.com/' });
t('天气：未见拒绝头走L3内嵌浏览器', [weather.level, weather.kind], [3, 'webview']);
const express = routeCardLink({ mcpId: 'express', webUrl: 'https://www.kuaidi100.com/' });
t('快递100：L3', [express.level], [3]);
const exchange = routeCardLink({ mcpId: 'exchange', webUrl: 'https://www.boc.cn/sourcedb/whpj/' });
t('中行牌价：L3', [exchange.level], [3]);
const hotlist = routeCardLink({ mcpId: 'hotlist', webUrl: 'https://s.weibo.com/top/summary' });
t('微博热搜：L3', [hotlist.level], [3]);

// ---- linkOverride 原样透传优先 ----
const ov = routeCardLink({ mcpId: 'mcd', appLink: '', webUrl: '', });
t('空入参：L3空url不炸', [ov.level, ov.kind], [3, 'webview']);
// linkOverride 在调用方（卡片气泡）已做 data.linkOverride || data.webUrl 合并：
const merged = routeCardLink({ mcpId: 'mcd', appLink: undefined, webUrl: 'https://order.mcd.cn/real/order/12345' });
t('官方返回URL(任意域)外卖类原样L2系统浏览器', [merged.level, (merged as { reason: string }).reason, (merged as { url: string }).url], [2, 'takeout-rule', 'https://order.mcd.cn/real/order/12345']);

// ---- 空卡片 ----
t('全空：L3不炸', routeCardLink({}).level, 3);

// ---- v2.9 链接清洗（机主令四A：H5链接清洗） ----
t('清洗：http 强制升级 https', sanitizeCardLink('http://waimai.meituan.com/'), 'https://waimai.meituan.com/');
t('清洗：https 原样', sanitizeCardLink('https://waimai.meituan.com/'), 'https://waimai.meituan.com/');
t('清洗：裸域名补 https 头', sanitizeCardLink('www.mcdonalds.com.cn/index/Food'), 'https://www.mcdonalds.com.cn/index/Food');
t('清洗：裸域名带路径参数', sanitizeCardLink('waimai.meituan.com/x?a=1'), 'https://waimai.meituan.com/x?a=1');
t('清洗：scheme 原样透传（不改拼）', sanitizeCardLink('imeituan://www.meituan.com/track?channel=paotui'), 'imeituan://www.meituan.com/track?channel=paotui');
t('清洗：相对路径不猜拼（禁前端拼接）', sanitizeCardLink('/pages/order/index'), '/pages/order/index');
t('清洗：空串原样', sanitizeCardLink(''), '');
t('清洗：口令文本原样', sanitizeCardLink('7¥CZ0001 ABCDEF'), '7¥CZ0001 ABCDEF');

// 清洗并入路由：http 明文 webUrl 路由前已升级（安卓 9+ 禁明文黑屏根修）
const httpUp = routeCardLink({ mcpId: 'weather', webUrl: 'http://tianqi.moji.com/' });
t('路由前清洗：http→https 后走 L3', [httpUp.level, httpUp.kind, httpUp.url], [3, 'webview', 'https://tianqi.moji.com/']);
// L1 兜底也随之升级：http fallback → https fallback
const httpFb = routeCardLink({ mcpId: 'paotui', appLink: 'imeituan://www.meituan.com/track', webUrl: 'http://waimai.meituan.com/' });
t('L1兜底清洗：fallback 升级为 https', (httpFb as { fallback: string }).fallback, 'https://waimai.meituan.com/');
// 历史毒数据（v2.8.2 前自拼的 mcdonalds:// 卡片）自愈：路由直接忽略自拼 scheme 走 L2
const legacyMcd = routeCardLink({ mcpId: 'mcd', appLink: 'mcdonalds://order/legacy123', webUrl: 'https://www.mcdonalds.com.cn/index/Food/food' });
t('历史毒数据自愈：老卡片的 mcdonalds:// 被忽略走 L2', [legacyMcd.level, (legacyMcd as { reason: string }).reason], [2, 'embed-blocked']);

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
