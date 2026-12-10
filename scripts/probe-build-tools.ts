/**
 * v2.9 · buildPhoneTools 实际清单探针（「AI 声称只有 3 个通道」·第二步按日志结果核对）
 * 在 bun 里 polyfill window/localStorage 后真跑 buildPhoneTools，输出 [tools] 同款日志。
 * 跑法：bun scripts/probe-build-tools.ts
 */

// ---- 浏览器全局 polyfill（按依赖顺序：mcp-state/store/zustand 需要的最小面） ----
const mem: Record<string, string> = {};
const ls = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => {
    mem[k] = String(v);
  },
  removeItem: (k: string) => {
    delete mem[k];
  },
};
(globalThis as Record<string, unknown>).window = globalThis;
(globalThis as Record<string, unknown>).localStorage = ls;
(globalThis as Record<string, unknown>).sessionStorage = ls;
(globalThis as Record<string, unknown>).document = {
  visibilityState: 'visible',
  hasFocus: () => true,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  dispatchEvent: () => true,
};
(globalThis as Record<string, unknown>).navigator = { userAgent: 'bun-probe' };

async function main(): Promise<void> {
  const { buildPhoneTools } = await import('../src/lib/ios/phone-tools');
  const { setMcpEnabled, enabledMcpApps } = await import('../src/lib/ios/mcp-state');
  // 两态核对：默认开关态 + 全开态（机主令「registration screen shows 21 MCPs」= 全开 21 个）
  const toolsDefault = buildPhoneTools();
  console.log('[tools] 默认开关态 数量:', toolsDefault.length);
  const { MCP_APPS } = await import('../src/lib/ios/mcp-registry');
  for (const app of MCP_APPS) setMcpEnabled(app.id, true);
  const tools = buildPhoneTools();
  const mcpTools = tools.map((t) => t.function?.name ?? '').filter((n) => n.startsWith('mcp_'));
  console.log('[tools] 全开态 数量:', tools.length, '字符数:', JSON.stringify(tools).length);
  console.log('[tools] mcp_* 清单（' + mcpTools.length + ' 个）:', mcpTools.join(','));
  console.log('[tools] enabledMcpApps 数量:', enabledMcpApps().length);
  const must = [
    'mcp_xiaohongshu', 'mcp_bilibili', 'mcp_weread', 'mcp_search', 'mcp_weather',
    'mcp_amap', 'mcp_mcd', 'mcp_luckin', 'mcp_paotui', 'mcp_didi', 'mcp_train12306',
    'mcp_express', 'mcp_exchange', 'mcp_hotlist', 'mcp_aihot', 'mcp_dida',
    'mcp_baidu_map', 'mcp_tencent_map', 'mcp_netdisk', 'mcp_playwright', 'mcp_kg_memory',
  ];
  const missing = must.filter((m) => !mcpTools.includes(m));
  console.log('[tools] 21 MCP 核对缺失:', missing.length === 0 ? '无（全部在场）' : missing.join(','));
  // 小红书用例复现：发小红书链接让 TA 解析时，清单里有没有小红书工具
  const xhsOk = mcpTools.includes('mcp_xiaohongshu');
  console.log('[tools] 复现「发小红书链接」用例：清单里 mcp_xiaohongshu', xhsOk ? '在（AI 可见）' : '不在（注册问题）');
  if (mcpTools.length !== 21 || missing.length > 0 || !xhsOk || tools.length < 50) {
    console.error('✗ 探针失败');
    process.exit(1);
  }
  console.log('✓ 探针通过（网页模式全开 52 件 = 31 网页工具 + 21 个 mcp_* 全部在场；真机模式另有真机工具族）；清单含 mcp_xiaohongshu——「发小红书链接」时 AI 物理可见该通道');
}

void main();
