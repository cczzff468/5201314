'use client';

/**
 * 工具调用状态气泡 v3.9（机主令「把使用 MCP 的提示变成参考图那样」）：
 * 「● 已调用 · 麦当劳MCP ⌄」浅色圆角胶囊状态条（参考图同款）：
 * - 状态点：pending=灰菊花转 / done=绿色实心圆点 / fail=红色圆点；
 * - 主文案：调用中 · {label} / 已调用 · {label} / 调用失败 · {label}
 *   （label = MCP 应用名+MCP 或手机操作动作词；旧存档无 label 从 title 推导）；
 * - 右侧 ⌄ 折叠箭头：点胶囊任意处展开/收起详情卡（毛玻璃小卡：完整文案 + 结果摘要）；
 * - 长按（480ms）弹小操作卡：复制 / 删除 / 重新操作（v2.4.5 既有语义保留）；
 * - 只有传了 msgId + sessionKey（真正落库的气泡）才启用长按菜单。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import type { ToolStatusPayload } from '@/lib/ios/tool-status-bubble';
import { pillLabelFromTitle, removeToolStatusMsg } from '@/lib/ios/tool-status-bubble';

interface Props {
  tool: ToolStatusPayload;
  /** 落库消息 id（传入才启用长按菜单） */
  msgId?: string;
  /** 所属会话键（删除/重试落库用） */
  sessionKey?: string;
}

/** 具名导出（既有 import { ToolStatusBubble } 兼容）+ 默认导出 */
export function ToolStatusBubble({ tool, msgId, sessionKey }: Props) {
  return <ToolStatusBubbleInner tool={tool} msgId={msgId} sessionKey={sessionKey} />;
}

export default ToolStatusBubble;

