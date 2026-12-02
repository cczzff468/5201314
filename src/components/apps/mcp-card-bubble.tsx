'use client';

/**
 * ============================================================================
 * MCP 跳转卡片气泡（v2.7 → v2.8 · 机主令「需要发卡片的 MCP 都要发卡片」+ 卡片可交互）
 * ============================================================================
 *
 * AI 调用 mcp_* 工具（外卖/地图/打车/小红书/B站…）时系统自动推送 kind:'mcpapp'
 * 消息，本组件渲染为「MCP 应用卡片」：
 * - 品牌色渐变图标块（emoji）+ 应用名 + 状态徽标 + 标题 + 明细摘要 + 跳转按钮；
 * - 点击卡片（或按钮）直达对应 APP：
 *     · 真机环境 → 深链 scheme 拉起对应 App（滴滴/瑞幸/B站/小红书…），
 *       1.5s 内没拉走（网页环境没有 scheme 处理器）自动降级网页版；
 *     · 网页环境 → AI 分屏浏览器打开网页版（聊天上半屏保持可见）。
 * - v2.8 卡片可交互（机主令「卡片可交互：刷新状态/取消/看详情」）：
 *     · data.actions 含 'refresh'（天气/热搜/快递/汇率/12306/B站）→「刷新」按钮：
 *       用快照参数重跑 MCP 工具，真实结果原地更新进本卡（updateMcpCardBubble）；
 *     · data.actions 含 'cancel' 且未取消（瑞幸/滴滴/麦当劳/跑腿订单）→「取消订单」
 *       按钮：本卡原地置「已取消」终态；
 *     · 「详情」按钮：展开完整明细（卡片摘要截断时看全文）。
 * - 双向：side='right'（我发出的）箭头指右，side='left'（AI 发来的）箭头指左；
 * - 样式对齐 WebLinkBubble（252px 宽、白底、圆角 14、箭头小方块）。
 */

import { useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp, RefreshCw, XCircle } from 'lucide-react';
import { openAIBrowser } from '@/lib/ios/ai-browser-store';
import { updateMcpCardBubble, type McpAppCardData } from '@/lib/ios/mcp-card';
import { execMcpTool } from '@/lib/ios/mcp-client';

