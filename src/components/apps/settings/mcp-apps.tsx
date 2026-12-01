'use client';

// MCP 应用中心设置页（v2.7.0 机主令「在主页面添加一个 MCP 应用」）：
// 全部 MCP 一页管理——每项一个开关（关=AI 完全不可用；开=AI 当真工具用），
// 点行展开配置（端点 / API Key / 连接测试 / 说明），外卖组带「站内美团/淘宝互斥」说明。

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  ArrowUpRight,
  Bike,
  BookHeart,
  BookOpen,
  Brain,
  CarTaxiFront,
  Check,
  ChevronDown,
  Coffee,
  Eye,
  EyeOff,
  Flame,
  Globe,
  HardDrive,
  ListChecks,
  Loader2,
  Map,
  MapPin,
  MapPinned,
  Palmtree,
  Plane,
  Puzzle,
  TestTube2,
  TrainFront,
  Trash2,
  Tv,
  UtensilsCrossed,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import {
  DetailShell,
  GroupCard,
  RowIcon,
  SectionLabel,
  TONE_BLUE,
  TONE_GRAY,
  TONE_ORANGE,
  TONE_RED,
} from './shared';
import {
  MCP_APPS,
  MCP_CATEGORIES,
  memGraphClear,
  memGraphStats,
  useMcpApps,
  type McpAppDef,
} from '@/lib/ios/mcp-apps';

/** appId/图标名 → lucide 组件（注册表 icon 字段映射） */
const ICONS: Record<string, LucideIcon> = {
  Brain,
  MapPin,
  Globe,
  Coffee,
  Bike,
  UtensilsCrossed,
  CarTaxiFront,
  BookHeart,
  Tv,
  BookOpen,
  Flame,
  TrainFront,
  Palmtree,
  Plane,
  ListChecks,
  HardDrive,
  Map,
  MapPinned,
  TestTube2,
};

/** 互斥提示卡（外卖组头部）：机主令「打开外卖mcp后AI就不能用网站里的美团和淘宝APP」 */
function DeliveryMutexCard({ active }: { active: boolean }) {
  return (
    <div
      data-testid="mcp-mutex-card"
      className={`mx-4 mt-3 rounded-[20px] p-3.5 text-[12.5px] leading-[1.6] ring-1 backdrop-blur-2xl ${
        active ? 'bg-[#FFF7E8]/80 ring-[#FFB300]/40' : 'bg-white/[0.66] ring-white/40'
      }`}
    >
      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-zinc-800">
        <Zap className="h-[14px] w-[14px]" style={{ color: active ? '#E8890C' : TONE_GRAY }} strokeWidth={2.6} />
        外卖互斥逻辑{active ? ' · 已生效' : ' · 未生效'}
      </div>
      <p className="mt-1 text-zinc-600">
        {active
          ? '外卖类 MCP 已开启：AI 将停用站内「美团」「淘宝」App（点外卖/买咖啡/跑腿/叫车一律走 MCP 工具，打开站内应用会被拒绝）。全部关闭后自动恢复用站内美团和淘宝。'
          : '当前全部关闭：AI 照旧使用网站里面的美团和淘宝 App。开启本组任一 MCP（瑞幸 / 美团跑腿 / 麦当劳 / 滴滴）即切换为 MCP 优先并停用站内美团、淘宝。'}
      </p>
    </div>
  );
}

