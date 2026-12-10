'use client';

/**
 * ============================================================================
 * MCP 控制台（v4.0 已迁移）
 * ============================================================================
 *
 * 机主令「MCP 做成独立 APP」：本页升级为主屏独立应用 mcp-app.tsx（液体玻璃 +
 * 底部已启用/未启用双 tab）。设置侧只保留 McpAppTransitionPage 深链兜底
 * （settings.tsx），本文件仅为桶导出兼容保留同名导出——渲染新版 McpApp。
 */

import McpApp from '@/components/apps/mcp-app';

/** 兼容导出：设置页旧路由（page='mcp'）渲染新版 MCP 独立 App */
export function McpAppsPage(_props: { onBack: () => void }) {
  return <McpApp />;
}
