'use client';

/**
 * ============================================================================
 * 知识图谱写入确认弹窗（任务B）—— 毛玻璃半自动确认 [允许][拒绝]
 * ============================================================================
 *
 * 触发：AI 调 mcp_kg_memory 写入（自动提取 or 机主指令式记忆「记住XX」）→
 *   kg-confirm.askKgConfirm 聚合 800ms → 'kg-confirm-ask' 事件 → 本组件弹出。
 * 展示：即将执行的 create_entities/create_relations 【结构化三元组列表】——
 *   弹窗内容 = 实际写入内容（机主令：用户核对 AI 理解是否正确）。
 *   指令式记忆（机主说了「记住/记入知识图谱」）带「机主指令」徽标。
 * 选择：[允许]（全部写入，成功后 Toast「已记入知识图谱」——Toast 在 mcp-client
 *   写入成功后弹）/ [拒绝]（全部不写，AI 收到失败回执可问机主想怎么记）。
 * 挂载：PhoneShell 全局层（信息/微信/QQ 三端聊天页都在其下，任意会话可弹）。
 */
import { useEffect, useState } from 'react';
import { Brain, Check, X } from 'lucide-react';
import { answerKgConfirm, type KgConfirmEntry } from '@/lib/ios/kg-confirm';

export function KgConfirmSheet() {
  const [batch, setBatch] = useState<KgConfirmEntry[] | null>(null);

  useEffect(() => {
    const onAsk = (e: Event): void => {
      const detail = (e as CustomEvent<KgConfirmEntry[]>).detail;
      if (Array.isArray(detail) && detail.length > 0) setBatch(detail);
    };
    window.addEventListener('kg-confirm-ask', onAsk);
    return () => window.removeEventListener('kg-confirm-ask', onAsk);
  }, []);

  if (!batch) return null;

  const hasExplicit = batch.some((b) => b.mode === 'explicit');

  const decide = (answer: 'allow' | 'deny'): void => {
    answerKgConfirm(answer);
    setBatch(null);
  };

  return (
    <div
      data-testid="kg-confirm-sheet"
      className="fixed inset-0 z-[120] flex items-end justify-center bg-black/25 backdrop-blur-[6px]"
      role="dialog"
      aria-label={`AI 试图记住 ${batch.length} 条知识，请确认`}
    >
      <div className="mb-[10%] w-[88%] max-w-[420px] rounded-[18px] border border-white/60 bg-white/85 p-4 shadow-[0_18px_48px_rgba(0,0,0,0.22)] backdrop-blur-2xl dark:border-white/12 dark:bg-[#1C1C1E]/85">
        {/* 头部 */}
        <div className="flex items-center gap-2">
          <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[8px] bg-[#8E5BFF]/12 text-[#8E5BFF]" aria-hidden="true">
            <Brain className="h-[15px] w-[15px]" strokeWidth={2.2} />
          </span>
          <p className="flex-1 text-[14.5px] font-semibold text-black/85 dark:text-white/90">
            AI 试图记住{batch.length > 1 ? ` ${batch.length} 条知识` : ''}
          </p>
          {hasExplicit ? (
            <span className="shrink-0 rounded-[5px] bg-[#E8F0FF] px-[5px] py-[1px] text-[9.5px] font-bold text-[#3A6DF0] dark:bg-[#3A6DF0]/20 dark:text-[#9DB9FF]">
              机主指令
            </span>
          ) : null}
        </div>

        {/* 结构化三元组列表（弹窗内容 = 实际写入内容，强一致） */}
        <div className="mt-3 space-y-1.5">
          {batch.map((b, i) => (
            <div
              key={i}
              data-testid={`kg-confirm-entry-${i}`}
              className="flex items-center gap-2 rounded-[10px] bg-black/[0.04] px-2.5 py-2 dark:bg-white/[0.07]"
            >
              <p className="min-w-0 flex-1 text-[13px] leading-[1.5] text-black/80 dark:text-white/85">
                <span className="font-semibold">{b.entity}</span>
                <span className="mx-1 text-[#8E5BFF]">—[{b.relation}]→</span>
                <span className="font-semibold">{b.target}</span>
                {b.fact ? <span className="ml-1 text-[11px] text-black/45 dark:text-white/45">（{b.fact}）</span> : null}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-2.5 text-[11px] leading-[1.5] text-black/45 dark:text-white/45">
          允许后写入知识图谱（可用「记住XX」随时新增、聊天时自动召回）；拒绝则本次不写入。
        </p>

        {/* 操作行：拒绝（中性）/ 允许（主操作） */}
        <div className="mt-3.5 flex gap-2.5">
          <button
            type="button"
            data-testid="kg-confirm-deny"
            onClick={() => decide('deny')}
            className="flex h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-black/[0.06] text-[14.5px] font-semibold text-black/60 transition-colors active:bg-black/12 dark:bg-white/10 dark:text-white/65"
          >
            <X className="h-[15px] w-[15px]" strokeWidth={2.4} />
            拒绝
          </button>
          <button
            type="button"
            data-testid="kg-confirm-allow"
            onClick={() => decide('allow')}
            className="flex h-[42px] flex-[1.6] items-center justify-center gap-1.5 rounded-[12px] bg-[#8E5BFF] text-[14.5px] font-semibold text-white shadow-[0_4px_14px_rgba(142,91,255,0.35)] transition-transform active:scale-[0.97]"
          >
            <Check className="h-[15px] w-[15px]" strokeWidth={2.6} />
            {batch.length > 1 ? `允许全部（${batch.length} 条）` : '允许'}
          </button>
        </div>
      </div>
    </div>
  );
}
