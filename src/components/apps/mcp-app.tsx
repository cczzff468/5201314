'use client';

/**
 * ============================================================================
 * MCP App（独立应用 · v4.1 灰白韩系改版）
 * ============================================================================
 *
 * 机主令 v4.1「mcpAPP 界面美化一下，整体风格变成灰白色韩系」：
 * - 整体：灰白韩系极简——浅灰底（#F2F2F4）+ 纯白卡片 + 发丝分割线 + 大留白 +
 *   无彩色光斑/无渐变按钮/无投影堆叠；深色模式成对（#0E0E11 底 + #18181B 卡）；
 * - 删除列表行的绿色对号徽标（启用状态由开关本身表达）；
 * - 图标全部换成 Lucide 线性图标（McpGlyph，不再用 emoji）：启用 = 品牌色浅底
 *   同色描线；未启用 = 灰底灰线；
 * - 删除两段提示文案（顶栏副标题「AI 的外部能力·开着的才看得见」与底部
 *   「开着的 AI 能用…」长说明）；
 * - 底部双 tab 保留（已启用 / 未启用）：白底发丝边胶囊分段控制器，滑动指示条
 *   深墨色（韩系黑白对比），计数徽标同口径；
 * - 详情弹窗保留：居中卡片（白底/发丝边/大圆角），通道与状态改中性灰 chip
 *   （状态不再用绿点），底部「完成」= 墨黑胶囊按钮；
 * - 触控目标 ≥44px、语义 HTML + aria-label、Esc 关弹窗等交互口径全部沿用。
 */

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Eye, EyeOff, ExternalLink, Inbox, KeyRound, Loader2, PlugZap, X } from 'lucide-react';
import { toast } from 'sonner';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { BackToHome } from '@/components/ios/BackToHome';
import { McpGlyph } from '@/components/apps/mcp-icon';
import { type McpAppDef, type McpTransport } from '@/lib/ios/mcp-registry';
import { allMcpStates, setMcpEnabled } from '@/lib/ios/mcp-state';

// ---------------- 视觉常量（灰白韩系） ----------------

/** 页面底色：浅灰微渐变（韩系灰白基调，深色成对） */
const PAGE_BG = 'bg-gradient-to-b from-[#F4F4F6] to-[#EFEFF2] dark:from-[#0F0F12] dark:to-[#121216]';

/** 卡片：纯白 + 发丝边 + 近零投影（深色成对） */
const CARD =
  'rounded-[18px] border border-black/[0.05] bg-white dark:border-white/[0.07] dark:bg-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-none';

/** 主操作按钮：墨黑胶囊（韩系黑白对比） */
const PRIMARY_BTN =
  'rounded-full bg-[#17171A] text-white transition active:scale-[0.97] disabled:opacity-50 dark:bg-[#EDEDF0] dark:text-[#17171A]';

/** 通道类型中文标签 */
const TRANSPORT_LABEL: Record<McpTransport, string> = {
  http: 'HTTP 直连',
  card: '卡片链路',
  mcp: '官方 MCP 数据',
};

type Tab = 'on' | 'off';

// ---------------- 图标块（启用 = 品牌色浅底同色线；未启用 = 灰） ----------------

