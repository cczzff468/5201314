'use client';

/**
 * ============================================================================
 * MCP 应用管理页（v2.7 → v2.8 · 机主令「MCP 完善行动」+ 本轮四项升级）
 * ============================================================================
 *
 * 设置 › AI 感知与操控 › MCP（v2.8 机主令「mcp应用标签变成mcp」——页名从「MCP 应用」改「MCP」）：
 *   - 每个接入的 MCP 服务一个开关（机主令「关闭以后 AI 就不能用了，打开以后 AI
 *     使用 mcp」）：关 → 工具不注册+教学不注入（AI 完全不知道它存在）；开 → 工具
 *     注册+主动使用教学（AI 可用且会按人设记忆主动用）。
 *   - 外卖到家类 MCP 任一开启 → 页面顶部提示互斥已生效（内置美团/淘宝的 AI 下单
 *     通道被接管关闭；全部关闭自动恢复——无需重启，下一轮发送现场读取）。
 *   - 「检测可用性」→ GET /api/mcp-proxy?probe=1 真实探测各服务端通道（v2.8 扩到
 *     10 通道：AIHOT/搜索/高德/Playwright/天气/热搜/快递/汇率/12306/B站），如实显示。
 *   - 【v2.8 新】Key 配置中心（机主令「网页里配 Key」）：高德 AMAP_KEY / Exa /
 *     Tavily 直接在这里填，存服务器数据库（AppConfig），即时生效不用改环境变量
 *     重启；只回掩码状态不回明文；写需要管理员登录。
 *   - 开关即点即存（localStorage mcp-apps-v1，perception.ts 同款范式），下一轮生效。
 *   - v2.8 界面美化（机主令「界面图标再美化一下」）：品牌渐变图标块（135° 双色渐变
 *     + 内高光 + 品牌投影）、分类标题彩点、卡片行距/阴影精修。
 */

import { useEffect, useState } from 'react';
import { Activity, KeyRound, ShieldAlert, Wifi } from 'lucide-react';
import { DetailShell, GroupCard, GrayCard } from './shared';
import {
  MCP_CATEGORY_LABELS,
  MCP_CATEGORY_ORDER,
  type McpAppDef,
  type McpCategory,
} from '@/lib/ios/mcp-registry';
import { allMcpStates, setMcpEnabled, enabledDeliveryMcps } from '@/lib/ios/mcp-state';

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

/** Key 配置状态 */
interface KeyCenterState {
  loading: boolean;
  /** 三项 Key 的掩码状态（空=未配置） */
  saved: { amap: string; exa: string; tavily: string };
  inputs: { amap: string; exa: string; tavily: string };
  saving: boolean;
  message: string;
}

const KEY_FIELDS: Array<{ id: 'amap' | 'exa' | 'tavily'; label: string; hint: string; placeholder: string }> = [
  {
    id: 'amap',
    label: '高德地图 Key',
    hint: 'AMAP_KEY · 配好后高德返回真实 POI/路线/地理编码数据',
    placeholder: '在高德开放平台申请的 Web 服务 Key',
  },
  {
    id: 'exa',
    label: 'Exa 搜索 Key',
    hint: 'EXA_API_KEY · 可选，配了优先走 Exa 联网搜索',
    placeholder: 'exa.ai 的 API Key（可选）',
  },
  {
    id: 'tavily',
    label: 'Tavily 搜索 Key',
    hint: 'TAVILY_API_KEY · 可选，Exa 未配/失败时走它',
    placeholder: 'tavily.com 的 API Key（可选）',
  },
];

