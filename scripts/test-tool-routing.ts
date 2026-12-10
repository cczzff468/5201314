/**
 * v2.9 · 工具意图路由 + 全量注入单测（机主令「配置21个MCP但AI声称只有3个通道」修复）
 * 覆盖：
 *  1. reorderToolsByIntent：加权排序只重排不过滤（长度恒等）——小红书/B站/火锅店用例；
 *  2. degradeTools：仅报错降级时的口径（意图Top5+无意图头部5+链接类必带全部平台解析）；
 *  3. looksLikeToolsOverloadError：模型确认工具数超限才置熔断；
 *  4. hasLinkIntent 链接类消息识别；
 *  5. 源码级断言：buildPhoneTools 无 slice 截断、服务端 sanitizeTools 上限 128、
 *     提示词含「平台链接路由铁律/通道清单为准铁律」、fcRequest 常驻 [tools] 日志。
 * 跑法：bun scripts/test-tool-routing.ts
 */
import * as fs from 'node:fs';
import {
  reorderToolsByIntent,
  degradeTools,
  looksLikeToolsOverloadError,
  hasLinkIntent,
  isToolsOverloaded,
  resetToolsOverload,
  markToolsOverload,
  PLATFORM_PARSER_TOOLS,
} from '../src/lib/ios/tool-routing';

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

// ---- 测试工具集（模拟 FC 形状） ----
const mk = (names: string[]) =>
  names.map((name) => ({ type: 'function' as const, function: { name, description: '', parameters: {} } }));
const sample = mk([
  'sendWebMessage', 'saveMemo', 'setAlarm', 'playMusic', 'searchWebApp', 'getWebState',
  'mcp_xiaohongshu', 'mcp_bilibili', 'mcp_weread', 'mcp_search', 'mcp_playwright',
  'mcp_mcd', 'mcp_luckin', 'mcp_paotui', 'mcp_amap', 'mcp_baidu_map', 'mcp_tencent_map',
  'mcp_express', 'mcp_weather', 'mcp_train12306',
]);

// ---- 1. 意图加权排序（只排序不过滤） ----
// 验收用例①：小红书链接 → mcp_xiaohongshu 置顶
const xhs = reorderToolsByIntent(sample, '帮我看看这个 https://xhslink.com/abc123 讲了什么');
t('小红书链接：mcp_xiaohongshu 排第一', xhs[0].function.name, 'mcp_xiaohongshu');
t('小红书链接：排序不丢工具（长度恒等）', xhs.length, sample.length);
t('小红书链接：mcp_search 也前置', xhs.slice(0, 3).map((x) => x.function.name).includes('mcp_search'), true);

// 验收用例②：B站链接 → mcp_bilibili 置顶
const bili = reorderToolsByIntent(sample, '解析一下 https://www.bilibili.com/video/BV1xx411c7mD');
t('B站链接：mcp_bilibili 排第一', bili[0].function.name, 'mcp_bilibili');

// 验收用例③：附近火锅店 → 地图工具前置
const hotpot = reorderToolsByIntent(sample, '附近有什么火锅店');
t('「附近火锅店」：mcp_amap 排第一', hotpot[0].function.name, 'mcp_amap');
t('「附近火锅店」：三张地图都前置', hotpot.slice(0, 3).map((x) => x.function.name), ['mcp_amap', 'mcp_baidu_map', 'mcp_tencent_map']);

// 无意图闲聊 → 顺序不变（零噪音）
const chat = reorderToolsByIntent(sample, '你今天开心吗');
t('闲聊无意图：顺序不变', chat.map((x) => x.function.name), sample.map((x) => x.function.name));

// 空文本 → 原样
t('空文本：原样返回', reorderToolsByIntent(sample, '').length, sample.length);

// 快照不被污染（每次调用重算，非会话级缓存）
const again = reorderToolsByIntent(sample, '帮我看看这个 https://xhslink.com/abc123');
t('重复调用重算一致', again[0].function.name, 'mcp_xiaohongshu');
t('原数组不被就地修改', sample[0].function.name, 'sendWebMessage');

