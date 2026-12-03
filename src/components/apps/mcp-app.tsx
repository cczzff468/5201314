'use client';

/**
 * ============================================================================
 * MCP App（独立应用 · 液体玻璃 liquid-glass 风格 · v4.0）
 * ============================================================================
 *
 * 机主令「MCP 精简行动」改版：
 * - 清单只留真实可连接的服务（天气 Open-Meteo / 哔哩哔哩公开接口 / 麦当劳点餐卡片链路）；
 * - 顶部删除「模型上下文协议·X/X 开启」副标题、状态汇总胶囊行（正常/待配Key/授权/演示/
 *   外卖接管）与「全部」总开关；
 * - 底部固定两个 tab：已启用 / 未启用（毛玻璃胶囊分段控制器，滑动指示条动画）；
 * - 删除「通道可用性检测」功能与全部营销标签（真实数据/官方免费直连/开箱即用/演示数据）；
 * - 点工具行（非开关区）弹居中玻璃弹窗：大图标 / 提供方 / 说明 / Key 配置（如有）/
 *   底部「完成」胶囊；
 * - 样式铁律：主色紫→粉渐变（不用 indigo/blue），胶囊 rounded-full / rounded-2xl +
 *   backdrop-blur，触控目标 ≥44px，暗色模式全套 dark: 变体，语义 HTML + aria-label。
 */

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { BackToHome } from '@/components/ios/BackToHome';
import { type McpAppDef, type McpTransport } from '@/lib/ios/mcp-registry';
import { allMcpStates, setMcpEnabled } from '@/lib/ios/mcp-state';

// ---------------- 视觉常量（液体玻璃） ----------------

/** 页面底色：浅色系液体玻璃渐变 */
const PAGE_BG =
  'bg-gradient-to-b from-[#EEF2FF]/90 via-white/75 to-[#FDF2F8]/90 dark:from-[#101019]/90 dark:via-[#14141F]/85 dark:to-[#1C1320]/90';

/** 毛玻璃底座 */
const GLASS =
  'bg-white/60 backdrop-blur-xl ring-1 ring-white/60 shadow-[inset_0_1px_1px_rgba(255,255,255,0.65),0_10px_30px_rgba(120,90,160,0.10)] dark:bg-white/[0.07] dark:ring-white/[0.10] dark:shadow-[inset_0_1px_1px_rgba(255,255,255,0.05),0_10px_30px_rgba(0,0,0,0.45)]';

/** 主操作按钮：紫→粉渐变胶囊 */
const PRIMARY_BTN =
  'rounded-full bg-gradient-to-r from-[#A855F7] to-[#EC4899] text-white shadow-[0_6px_18px_rgba(168,85,247,0.35)] transition active:scale-95 disabled:opacity-50 dark:shadow-[0_6px_18px_rgba(168,85,247,0.25)]';

/** 通道类型中文标签 */
const TRANSPORT_LABEL: Record<McpTransport, string> = {
  http: 'HTTP 直连',
  card: '卡片链路',
};

type Tab = 'on' | 'off';

// ---------------- 数据工具 ----------------

/** 品牌色加深（图标块渐变下端）：hex → 按比例压暗 RGB */
function shade(hex: string, ratio: number): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = Math.max(0, Math.round(((n >> 16) & 255) * (1 - ratio)));
  const g = Math.max(0, Math.round(((n >> 8) & 255) * (1 - ratio)));
  const b = Math.max(0, Math.round((n & 255) * (1 - ratio)));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** 品牌色图标块（开=品牌渐变 / 关=灰玻璃） */
function iconGradient(app: McpAppDef, on: boolean): string {
  return on
    ? `linear-gradient(145deg, ${app.tone} 0%, ${shade(app.tone, 0.32)} 100%)`
    : 'linear-gradient(145deg, #CFCFD8 0%, #B4B4C0 100%)';
}

// ---------------- iOS 原生开关（44px 触控区） ----------------

function McpSwitch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="relative flex h-11 w-[64px] shrink-0 items-center justify-center"
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none relative block h-[31px] w-[51px] rounded-full transition-colors duration-200 ${
          on ? 'bg-[#34C759]' : 'bg-black/20 dark:bg-white/25'
        }`}
      >
        <span
          className={`absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_4px_rgba(0,0,0,0.2)] transition-transform duration-200 ${
            on ? 'translate-x-[20px]' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}

// ---------------- 主组件 ----------------