export function McpAppsPage({ onBack }: { onBack: () => void }) {
  // 页面仅在用户交互后挂载 = 纯客户端渲染，惰性读一次快照；点开关局部更新
  const [states, setStates] = useState(() => allMcpStates());
  const [probe, setProbe] = useState<ProbeState>({ checking: false });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [keys, setKeys] = useState<KeyCenterState>({
    loading: false,
    saved: { amap: '', exa: '', tavily: '' },
    inputs: { amap: '', exa: '', tavily: '' },
    saving: false,
    message: '',
  });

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

  // Key 配置中心：展开时拉一次当前掩码状态
  useEffect(() => {
    if (!keyOpen || keys.loading || keys.saved.amap || keys.saved.exa || keys.saved.tavily) return;
    let alive = true;
    setKeys((k) => ({ ...k, loading: true }));
    fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'getKeys' }),
    })
      .then((r) => r.json() as Promise<{ ok?: boolean; keys?: { amap?: string; exa?: string; tavily?: string } }>)
      .then((d) => {
        if (!alive) return;
        setKeys((k) => ({
          ...k,
          loading: false,
          saved: {
            amap: d.keys?.amap || '',
            exa: d.keys?.exa || '',
            tavily: d.keys?.tavily || '',
          },
        }));
      })
      .catch(() => {
        if (alive) setKeys((k) => ({ ...k, loading: false }));
      });
    return () => {
      alive = false;
    };
  }, [keyOpen, keys.loading, keys.saved.amap, keys.saved.exa, keys.saved.tavily]);

  const saveKeys = async () => {
    const payload: Record<string, string> = {};
    for (const f of KEY_FIELDS) {
      const v = keys.inputs[f.id].trim();
      if (v) payload[f.id] = v;
    }
    if (Object.keys(payload).length === 0) {
      setKeys((k) => ({ ...k, message: '没有填写任何新 Key（留空的项保持原配置不变）' }));
      return;
    }
    setKeys((k) => ({ ...k, saving: true, message: '保存中…' }));
    try {
      const res = await fetch('/api/mcp-proxy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'saveKeys', keys: payload }),
      });
      const data = (await res.json()) as { ok?: boolean; text?: string; error?: string };
      if (data.ok) {
        setKeys((k) => ({
          ...k,
          saving: false,
          inputs: { amap: '', exa: '', tavily: '' },
          message: data.text || '已保存（即时生效，无需重启）',
        }));
        // 重新拉掩码状态
        const r2 = await fetch('/api/mcp-proxy', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'getKeys' }),
        });
        const d2 = (await r2.json()) as { keys?: { amap?: string; exa?: string; tavily?: string } };
        setKeys((k) => ({
          ...k,
          saved: { amap: d2.keys?.amap || '', exa: d2.keys?.exa || '', tavily: d2.keys?.tavily || '' },
        }));
      } else {
        setKeys((k) => ({ ...k, saving: false, message: data.error || '保存失败' }));
      }
    } catch (e) {
      setKeys((k) => ({ ...k, saving: false, message: e instanceof Error ? e.message : '保存失败' }));
    }
  };

  const probeLabel: Record<string, string> = {
    aihot: 'AIHOT',
    search: '联网搜索',
    amap: '高德',
    playwright: 'Playwright',
    weather: '天气',
    hotlist: '热搜',
    express: '快递',
    exchange: '汇率',
    train12306: '12306',
    bilibili: 'B站',
  };

  return (
    <DetailShell title="MCP" onBack={onBack}>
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

      {/* v2.8 Key 配置中心（机主令「网页里配 Key」） */}
      <div className="mt-3 px-1">
        <GrayCard>
          <button
            type="button"
            data-testid="mcp-key-center-toggle"
            onClick={() => setKeyOpen((v) => !v)}
            className="flex w-full items-center gap-2.5 text-left"
          >
            <KeyRound className="h-[18px] w-[18px] shrink-0 text-[#8E5BFF]" strokeWidth={2} />
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold">Key 配置中心</p>
              <p className="mt-0.5 text-[11.5px] text-zinc-500">
                {keys.saved.amap || keys.saved.exa || keys.saved.tavily
                  ? '已配置的 Key：' +
                    [
                      keys.saved.amap ? `高德${keys.saved.amap}` : '',
                      keys.saved.exa ? `Exa${keys.saved.exa}` : '',
                      keys.saved.tavily ? `Tavily${keys.saved.tavily}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '高德/Exa/Tavily 的 Key 直接在这里填，存服务器即时生效（不填也能用：搜索走免费源，高德降级卡片模式）'}
              </p>
            </div>
            <span className={`shrink-0 text-[12px] text-zinc-400 transition-transform duration-200 ${keyOpen ? 'rotate-90' : ''}`}>›</span>
          </button>
          {keyOpen ? (
            <div className="mt-3 space-y-3 border-t border-black/[0.05] pt-3">
              {KEY_FIELDS.map((f) => (
                <div key={f.id}>
                  <p className="text-[12.5px] font-semibold">
                    {f.label}
                    {keys.saved[f.id] ? (
                      <span className="ml-1.5 rounded-[5px] bg-[#E8F7EE] px-1.5 py-[1px] text-[10px] font-medium text-[#1E8A4C]">{keys.saved[f.id]}</span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-[1.5] text-zinc-400">{f.hint}</p>
                  <input
                    type="password"
                    value={keys.inputs[f.id]}
                    onChange={(e) => setKeys((k) => ({ ...k, inputs: { ...k.inputs, [f.id]: e.target.value }, message: '' }))}
                    placeholder={f.placeholder}
                    className="mt-1.5 w-full rounded-[10px] border border-black/[0.08] bg-white px-3 py-2 text-[12.5px] outline-none placeholder:text-zinc-300 focus:border-[#007AFF]/50"
                    aria-label={f.label}
                  />
                </div>
              ))}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="mcp-key-save"
                  disabled={keys.saving}
                  onClick={() => void saveKeys()}
                  className="rounded-full bg-[#007AFF] px-4 py-2 text-[12.5px] font-semibold text-white transition-opacity active:opacity-70 disabled:opacity-50"
                >
                  {keys.saving ? '保存中…' : '保存（即时生效）'}
                </button>
                {keys.message ? <p className="min-w-0 flex-1 text-[11.5px] leading-[1.5] text-zinc-500">{keys.message}</p> : null}
              </div>
              <p className="text-[10.5px] leading-[1.6] text-zinc-400">
                保存需要管理员登录；Key 存在服务器数据库里，页面只显示掩码。留空的项保持原配置不变。
              </p>
            </div>
          ) : null}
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
                <p className="mt-0.5 text-[11.5px] leading-[1.5] text-zinc-500">
                  {probe.channels
                    ? Object.entries(probe.channels)
                        .map(([k, v]) => `${probeLabel[k] || k}：${v}`)
                        .join(' · ')
                    : probe.error
                      ? `探测失败：${probe.error}`
                      : '真实探测服务端各通道（AIHOT/搜索/高德/天气/热搜/快递/汇率/12306/B站/Playwright）'}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="mcp-probe-btn"
              disabled={probe.checking}
              onClick={() => void runProbe()}
              className="shrink-0 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition-opacity active:opacity-70 disabled:opacity-50"
            >
              {probe.checking ? '检测中…' : '检测'}
            </button>
          </div>
        </GrayCard>
      </div>

      {/* MCP 分类分组列表（v2.8 美化：品牌渐变图标块 + 分类彩点标题） */}
      {MCP_CATEGORY_ORDER.map((cat: McpCategory) => {
        const items = states.filter((s) => s.app.category === cat);
        if (items.length === 0) return null;
        return (
          <div key={cat} className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 px-3">
              <span
                className="h-[6px] w-[6px] shrink-0 rounded-full"
                style={{ backgroundColor: items[0]?.app.tone || '#8E8E93' }}
                aria-hidden="true"
              />
              <span className="text-[13px] font-medium text-zinc-500">{MCP_CATEGORY_LABELS[cat]}</span>
              <span className="text-[11px] text-zinc-400">
                {items.filter((i) => i.on).length}/{items.length} 开
              </span>
            </div>
            <GroupCard>
              {items.map(({ app, on }) => (
                <div key={app.id}>
                  <div className="flex w-full items-center gap-3 px-4 py-3">
                    <span
                      className="grid h-[36px] w-[36px] shrink-0 place-items-center rounded-[10px] text-[18px] shadow-[0_3px_8px_rgba(0,0,0,0.16),inset_0_1px_0_rgba(255,255,255,0.35)]"
                      style={{
                        background: on
                          ? `linear-gradient(145deg, ${app.tone} 0%, ${shade(app.tone, 0.35)} 100%)`
                          : 'linear-gradient(145deg, #D8D8DC 0%, #C2C2C8 100%)',
                      }}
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
                        <span className={`truncate text-[15.5px] font-medium ${on ? '' : 'text-zinc-400'}`}>{app.name}</span>
                        {app.sendsCard ? (
                          <span className="shrink-0 rounded-[5px] bg-black/[0.06] px-1 py-[1px] text-[9.5px] font-medium text-zinc-500">发卡片</span>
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
        口径说明：AIHOT/天气/热搜/快递/汇率/12306/B站为真实数据直连（实时）；联网搜索未配 Key 时走免费源；高德在上方 Key
        配置中心填 Key 后返回真实数据，未配时降级为跳转卡片（如实标注）；瑞幸/滴滴/小红书/微信读书等的核心链路是「AI 发卡片 →
        机主点卡片直达对应 App」，卡片深链为真实协议，天气/热搜/快递/汇率/12306/B站卡片可点「刷新」实时更新。外卖互斥：外卖到家类
        MCP 任一开启即接管内置美团/淘宝，全部关闭自动恢复。
      </p>
    </DetailShell>
  );
}
