/**
 * v3.3 小红书三连修复单测：口径诚实化（demo 黄标）+ 跳转改搜索词策略防404 + demo/real 数据分层
 * 跑法：bun scripts/test-xhs-v33.ts
 */
import { MCP_APPS, mcpAppById } from '../src/lib/ios/mcp-registry';
import { buildMcpCard } from '../src/lib/ios/mcp-card';
import { mcpCardUrl } from '../src/lib/ios/mcp-card';

let pass = 0, fail = 0;
function t(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++;
  else { fail++; console.error(`✗ ${name}\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`); }
}

// ---- 第一步：口径改诚实 ----
const xhs = mcpAppById('xiaohongshu')!;
t('小红书 kind=demo（黄标，禁绿条「官方/免费直连」）', xhs.keyConfig?.kind, 'demo');
t('小红书 dataMode=demo（卡片黄角标）', xhs.dataMode, 'demo');
t('小红书 longDesc 含「演示数据」口径', (xhs.longDesc || '').includes('演示数据'), true);
t('小红书 longDesc 不再吹「真实数据」', (xhs.longDesc || '').includes('真实数据') && (xhs.longDesc || '').includes('如实'), true);
t('设置页 desc 不再写「免费直连/开箱即用」', /免费直连|开箱即用/.test(xhs.desc || ''), false);

// ---- 第二步：跳转链路（搜索词策略三段） ----
t('appLink=搜索词scheme（xhsdiscover discover/search）', xhs.card.appLink, 'xhsdiscover://discover/search/?keyword={query}');
t('webUrl=网页版搜索页（不跳 xhslink.cn 死短链）', xhs.card.webUrl, 'https://www.xiaohongshu.com/search_result?keyword={query}');
t('preferAppLink=true（优先scheme拉App）', xhs.card.preferAppLink, true);
t('卡片 URL {query} 替换带编码', mcpCardUrl('xhsdiscover://discover/search/?keyword={query}', '三里屯 探店'), 'xhsdiscover://discover/search/?keyword=' + encodeURIComponent('三里屯 探店'));

// ---- 第三步：demo/real 数据分层（全量自查：14 个 MCP 全部有口径） ----
const demos = MCP_APPS.filter((a) => a.dataMode === 'demo').map((a) => a.id);
const reals = MCP_APPS.filter((a) => a.dataMode === 'real').map((a) => a.id);
t('演示数据 MCP 清单（5 个卡片型）', demos, ['luckin', 'didi', 'xiaohongshu', 'mcd', 'paotui']);
t('真实数据 MCP 清单（8 个 http/local 型）', reals, ['kgmemory', 'search', 'bilibili', 'train12306', 'weather', 'hotlist', 'express', 'exchange']);
t('高德未标（视 Key 配置动态定）', mcpAppById('amap')!.dataMode, undefined);
t('总 MCP 数 14（7 个已下线零残留）', MCP_APPS.length, 14);
const gone = ['weread', 'aihot', 'dida', 'baidu_map', 'tencent_map', 'netdisk', 'playwright'];
t('下线 MCP 零残留', gone.filter((g) => mcpAppById(g)), []);

// ---- 卡片数据构造：demo 黄角标透传 ----
const card = buildMcpCard(xhs, { query: '拍照攻略', title: '小红书 · 「拍照攻略」搜索（演示）', desc: '以下是演示格式示例…' });
t('卡片 source=demo（黄角标渲染依据）', card.source, 'demo');
t('卡片 preferAppLink 透传', card.preferAppLink, true);
t('卡片 appLink 已替换搜索词', card.appLink, 'xhsdiscover://discover/search/?keyword=' + encodeURIComponent('拍照攻略'));
t('卡片 webUrl 已替换搜索词', card.webUrl, 'https://www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent('拍照攻略'));

const weather = mcpAppById('weather')!;
const wcard = buildMcpCard(weather, { query: '北京', title: '天气 · 北京', desc: '...' });
t('天气卡片 source=real（无角标）', wcard.source, 'real');

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