// ---- 2. 降级口径（仅熔断/强制时才调用） ----
const dgLink = degradeTools(sample, '看看 https://xhslink.com/a 这个链接');
t('链接降级：全部平台解析工具在场（永不因路由被过滤）', PLATFORM_PARSER_TOOLS.every((n) => dgLink.some((x) => x.function.name === n)), true);
t('链接降级：保留数 ≤ 意图Top5+平台解析', dgLink.length <= 5 + PLATFORM_PARSER_TOOLS.length, true);

const dgHotpot = degradeTools(sample, '附近火锅店');
t('地图降级：意图Top5 在场（amap/baidu/tencent）', ['mcp_amap', 'mcp_baidu_map', 'mcp_tencent_map'].every((n) => dgHotpot.some((x) => x.function.name === n)), true);

const dgNoIntent = degradeTools(sample, '你今天开心吗');
t('无意图降级：头部5个核心工具兜底', dgNoIntent.length, 5);

// ---- 3. 工具数超限判定（仅模型确认出错才置位） ----
t('400 + too many tools → 超限', looksLikeToolsOverloadError(400, 'Invalid request: too many tools provided (max 64)'), true);
t('422 + functions limit → 超限', looksLikeToolsOverloadError(422, 'functions list exceeds maximum allowed'), true);
t('400 + 工具过多（中文） → 超限', looksLikeToolsOverloadError(400, '请求失败：工具数量超过上限'), true);
t('400 普通参数错误 → 不超限', looksLikeToolsOverloadError(400, 'messages 不能为空'), false);
t('500 服务端错误 → 不超限', looksLikeToolsOverloadError(500, 'upstream error tools limit'), false);
t('401 鉴权 → 不超限', looksLikeToolsOverloadError(401, 'invalid api key for tools'), false);
t('空文本 → 不超限', looksLikeToolsOverloadError(400, ''), false);

// ---- 4. 链接意图识别 ----
t('https 链接识别', hasLinkIntent('看下 https://example.com/x'), true);
t('xhslink 识别', hasLinkIntent('https://xhslink.com/abc'), true);
t('纯文字不识别', hasLinkIntent('附近火锅店'), false);

// ---- 5. 熔断状态机 ----
resetToolsOverload();
t('初始未熔断', isToolsOverloaded(), false);
markToolsOverload();
t('标记后熔断生效', isToolsOverloaded(), true);
resetToolsOverload();
t('复位后恢复', isToolsOverloaded(), false);

// ---- 6. 源码级断言（防回归：截断永不回来 + 提示词铁律在场） ----
const ptSrc = fs.readFileSync('src/lib/ios/phone-tools.ts', 'utf8');
t('phone-tools 无 tools.slice 截断', /tools\.slice\(/.test(ptSrc), false);
t('buildPhoneTools 恒全量 return tools', /return tools;\n\}/.test(ptSrc), true);
t('提示词含「平台链接路由铁律」', ptSrc.includes('平台链接路由铁律'), true);
t('提示词含「通道清单为准铁律」', ptSrc.includes('通道清单为准铁律'), true);
t('fcRequest 常驻 [tools] 日志', ptSrc.includes("'[tools] 数量:'"), true);
const routeSrc = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
t('服务端 sanitizeTools 防御上限 128', routeSrc.includes('out.length >= 128'), true);
t('服务端旧上限 92 已废', routeSrc.includes('out.length >= 92'), false);
t('服务端也打 [tools] 透传日志', routeSrc.includes('[tools] 服务端透传'), true);
const proxySrc = fs.readFileSync('src/app/api/mcp-proxy/route.ts', 'utf8');
t('mcp-proxy 有 getRouting 动作（服务端可配降级开关）', proxySrc.includes("action === 'getRouting'"), true);
t('mcp-proxy 有 saveRouting 动作', proxySrc.includes("action === 'saveRouting'"), true);
const agentSrc = fs.readFileSync('src/lib/ios/web-agent.ts', 'utf8');
t('web-agent 走 applyToolRouting', agentSrc.includes('applyToolRouting(buildPhoneTools(), t)'), true);

console.log(`\n${pass} pass / ${fail} fail`);
if (fail > 0) process.exit(1);
