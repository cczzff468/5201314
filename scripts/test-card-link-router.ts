/**
 * v3.0 · 原生 Intent 直唤路由（card-link-router）单测
 * 覆盖：合法链接走 native（url 原样 + https 兜底）/ 空链接与非法链接 invalid 拦截
 * 「卡片链接已失效」/ Web 兜底（真实注册 scheme 直拉 + 其余系统浏览器）/ linkOverride
 * 优先级 / 历史毒数据（自拼 mcdonalds://）自愈——不再有 L2/L3 之分，一律交系统 Intent。
 * v2.9 保留：sanitizeCardLink 链接清洗（http→https / 裸域名补头 / 相对路径不猜拼）。
 * 跑法：bun scripts/test-card-link-router.ts
 */
import { routeCardLink, routeWebFallback, schemeNameOf, cardLinkHost, sanitizeCardLink } from '../src/lib/ios/card-link-router';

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
t('schemeNameOf https 返回 https（路由层统一 ACTION_VIEW，由系统自决）', schemeNameOf('https://a.com'), 'https');
t('cardLinkHost 去 www', cardLinkHost('https://www.mcdonalds.com.cn/index/Food/food'), 'mcdonalds.com.cn');
t('cardLinkHost 非法URL空', cardLinkHost('not-a-url'), '');

// ---- 主路由：一切合法链接 → native（url 原样透传 + https 兜底） ----
const paotui = routeCardLink({ mcpId: 'paotui', appLink: 'imeituan://www.meituan.com/track?channel=paotui', webUrl: 'https://waimai.meituan.com/' });
t('美团跑腿：https优先为native主链接', [paotui.kind, paotui.url], ['native', 'https://waimai.meituan.com/']);
t('美团跑腿：fallback为webUrl', paotui.fallback, 'https://waimai.meituan.com/');

const didi = routeCardLink({ mcpId: 'didi', appLink: 'diditaxi://gulf?neednav=1', webUrl: '' });
t('滴滴：无https时scheme原样native', [didi.kind, didi.url, didi.fallback], ['native', 'diditaxi://gulf?neednav=1', '']);

const mcd = routeCardLink({ mcpId: 'mcd', appLink: 'mcdonalds://', webUrl: 'https://www.mcdonalds.com.cn/index/Food/food' });
t('麦当劳：https原样native（系统弹浏览器/App选择菜单）', [mcd.kind, mcd.url], ['native', 'https://www.mcdonalds.com.cn/index/Food/food']);

const train = routeCardLink({ mcpId: 'train12306', appLink: 'cn.12306://', webUrl: 'https://www.12306.cn/index/' });
t('12306：https原样native', [train.kind, train.url], ['native', 'https://www.12306.cn/index/']);

const luckin = routeCardLink({ mcpId: 'luckin', appLink: 'luckincoffee://', webUrl: 'https://www.luckincoffee.com/' });
t('瑞幸：https原样native', [luckin.kind, luckin.url], ['native', 'https://www.luckincoffee.com/']);

// 真实 scheme 无 https 兜底 → native 直抛系统（装了拉起，没装 ActivityNotFound → 原生回 no-handler）
const realOnly = routeCardLink({ appLink: 'bilibili://search?keyword=x' });
t('真实scheme无兜底：native原样抛系统', [realOnly.kind, realOnly.url], ['native', 'bilibili://search?keyword=x']);

// ---- 非法/空链接：invalid 拦截（前端提示「卡片链接已失效」） ----
const ov = routeCardLink({ mcpId: 'mcd', appLink: '', webUrl: '' });
t('空入参：invalid 拦截不炸', ov.kind, 'invalid');
t('全空：invalid 不炸', routeCardLink({}).kind, 'invalid');
const rel = routeCardLink({ mcpId: 'weather', webUrl: '/pages/order/index' });
t('相对路径：invalid 拦截（前端禁止猜拼）', rel.kind, 'invalid');
const fakeOnly = routeCardLink({ appLink: 'mcdonalds://order?id=1' });
// 自拼 scheme 是「合法可抛给系统」的形状——native 原样抛（无人接 → 原生降级/no-handler 如实回），
// 但配了 https 兜底时 webUrl 优先（历史毒数据自愈：老卡片的 mcdonalds:// 被 webUrl 顶掉）
t('自拼scheme无兜底：native原样抛（系统无人接→原生如实回失败）', [fakeOnly.kind, fakeOnly.url], ['native', 'mcdonalds://order?id=1']);
const legacyMcd = routeCardLink({ mcpId: 'mcd', appLink: 'mcdonalds://order/legacy123', webUrl: 'https://www.mcdonalds.com.cn/index/Food/food' });
t('历史毒数据自愈：老卡片的 mcdonalds:// 被 https 兜底顶掉', [legacyMcd.kind, legacyMcd.url], ['native', 'https://www.mcdonalds.com.cn/index/Food/food']);