export default function McpApp() {
  const [states, setStates] = useState(() => allMcpStates());
  /** 底部 tab：已启用 / 未启用 */
  const [tab, setTab] = useState<Tab>('on');
  /** 详情弹窗打开的工具 id */
  const [detailId, setDetailId] = useState<string | null>(null);

  const onStates = states.filter((st) => st.on);
  const offStates = states.filter((st) => !st.on);
  const list = tab === 'on' ? onStates : offStates;

  const detail = useMemo(() => states.find((st) => st.app.id === detailId) ?? null, [states, detailId]);

  const toggle = (app: McpAppDef, v: boolean): void => {
    setMcpEnabled(app.id, v); // 即点即存 + 真机网关防抖同步（mcp-state 自带）
    setStates((prev) => prev.map((st) => (st.app.id === app.id ? { ...st, on: v } : st)));
  };

  // 弹窗打开时 Esc 可关（可达性）
  useEffect(() => {
    if (!detailId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setDetailId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailId]);

  return (
    <IOSScreen className={`${PAGE_BG} relative! text-zinc-800! dark:text-zinc-100!`}>
      {/* 液体玻璃氛围光斑（装饰，不挡交互） */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-16 z-0 h-64 w-64 rounded-full bg-[#C7D2FE]/40 blur-3xl dark:bg-[#7C5CFF]/10" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 top-44 z-0 h-56 w-56 rounded-full bg-[#FBCFE8]/50 blur-3xl dark:bg-[#EC4899]/10" />

      {/* 顶部玻璃导航栏 */}
      <header className="z-20 shrink-0 border-b border-white/40 bg-white/50 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-white/[0.06]">
        <nav className="flex h-14 items-center gap-1 px-2" aria-label="MCP 顶栏">
          <BackToHome className="static!" />
          <div className="ml-1.5 min-w-0 flex-1">
            <h1 className="text-[20px] font-bold leading-none tracking-tight">MCP</h1>
            <p className="mt-1 truncate text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
              AI 的外部能力 · 开着的才看得见
            </p>
          </div>
        </nav>
      </header>

      {/* 工具列表（滚动区，按 tab 过滤） */}
      <main className="no-scrollbar relative z-10 flex-1 overflow-y-auto px-4 pb-6 pt-4" aria-label={`MCP ${tab === 'on' ? '已启用' : '未启用'}列表`}>
        <AnimatePresence mode="popLayout" initial={false}>
          {list.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`mt-6 flex flex-col items-center gap-2 rounded-2xl p-8 text-center ${GLASS}`}
            >
              <span className="text-[30px]" aria-hidden="true">
                {tab === 'on' ? '🌙' : '✨'}
              </span>
              <p className="text-[13.5px] font-semibold text-zinc-600 dark:text-zinc-300">
                {tab === 'on' ? '还没有启用的 MCP' : '全部 MCP 都已启用'}
              </p>
              <p className="text-[11.5px] leading-relaxed text-zinc-400 dark:text-zinc-500">
                {tab === 'on' ? '切到「未启用」挑选一个打开吧' : '到「已启用」里看看都有什么'}
              </p>
            </motion.div>
          ) : (
            list.map(({ app, on }, idx) => (
              <motion.div
                key={app.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ delay: idx * 0.03, duration: 0.22, ease: 'easeOut' }}
                className={`mb-3 flex min-h-[76px] items-center gap-3 rounded-2xl p-4 transition active:scale-[0.98] ${GLASS}`}
              >
                {/* 行主体：点按弹详情（开关区独立不冒泡） */}
                <button
                  type="button"
                  onClick={() => setDetailId(app.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  aria-label={`${app.name}，${on ? '已启用' : '未启用'}，点按查看详情`}
                >
                  <span
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] text-[21px] shadow-[0_4px_12px_rgba(0,0,0,0.16),inset_0_1px_0_rgba(255,255,255,0.4)]"
                    style={{ background: iconGradient(app, on) }}
                    aria-hidden="true"
                  >
                    {app.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[15.5px] font-semibold ${on ? '' : 'text-zinc-400 dark:text-zinc-500'}`}>
                      {app.name}
                    </span>
                    <span className="mt-0.5 block w-full truncate text-[11.5px] leading-tight text-zinc-500 dark:text-zinc-400">
                      {app.desc}
                    </span>
                  </span>
                  {on ? (
                    <span
                      className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-[#34C759]/15"
                      aria-hidden="true"
                    >
                      <Check className="h-[13px] w-[13px] text-[#34C759]" strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
                <McpSwitch on={on} onChange={(v) => toggle(app, v)} label={`${app.name} MCP 开关`} />
              </motion.div>
            ))
          )}
        </AnimatePresence>

        <p className="px-1 pt-1 text-[10.5px] leading-[1.7] text-zinc-400 dark:text-zinc-500">
          开着的 AI 能用（结合人设记忆主动调用），关着的 AI 完全不知道它存在。开关即点即存、下一轮生效（真机微信/QQ 同步）。
        </p>
      </main>

      {/* 底部固定双 tab（已启用 / 未启用 · 毛玻璃分段胶囊 + 滑动指示条） */}
      <footer className="z-20 shrink-0 px-4 pb-4 pt-1" aria-label="MCP 分页切换">
        <div className={`relative flex rounded-full p-[4px] ${GLASS}`} role="tablist">
          <motion.span
            aria-hidden="true"
            className="absolute top-[4px] bottom-[4px] rounded-full bg-gradient-to-r from-[#A855F7] to-[#EC4899] shadow-[0_4px_14px_rgba(168,85,247,0.4)]"
            initial={false}
            animate={{ left: tab === 'on' ? '4px' : '50%', right: tab === 'on' ? '50%' : '4px' }}
            transition={{ type: 'spring', damping: 26, stiffness: 320 }}
            style={{ width: 'calc(50% - 4px)' }}
          />
          {(
            [
              { key: 'on' as Tab, label: '已启用', count: onStates.length },
              { key: 'off' as Tab, label: '未启用', count: offStates.length },
            ]
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className="relative z-10 flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full text-[13.5px] font-semibold transition-colors duration-200"
            >
              <span className={tab === t.key ? 'text-white' : 'text-zinc-500 dark:text-zinc-400'}>{t.label}</span>
              <span
                className={`min-w-[20px] rounded-full px-1.5 py-[1px] text-[11px] font-bold leading-[16px] ${
                  tab === t.key ? 'bg-white/25 text-white' : 'bg-black/[0.06] text-zinc-500 dark:bg-white/[0.10] dark:text-zinc-400'
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>
      </footer>

      {/* 详情玻璃弹窗（居中 modal · spring 动画） */}
      <AnimatePresence>
        {detail ? (
          <McpSheet
            key={`modal-${detail.app.id}`}
            app={detail.app}
            on={detail.on}
            onClose={() => setDetailId(null)}
            onToggle={(v) => toggle(detail.app, v)}
          />
        ) : null}
      </AnimatePresence>
    </IOSScreen>
  );
}

// ---------------- 详情玻璃弹窗（居中 modal） ----------------

function McpSheet({
  app,
  on,
  onClose,
  onToggle,
}: {
  app: McpAppDef;
  on: boolean;
  onClose: () => void;
  onToggle: (v: boolean) => void;
}) {
  return (
    <>
      {/* 遮罩：点按关闭（背景模糊） */}
      <motion.div
        key="mcp-modal-backdrop"
        className="absolute inset-0 z-40 bg-black/40 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
        aria-hidden="true"
      />
      {/* 居中定位层：自身不接事件（弹窗本体接） */}
      <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center p-4">
        <motion.div
          key="mcp-modal"
          role="dialog"
          aria-modal="true"
          aria-label={`${app.name} 详情`}
          initial={{ opacity: 0, scale: 0.94, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ type: 'spring', damping: 26, stiffness: 320 }}
          className="pointer-events-auto flex max-h-[88%] w-full max-w-[400px] flex-col overflow-hidden rounded-3xl border border-white/60 bg-white/80 p-5 shadow-2xl backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C24]/90"
        >
          {/* 头部：大图标 + 名称 + 开关 + 关闭 */}
          <div className="flex shrink-0 items-center gap-3">
            <span
              className="grid h-14 w-14 shrink-0 place-items-center rounded-[18px] text-[28px] shadow-[0_8px_20px_rgba(0,0,0,0.20),inset_0_1px_0_rgba(255,255,255,0.4)]"
              style={{ background: iconGradient(app, on) }}
              aria-hidden="true"
            >
              {app.icon}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[19px] font-bold leading-tight">{app.name}</h2>
              <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-zinc-500 dark:text-zinc-400">{app.desc}</p>
            </div>
            <McpSwitch on={on} onChange={onToggle} label={`${app.name} MCP 开关`} />
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭详情"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-500 transition active:opacity-50 dark:text-zinc-400"
            >
              <X className="h-5 w-5" strokeWidth={2.2} />
            </button>
          </div>

          {/* 可滚动内容区 */}
          <div className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {/* 元信息：通道 */}
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/55 px-2.5 py-[3px] text-[11px] font-medium text-zinc-600 ring-1 ring-white/50 backdrop-blur-md dark:bg-white/[0.08] dark:text-zinc-300 dark:ring-white/[0.10]">
                {TRANSPORT_LABEL[app.transport]}
              </span>
              <span className="inline-flex items-center rounded-full bg-white/55 px-2.5 py-[3px] text-[11px] font-medium text-zinc-600 ring-1 ring-white/50 backdrop-blur-md dark:bg-white/[0.08] dark:text-zinc-300 dark:ring-white/[0.10]">
                <span className={`h-[7px] w-[7px] rounded-full ${on ? 'bg-[#34C759]' : 'bg-zinc-400'}`} aria-hidden="true" />
                {on ? '已启用' : '未启用'}
              </span>
            </div>
            <p className="mt-2 text-[11.5px] text-zinc-500 dark:text-zinc-400">提供方：{app.provider}</p>

            {/* 说明 */}
            <p className="mt-3 text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">{app.longDesc}</p>
            <div className="h-1" aria-hidden="true" />
          </div>

          {/* 底部「完成」胶囊按钮 */}
          <div className="shrink-0 pt-4">
            <button
              type="button"
              onClick={onClose}
              className={`h-12 w-full text-[15px] font-semibold ${PRIMARY_BTN}`}
              aria-label={`完成并关闭 ${app.name} 详情`}
            >
              完成
            </button>
          </div>
        </motion.div>
      </div>
    </>
  );
}
