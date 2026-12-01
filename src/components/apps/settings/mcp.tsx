'use client';

/**
 * ============================================================================
 * MCP 应用管理页（v2.7 · 机主令「MCP 完善行动」）
 * ============================================================================
 *
 * 设置 › AI 感知与操控 › MCP 应用：
 *   - 每个接入的 MCP 服务一个开关（机主令「关闭以后 AI 就不能用了，打开以后 AI
 *     使用 mcp」）：关 → 工具不注册+教学不注入（AI 完全不知道它存在）；开 →
 *     工具注册+主动使用教学（AI 可用且会按人设记忆主动用）。
 *   - 外卖到家类 MCP 任一开启 → 页面顶部提示互斥已生效（内置美团/淘宝的 AI 下单
 *     通道被接管关闭；全部关闭自动恢复——无需重启，下一轮发送现场读取）。
 *   - 「检测可用性」→ GET /api/mcp-proxy?probe=1 真实探测各服务端通道（AIHOT 真连/
 *     搜索源/高德 Key/Playwright 安装态），如实显示探测结果。
 *   - 开关即点即存（localStorage mcp-apps-v1，perception.ts 同款范式），下一轮生效。
 */

import { useState } from 'react';
import { Activity, ShieldAlert, Wifi } from 'lucide-react';
import { DetailShell, GroupCard, GrayCard } from './shared';
import {
  MCP_CATEGORY_LABELS,
  MCP_CATEGORY_ORDER,
  type McpAppDef,
  type McpCategory,
} from '@/lib/ios/mcp-registry';
import { allMcpStates, setMcpEnabled, enabledDeliveryMcps } from '@/lib/ios/mcp-state';

/** iOS 原生 51×31 大开关（root-page 飞行模式/提示词查看器同款） */
function McpSwitch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${on ? 'bg-[#34C759]' : 'bg-black/15'}`}
    >
      <span
        className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_4px_rgba(0,0,0,0.2)] transition-transform duration-200 ${on ? 'translate-x-[20px]' : 'translate-x-0'}`}
      />
    </button>
  );
}

interface ProbeState {
  checking: boolean;
  /** 通道名 → 状态文案 */
  channels?: Record<string, string>;
  error?: string;
}

