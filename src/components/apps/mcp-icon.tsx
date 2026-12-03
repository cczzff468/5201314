'use client';

/**
 * MCP 图标（v4.1 · 机主令「图标再美化一下，不要使用 emoji 了」）：
 * 注册表里的 emoji 图标全面退役——MCP App 列表/详情弹窗与聊天里的 MCP 跳转卡片
 * 统一改用 Lucide 线性图标（干净、可随深浅色/品牌色着色、无平台差异渲染问题）。
 * 新增 MCP 时在这里补一行映射（缺省兜底 Sparkles）。
 */
import { BookHeart, CloudSun, MonitorPlay, Sparkles, UtensilsCrossed, type LucideIcon } from 'lucide-react';

const MCP_GLYPHS: Record<string, LucideIcon> = {
  weather: CloudSun,
  bilibili: MonitorPlay,
  mcd: UtensilsCrossed,
  xhs: BookHeart,
};

export function McpGlyph({ mcpId, className, strokeWidth = 1.9 }: { mcpId: string; className?: string; strokeWidth?: number }) {
  const Icon = MCP_GLYPHS[mcpId] ?? Sparkles;
  return <Icon className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
}