/** 单项 MCP 行（开关 + 展开配置区） */
function McpAppRow({ app }: { app: McpAppDef }) {
  const states = useMcpApps((s) => s.states);
  const setEnabled = useMcpApps((s) => s.setEnabled);
  const setConfig = useMcpApps((s) => s.setConfig);
  const st = states[app.id] ?? { enabled: false };
  const [open, setOpen] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [endpointDraft, setEndpointDraft] = useState(st.endpoint ?? '');
  const [keyDraft, setKeyDraft] = useState(st.apiKey ?? '');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const Icon = ICONS[app.icon] ?? Puzzle;

  // 展开时同步一次草稿（保存后收起再展开能看到最新值）
  useEffect(() => {
    if (open) {
      setEndpointDraft(st.endpoint ?? '');
      setKeyDraft(st.apiKey ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** 连接测试（transport http：tools/list；local：直接报就绪） */
  const runTest = async (): Promise<void> => {
    if (app.transport === 'local') {
      const s = memGraphStats();
      setTestResult({ ok: true, text: `本地服务就绪 · 图谱现有 ${s.entities} 个实体 / ${s.relations} 条关系 / ${s.facts} 条观察` });
      return;
    }
    const endpoint = (endpointDraft || app.endpoint || '').trim();
    if (!endpoint) {
      setTestResult({ ok: false, text: '请先填服务端点' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/mcp-external', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint, apiKey: keyDraft.trim(), method: 'list' }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = (await res.json()) as { error?: string; text?: string };
      if (data.error) setTestResult({ ok: false, text: data.error });
      else setTestResult({ ok: true, text: data.text ?? '已连接' });
    } catch (e) {
      setTestResult({ ok: false, text: e instanceof Error ? e.message : '网络异常' });
    } finally {
      setTesting(false);
    }
  };

  const saveConfig = (): void => {
    setConfig(app.id, { endpoint: endpointDraft.trim(), apiKey: keyDraft.trim() });
    setOpen(false);
  };

  const inputCls =
    'w-full rounded-[12px] border border-black/10 bg-white px-3 py-2 text-[13.5px] text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-[#007AFF]/60';

  return (
    <div data-testid={`mcp-app-row-${app.id}`}>
      {/* 主行：图标 + 名称/描述 + 开关 */}
      <div
        role="button"
        aria-label={`配置 ${app.name}`}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[58px] cursor-pointer items-center gap-3 px-4 py-2 transition-colors active:bg-black/[0.04]"
      >
        <RowIcon icon={Icon} tone={app.tone} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="block truncate text-[16px]">{app.name}</span>
            {app.category === 'backend' ? (
              <span className="shrink-0 rounded-[4px] bg-black/[0.06] px-[4px] py-[1px] text-[9.5px] font-medium text-black/45">后台</span>
            ) : null}
            {app.cardKind ? (
              <span className="shrink-0 rounded-[4px] px-[4px] py-[1px] text-[9.5px] font-medium" style={{ backgroundColor: `${app.tone}1A`, color: app.tone }}>
                卡片
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-zinc-500">{app.desc}</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={st.enabled}
          aria-label={`启用 ${app.name}`}
          data-testid={`mcp-switch-${app.id}`}
          onClick={(e) => {
            e.stopPropagation();
            setEnabled(app.id, !st.enabled);
          }}
          className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${st.enabled ? 'bg-[#34C759]' : 'bg-black/15'}`}
        >
          <span
            className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
              st.enabled ? 'translate-x-[20px]' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* 展开配置区 */}
      {open ? (
        <div className="border-t border-black/[0.06] bg-black/[0.015] px-4 py-3.5">
          <p className="text-[12.5px] leading-[1.65] text-zinc-600">{app.longDesc}</p>
          {app.note ? (
            <p className="mt-2 rounded-[10px] bg-[#FFF7E8] px-2.5 py-1.5 text-[11.5px] leading-[1.55] text-[#8A5A00]">{app.note}</p>
          ) : null}
          {app.repo ? (
            <p className="mt-2 flex items-center gap-1 text-[11.5px] text-[#007AFF]">
              <ArrowUpRight className="h-[12px] w-[12px]" strokeWidth={2.4} />
              <a href={app.repo} target="_blank" rel="noreferrer" className="underline">
                {app.repo.replace('https://', '')}
              </a>
            </p>
          ) : null}

          {/* AI 可用工具清单（本地实现/后台不列） */}
          {app.tools.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {app.tools.map((t) => (
                <span key={t.name} className="rounded-[7px] bg-black/[0.05] px-2 py-[3px] text-[10.5px] font-medium text-black/55">
                  {t.name}
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2.5 text-[11.5px] text-zinc-500">（不向 AI 暴露工具——后台服务，仅管理与连通性测试）</p>
          )}

          {app.transport === 'http' ? (
            <div className="mt-3 space-y-2.5">
              <label className="block">
                <span className="mb-1 block text-[11.5px] font-medium text-zinc-500">服务端点</span>
                <input
                  value={endpointDraft}
                  onChange={(e) => setEndpointDraft(e.target.value)}
                  placeholder={app.endpointHint || 'https://…（MCP 服务地址）'}
                  className={inputCls}
                  spellCheck={false}
                />
                {app.endpoint ? <span className="mt-1 block text-[10.5px] text-zinc-400">默认端点：{app.endpoint}（留空即用默认）</span> : null}
              </label>
              {app.keyLabel ? (
                <label className="block">
                  <span className="mb-1 block text-[11.5px] font-medium text-zinc-500">{app.keyLabel}</span>
                  <span className="relative block">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      placeholder="粘贴 Key（AES-GCM 加密存储在本机）"
                      className={`${inputCls} pr-10`}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      aria-label={showKey ? '隐藏 Key' : '显示 Key'}
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400"
                    >
                      {showKey ? <EyeOff className="h-[15px] w-[15px]" strokeWidth={2} /> : <Eye className="h-[15px] w-[15px]" strokeWidth={2} />}
                    </button>
                  </span>
                  {app.keyHint ? <span className="mt-1 block text-[10.5px] text-zinc-400">{app.keyHint}</span> : null}
                </label>
              ) : null}
            </div>
          ) : (
            <div className="mt-3 flex items-center justify-between rounded-[12px] bg-black/[0.04] px-3 py-2">
              <span className="text-[11.5px] text-zinc-500">
                本地内置服务 · 无需端点/Key · {(() => {
                  const s = memGraphStats();
                  return `图谱 ${s.entities} 实体 / ${s.relations} 关系`;
                })()}
              </span>
              {app.id === 'memory' ? (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('清空知识图谱全部实体与关系？此操作不可恢复。')) {
                      memGraphClear();
                      setTestResult({ ok: true, text: '知识图谱已清空' });
                    }
                  }}
                  className="flex items-center gap-1 rounded-[9px] px-2 py-1 text-[11px] font-medium text-[#FF3B30] active:bg-black/[0.05]"
                >
                  <Trash2 className="h-[12px] w-[12px]" strokeWidth={2.2} />
                  清空
                </button>
              ) : null}
            </div>
          )}

          {testResult ? (
            <p
              data-testid={`mcp-test-result-${app.id}`}
              className={`mt-2.5 rounded-[10px] px-2.5 py-1.5 text-[11.5px] leading-[1.5] ${
                testResult.ok ? 'bg-[#E8F8EE] text-[#1E7A3C]' : 'bg-[#FDEBEC] text-[#C0392B]'
              }`}
            >
              {testResult.ok ? '✓ ' : '✕ '}
              {testResult.text}
            </p>
          ) : null}

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void runTest()}
              disabled={testing}
              className="flex items-center gap-1.5 rounded-[12px] bg-[#007AFF] px-3.5 py-2 text-[12.5px] font-semibold text-white transition active:scale-[0.97] disabled:opacity-50"
            >
              {testing ? <Loader2 className="h-[13px] w-[13px] animate-spin" strokeWidth={2.4} /> : <Check className="h-[13px] w-[13px]" strokeWidth={2.6} />}
              {testing ? '测试中…' : '测试连接'}
            </button>
            {app.transport === 'http' ? (
              <button
                type="button"
                onClick={saveConfig}
                className="rounded-[12px] bg-black/[0.07] px-3.5 py-2 text-[12.5px] font-semibold text-zinc-700 transition active:scale-[0.97]"
              >
                保存配置
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** MCP 应用中心主页面（设置 › MCP 应用） */
export function McpAppsPage({ onBack }: { onBack: () => void }) {
  const states = useMcpApps((s) => s.states);
  const loaded = useMcpApps((s) => s.loaded);
  const load = useMcpApps((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  const enabledCount = useMemo(() => MCP_APPS.filter((a) => states[a.id]?.enabled).length, [states]);
  const deliveryActive = useMemo(
    () => ['luckin', 'paotui', 'mcd', 'didi'].some((id) => states[id]?.enabled),
    [states],
  );

  return (
    <DetailShell title="MCP 应用" onBack={onBack}>
      <div className="flex-1 overflow-y-auto pb-8">
        {/* 头部概览 */}
        <div className="px-8 pt-2 pb-1">
          <div className="flex items-center gap-2 text-[13px] text-zinc-500">
            <span
              className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px]"
              style={{ backgroundColor: `${TONE_BLUE}1F` }}
            >
              <Puzzle className="h-[11px] w-[11px]" style={{ color: TONE_BLUE }} strokeWidth={2.6} />
            </span>
            AI 的外部真实服务
            <span className="ml-auto text-[12px] tabular-nums text-zinc-400">
              {loaded ? `${enabledCount}/${MCP_APPS.length} 已开启` : '加载中…'}
            </span>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-[1.55] text-zinc-400">
            关闭 = AI 完全不可用；打开 = AI 当真工具用。外卖/地图/小红书/B站等调用成功会自动发 App 跳转卡片。
          </p>
        </div>

        {/* 外卖互斥提示（机主令：打开外卖MCP→AI不能用站内美团/淘宝；关闭→恢复站内） */}
        <DeliveryMutexCard active={deliveryActive} />

        {MCP_CATEGORIES.map((cat) => {
          const apps = MCP_APPS.filter((a) => a.category === cat.id);
          if (apps.length === 0) return null;
          const catTone = cat.id === 'p0' ? '#FF3B30' : cat.id === 'delivery' ? TONE_ORANGE : cat.id === 'content' ? '#FF2D55' : cat.id === 'travel' ? '#00A86B' : cat.id === 'backend' ? TONE_GRAY : TONE_BLUE;
          const catIcon = cat.id === 'p0' ? Zap : cat.id === 'delivery' ? Bike : cat.id === 'content' ? BookHeart : cat.id === 'travel' ? Palmtree : cat.id === 'backend' ? TestTube2 : ListChecks;
          return (
            <section key={cat.id} className={cat.id === 'p0' ? 'mt-4' : 'mt-6'}>
              <div className="px-8">
                <SectionLabel icon={catIcon} tone={catTone}>
                  {cat.label}
                </SectionLabel>
                <p className="mb-2 px-0 text-[11px] text-zinc-400">{cat.desc}</p>
              </div>
              <div className="mx-4">
                <GroupCard>
                  {apps.map((app) => (
                    <McpAppRow key={app.id} app={app} />
                  ))}
                </GroupCard>
              </div>
            </section>
          );
        })}

        {/* 底部说明 */}
        <div className="mx-4 mt-6 rounded-[20px] bg-white/[0.66] p-4 text-[11.5px] leading-[1.7] text-zinc-500 ring-1 ring-white/40 backdrop-blur-2xl">
          <p className="mb-1 font-semibold text-zinc-600">说明</p>
          <p>· 带「卡片」徽标的服务：AI 调用成功后自动发送 App 跳转卡片，点卡片直达 App（深链优先、网页兜底）。</p>
          <p>· API Key 均以 AES-GCM 密文存储在本机 IndexedDB，只经自家 /api/mcp-external 代理转发。</p>
          <p>· 标「后台」的服务（如 Playwright）不进 AI 工具清单，仅供连通性管理与自动化测试。</p>
          <p>· 知识图谱 Memory 为内置本地实现（实体-关系-观察模型），与星空记忆库互补，数据不出本机。</p>
        </div>
      </div>
    </DetailShell>
  );
}
