'use client';

/**
 * ============================================================================
 * MCP 跳转卡片气泡（v2.7 · 机主令「需要发卡片的 MCP 都要发卡片」）
 * ============================================================================
 *
 * AI 调用 mcp_* 工具（外卖/地图/打车/小红书/B站…）时系统自动推送 kind:'mcpapp'
 * 消息，本组件渲染为「MCP 应用卡片」：
 * - 品牌色渐变图标块（emoji）+ 应用名 + 状态徽标 + 标题 + 明细摘要 + 跳转按钮；
 * - 点击卡片（或按钮）直达对应 APP：
 *     · 真机环境 → 深链 scheme 拉起对应 App（滴滴/瑞幸/B站/小红书…），
 *       1.5s 内没拉走（网页环境没有 scheme 处理器）自动降级网页版；
 *     · 网页环境 → AI 分屏浏览器打开网页版（聊天上半屏保持可见）。
 * - 双向：side='right'（我发出的）箭头指右，side='left'（AI 发来的）箭头指左；
 * - 样式对齐 WebLinkBubble（252px 宽、白底、圆角 14、箭头小方块）。
 */

import { useRef } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { openAIBrowser } from '@/lib/ios/ai-browser-store';
import type { McpAppCardData } from '@/lib/ios/mcp-card';

export function McpAppCardBubble({ data, side = 'left' }: { data: McpAppCardData; side?: 'left' | 'right' }) {
  const jumpedRef = useRef(false);

  const open = (): void => {
    const { appLink, webUrl } = data;
    // 有深链：先尝试拉起 App（真机 WebView/手机浏览器有效），1.5s 没拉走降级网页版
    if (appLink && /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.test(appLink) && !appLink.startsWith('http')) {
      jumpedRef.current = false;
      try {
        window.location.href = appLink;
      } catch {
        /* scheme 无处理器：静默，走定时器降级 */
      }
      window.setTimeout(() => {
        if (!jumpedRef.current && document.visibilityState === 'visible' && webUrl) {
          openAIBrowser({ url: webUrl, origin: 'link' });
        }
      }, 1500);
      return;
    }
    if (webUrl) openAIBrowser({ url: webUrl, origin: 'link' });
  };

  return (
    <div
      data-testid="mcp-app-card-bubble"
      role="button"
      aria-label={`${data.appName}卡片：${data.title}，点击跳转对应应用`}
      onClick={open}
      className="relative block w-[252px] cursor-pointer rounded-[14px] bg-white p-3 text-left shadow-[0_5px_16px_rgba(0,0,0,0.10)] transition-transform duration-150 active:scale-[0.97]"
    >
      {/* 箭头指向头像侧（我发出 → 右；AI 发来 → 左） */}
      <span
        aria-hidden="true"
        className={`absolute top-[13px] h-[11px] w-[11px] rotate-45 rounded-[2px] bg-white ${side === 'left' ? '-left-[4px]' : '-right-[4px]'}`}
      />

      {/* 头部：品牌色图标块 + 应用名 + 状态徽标 */}
      <span className="flex items-center gap-2">
        <span
          className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[8px] text-[16px] shadow-[0_2px_6px_rgba(0,0,0,0.14)]"
          style={{ backgroundColor: data.tone }}
          aria-hidden="true"
        >
          {data.icon}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-black/60">{data.appName}</span>
        {data.badge ? (
          <span
            className="shrink-0 rounded-full px-[7px] py-[2px] text-[10px] font-semibold text-white"
            style={{ backgroundColor: data.tone }}
          >
            {data.badge}
          </span>
        ) : null}
      </span>

      {/* 标题 + 明细摘要 */}
      <p className="mt-2 line-clamp-2 text-[13.5px] font-bold leading-[1.4] text-black/90">{data.title}</p>
      {data.desc ? (
        <p className="mt-1 line-clamp-4 whitespace-pre-line text-[12px] leading-[1.5] text-black/55">{data.desc}</p>
      ) : null}

      {/* 底部：跳转按钮 */}
      <span
        className="mt-2.5 flex items-center justify-between border-t border-black/[0.06] pt-1.5"
        aria-hidden="true"
      >
        <span className="truncate text-[10.5px] text-black/35">MCP · 点击直达</span>
        <span
          className="flex shrink-0 items-center gap-[3px] rounded-full px-[10px] py-[3px] text-[10.5px] font-bold text-white"
          style={{ backgroundColor: data.tone }}
        >
          {data.openText || '打开 App'}
          <ArrowUpRight className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />
        </span>
      </span>
    </div>
  );
}