// ---- linkOverride 原样透传优先（调用方已合并进 webUrl） ----
const merged = routeCardLink({ mcpId: 'mcd', appLink: undefined, webUrl: 'https://order.mcd.cn/real/order/12345' });
t('官方返回URL(任意域)原样native', [merged.kind, merged.url], ['native', 'https://order.mcd.cn/real/order/12345']);

// ---- Web 兜底路由（原生桥不在场时）：https → 系统浏览器；白名单 scheme → 直拉；其余拦截 ----
const w1 = routeWebFallback({ mcpId: 'weather', webUrl: 'https://tianqi.moji.com/' });
t('Web兜底：https走系统浏览器', [w1.kind, w1.url], ['web-browser', 'https://tianqi.moji.com/']);
const w2 = routeWebFallback({ appLink: 'imeituan://www.meituan.com/track', webUrl: 'https://waimai.meituan.com/' });
t('Web兜底：白名单scheme直拉+1.5s探测', [w2.kind, (w2 as { scheme: string }).scheme], ['web-scheme', 'imeituan://www.meituan.com/track']);
const w3 = routeWebFallback({ appLink: 'mcdonalds://order?id=1' });
t('Web兜底：自拼scheme无兜底invalid拦截', w3.kind, 'invalid');
const w4 = routeWebFallback({});
t('Web兜底：全空invalid不炸', w4.kind, 'invalid');

// ---- v2.9 链接清洗（机主令四A：H5链接清洗，全部保留） ----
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
t('路由前清洗：http→https 后原样 native', [httpUp.kind, httpUp.url], ['native', 'https://tianqi.moji.com/']);
// native 兜底也随之升级：http fallback → https fallback
const httpFb = routeCardLink({ mcpId: 'paotui', appLink: 'imeituan://www.meituan.com/track', webUrl: 'http://waimai.meituan.com/' });
t('native兜底清洗：fallback 升级为 https', httpFb.fallback, 'https://waimai.meituan.com/');

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);

// ---- v3.3 搜索词策略（机主令「跳搜索词防404」：preferAppLink=true 时主链接走带
// 搜索词的 scheme，webUrl 降级为未装 App 兜底——小红书三连修复核心） ----
const xhs = routeCardLink({
  mcpId: 'xiaohongshu',
  appLink: 'xhsdiscover://discover/search/?keyword=%E4%B8%89%E9%87%8C%E5%9D%98%20%E6%8E%A2%E5%BA%97',
  webUrl: 'https://www.xiaohongshu.com/search_result?keyword=%E4%B8%89%E9%87%8C%E5%9D%98%20%E6%8E%A2%E5%BA%97',
  preferAppLink: true,
});
t('小红书 preferAppLink：主链接=scheme带搜索词（不跳https也不跳死短链）', xhs.kind === 'native' && xhs.url.startsWith('xhsdiscover://discover/search/?keyword='), true);
t('小红书 preferAppLink：fallback=网页版搜索页（未装App兜底）', xhs.fallback.startsWith('https://www.xiaohongshu.com/search_result?keyword='), true);

// preferAppLink 但 appLink 非法/为空 → 回退默认优先级（webUrl 为主）
const xhsBad = routeCardLink({ mcpId: 'xiaohongshu', appLink: '', webUrl: 'https://www.xiaohongshu.com/search_result?keyword=a', preferAppLink: true });
t('小红书 appLink 为空：回退 https 主链接', [xhsBad.kind, xhsBad.url], ['native', 'https://www.xiaohongshu.com/search_result?keyword=a']);

// 不带 preferAppLink 的普通 MCP 行为不变（https 优先）
const bili = routeCardLink({ mcpId: 'bilibili', appLink: 'bilibili://search?keyword=x', webUrl: 'https://search.bilibili.com/all?keyword=x' });
t('B站 不带preferAppLink：https主链接（行为不变）', [bili.kind, bili.url], ['native', 'https://search.bilibili.com/all?keyword=x']);