function ToolStatusBubbleInner({ tool, msgId, sessionKey }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const pressTimer = useRef<number | null>(null);
  const moved = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const interactive = Boolean(msgId && sessionKey);

  /* 胶囊主名：显式 label > 旧文案推导 > 工具名 */
  const label =
    tool.plain
      ? tool.title
      : tool.label?.trim() ||
        pillLabelFromTitle(tool.title) ||
        (tool.tool?.startsWith('mcp_') ? 'MCP' : (tool.tool || '工具'));

  const statusWord = tool.status === 'pending' ? '调用中' : tool.status === 'done' ? '已调用' : '调用失败';
  const hasDetail = Boolean(!tool.plain && (tool.title || tool.body));
  const showDot = !tool.plain;

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('touchstart', close, { passive: true } as AddEventListenerOptions);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('touchstart', close);
    };
  }, [menuOpen]);

  const openMenu = useCallback(() => {
    if (!interactive) return;
    try {
      navigator.vibrate?.(12);
    } catch {
      /* 无震动能力忽略 */
    }
    setMenuOpen(true);
  }, [interactive]);

  const startPress = useCallback(() => {
    if (!interactive) return;
    moved.current = false;
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(openMenu, 480);
  }, [interactive, openMenu]);

  const cancelPress = useCallback(() => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  }, []);

  const onMove = useCallback(() => {
    moved.current = true;
    cancelPress();
  }, [cancelPress]);

  useEffect(() => cancelPress, [cancelPress]);

  /** 点击胶囊：切换展开（长按弹菜单与点击切换互不干扰——移动超阈值不算点击） */
  const onClick = useCallback(() => {
    if (moved.current) return;
    if (!hasDetail) return;
    setExpanded((v) => !v);
  }, [hasDetail]);

  const handleCopy = useCallback(() => {
    const text = `${tool.title}${tool.body ? `\n${tool.body}` : ''}`;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    setMenuOpen(false);
    window.setTimeout(() => setCopied(false), 1400);
  }, [tool.title, tool.body]);

  const handleDelete = useCallback(() => {
    setMenuOpen(false);
    if (msgId && sessionKey) removeToolStatusMsg(sessionKey, msgId);
  }, [msgId, sessionKey]);

  const handleRetry = useCallback(() => {
    setMenuOpen(false);
    const arg = tool.op?.trim();
    if (!arg || retrying) return;
    setRetrying(true);
    void (async () => {
      try {
        const { enqueuePhoneOp } = await import('@/lib/ios/device-autonomy');
        await enqueuePhoneOp(arg);
      } catch {
        /* 执行器异常静默（气泡已回 fail 态即有反馈） */
      } finally {
        setRetrying(false);
      }
    })();
  }, [tool.op, retrying]);

  return (
    <div
      ref={rootRef}
      className="relative my-1.5 flex w-full justify-center px-2"
      data-testid="tool-status-bubble"
      onPointerDown={startPress}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerMove={onMove}
      onClick={onClick}
      onContextMenu={(e) => {
        if (interactive) e.preventDefault();
      }}
    >
      <div className="flex max-w-[86%] flex-col items-center">
        {/* 状态胶囊（参考图同款：状态点 + 「已调用 · 麦当劳MCP」 + ⌄ 折叠箭头） */}
        <div
          role="button"
          tabIndex={0}
          aria-label={`${statusWord} ${label}${hasDetail ? '，点击展开详情' : ''}`}
          aria-expanded={expanded}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              if (hasDetail) setExpanded((v) => !v);
            }
          }}
          className="inline-flex max-w-full cursor-pointer select-none items-center gap-2 rounded-full bg-black/[0.045] px-4 py-[8px] text-[12.5px] text-black/60 backdrop-blur-xl transition-transform duration-100 active:scale-[0.97] dark:bg-white/[0.09] dark:text-white/70"
          style={{ minHeight: 32, boxSizing: 'border-box' }}
        >
          {copied ? (
            <span aria-hidden className="grid h-[16px] w-[16px] shrink-0 place-items-center rounded-full bg-emerald-500/15">
              <Check className="h-[10px] w-[10px] text-emerald-400" strokeWidth={3} />
            </span>
          ) : showDot && tool.status === 'pending' ? (
            <Loader2 className="h-[14px] w-[14px] shrink-0 animate-spin text-black/40 dark:text-white/50" aria-hidden="true" />
          ) : showDot && tool.status === 'done' ? (
            <span aria-hidden className="h-[8px] w-[8px] shrink-0 rounded-full bg-[#34C759] shadow-[0_0_0_3px_rgba(52,199,89,0.18)]" />
          ) : showDot ? (
            <span aria-hidden className="h-[8px] w-[8px] shrink-0 rounded-full bg-[#FF453A] shadow-[0_0_0_3px_rgba(255,69,58,0.15)]" />
          ) : null}
          <span className="min-w-0 truncate font-medium">
            {tool.plain ? (
              label
            ) : (
              <>
                {statusWord}
                <span className="mx-[5px] font-normal opacity-45" aria-hidden>
                  ·
                </span>
                <span className="font-semibold">{label}</span>
              </>
            )}
          </span>
          {hasDetail ? (
            <ChevronDown
              className={`h-[14px] w-[14px] shrink-0 text-black/35 transition-transform duration-200 dark:text-white/40 ${expanded ? 'rotate-180' : ''}`}
              strokeWidth={2.2}
              aria-hidden="true"
            />
          ) : null}
          {retrying && <Loader2 className="h-[13px] w-[13px] shrink-0 animate-spin text-black/40 dark:text-white/50" aria-hidden="true" />}
        </div>

        {/* 展开详情（毛玻璃小卡：完整文案 + 结果摘要） */}
        <AnimatePresence initial={false}>
          {expanded && hasDetail ? (
            <motion.div
              key="detail"
              initial={{ opacity: 0, height: 0, marginTop: 0 }}
              animate={{ opacity: 1, height: 'auto', marginTop: 6 }}
              exit={{ opacity: 0, height: 0, marginTop: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="w-full max-w-full overflow-hidden"
            >
              <div className="mx-auto max-w-[86%] rounded-2xl bg-black/[0.05] px-3.5 py-2.5 text-left backdrop-blur-xl dark:bg-white/[0.08]">
                {tool.title ? (
                  <p className="text-[12px] font-medium leading-[1.5] text-black/70 dark:text-white/75">{tool.title}</p>
                ) : null}
                {tool.body ? (
                  <p className="mt-1 whitespace-pre-line break-words text-[11.5px] leading-[1.55] text-black/45 dark:text-white/50">{tool.body}</p>
                ) : null}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {menuOpen && (
        <div
          className="absolute left-1/2 top-full z-[80] mt-1 flex -translate-x-1/2 items-center gap-1 rounded-2xl bg-black/80 px-2 py-1.5 shadow-xl ring-1 ring-white/15 backdrop-blur-xl"
          role="menu"
          data-testid="tool-status-menu"
        >
          <button
            type="button"
            className="flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[10.5px] text-white/85 transition-colors active:bg-white/10"
            onClick={handleCopy}
          >
            <Copy className="h-[16px] w-[16px]" strokeWidth={1.9} aria-hidden="true" />
            复制
          </button>
          <button
            type="button"
            className="flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[10.5px] text-white/85 transition-colors active:bg-white/10"
            onClick={handleDelete}
          >
            <Trash2 className="h-[16px] w-[16px]" strokeWidth={1.9} aria-hidden="true" />
            删除
          </button>
          {tool.op ? (
            <button
              type="button"
              className="flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[10.5px] text-white/85 transition-colors active:bg-white/10"
              onClick={handleRetry}
              disabled={retrying}
            >
              <RotateCcw className="h-[16px] w-[16px]" strokeWidth={1.9} aria-hidden="true" />
              重新操作
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
