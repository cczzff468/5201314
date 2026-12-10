'use client';

/**
 * ============================================================================
 * MCP 真机网关同步常驻模块（v2.8 · 机主令「真机微信回复引擎接 MCP」）
 * ============================================================================
 *
 * 形态（对齐 mcp-bridge/mcp-morning-brief 常驻模式：PhoneShell 副作用引入一次）：
 * - 模块加载即推一次 + 每 5 分钟重发 + 回前台立即补推（网关被系统回收后重新拉起时
 *   自动拿到最新开关清单）；
 * - 网关没跑/连不上静默（下次再推）；
 * - 开关点击时的即时同步走 mcp-state.setMcpEnabled 内的防抖直推（本模块兜周期性）。
 *
 * 数据流：浏览器 localStorage mcp-apps-v1 → 网关 op:mcp-state →
 * local-config.json mcp 段 → _shared/reply-engine（60s 缓存）→ 真机微信/QQ 的
 * AI 回复按当前开启清单注入 MCP 工具（FC + 标记协议双通道执行）。
 */

import { syncMcpStateToGateway } from './mcp-state';

const POLL_MS = 5 * 60_000;
const FIRST_PUSH_MS = 12_000;

let started = false;

export function startMcpGatewaySync(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.setTimeout(syncMcpStateToGateway, FIRST_PUSH_MS);
  window.setInterval(syncMcpStateToGateway, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncMcpStateToGateway();
  });
}

if (typeof window !== 'undefined') {
  startMcpGatewaySync();
}