export function McpAppsPage({ onBack }: { onBack: () => void }) {
  // 页面仅在用户交互后挂载 = 纯客户端渲染，惰性读一次快照；点开关局部更新
  const [states, setStates] = useState(() => allMcpStates());
  const [probe, setProbe] = useState<ProbeState>({ checking: false });
  const [expanded, setExpanded] = useState<string | null>(null);

  const onCount = states.filter((s) => s.on).length;
  const deliveryOn = enabledDeliveryMcps();

  const toggle = (app: McpAppDef, v: boolean) => {
    setMcpEnabled(app.id, v);
    setStates((prev) => prev.map((s) => (s.app.id === app.id ? { ...s, on: v } : s)));
  };

  const runProbe = async () => {
    setProbe({ checking: true });
    try {
      const res = await fetch('/api/mcp-proxy?probe=1', { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; channels?: Record<string, string> };
      setProbe({ checking: false, channels: data.channels || {} });
    } catch (e) {
      setProbe({ checking: false, error: e instanceof Error ? e.message : '探测失败' });
    }
  };

  const probeLabel: Record<string, string> = {
    aihot: 'AIHOT 热点',
    search: '联网搜索',
    amap: '高德地图',
    playwright: 'Playwright',
  };

  return (
    <DetailShell title="MCP 应用" onBack={onBack}>
      {/* 顶部说明卡 */}
      <div className="px-1 pt-2">
        <GrayCard>
          <div className="flex items-start gap-2.5">
            <Activity className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[#007AFF]" strokeWidth={2} />
            <div className="min-w-0">
              <p className="text-[14.5px] font-semibold">
                MCP 扩展服务 · {onCount}/{states.length} 个已开启
              </p>
              <p className="mt-1 text-[12.5px] leading-[1.6] text-zinc-500">
                开着的 MCP，AI 能用（会结合人设和记忆主动用）；关着的，AI 完全不知道它存在。开关即点即存，下一轮对话立即生效，无需重启。
              </p>
              {/* 外卖互斥状态行 */}
              {deliveryOn.length > 0 ? (
                <div className="mt-2.5 flex items-start gap-1.5 rounded-[10px] bg-[#FFF4E5] px-2.5 py-2">
                  <ShieldAlert className="mt-0.5 h-[14px] w-[14px] shrink-0 text-[#FF9500]" strokeWidth={2.2} />
                  <p className="text-[11.5px] leading-[1.55] text-[#9A5B00]">
                    外卖互斥已生效：{deliveryOn.map((d) => d.name).join('、')} 开启中——AI 不再使用网站内置美团/淘宝下单，改用这些 MCP 发下单卡片。全部关闭后自动恢复内置体验。
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </GrayCard>
      </div>

      {/* 可用性检测卡 */}
      <div className="mt-3 px-1">
        <GrayCard>
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Wifi className="h-[18px] w-[18px] shrink-0 text-[#32ADE6]" strokeWidth={2} />
              <div className="min-w-0">
                <p className="text-[14.5px] font-semibold">通道可用性检测</p>
                <p className="mt-0.5 text-[11.5px] text-zinc-500">
                  {probe.channels
                    ? Object.entries(probe.channels)
                        .map(([k, v]) => `${probeLabel[k] || k}：${v}`)
                        .join(' · ')
                    : probe.error
                      ? `探测失败：${probe.error}`
                      : '真实探测服务端各通道的连通状态（AIHOT 直连 / 搜索源 / 高德 Key / Playwright）'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={probe.checking}
              onClick={() => void runProbe()}
              className="shrink-0 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition-opacity active:opacity-70 disabled:opacity-50"
            >
              {probe.checking ? '检测中…' : '检测'}
            </button>
          </div>
        </GrayCard>
      </div>

      {/* MCP 分类分组列表 */}
      {MCP_CATEGORY_ORDER.map((cat: McpCategory) => {
        const items = states.filter((s) => s.app.category === cat);
        if (items.length === 0) return null;
        return (
          <div key={cat} className="mt-4">
            <div className="mb-2 px-3 text-[13px] text-zinc-500">
              {MCP_CATEGORY_LABELS[cat]}
              <span className="ml-1.5 text-[11px] text-zinc-400">
                {items.filter((i) => i.on).length}/{items.length} 开
              </span>
            </div>
            <GroupCard>
              {items.map(({ app, on }) => (
                <div key={app.id}>
                  <div className="flex w-full items-center gap-3 px-4 py-3">
                    <span
                      className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-[8px] text-[17px] shadow-[0_2px_5px_rgba(0,0,0,0.12)]"
                      style={{ backgroundColor: on ? app.tone : '#C6C6C8' }}
                      aria-hidden="true"
                    >
                      {app.icon}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpanded(expanded === app.id ? null : app.id)}
                      className="flex min-w-0 flex-1 flex-col items-start text-left"
                    >
                      <span className="flex w-full items-center gap-1.5">
                        <span className={`truncate text-[15.5px] ${on ? '' : 'text-zinc-400'}`}>{app.name}</span>
                        {app.sendsCard ? (
                          <span className="shrink-0 rounded-[5px] bg-black/[0.06] px-1 py-[1px] text-[9.5px] font-medium text-zinc-500">
                            发卡片
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 line-clamp-1 w-full text-[12px] leading-tight text-zinc-500">{app.desc}</span>
                    </button>
                    <McpSwitch on={on} onChange={(v) => toggle(app, v)} label={`${app.name} MCP 开关`} />
                  </div>
                  {expanded === app.id ? (
                    <div className="border-t border-black/[0.05] bg-black/[0.02] px-4 py-3">
                      <p className="text-[12px] leading-[1.65] text-zinc-600">{app.longDesc}</p>
                      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                        <span>提供方：{app.provider}</span>
                        {app.envKey ? <span>Key 配置：服务端环境变量 {app.envKey}</span> : null}
                        <span>工具名：{app.toolName}</span>
                      </p>
                    </div>
                  ) : null}
                </div>
              ))}
            </GroupCard>
          </div>
        );
      })}

      {/* 底部口径说明 */}
      <p className="mt-4 px-3 pb-6 text-[11px] leading-[1.7] text-zinc-400">
        口径说明：AIHOT 为真实直连（实时数据）；联网搜索未配 Key 时走免费源；高德/百度/腾讯地图配置服务端环境变量 Key 后返回真实数据，未配时降级为结构化建议+跳转卡片（如实标注演示口径）；瑞幸/滴滴/小红书/B站等的核心链路是「AI 发卡片 → 机主点卡片直达对应 App」，卡片深链为真实协议。外卖互斥：外卖到家类 MCP 任一开启即接管内置美团/淘宝，全部关闭自动恢复。
      </p>
    </DetailShell>
  );
}