export function McpAppCardBubble({
  data,
  side = 'left',
  sessionKey = '',
  msgId = '',
}: {
  data: McpAppCardData;
  side?: 'left' | 'right';
  /** v2.8 交互动作落点会话（刷新/取消原地更新需要） */
  sessionKey?: string;
  /** v2.8 本条消息 id（原地更新定位用） */
  msgId?: string;
}) {
  const jumpedRef = useRef(false);
  const [busy, setBusy] = useState<'' | 'refresh'>('');
  const [expanded, setExpanded] = useState(false);
  const canRefresh = !!(data.actions?.includes('refresh') && data.refresh && sessionKey && msgId);
  const canCancel = !!(data.actions?.includes('cancel') && !data.cancelled && sessionKey && msgId);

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

  /** v2.8 刷新：用快照参数重跑工具，真实结果原地更新进本卡 */
  const onRefresh = async (): Promise<void> => {
    if (!data.refresh || busy) return;
    setBusy('refresh');
    try {
      const res = await execMcpTool(`mcp_${data.refresh.mcpId}`, data.refresh.args);
      const ok = res.startsWith('【成功】');
      const text = res.replace(/^【(成功|失败)】/, '').slice(0, 600);
      const hhmm = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      updateMcpCardBubble(sessionKey, msgId, {
        desc: text || '（刷新无返回）',
        badge: ok ? `已刷新 ${hhmm}` : '刷新失败',
      });
    } catch (e) {
      const hhmm = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      updateMcpCardBubble(sessionKey, msgId, {
        badge: `刷新失败 ${hhmm}`,
        desc: `${data.desc}\n（刷新异常：${e instanceof Error ? e.message : String(e)}）`.slice(0, 600),
      });
    } finally {
      setBusy('');
    }
  };

  /** v2.8 取消订单：本卡原地置「已取消」终态 */
  const onCancel = (): void => {
    if (data.cancelled) return;
    updateMcpCardBubble(sessionKey, msgId, {
      badge: '已取消',
      cancelled: true,
      desc: `订单已取消（本地状态）\n${data.desc}`.slice(0, 600),
    });
  };

  const stop = (e: React.MouseEvent): void => {
    e.stopPropagation();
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
            className={`shrink-0 rounded-full px-[7px] py-[2px] text-[10px] font-semibold ${data.cancelled ? 'bg-black/25 text-white' : 'text-white'}`}
            style={data.cancelled ? undefined : { backgroundColor: data.tone }}
          >
            {data.badge}
          </span>
        ) : null}
      </span>

      {/* 标题 + 明细摘要（折叠态 4 行，展开态全文） */}
      <p className="mt-2 line-clamp-2 text-[13.5px] font-bold leading-[1.4] text-black/90">{data.title}</p>
      {data.desc ? (
        <p
          className={`mt-1 whitespace-pre-line text-[12px] leading-[1.5] text-black/55 ${expanded ? '' : 'line-clamp-4'}`}
        >
          {data.desc}
        </p>
      ) : null}

      {/* v2.8 交互行：刷新 / 取消订单 / 详情（stopPropagation 不触发跳转） */}
      {canRefresh || canCancel || (data.desc || '').length > 120 ? (
        <span className="mt-1.5 flex items-center gap-1.5" aria-hidden={false}>
          {canRefresh ? (
            <button
              type="button"
              disabled={busy === 'refresh'}
              onClick={(e) => {
                stop(e);
                void onRefresh();
              }}
              className="flex shrink-0 items-center gap-[3px] rounded-full bg-black/[0.05] px-[9px] py-[3px] text-[10.5px] font-semibold text-black/60 transition-colors active:bg-black/10 disabled:opacity-50"
              aria-label="刷新卡片数据"
            >
              <RefreshCw className={`h-[10.5px] w-[10.5px] ${busy === 'refresh' ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              {busy === 'refresh' ? '刷新中…' : '刷新'}
            </button>
          ) : null}
          {canCancel ? (
            <button
              type="button"
              onClick={(e) => {
                stop(e);
                onCancel();
              }}
              className="flex shrink-0 items-center gap-[3px] rounded-full bg-[#FFF0F0] px-[9px] py-[3px] text-[10.5px] font-semibold text-[#D43030] transition-colors active:bg-[#FFE0E0]"
              aria-label="取消订单"
            >
              <XCircle className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />
              取消订单
            </button>
          ) : null}
          {(data.desc || '').length > 120 ? (
            <button
              type="button"
              onClick={(e) => {
                stop(e);
                setExpanded((v) => !v);
              }}
              className="flex shrink-0 items-center gap-[2px] rounded-full bg-black/[0.05] px-[9px] py-[3px] text-[10.5px] font-semibold text-black/60 transition-colors active:bg-black/10"
              aria-label={expanded ? '收起详情' : '展开详情'}
            >
              {expanded ? <ChevronUp className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} /> : <ChevronDown className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />}
              {expanded ? '收起' : '详情'}
            </button>
          ) : null}
        </span>
      ) : null}

      {/* 底部：跳转按钮 */}
      <span
        className="mt-2.5 flex items-center justify-between border-t border-black/[0.06] pt-1.5"
        aria-hidden="true"
      >
        <span className="truncate text-[10.5px] text-black/35">MCP · 点击直达</span>
        <span
          className="flex shrink-0 items-center gap-[3px] rounded-full px-[10px] py-[3px] text-[10.5px] font-bold text-white"
          style={{ backgroundColor: data.cancelled ? '#B0B0B5' : data.tone }}
        >
          {data.openText || '打开 App'}
          <ArrowUpRight className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />
        </span>
      </span>
    </div>
  );
}
