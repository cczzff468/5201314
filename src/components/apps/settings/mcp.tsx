'use client';

/**
 * ============================================================================
 * MCP 控制台（v2.8 · 机主令「每个工具管自己的钥匙」全面重构）
 * ============================================================================
 *
 * 设置 › AI 感知与操控 › MCP：
 * - 【Key 内联】删掉旧版顶部全局「Key 配置中心」——Key/授权/免费三态内联到每个
 *   工具行的手风琴展开区：输入框 + 「免费申请→」直达链接 + 「存服务器即时生效」
 *   提示 + 已保存打码（前6后4，点「修改」才明文编辑）；
 * - 【三态状态机】🟢 正常（已配 Key / 官方免费）/ 🟡 待配置（开着但没 Key：功能降级
 *   如实标注，填完即时变绿）/ ⚫ 授权类（OAuth/扫码，显示状态+接入指引）；
 *   头部汇总「🟢N 正常 · 🟡N 待配Key · ⚫N 授权 · 🔴N 故障（探测）」；
 * - 【Key 策略（机主定调「付费的全归用户配」）】高德/百度/腾讯地图、Exa（付费）、
 *   Tavily、瑞幸 Token 全部用户自己配；免费直连的（麦当劳/12306/天气/热搜/快递/
 *   汇率/B站等）标「官方·无需配置」；授权类（美团跑腿）显示授权状态；
 * - 【v3.3 演示数据口径】小红书/瑞幸/滴滴/麦当劳/跑腿等演示数据 MCP 黄标「演示数据」
 *   （机主令：禁止把演示数据标成「官方/免费直连·开箱即用」）；
 * - 【瑞幸 Token 有效期】配置时一并填到期日期（dateField），到期前 3 天行内黄条
 *   提醒、过期红字提醒；
 * - 【界面（机主给的视觉规格）】行高 52px、图标 24px 品牌渐变方块（未配 Key 图标
 *   右上角黄点警示）、展开区浅灰 #F7F7FA、一次只展开一个手风琴、动画 200ms、
 *   分组标题折叠时右侧「N个待配Key」摘要、顶部外卖互斥公告一次性可关闭、
 *   通道可用性检测收进底部唯一全局卡；
 * - 开关即点即存（localStorage），下一轮生效；v2.8 同时直推真机网关（微信/QQ
 *   回复引擎同步用新清单）。
 */

import { useEffect, useMemo, useState } from 'react';
import { Activity, ChevronRight, KeyRound, Search, ShieldAlert, Wifi } from 'lucide-react';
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

/** Key 全字段可选的工具（没 Key 不算降级：搜索走免费源/滴滴走卡片链路） */
const OPTIONAL_KEY_APPS = new Set(['search', 'didi']);

/** 外卖互斥公告「一次性可关闭」持久化键（存当前开启组合——组合变化重新提醒） */
const BANNER_KEY = 'mcp-banner-dismissed-v1';

// ---------------- iOS 原生大开关 ----------------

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

// ---------------- 类型 ----------------

interface ProbeState {
  checking: boolean;
  channels?: Record<string, string>;
  error?: string;
}

/** 单个工具的 Key UI 状态 */
interface KeyFieldUi {
  saved: string;
  input: string;
  editing: boolean;
}

interface ToolKeyUi {
  fields: Record<string, KeyFieldUi>;
  saving: boolean;
  message: string;
}

type KeyStatus = 'ok' | 'pending' | 'auth' | 'demo';

// ---------------- 主组件 ----------------