/** 图标块内联样式：v4.1 韩系——启用时品牌色 12% 浅底 + 品牌色描线；未启用灰底灰线 */
function iconBlockStyle(app: McpAppDef, on: boolean): { background: string; color?: string } {
  if (!on) return { background: 'rgba(0,0,0,0.045)' };
  return { background: `${app.tone}1F`, color: app.tone };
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
          on ? 'bg-[#17171A] dark:bg-[#EDEDF0]' : 'bg-black/[0.10] dark:bg-white/[0.16]'
        }`}
      >
        <span
          className={`absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.18)] transition-transform duration-200 ${
            on ? 'translate-x-[20px] bg-white dark:bg-[#17171A]' : 'translate-x-0 bg-white dark:bg-[#2E2E33]'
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
      {/* 顶栏（v4.1 韩系：纯白发丝分割，删副标题提示文案） */}
      <header className="z-20 shrink-0 border-b border-black/[0.05] bg-white/85 pt-[54px] backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#141417]/85">
        <nav className="flex h-14 items-center gap-1 px-2" aria-label="MCP 顶栏">
          <BackToHome className="static!" />
          <div className="ml-1.5 min-w-0 flex-1">
            <h1 className="text-[20px] font-bold leading-none tracking-tight">MCP</h1>
          </div>
        </nav>
      </header>

      {/* 工具列表（滚动区，按 tab 过滤） */}
      <main className="no-scrollbar relative z-10 flex-1 overflow-y-auto px-4 pb-6 pt-5" aria-label={`MCP ${tab === 'on' ? '已启用' : '未启用'}列表`}>
        <AnimatePresence mode="popLayout" initial={false}>
          {list.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`mt-8 flex flex-col items-center gap-3 rounded-[18px] px-8 py-12 text-center ${CARD}`}
            >
              <span className="grid h-12 w-12 place-items-center rounded-full bg-black/[0.04] dark:bg-white/[0.06]" aria-hidden="true">
                <Inbox className="h-5 w-5 text-black/30 dark:text-white/35" strokeWidth={1.8} />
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
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ delay: idx * 0.03, duration: 0.22, ease: 'easeOut' }}
                className={`mb-2.5 flex min-h-[76px] items-center gap-3 p-4 transition active:scale-[0.985] ${CARD}`}
              >
                {/* 行主体：点按弹详情（开关区独立不冒泡）——v4.1 删绿色对号徽标
                    （启用状态由开关本身表达，不再叠加冗余标记） */}
                <button
                  type="button"
                  onClick={() => setDetailId(app.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  aria-label={`${app.name}，${on ? '已启用' : '未启用'}，点按查看详情`}
                >
                  <span
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px]"
                    style={iconBlockStyle(app, on)}
                    aria-hidden="true"
                  >
                    <McpGlyph mcpId={app.id} className={`h-[21px] w-[21px] ${on ? '' : 'text-black/35 dark:text-white/35'}`} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[15.5px] font-semibold ${on ? '' : 'text-zinc-400 dark:text-zinc-500'}`}>
                      {app.name}
                    </span>
                    <span className="mt-0.5 block w-full truncate text-[11.5px] leading-tight text-zinc-500 dark:text-zinc-400">
                      {app.desc}
                    </span>
                  </span>
                </button>
                <McpSwitch on={on} onChange={(v) => toggle(app, v)} label={`${app.name} MCP 开关`} />
              </motion.div>
            ))
          )}
        </AnimatePresence>
      </main>

      {/* 底部固定双 tab（已启用 / 未启用 · 白底发丝分段 + 墨黑滑动指示条） */}
      <footer className="z-20 shrink-0 px-4 pb-4 pt-1" aria-label="MCP 分页切换">
        <div className={`relative flex rounded-full p-[4px] ${CARD}`} role="tablist">
          <motion.span
            aria-hidden="true"
            className="absolute top-[4px] bottom-[4px] rounded-full bg-[#17171A] dark:bg-[#EDEDF0] shadow-[0_2px_8px_rgba(0,0,0,0.18)]"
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
              <span className={tab === t.key ? 'text-white dark:text-[#17171A]' : 'text-zinc-500 dark:text-zinc-400'}>{t.label}</span>
              <span
                className={`min-w-[20px] rounded-full px-1.5 py-[1px] text-[11px] font-bold leading-[16px] ${
                  tab === t.key
                    ? 'bg-white/25 text-white dark:bg-[#17171A]/15 dark:text-[#17171A]'
                    : 'bg-black/[0.05] text-zinc-500 dark:bg-white/[0.08] dark:text-zinc-400'
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>
      </footer>

      {/* 详情弹窗（居中 modal · 韩系白卡） */}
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

// ---------------- 详情弹窗（居中 modal） ----------------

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
      {/* 遮罩：点按关闭（背景轻磨砂） */}
      <motion.div
        key="mcp-modal-backdrop"
        className="absolute inset-0 z-40 bg-black/35 backdrop-blur-[2px]"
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
          className="pointer-events-auto flex max-h-[88%] w-full max-w-[400px] flex-col overflow-hidden rounded-[24px] border border-black/[0.06] bg-white p-5 shadow-[0_24px_60px_rgba(0,0,0,0.16)] dark:border-white/[0.08] dark:bg-[#18181B] dark:shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
        >
          {/* 头部：图标 + 名称 + 开关 + 关闭 */}
          <div className="flex shrink-0 items-center gap-3">
            <span
              className="grid h-14 w-14 shrink-0 place-items-center rounded-[16px]"
              style={iconBlockStyle(app, on)}
              aria-hidden="true"
            >
              <McpGlyph mcpId={app.id} className={`h-[26px] w-[26px] ${on ? '' : 'text-black/35 dark:text-white/35'}`} />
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
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 transition active:opacity-50 dark:text-zinc-500"
            >
              <X className="h-5 w-5" strokeWidth={2.2} />
            </button>
          </div>

          {/* 可滚动内容区 */}
          <div className="no-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {/* 元信息：中性灰 chip（v4.1 删绿色状态点——状态文字本身已表达） */}
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center rounded-full bg-black/[0.04] px-2.5 py-[3px] text-[11px] font-medium text-zinc-600 dark:bg-white/[0.07] dark:text-zinc-300">
                {TRANSPORT_LABEL[app.transport]}
              </span>
              <span className="inline-flex items-center rounded-full bg-black/[0.04] px-2.5 py-[3px] text-[11px] font-medium text-zinc-600 dark:bg-white/[0.07] dark:text-zinc-300">
                {on ? '已启用' : '未启用'}
              </span>
            </div>
            <p className="mt-2.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">提供方：{app.provider}</p>

            {/* 说明 */}
            <p className="mt-3 text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">{app.longDesc}</p>

            {/* v4.2 接入配置区（Token/端点/Cookie 可填可存可测——仅 keyConfig.kind='key' 渲染） */}
            {app.keyConfig?.kind === 'key' && app.keyConfig.fields && app.keyConfig.fields.length > 0 ? (
              <McpKeyConfigSection app={app} />
            ) : null}
            <div className="h-1" aria-hidden="true" />
          </div>

          {/* 底部「完成」胶囊按钮（墨黑，韩系黑白对比） */}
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

// ---------------- v4.2 接入配置区（Token / 端点 / Cookie） ----------------

/** 服务端脱敏状态（getKeyStatus 下发；原文永不回客户端） */
interface McpKeyStatus {
  configured?: boolean;
  tail?: string;
  endpoint?: string;
  cookieSet?: boolean;
  hint?: string;
}

interface McpTestResult {
  ok: boolean;
  text: string;
  tools?: Array<{ name: string; description: string }>;
}

/** 输入框占位文案（已配置时提示留空保持不变——脱敏回显不回原文） */
function fieldPlaceholder(label: string, configured: boolean, status: McpKeyStatus): string {
  if (!configured) return '';
  if (status.tail) return `已配置（尾号 ${status.tail}），留空保持不变`;
  if (status.cookieSet != null && label.includes('Cookie')) return '已配置，留空保持不变';
  return '已配置，留空保持不变';
}

function McpKeyConfigSection({ app }: { app: McpAppDef }) {
  const fields = app.keyConfig?.fields || [];
  const [status, setStatus] = useState<McpKeyStatus | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [show, setShow] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<McpTestResult | null>(null);

  const proxyPost = async (body: Record<string, unknown>, timeoutMs = 45_000): Promise<unknown> => {
    const res = await fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.json().catch(() => null);
  };

  // 打开即拉脱敏状态（快速；失败静默——表单仍可填）
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = (await proxyPost({ action: 'getKeyStatus', mcpId: app.id }, 6000)) as
          | { ok?: boolean; status?: McpKeyStatus }
          | null;
        if (alive && data?.ok && data.status) setStatus(data.status);
      } catch {
        /* 静默 */
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id]);

  const configured = !!status?.configured;

  const onSave = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      const data = (await proxyPost({ action: 'saveKeys', mcpId: app.id, values })) as { ok?: boolean; text?: string } | null;
      if (data?.ok) {
        setJustSaved(true);
        window.setTimeout(() => setJustSaved(false), 2400);
        setValues({}); // 清空输入（脱敏状态重新拉）
        setTestResult(null);
        toast(`${app.name}接入配置已保存`, { duration: 2200 });
        const st = (await proxyPost({ action: 'getKeyStatus', mcpId: app.id }, 6000)) as { ok?: boolean; status?: McpKeyStatus } | null;
        if (st?.ok && st.status) setStatus(st.status);
      } else {
        toast(data?.text || '保存失败，请检查填写内容', { duration: 3000 });
      }
    } catch {
      toast('保存失败（网络异常）', { duration: 2600 });
    } finally {
      setSaving(false);
    }
  };

  const onClear = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      const data = (await proxyPost({ action: 'saveKeys', mcpId: app.id, clear: true }, 8000)) as { ok?: boolean; text?: string } | null;
      if (data?.ok) {
        setStatus({ configured: false });
        setValues({});
        setTestResult(null);
        toast('已清除接入配置', { duration: 2200 });
      } else {
        toast(data?.text || '清除失败', { duration: 2600 });
      }
    } catch {
      toast('清除失败（网络异常）', { duration: 2600 });
    } finally {
      setSaving(false);
    }
  };

  const onTest = async (): Promise<void> => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const data = (await proxyPost({ action: 'testMcp', mcpId: app.id })) as McpTestResult | null;
      setTestResult(data || { ok: false, text: '无响应（服务异常）' });
    } catch (e) {
      setTestResult({ ok: false, text: `测试异常：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setTesting(false);
    }
  };

  const applyField = fields.find((f) => f.applyUrl);

  return (
    <section
      className="mt-4 rounded-[16px] border border-black/[0.06] bg-[#FAFAFB] p-4 dark:border-white/[0.08] dark:bg-[#1E1E22]"
      aria-label={`${app.name} 接入配置`}
    >
      {/* 标题行：图标 + 接入配置 + 状态 chip */}
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.9} aria-hidden="true" />
        <h3 className="text-[13.5px] font-bold text-zinc-700 dark:text-zinc-200">接入配置</h3>
        <span
          className={`ml-auto inline-flex items-center rounded-full px-2.5 py-[3px] text-[11px] font-medium ${
            configured
              ? 'bg-black/[0.05] text-zinc-600 dark:bg-white/[0.09] dark:text-zinc-300'
              : 'bg-black/[0.04] text-zinc-400 dark:bg-white/[0.06] dark:text-zinc-500'
          }`}
        >
          {status == null ? '读取中…' : configured ? '已配置' : '未配置'}
        </span>
      </div>

      {/* 字段输入 */}
      <div className="mt-3 space-y-3">
        {fields.map((f) => {
          const isPwd = (f.input || 'password') === 'password';
          const shown = !!show[f.field];
          return (
            <div key={f.field}>
              <label htmlFor={`mcp-${app.id}-${f.field}`} className="block text-[11.5px] font-semibold text-zinc-500 dark:text-zinc-400">
                {f.label}
              </label>
              <div className="relative mt-1.5">
                <input
                  id={`mcp-${app.id}-${f.field}`}
                  type={isPwd && !shown ? 'password' : 'text'}
                  inputMode={f.input === 'text' ? 'url' : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  value={values[f.field] || ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.field]: e.target.value }))}
                  placeholder={fieldPlaceholder(f.label, configured, status || {})}
                  className={`h-11 w-full rounded-[12px] border border-black/[0.08] bg-white px-3.5 pr-11 text-[13px] text-zinc-800 outline-none transition placeholder:text-zinc-300 focus:border-zinc-400 dark:border-white/[0.10] dark:bg-[#141417] dark:text-zinc-100 dark:placeholder:text-zinc-600 dark:focus:border-zinc-500 ${
                    isPwd ? 'font-mono tracking-tight' : ''
                  }`}
                />
                {isPwd ? (
                  <button
                    type="button"
                    onClick={() => setShow((s) => ({ ...s, [f.field]: !s[f.field] }))}
                    aria-label={shown ? '隐藏内容' : '显示内容'}
                    className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 transition active:opacity-50"
                  >
                    {shown ? <EyeOff className="h-4 w-4" strokeWidth={1.9} /> : <Eye className="h-4 w-4" strokeWidth={1.9} />}
                  </button>
                ) : null}
              </div>
              {f.hint ? <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400 dark:text-zinc-500">{f.hint}</p> : null}
            </div>
          );
        })}
      </div>

      {/* 申请入口（mcd：open.mcd.cn 免费申请） */}
      {applyField?.applyUrl ? (
        <a
          href={applyField.applyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 text-[12px] font-semibold text-zinc-600 transition active:scale-[0.97] dark:border-white/[0.10] dark:bg-[#141417] dark:text-zinc-300"
        >
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
          {applyField.applyText || '去申请'}
        </a>
      ) : null}

      {/* 操作行：保存 / 测试连接 / 清除 */}
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void onSave()}
          className={`flex h-11 flex-1 items-center justify-center gap-2 text-[13.5px] font-semibold ${PRIMARY_BTN} ${saving ? 'opacity-60' : ''}`}
          aria-label={`保存${app.name}接入配置`}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} /> : null}
          {justSaved && !saving ? '已保存' : '保存'}
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void onTest()}
          className="flex h-11 items-center justify-center gap-2 rounded-full border border-black/[0.10] bg-white px-4 text-[13.5px] font-semibold text-zinc-700 transition active:scale-[0.97] disabled:opacity-50 dark:border-white/[0.12] dark:bg-[#141417] dark:text-zinc-200"
          aria-label={`测试${app.name}连接`}
        >
          {testing ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} /> : <PlugZap className="h-4 w-4" strokeWidth={1.9} />}
          {testing ? '测试中…' : '测试连接'}
        </button>
      </div>
      {configured ? (
        <button
          type="button"
          disabled={saving}
          onClick={() => void onClear()}
          className="mt-2 h-9 w-full text-[12px] font-medium text-zinc-400 transition active:opacity-60 dark:text-zinc-500"
          aria-label={`清除${app.name}接入配置`}
        >
          清除已存配置
        </button>
      ) : null}

      {/* 连接测试结果（成功：真实工具清单；失败：如实原因） */}
      <AnimatePresence initial={false}>
        {testResult ? (
          <motion.div
            key="mcp-test-result"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="mt-3 rounded-[12px] border border-black/[0.06] bg-white p-3 dark:border-white/[0.08] dark:bg-[#141417]"
          >
            <p className={`text-[12.5px] font-semibold ${testResult.ok ? 'text-zinc-700 dark:text-zinc-200' : 'text-[#C25050] dark:text-[#E08080]'}`}>
              {testResult.ok ? '连接成功' : '连接失败'}
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">{testResult.text}</p>
            {testResult.tools && testResult.tools.length > 0 ? (
              <ul className="no-scrollbar mt-2 max-h-40 overflow-y-auto overscroll-contain" aria-label="官方工具清单">
                {testResult.tools.map((t) => (
                  <li key={t.name} className="border-b border-black/[0.04] py-1.5 last:border-0 dark:border-white/[0.05]">
                    <p className="font-mono text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">{t.name}</p>
                    {t.description ? <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-zinc-400 dark:text-zinc-500">{t.description}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
