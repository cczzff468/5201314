'use client';

/**
 * 「代码礼物」卡片（v4.9.72 新消息种类 kind:'codecard'）：AI 亲手写的代码小作品
 * （圣诞树/爱心/烟花…）以可点击卡片投递在聊天流里——
 * - CodeCardBubble：卡片气泡（代码画架视觉 + 标题/说明 + 「点击预览」CTA；pending 生成中态）；
 * - CodeCardPreviewOverlay：点开的全屏实时运行预览（iframe srcDoc 沙箱，动画/交互直接跑），
 *   顶栏毛玻璃（标题 + 重跑 + 关闭），重跑换 key 让 JS 世界整个重来（烟花放完重放）。
 * 历史序列化只带「[Code Gift: Title]」短行——代码本体不进 AI 上下文（不爆字数、不泄提示）。
 */

import { Code2, Loader2, Play, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';

/** 卡片气泡（消息流内）：pending = 正在写代码的占位卡（生成完成后原位替换成可预览卡） */
export function CodeCardBubble({
  title,
  desc,
  pending,
  charName,
  onClick,
}: {
  title: string;
  desc: string;
  /** 生成中（卡片显示「正在写代码…」的加载态，不可点击） */
  pending?: boolean;
  /** 送礼人（卡片左上角署名「XX 亲手写的代码」） */
  charName?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="codecard-bubble"
      aria-label={pending ? `代码礼物「${title}」正在生成` : `代码礼物「${title}」：点击预览`}
      onClick={pending ? undefined : onClick}
      disabled={pending}
      className="codecard-bubble relative block w-[228px] select-none overflow-hidden rounded-[16px] border border-black/[0.06] bg-[#0E1420] text-left shadow-[0_8px_24px_rgba(15,23,42,0.28),0_1px_3px_rgba(0,0,0,0.10)] transition-transform active:scale-[0.985] dark:border-white/[0.10]"
    >
      {/* 代码画架顶部：终端窗口三点 + 语言角标（写代码的仪式感） */}
      <div className="flex items-center gap-[6px] border-b border-white/[0.07] px-[12px] py-[8px]">
        <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-[#FF5F57]" />
        <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-[#FEBC2E]" />
        <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-[#28C840]" />
        <span className="ml-auto flex items-center gap-[4px] text-[9px] font-semibold tracking-[0.14em] text-white/35">
          <Code2 className="h-[10px] w-[10px]" strokeWidth={2.4} />
          HTML·CSS·JS
        </span>
      </div>
      {/* 画布微光背景：静态星点渐变（真正的作品在预览里跑，卡片只给氛围） */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-[30px] bottom-[54px] bg-[radial-gradient(120px_60px_at_18%_20%,rgba(99,102,241,0.28),transparent),radial-gradient(100px_70px_at_82%_78%,rgba(56,189,248,0.22),transparent),radial-gradient(60px_40px_at_60%_36%,rgba(244,114,182,0.16),transparent)]"
      />
      <div className="relative px-[14px] pb-[12px] pt-[12px]">
        <p className="flex items-center gap-[6px] text-[9px] font-medium tracking-[0.24em] text-cyan-200/60">
          代码礼物
          {charName ? <span className="tracking-[0.06em] text-white/30">· {charName} 亲手写的</span> : null}
        </p>
        <p className="mt-[6px] truncate text-[16px] font-bold tracking-[0.02em] text-white">{title}</p>
        <p className="mt-[4px] line-clamp-2 text-[11.5px] leading-[1.6] text-white/55">{desc}</p>
      </div>
      {/* 底部 CTA：点击预览（pending 时换「正在写代码…」转圈） */}
      <div className="relative border-t border-white/[0.07] px-[14px] py-[10px]">
        {pending ? (
          <p className="flex items-center gap-[6px] text-[11.5px] font-medium text-white/45">
            <Loader2 className="h-[13px] w-[13px] animate-spin" strokeWidth={2.4} />
            正在写代码，写好就能点开玩…
          </p>
        ) : (
          <p className="flex items-center gap-[6px] text-[12px] font-semibold text-cyan-300">
            <Play className="h-[13px] w-[13px]" strokeWidth={2.6} />
            点击打开，实时运行预览
          </p>
        )}
      </div>
    </button>
  );
}

/** 全屏实时运行预览：iframe srcDoc 沙箱跑完整 HTML；重跑 = 换 key 整个重来 */
export function CodeCardPreviewOverlay({
  title,
  html,
  charName,
  onClose,
}: {
  title: string;
  html: string;
  charName?: string;
  onClose: () => void;
}) {
  // 重跑计数：key 变化 → iframe 重建 → JS 世界从零开始（烟花重放/动画重走）
  const [runKey, setRunKey] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      data-testid="codecard-preview-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`代码礼物预览：${title}`}
      className="fixed inset-0 z-[130] flex flex-col bg-[#05070C]"
    >
      {/* 顶栏：毛玻璃（标题 + 送礼人 + 重跑 + 关闭）；安全区避让 */}
      <div className="relative z-10 flex items-center gap-[10px] border-b border-white/[0.08] bg-[#0B1018]/85 px-[8px] pb-[10px] pt-[calc(env(safe-area-inset-top,0px)+10px)] backdrop-blur-xl">
        <button
          type="button"
          aria-label="关闭预览"
          onClick={onClose}
          className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/85 transition-colors hover:bg-white/[0.15] active:bg-white/[0.2]"
        >
          <X className="h-[18px] w-[18px]" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-white">{title}</p>
          <p className="truncate text-[10.5px] text-white/40">
            {charName ? `${charName} 亲手写的代码 · ` : ''}正在实时运行
          </p>
        </div>
        <button
          type="button"
          aria-label="重新运行"
          onClick={() => setRunKey((k) => k + 1)}
          className="flex h-[34px] shrink-0 items-center gap-[5px] rounded-full bg-cyan-400/15 px-[12px] text-[12px] font-semibold text-cyan-300 transition-colors hover:bg-cyan-400/25 active:bg-cyan-400/30"
        >
          <RotateCcw className="h-[14px] w-[14px]" strokeWidth={2.4} />
          重跑
        </button>
      </div>
      {/* 作品舞台：iframe 沙箱实时运行（allow-scripts 跑动画/交互；不给 same-origin——
          srcDoc 沙箱隔离，作品碰不到 App 的 localStorage/cookie） */}
      <iframe
        key={runKey}
        title={`代码礼物「${title}」实时预览`}
        srcDoc={html}
        sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock"
        className="block h-full w-full flex-1 border-0 bg-black"
      />
      {/* 底部安全区垫层（作品本体自带 viewport-fit=cover，这里只托住底栏内边距视觉） */}
      <div aria-hidden="true" className="h-[env(safe-area-inset-bottom,0px)] bg-[#05070C]" />
    </div>
  );
}