export function McpAppsPage({ onBack }: { onBack: () => void }) {
  const [states, setStates] = useState(() => allMcpStates());
  const [probe, setProbe] = useState<ProbeState>({ checking: false });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  /** 展开的分组（手风琴：一次一组 + 单工具展开互斥） */
  const [openGroup, setOpenGroup] = useState<McpCategory | null>('memory');
  /** Key 状态（field → 打码快照） + 每工具输入态 */
  const [keySaved, setKeySaved] = useState<Record<string, string>>({});
  const [keyInputs, setKeyInputs] = useState<Record<string, KeyFieldUi>>({});
  const [keyBusy, setKeyBusy] = useState<Record<string, boolean>>({});
  const [keyMsg, setKeyMsg] = useState<Record<string, string>>({});
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const deliveryOn = enabledDeliveryMcps();
  const bannerSig = deliveryOn.map((d) => d.id).join(',');

  useEffect(() => {
    try {
      setBannerDismissed(window.localStorage.getItem(BANNER_KEY) === bannerSig);
    } catch {
      /* 忽略 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bannerSig]);

  const dismissBanner = (): void => {
    setBannerDismissed(true);
    try {
      window.localStorage.setItem(BANNER_KEY, bannerSig);
    } catch {
      /* 忽略 */
    }
  };

  // ---- 拉取 Key 打码快照（挂载即拉一次；保存后重拉） ----
  const refreshKeys = async (): Promise<void> => {
    try {
      const res = await fetch('/api/mcp-proxy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'getKeys' }),
      });
      const data = (await res.json()) as { ok?: boolean; keys?: Record<string, string> };
      if (data.ok && data.keys) setKeySaved(data.keys);
    } catch {
      /* 静默 */
    }
  };

  useEffect(() => {
    void refreshKeys();
  }, []);

  // ---- 工具行三态判定 ----
  const keyStatusOf = (app: McpAppDef): KeyStatus => {
    const kc = app.keyConfig;
    if (!kc) return 'ok';
    // v3.3 演示数据口径（机主令小红书教训：「无需Key」≠「真实数据」）：演示数据 MCP
    // 黄标——禁止再显示绿灯「官方/免费直连·开箱即用」
    if (kc.kind === 'demo') return 'demo';
    if (kc.kind === 'free') return 'ok';
    if (kc.kind === 'auth') return 'auth';
    if (app.dataMode === 'demo') return 'demo';
    if (OPTIONAL_KEY_APPS.has(app.id)) return 'ok'; // 可选 Key：没配不算降级
    const pending = (kc.fields || []).some((f) => !keySaved[f.field]);
    return pending ? 'pending' : 'ok';
  };

  // ---- 过滤 + 汇总 ----
  const visibleStates = useMemo(() => {
    const kw = search.trim().toLowerCase();
    if (!kw) return states;
    return states.filter(({ app }) =>
      [app.name, app.desc, app.toolName, app.provider].some((t) => t.toLowerCase().includes(kw)),
    );
  }, [states, search]);

  const onCount = states.filter((s) => s.on).length;
  const pendingCount = states.filter(({ app }) => keyStatusOf(app) === 'pending').length;
  const authCount = states.filter(({ app }) => keyStatusOf(app) === 'auth').length;
  const demoCount = states.filter(({ app }) => keyStatusOf(app) === 'demo').length;
  const probeFail = probe.channels
    ? Object.values(probe.channels).filter((v) => v.includes('异常') || v.includes('不可达')).length
    : 0;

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

  // ---- 保存某工具的 Key（只传本工具的字段） ----
  const saveToolKeys = async (app: McpAppDef): Promise<void> => {
    const kc = app.keyConfig;
    if (!kc || kc.kind !== 'key' || !kc.fields) return;
    const payload: Record<string, string> = {};
    for (const f of kc.fields) {
      const ui = keyInputs[f.field];
      const v = ui?.input.trim();
      if (v) payload[f.field] = v;
    }
    if (Object.keys(payload).length === 0) {
      setKeyMsg((m) => ({ ...m, [app.id]: '没有填写新 Key（留空保持原配置）' }));
      return;
    }
    setKeyBusy((b) => ({ ...b, [app.id]: true }));
    setKeyMsg((m) => ({ ...m, [app.id]: '保存中…' }));
    try {
      const res = await fetch('/api/mcp-proxy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'saveKeys', keys: payload }),
      });
      const data = (await res.json()) as { ok?: boolean; text?: string; error?: string };
      if (data.ok) {
        // 清输入 + 重拉打码快照（状态即时 🟡→🟢）
        setKeyInputs((prev) => {
          const next = { ...prev };
          for (const f of kc.fields!) delete next[f.field];
          return next;
        });
        setKeyMsg((m) => ({ ...m, [app.id]: data.text || '已保存（即时生效，无需重启）' }));
        await refreshKeys();
      } else {
        setKeyMsg((m) => ({ ...m, [app.id]: data.error || '保存失败' }));
      }
    } catch (e) {
      setKeyMsg((m) => ({ ...m, [app.id]: e instanceof Error ? e.message : '保存失败' }));
    } finally {
      setKeyBusy((b) => ({ ...b, [app.id]: false }));
    }
  };

  const fieldUi = (field: string): KeyFieldUi => keyInputs[field] ?? { saved: '', input: '', editing: false };
  const setFieldUi = (field: string, patch: Partial<KeyFieldUi>): void => {
    setKeyInputs((prev) => ({ ...prev, [field]: { ...fieldUi(field), ...patch } }));
  };

  const probeLabel: Record<string, string> = {
    aihot: 'AIHOT', search: '搜索', amap: '高德', baidu_map: '百度地图', tencent_map: '腾讯地图',
    playwright: 'Playwright', weather: '天气', hotlist: '热搜', express: '快递', exchange: '汇率',
    train12306: '12306', bilibili: 'B站',
  };

  return (
    <DetailShell title="MCP 控制台" onBack={onBack}>
      {/* 顶部状态总览 + 搜索 */}
      <div className="px-1 pt-2">
        <GrayCard>
          <div className="flex items-start gap-2.5">
            <Activity className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[#007AFF]" strokeWidth={2} />
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold">
                MCP 控制台 <span className="font-normal text-zinc-500">· {onCount}/{states.length} 已开启</span>
              </p>
              <p className="mt-1 text-[12px] leading-[1.6] text-zinc-500">
                开着的 AI 能用（结合人设记忆主动用），关着的 AI 完全不知道它存在。开关即点即存、下一轮生效（真机微信/QQ 同步）。
              </p>
              <p className="mt-1.5 text-[11.5px] font-medium" aria-label="通道状态汇总">
                <span className={pendingCount > 0 ? 'text-[#C77700]' : 'text-[#1E8A4C]'}>🟢 {states.length - pendingCount - authCount - demoCount} 正常</span>{demoCount > 0 ? <span className="text-[#C77700]"> · 🟡 {demoCount} 演示数据</span> : null}
                {pendingCount > 0 ? <span className="ml-2 text-[#C77700]">🟡 {pendingCount} 待配Key</span> : null}
                {authCount > 0 ? <span className="ml-2 text-zinc-500">⚫ {authCount} 待授权</span> : null}
                {probe.channels ? (
                  <span className={probeFail > 0 ? 'ml-2 text-[#D43030]' : 'ml-2 text-zinc-400'}>
                    🔴 {probeFail} 故障（点底部「检测」实时探测）
                  </span>
                ) : null}
              </p>
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-2 rounded-[10px] bg-black/[0.04] px-3 py-2">
            <Search className="h-[14px] w-[14px] shrink-0 text-zinc-400" strokeWidth={2.2} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索工具（如：地图 / 热搜 / 12306）"
              className="w-full bg-transparent text-[12.5px] outline-none placeholder:text-zinc-400"
              aria-label="搜索 MCP 工具"
            />
          </div>
        </GrayCard>
      </div>

      {/* 外卖互斥公告（一次性可关闭：关闭后同组合不再出现，组合变化重新提醒） */}
      {deliveryOn.length > 0 && !bannerDismissed ? (
        <div className="mt-3 px-1">
          <GrayCard>
            <div className="flex items-start gap-1.5">
              <ShieldAlert className="mt-0.5 h-[14px] w-[14px] shrink-0 text-[#FF9500]" strokeWidth={2.2} />
              <p className="min-w-0 flex-1 text-[11.5px] leading-[1.55] text-[#9A5B00]">
                外卖互斥已生效：{deliveryOn.map((d) => d.name).join('、')} 开启中——AI 不再使用网站内置美团/淘宝下单，改用这些 MCP 发下单卡片。全部关闭后自动恢复。
              </p>
              <button
                type="button"
                onClick={dismissBanner}
                className="shrink-0 rounded-full bg-black/[0.06] px-2 py-[2px] text-[10.5px] font-medium text-zinc-500 active:bg-black/10"
                aria-label="关闭公告（同组合不再显示）"
              >
                知道了
              </button>
            </div>
          </GrayCard>
        </div>
      ) : null}

      {/* 分组折叠列表（一次一组手风琴 + 组内单工具展开互斥，200ms 动画） */}
      {MCP_CATEGORY_ORDER.map((cat: McpCategory) => {
        const items = visibleStates.filter((s) => s.app.category === cat);
        if (items.length === 0) return null;
        const pendingInGroup = items.filter(({ app }) => keyStatusOf(app) === 'pending').length;
        const open = openGroup === cat || search.trim().length > 0;
        return (
          <div key={cat} className="mt-3">
            <button
              type="button"
              onClick={() => {
                setOpenGroup(open && search.trim().length === 0 ? null : cat);
                setExpanded(null);
              }}
              className="mb-1.5 flex w-full items-center gap-1.5 px-3 py-1 text-left"
              aria-expanded={open}
              aria-label={`分组 ${MCP_CATEGORY_LABELS[cat]}，${items.length} 个工具`}
            >
              <span className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ backgroundColor: items[0]?.app.tone || '#8E8E93' }} aria-hidden="true" />
              <span className="text-[13px] font-medium text-zinc-500">{MCP_CATEGORY_LABELS[cat]}</span>
              <span className="text-[11px] text-zinc-400">
                {items.length}
                {pendingInGroup > 0 ? <span className="ml-1.5 text-[#C77700]">· {pendingInGroup}个待配Key</span> : null}
              </span>
              <ChevronRight
                className={`ml-auto h-[14px] w-[14px] shrink-0 text-zinc-400 transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
                strokeWidth={2.2}
              />
            </button>
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
            >
              <div className="overflow-hidden">
                <GroupCard>
                  {items.map(({ app, on }) => {
                    const status = keyStatusOf(app);
                    const isExpanded = expanded === app.id;
                    const kc = app.keyConfig;
                    return (
                      <div key={app.id}>
                        {/* 工具行：52px 行高 + 24px 图标 + 三态点 + 开关 */}
                        <div
                          className={`flex min-h-[52px] w-full items-center gap-3 px-4 py-2 ${isExpanded ? 'bg-[#F7F7FA]' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={() => setExpanded(isExpanded ? null : app.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            aria-expanded={isExpanded}
                            aria-label={`${app.name}，${status === 'ok' ? '正常' : status === 'pending' ? '待配置 Key' : '待授权'}，点击展开`}
                          >
                            <span className="relative shrink-0">
                              <span
                                className="grid h-[24px] w-[24px] place-items-center rounded-[7px] text-[13px] shadow-[0_2px_5px_rgba(0,0,0,0.14),inset_0_1px_0_rgba(255,255,255,0.35)]"
                                style={{
                                  background: on
                                    ? `linear-gradient(145deg, ${app.tone} 0%, ${shade(app.tone, 0.35)} 100%)`
                                    : 'linear-gradient(145deg, #D8D8DC 0%, #C2C2C8 100%)',
                                }}
                                aria-hidden="true"
                              >
                                {app.icon}
                              </span>
                              {status === 'pending' ? (
                                <span className="absolute -right-[3px] -top-[3px] h-[9px] w-[9px] rounded-full border-2 border-white bg-[#FF9500]" aria-hidden="true" />
                              ) : null}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex w-full items-center gap-1.5">
                                <span className={`truncate text-[15px] font-medium ${on ? '' : 'text-zinc-400'}`}>{app.name}</span>
                                {status === 'demo' ? (
                                  <span className="shrink-0 rounded-[5px] bg-[#FFF3CD] px-1 py-[1px] text-[9.5px] font-bold text-[#8A6D00]">演示数据</span>
                                ) : status === 'ok' && (kc?.kind === 'free' || !kc) ? (
                                  <span className="shrink-0 rounded-[5px] bg-[#E8F7EE] px-1 py-[1px] text-[9.5px] font-medium text-[#1E8A4C]">无需Key</span>
                                ) : null}
                                {app.sendsCard ? (
                                  <span className="shrink-0 rounded-[5px] bg-black/[0.06] px-1 py-[1px] text-[9.5px] font-medium text-zinc-500">发卡片</span>
                                ) : null}
                              </span>
                              <span className="mt-0.5 line-clamp-1 block w-full text-[11.5px] leading-tight text-zinc-500">{app.desc}</span>
                            </span>
                          </button>
                          {/* 三态点 */}
                          <span
                            className={`h-[8px] w-[8px] shrink-0 rounded-full ${status === 'ok' ? 'bg-[#34C759]' : status === 'pending' || status === 'demo' ? 'bg-[#FF9500]' : 'bg-zinc-400'}`}
                            aria-hidden="true"
                          />
                          <McpSwitch on={on} onChange={(v) => toggle(app, v)} label={`${app.name} MCP 开关`} />
                        </div>

                        {/* 手风琴展开区（#F7F7FA · 一次只展开一个） */}
                        <div
                          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
                        >
                          <div className="overflow-hidden">
                            <div className="border-t border-black/[0.05] bg-[#F7F7FA] px-4 py-3">
                              <p className="text-[11.5px] leading-[1.6] text-zinc-600">{app.longDesc}</p>
                              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-zinc-500">
                                <span>提供方：{app.provider}</span>
                                <span>工具名：{app.toolName}</span>
                              </p>

                              {/* 三态 Key 区：v3.3 演示数据黄条（机主令：小红书教训——「无需Key」
                                  ≠「真实数据」，社区开源 MCP 没接官方 API，数据 AI 生成、链接 AI
                                  编造；黄条如实标注，禁止绿条「官方/免费直连·开箱即用」） */}
                              {kc && kc.kind === 'demo' ? (
                                <div className="mt-2.5 flex items-start gap-1.5 rounded-[10px] bg-[#FFF8E1] px-2.5 py-2 ring-1 ring-[#F0DC8A]">
                                  <span className="text-[11px]" aria-hidden="true">🟡</span>
                                  <p className="text-[11px] font-medium leading-[1.5] text-[#8A6D00]">
                                    社区开源 · 演示数据 · 未接官方凭证，结果仅供参考，链接可能失效
                                  </p>
                                </div>
                              ) : null}

                              {kc && kc.kind === 'free' ? (
                                <div className="mt-2.5 flex items-center gap-1.5 rounded-[10px] bg-[#E8F7EE] px-2.5 py-2">
                                  <span className="text-[11px]" aria-hidden="true">🟢</span>
                                  <p className="text-[11px] font-medium text-[#1E8A4C]">官方/免费直连 · 无需配置，开箱即用</p>
                                </div>
                              ) : null}

                              {kc && kc.kind === 'key' && kc.fields ? (
                                <div className="mt-2.5 space-y-3 rounded-[10px] border border-black/[0.06] bg-white px-3 py-2.5">
                                  <p className="flex items-center gap-1 text-[11.5px] font-semibold text-zinc-600">
                                    <KeyRound className="h-[12px] w-[12px] text-[#8E5BFF]" strokeWidth={2.2} />
                                    {status === 'pending' ? (
                                      <span className="text-[#C77700]">待配置 Key（当前功能降级，配置后即时恢复）</span>
                                    ) : (
                                      <span className="text-[#1E8A4C]">Key 已配置（存服务器，即时生效）</span>
                                    )}
                                  </p>
                                  {kc.fields.map((f) => {
                                    const ui = fieldUi(f.field);
                                    const saved = keySaved[f.field] || '';
                                    const editing = ui.editing || !saved;
                                    const dateHint = f.dateField ? (keySaved[f.dateField] || '') : '';
                                    const expiry = f.dateField ? luckinExpiryState(dateHint) : null;
                                    return (
                                      <div key={f.field}>
                                        <p className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium">
                                          {f.label}
                                          {saved && f.dateField ? (
                                            <span className={`rounded-[5px] px-1.5 py-[1px] text-[10px] font-medium ${expiry === 'expired' ? 'bg-[#FFE8E8] text-[#D43030]' : expiry === 'soon' ? 'bg-[#FFF4E5] text-[#C77700]' : 'bg-[#E8F7EE] text-[#1E8A4C]'}`}>
                                              {expiry === 'expired' ? '已过期' : expiry === 'soon' ? `约 ${Math.max(1, daysLeft(dateHint))} 天后到期` : `有效期至 ${dateHint}`}
                                            </span>
                                          ) : null}
                                        </p>
                                        {f.hint ? <p className="mt-0.5 text-[10.5px] leading-[1.5] text-zinc-400">{f.hint}</p> : null}
                                        {editing ? (
                                          <input
                                            type="password"
                                            value={ui.input}
                                            onChange={(e) => setFieldUi(f.field, { input: e.target.value, editing: true })}
                                            placeholder={f.dateField ? `${f.label}（粘贴 Token）` : '粘贴 Key 后点保存'}
                                            className="mt-1 w-full rounded-[8px] border border-black/[0.08] bg-white px-2.5 py-1.5 text-[12px] outline-none placeholder:text-zinc-300 focus:border-[#007AFF]/50"
                                            aria-label={f.label}
                                          />
                                        ) : (
                                          <div className="mt-1 flex items-center gap-2">
                                            <p className="min-w-0 flex-1 truncate rounded-[8px] bg-black/[0.04] px-2.5 py-1.5 text-[12px] text-zinc-500">{saved}</p>
                                            <button
                                              type="button"
                                              onClick={() => setFieldUi(f.field, { editing: true })}
                                              className="shrink-0 rounded-full bg-black/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-600 active:bg-black/10"
                                            >
                                              修改
                                            </button>
                                          </div>
                                        )}
                                        {f.dateField ? (
                                          <input
                                            type="date"
                                            value={ui.input && f.dateField ? (keyInputs[f.dateField]?.input || '') : ''}
                                            onChange={(e) => f.dateField && setFieldUi(f.dateField, { input: e.target.value, editing: true })}
                                            className="mt-1 w-full rounded-[8px] border border-black/[0.08] bg-white px-2.5 py-1.5 text-[12px] outline-none focus:border-[#007AFF]/50"
                                            aria-label="Key 有效期日期"
                                          />
                                        ) : null}
                                        {expiry === 'soon' || expiry === 'expired' ? (
                                          <p className="mt-1 rounded-[6px] bg-[#FFF4E5] px-2 py-1 text-[10.5px] font-medium text-[#C77700]">
                                            {expiry === 'expired' ? '已过期：请到瑞幸开放平台重新申请并更新' : `3 天内到期（${dateHint}）：记得去续期，过期后降级演示口径`}
                                          </p>
                                        ) : null}
                                        {f.applyUrl ? (
                                          <a
                                            href={f.applyUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[#007AFF] active:opacity-70"
                                          >
                                            {f.applyText || '免费申请'} →
                                          </a>
                                        ) : null}
                                      </div>
                                    );
                                  })}
                                  <div className="flex items-center gap-2 pt-0.5">
                                    <button
                                      type="button"
                                      disabled={keyBusy[app.id]}
                                      onClick={() => void saveToolKeys(app)}
                                      className="rounded-full bg-[#007AFF] px-3.5 py-1.5 text-[12px] font-semibold text-white transition-opacity active:opacity-70 disabled:opacity-50"
                                    >
                                      {keyBusy[app.id] ? '保存中…' : '保存（即时生效）'}
                                    </button>
                                    {keyMsg[app.id] ? <p className="min-w-0 flex-1 text-[11px] leading-[1.4] text-zinc-500">{keyMsg[app.id]}</p> : null}
                                  </div>
                                  <p className="text-[10px] leading-[1.5] text-zinc-400">存服务器数据库、打码显示、保存需要管理员登录；留空项保持原配置。</p>
                                </div>
                              ) : null}

                              {kc && kc.kind === 'auth' ? (
                                <div className="mt-2.5 flex items-start gap-1.5 rounded-[10px] bg-black/[0.04] px-2.5 py-2">
                                  <span className="text-[11px]" aria-hidden="true">⚫</span>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-[11px] leading-[1.5] text-zinc-600">{kc.authHint}</p>
                                    {kc.authUrl ? (
                                      <a href={kc.authUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[#007AFF] active:opacity-70">
                                        查看接入方式 →
                                      </a>
                                    ) : null}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </GroupCard>
              </div>
            </div>
          </div>
        );
      })}

      {visibleStates.length === 0 ? (
        <p className="mt-8 px-3 text-center text-[12.5px] text-zinc-400">没有匹配「{search}」的工具</p>
      ) : null}

      {/* 底部：通道可用性检测（唯一全局项） */}
      <div className="mt-4 px-1">
        <GrayCard>
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Wifi className="h-[18px] w-[18px] shrink-0 text-[#32ADE6]" strokeWidth={2} />
              <div className="min-w-0">
                <p className="text-[14.5px] font-semibold">通道可用性检测</p>
                <p className="mt-0.5 text-[11px] leading-[1.5] text-zinc-500">
                  {probe.channels
                    ? Object.entries(probe.channels)
                        .map(([k, v]) => `${probeLabel[k] || k}：${v}`)
                        .join(' · ')
                    : probe.error
                      ? `探测失败：${probe.error}`
                      : '真实探测 12 个服务端通道（搜索/高德/百度/腾讯/天气/热搜/快递/汇率/12306/B站/AIHOT/Playwright）'}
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

      {/* 底部口径说明 */}
      <p className="mt-3 px-3 pb-6 text-[10.5px] leading-[1.7] text-zinc-400">
        口径说明：天气/热搜/快递/汇率/12306/B站/联网搜索 为免费直连真实数据（卡片无角标）；小红书/瑞幸/滴滴/麦当劳/跑腿 是演示数据（卡片黄角标「演示数据」，跳转走搜索词策略——跳搜索词不跳具体链接，防 404）；高德配 Key 后真实检索（未配降级跳转卡片，如实标注）。⚠️ 「无需Key」≠「真实数据」：免费社区开源 MCP 不需要 Key 往往是因为没接官方 API——数据靠 AI 生成，链接靠 AI 编造；判断标准永远是卡片里跳出来的链接真机点一遍。真机微信/QQ 已同步（FC+标记协议双通道）。
      </p>
    </DetailShell>
  );
}

// ---------------- 瑞幸 Token 有效期状态 ----------------

function daysLeft(dateStr: string): number {
  const t = Date.parse(dateStr);
  if (!Number.isFinite(t)) return 999;
  return Math.ceil((t - Date.now()) / 86_400_000);
}

function luckinExpiryState(dateStr: string): 'soon' | 'expired' | 'valid' | null {
  if (!dateStr) return null;
  const d = daysLeft(dateStr);
  if (!Number.isFinite(d) || d > 900) return null;
  if (d < 0) return 'expired';
  if (d <= 3) return 'soon';
  return 'valid';
}
