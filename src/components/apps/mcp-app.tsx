'use client';

/**
 * ============================================================================
 * MCP App（独立应用 · 液体玻璃 liquid-glass 风格）
 * ============================================================================
 *
 * 由「设置 › AI 感知与操控 › MCP」升级为独立主屏 App（settings/mcp.tsx 保留不再引用）：
 * - 数据源与后端契约零改动：mcp-registry（清单）/ mcp-state（开关即点即存 +
 *   真机网关同步）/ /api/mcp-proxy（getKeys · saveKeys · GET ?probe=1 通道探测）；
 * - 界面全面重做成液体玻璃：浅色渐变底（薰衣草→白→蜜桃粉）+ 毛玻璃胶囊分组
 *   （可折叠，默认只展开第一个有开启项的分组）+ 品牌色渐变图标卡 + iOS 原生开关；
 * - 点工具行（非开关区）弹居中玻璃弹窗（framer-motion spring 缩放入场，遮罩
 *   bg-black/40 + backdrop-blur-sm）：大图标 / 提供方 / 通道 / 长描述 / 演示数据
 *   黄标 / Key 配置区（输入框 + 保存，与设置页同一套 API）/ 底部「完成」胶囊；
 * - 底部固定「通道检测」玻璃胶囊：GET /api/mcp-proxy?probe=1 真实探测 8 个服务端
 *   通道，结果 toast（sonner）+ 行内通道 chips 展示；
 * - 样式铁律：主色紫→粉渐变（不用 indigo/blue），胶囊 rounded-full / rounded-2xl +
 *   backdrop-blur，卡片间距 gap-3、内边距 p-4，滚动区 no-scrollbar，触控目标 ≥44px，
 *   暗色模式全套 dark: 变体，语义 HTML + aria-label。
 */

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { ArrowUpRight, ChevronDown, KeyRound, Wifi, X } from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { BackToHome } from '@/components/ios/BackToHome';
import {
  MCP_CATEGORY_LABELS,
  MCP_CATEGORY_ORDER,
  type McpAppDef,
  type McpCategory,
  type McpTransport,
} from '@/lib/ios/mcp-registry';
import { allMcpStates, enabledDeliveryMcps, setMcpEnabled } from '@/lib/ios/mcp-state';

// ---------------- 视觉常量（液体玻璃） ----------------

/** 页面底色：浅色系液体玻璃渐变（glassWindow 让壁纸透过整窗 blur 柔光可见） */
const PAGE_BG =
  'bg-gradient-to-b from-[#EEF2FF]/90 via-white/75 to-[#FDF2F8]/90 dark:from-[#101019]/90 dark:via-[#14141F]/85 dark:to-[#1C1320]/90';

/** 毛玻璃底座（分组头 / 工具卡 / Key 卡通用）：半透白 + 内高光 + 柔和弥散影 */
const GLASS =
  'bg-white/60 backdrop-blur-xl ring-1 ring-white/60 shadow-[inset_0_1px_1px_rgba(255,255,255,0.65),0_10px_30px_rgba(120,90,160,0.10)] dark:bg-white/[0.07] dark:ring-white/[0.10] dark:shadow-[inset_0_1px_1px_rgba(255,255,255,0.05),0_10px_30px_rgba(0,0,0,0.45)]';

/** 小胶囊 chip（状态汇总 / 元信息）：玻璃质感 rounded-full */
const CHIP =
  'inline-flex items-center gap-1 rounded-full bg-white/55 px-2.5 py-[3px] text-[11px] font-medium text-zinc-600 ring-1 ring-white/50 backdrop-blur-md dark:bg-white/[0.08] dark:text-zinc-300 dark:ring-white/[0.10]';

/** 主操作按钮：紫→粉渐变胶囊（不用 indigo/blue） */
const PRIMARY_BTN =
  'rounded-full bg-gradient-to-r from-[#A855F7] to-[#EC4899] text-white shadow-[0_6px_18px_rgba(168,85,247,0.35)] transition active:scale-95 disabled:opacity-50 dark:shadow-[0_6px_18px_rgba(168,85,247,0.25)]';

/** Key 输入框（玻璃内嵌） */
const INPUT_CLS =
  'w-full rounded-xl border border-white/70 bg-white/70 px-3 py-2.5 text-[12.5px] text-zinc-800 outline-none transition placeholder:text-zinc-400 focus:border-[#A855F7]/50 focus:ring-2 focus:ring-[#A855F7]/25 dark:border-white/[0.10] dark:bg-white/[0.06] dark:text-zinc-100 dark:placeholder:text-zinc-500';

// ---------------- 数据工具 ----------------

/** Key 全字段可选的工具（没 Key 不算降级：搜索走免费源/滴滴走卡片链路）——与设置页同口径 */
const OPTIONAL_KEY_APPS = new Set(['search', 'didi']);

/** 通道类型中文标签 */
const TRANSPORT_LABEL: Record<McpTransport, string> = {
  http: 'HTTP 通道',
  local: '本地实现',
  card: '卡片链路',
};

/** 通道探测结果的可读短名（与设置页 probeLabel 同表） */
const PROBE_LABELS: Record<string, string> = {
  aihot: 'AIHOT',
  search: '搜索',
  amap: '高德',
  baidu_map: '百度地图',
  tencent_map: '腾讯地图',
  weather: '天气',
  hotlist: '热搜',
  express: '快递',
  exchange: '汇率',
  train12306: '12306',
  bilibili: 'B站',
};

type KeyStatus = 'ok' | 'pending' | 'auth' | 'demo';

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

/** 日期字符串 → 剩余天数（解析失败返回 999） */
function daysLeft(dateStr: string): number {
  const t = Date.parse(dateStr);
  if (!Number.isFinite(t)) return 999;
  return Math.ceil((t - Date.now()) / 86_400_000);
}

/** 瑞幸 Token 类有效期状态：3 天内到期 soon / 已过期 expired */
function expiryState(dateStr: string): 'soon' | 'expired' | 'valid' | null {
  if (!dateStr) return null;
  const d = daysLeft(dateStr);
  if (!Number.isFinite(d) || d > 900) return null;
  if (d < 0) return 'expired';
  if (d <= 3) return 'soon';
  return 'valid';
}

// ---------------- iOS 原生开关（44px 触控区 + 31×51 视觉轨道） ----------------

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

interface ProbeState {
  checking: boolean;
  channels: Record<string, string> | null;
}

export default function McpApp() {
  const [states, setStates] = useState(() => allMcpStates());
  /** 展开的分组（默认全部收起，只展开第一个有开启项的分组） */
  const [openGroups, setOpenGroups] = useState<Set<McpCategory>>(() => {
    const snapshot = allMcpStates();
    const first = MCP_CATEGORY_ORDER.find((cat) => snapshot.some((s) => s.app.category === cat && s.on));
    return new Set<McpCategory>(first ? [first] : []);
  });
  /** 详情 Sheet 打开的工具 id */
  const [detailId, setDetailId] = useState<string | null>(null);
  /** Key 掩码快照（field → 打码值） + 输入态 + 保存中 + 消息（与设置页同后端契约） */
  const [keySaved, setKeySaved] = useState<Record<string, string>>({});
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [keyBusy, setKeyBusy] = useState<Record<string, boolean>>({});
  const [keyMsg, setKeyMsg] = useState<Record<string, string>>({});
  /** 通道探测 */
  const [probe, setProbe] = useState<ProbeState>({ checking: false, channels: null });

  const deliveryOn = enabledDeliveryMcps();

  // 挂载即拉 Key 掩码快照（保存后重拉，🟡→🟢 即时刷新）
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

  // Sheet 打开时 Esc 可关（可达性）
  useEffect(() => {
    if (!detailId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setDetailId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailId]);

  // ---- 工具三态判定（与设置页 keyStatusOf 同口径） ----
  const keyStatusOf = (app: McpAppDef): KeyStatus => {
    const kc = app.keyConfig;
    if (!kc) return 'ok';
    if (kc.kind === 'demo') return 'demo';
    if (kc.kind === 'free') return 'ok';
    if (kc.kind === 'auth') return 'auth';
    if (app.dataMode === 'demo') return 'demo';
    if (OPTIONAL_KEY_APPS.has(app.id)) return 'ok';
    const pending = (kc.fields || []).some((f) => !keySaved[f.field]);
    return pending ? 'pending' : 'ok';
  };

  const onCount = states.filter((s) => s.on).length;
  const allOn = states.length > 0 && states.every((s) => s.on);
  const pendingCount = states.filter(({ app }) => keyStatusOf(app) === 'pending').length;
  const authCount = states.filter(({ app }) => keyStatusOf(app) === 'auth').length;
  const demoCount = states.filter(({ app }) => keyStatusOf(app) === 'demo').length;
  const okCount = states.length - pendingCount - authCount - demoCount;

  const detail = useMemo(() => states.find((s) => s.app.id === detailId) ?? null, [states, detailId]);

  const toggle = (app: McpAppDef, v: boolean): void => {
    setMcpEnabled(app.id, v); // 即点即存 + 真机网关防抖同步（mcp-state 自带）
    setStates((prev) => prev.map((s) => (s.app.id === app.id ? { ...s, on: v } : s)));
  };

  /** 「全部」总开关：一键开/关全部 MCP（逐个写入 mcp-state，防抖同步一次推送） */
  const toggleAll = (v: boolean): void => {
    for (const s of states) setMcpEnabled(s.app.id, v);
    setStates((prev) => prev.map((s) => ({ ...s, on: v })));
    toast.success(v ? `已开启全部 ${states.length} 个 MCP` : '已关闭全部 MCP');
  };

  const toggleGroup = (cat: McpCategory): void => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  // ---- 通道可用性探测（GET /api/mcp-proxy?probe=1，与设置页同一接口） ----
  const runProbe = async (): Promise<void> => {
    setProbe({ checking: true, channels: probe.channels });
    try {
      const res = await fetch('/api/mcp-proxy?probe=1', { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; channels?: Record<string, string> };
      const channels = data.channels || {};
      setProbe({ checking: false, channels });
      const total = Object.keys(channels).length;
      if (total === 0) {
        toast.error('通道探测失败：服务端未返回通道数据');
        return;
      }
      const fails = Object.entries(channels).filter(([, v]) => v.includes('异常') || v.includes('不可达'));
      if (fails.length === 0) {
        toast.success(`通道检测完成：${total}/${total} 在线`);
      } else {
        toast.warning(`通道检测：${fails.length}/${total} 异常（${fails.map(([k]) => PROBE_LABELS[k] || k).join('、')}）`);
      }
    } catch (e) {
      setProbe({ checking: false, channels: probe.channels });
      toast.error(`探测失败：${e instanceof Error ? e.message : '网络错误'}`);
    }
  };

  // ---- 保存某工具的 Key（只传本工具的字段，与设置页 saveToolKeys 同后端契约） ----
  const saveToolKeys = async (app: McpAppDef): Promise<void> => {
    const kc = app.keyConfig;
    if (!kc || kc.kind !== 'key' || !kc.fields) return;
    const payload: Record<string, string> = {};
    for (const f of kc.fields) {
      const v = keyInputs[f.field]?.trim();
      if (v) payload[f.field] = v;
      if (f.dateField) {
        const d = keyInputs[f.dateField]?.trim();
        if (d) payload[f.dateField] = d;
      }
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
        setKeyInputs((prev) => {
          const next = { ...prev };
          for (const f of kc.fields!) {
            delete next[f.field];
            if (f.dateField) delete next[f.dateField];
          }
          return next;
        });
        setKeyMsg((m) => ({ ...m, [app.id]: data.text || '已保存（即时生效，无需重启）' }));
        await refreshKeys(); // 🟡→🟢 即时刷新
      } else {
        setKeyMsg((m) => ({ ...m, [app.id]: data.error || '保存失败' }));
      }
    } catch (e) {
      setKeyMsg((m) => ({ ...m, [app.id]: e instanceof Error ? e.message : '保存失败' }));
    } finally {
      setKeyBusy((b) => ({ ...b, [app.id]: false }));
    }
  };

  const setFieldInput = (field: string, v: string): void => {
    setKeyInputs((prev) => ({ ...prev, [field]: v }));
  };

  return (
    <IOSScreen className={`${PAGE_BG} relative! text-zinc-800! dark:text-zinc-100!`}>
      {/* 液体玻璃氛围光斑（装饰，不挡交互） */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-16 z-0 h-64 w-64 rounded-full bg-[#C7D2FE]/40 blur-3xl dark:bg-[#7C5CFF]/10" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 top-44 z-0 h-56 w-56 rounded-full bg-[#FBCFE8]/50 blur-3xl dark:bg-[#EC4899]/10" />

      {/* 顶部玻璃导航栏 + 状态汇总胶囊行 */}
      <header className="z-20 shrink-0 border-b border-white/40 bg-white/50 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-white/[0.06]">
        <nav className="flex h-14 items-center gap-1 px-2" aria-label="MCP 顶栏">
          <BackToHome className="static!" />
          <div className="ml-1.5 min-w-0 flex-1">
            <h1 className="text-[20px] font-bold leading-none tracking-tight">MCP</h1>
            <p className="mt-1 truncate text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
              模型上下文协议 · {onCount}/{states.length} 开启
            </p>
          </div>
          {/* 「全部」开关胶囊：一键开/关全部 MCP */}
          <button
            type="button"
            role="switch"
            aria-checked={allOn}
            aria-label="全部 MCP 总开关"
            onClick={() => toggleAll(!allOn)}
            className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-white/60 pl-3.5 pr-1.5 ring-1 ring-white/50 backdrop-blur-md transition active:scale-[0.97] dark:bg-white/[0.08] dark:ring-white/[0.10]"
          >
            <span className="text-[12.5px] font-semibold text-zinc-600 dark:text-zinc-300">全部</span>
            <span
              aria-hidden="true"
              className={`relative block h-[27px] w-[46px] rounded-full transition-colors duration-200 ${
                allOn ? 'bg-[#34C759]' : 'bg-black/20 dark:bg-white/25'
              }`}
            >
              <span
                className={`absolute left-[2px] top-[2px] block h-[23px] w-[23px] rounded-full bg-white shadow-[0_2px_4px_rgba(0,0,0,0.2)] transition-transform duration-200 ${
                  allOn ? 'translate-x-[19px]' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </nav>
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2.5" aria-label="通道状态汇总">
          <span className={CHIP}>
            <span className="h-[7px] w-[7px] rounded-full bg-[#34C759]" aria-hidden="true" />
            {okCount} 正常
          </span>
          {pendingCount > 0 ? (
            <span className={CHIP}>
              <span className="h-[7px] w-[7px] rounded-full bg-amber-400" aria-hidden="true" />
              {pendingCount} 待配Key
            </span>
          ) : null}
          {authCount > 0 ? (
            <span className={CHIP}>
              <span className="h-[7px] w-[7px] rounded-full bg-zinc-400" aria-hidden="true" />
              {authCount} 授权
            </span>
          ) : null}
          {demoCount > 0 ? (
            <span className={CHIP}>
              <span className="h-[7px] w-[7px] rounded-full bg-amber-300" aria-hidden="true" />
              {demoCount} 演示
            </span>
          ) : null}
          {deliveryOn.length > 0 ? (
            <span className={CHIP}>
              <span aria-hidden="true">🍔</span>外卖接管 {deliveryOn.length}
            </span>
          ) : null}
        </div>
      </header>

      {/* 分组折叠列表（滚动区） */}
      <main className="no-scrollbar relative z-10 flex-1 overflow-y-auto px-4 pb-6 pt-4" aria-label="MCP 工具分组列表">
        {MCP_CATEGORY_ORDER.map((cat) => {
          const items = states.filter((s) => s.app.category === cat);
          if (items.length === 0) return null;
          const groupOn = items.filter((s) => s.on).length;
          const open = openGroups.has(cat);
          return (
            <section key={cat} className="mb-3" aria-label={`${MCP_CATEGORY_LABELS[cat]}分组`}>
              {/* 分组头胶囊：分类名 + 开启数/总数 + 旋转箭头 */}
              <button
                type="button"
                onClick={() => toggleGroup(cat)}
                aria-expanded={open}
                aria-label={`分组 ${MCP_CATEGORY_LABELS[cat]}，${items.length} 个工具，已开启 ${groupOn} 个`}
                className={`flex min-h-[52px] w-full items-center gap-3 p-4 text-left transition active:scale-[0.98] ${GLASS} rounded-2xl`}
              >
                <span
                  className="h-[10px] w-[10px] shrink-0 rounded-full shadow-[0_2px_6px_rgba(0,0,0,0.18)]"
                  style={{ backgroundColor: items[0]?.app.tone || '#A78BFA' }}
                  aria-hidden="true"
                />
                <span className="text-[15px] font-semibold">{MCP_CATEGORY_LABELS[cat]}</span>
                <span className="ml-auto flex items-center gap-1.5">
                  <span className="rounded-full bg-black/[0.05] px-2 py-[2px] text-[11px] font-medium text-zinc-500 dark:bg-white/[0.08] dark:text-zinc-400">
                    {groupOn}/{items.length}
                  </span>
                  <ChevronDown
                    className={`h-[18px] w-[18px] shrink-0 text-zinc-400 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                </span>
              </button>

              {/* 折叠动画：grid-rows 0fr→1fr + 透明度 */}
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                  open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                }`}
              >
                <div className="overflow-hidden">
                  <div className="flex flex-col gap-3 pt-3">
                    {items.map(({ app, on }) => {
                      const status = keyStatusOf(app);
                      return (
                        <div
                          key={app.id}
                          className={`flex min-h-[72px] items-center gap-3 rounded-2xl p-4 transition active:scale-[0.98] ${GLASS}`}
                        >
                          {/* 工具行主体（点击弹详情 Sheet；开关区独立不冒泡） */}
                          <button
                            type="button"
                            onClick={() => setDetailId(app.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            aria-label={`${app.name}，${
                              status === 'ok' ? '正常' : status === 'pending' ? '待配置 Key' : status === 'demo' ? '演示数据' : '待授权'
                            }，点按查看详情`}
                          >
                            <span className="relative shrink-0">
                              <span
                                className="grid h-11 w-11 place-items-center rounded-[14px] text-[21px] shadow-[0_4px_12px_rgba(0,0,0,0.16),inset_0_1px_0_rgba(255,255,255,0.4)]"
                                style={{ background: iconGradient(app, on) }}
                                aria-hidden="true"
                              >
                                {app.icon}
                              </span>
                              {status === 'pending' ? (
                                <span
                                  className="absolute -right-[3px] -top-[3px] h-[11px] w-[11px] rounded-full border-2 border-white bg-[#FF9500] dark:border-[#1C1C24]"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex w-full items-center gap-1.5">
                                <span className={`truncate text-[15px] font-semibold ${on ? '' : 'text-zinc-400 dark:text-zinc-500'}`}>
                                  {app.name}
                                </span>
                                {status === 'demo' ? (
                                  <span className="shrink-0 rounded-full bg-amber-200/80 px-1.5 py-[1px] text-[9.5px] font-bold text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                                    演示数据
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-0.5 block w-full truncate text-[11.5px] leading-tight text-zinc-500 dark:text-zinc-400">
                                {app.desc}
                              </span>
                            </span>
                          </button>
                          <McpSwitch on={on} onChange={(v) => toggle(app, v)} label={`${app.name} MCP 开关`} />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          );
        })}

        <p className="px-1 pt-1 text-[10.5px] leading-[1.7] text-zinc-400 dark:text-zinc-500">
          开着的 AI 能用（结合人设记忆主动调用），关着的 AI 完全不知道它存在。开关即点即存、下一轮生效（真机微信/QQ 同步）。「无需Key」≠「真实数据」：演示数据卡片带黄角标，链接以真机实测为准。
        </p>
      </main>

      {/* 底部固定「通道检测」玻璃胶囊 */}
      <footer className="z-20 shrink-0 px-4 pb-3 pt-1">
        <div className={`flex items-center gap-3 rounded-full p-2 pl-4 ${GLASS}`}>
          <Wifi className="h-[18px] w-[18px] shrink-0 text-[#9D5CFF] dark:text-[#C4A6FF]" strokeWidth={2.2} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold leading-tight">通道可用性检测</p>
            {probe.channels ? (
              <div className="mt-1 flex flex-wrap gap-1" aria-label="通道探测结果">
                {Object.entries(probe.channels).map(([k, v]) => {
                  const bad = v.includes('异常') || v.includes('不可达');
                  return (
                    <span key={k} title={`${PROBE_LABELS[k] || k}：${v}`} className={CHIP}>
                      <span className={`h-[6px] w-[6px] rounded-full ${bad ? 'bg-[#FF3B30]' : 'bg-[#34C759]'}`} aria-hidden="true" />
                      {PROBE_LABELS[k] || k}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="mt-0.5 truncate text-[11px] leading-tight text-zinc-500 dark:text-zinc-400">
                真实探测 8 个服务端通道（搜索/高德/天气/热搜/快递/汇率/12306/B站）
              </p>
            )}
          </div>
          <button
            type="button"
            data-testid="mcp-probe-btn"
            disabled={probe.checking}
            onClick={() => void runProbe()}
            className={`h-11 shrink-0 px-5 text-[13px] font-semibold ${PRIMARY_BTN}`}
            aria-label="检测通道可用性"
          >
            {probe.checking ? '检测中…' : '检测'}
          </button>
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
            keySaved={keySaved}
            keyInputs={keyInputs}
            keyBusy={keyBusy[detail.app.id] === true}
            keyMsg={keyMsg[detail.app.id] || ''}
            onFieldInput={setFieldInput}
            onSaveKeys={() => void saveToolKeys(detail.app)}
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
  keySaved,
  keyInputs,
  keyBusy,
  keyMsg,
  onFieldInput,
  onSaveKeys,
}: {
  app: McpAppDef;
  on: boolean;
  onClose: () => void;
  keySaved: Record<string, string>;
  keyInputs: Record<string, string>;
  keyBusy: boolean;
  keyMsg: string;
  onFieldInput: (field: string, v: string) => void;
  onSaveKeys: () => void;
}) {
  const kc = app.keyConfig;
  const isKeyKind = kc?.kind === 'key';
  const optionalKey = OPTIONAL_KEY_APPS.has(app.id);
  const keyPending =
    isKeyKind === true && !optionalKey && (kc?.fields || []).some((f) => !keySaved[f.field]);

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
        {/* 头部：大图标 + 名称 + 关闭 */}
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
          {/* 元信息胶囊：通道 / 工具名 / 数据口径 */}
          <div className="flex flex-wrap gap-1.5">
            <span className={CHIP}>{TRANSPORT_LABEL[app.transport]}</span>
            <span className={`${CHIP} font-mono`}>{app.toolName}</span>
            {app.dataMode === 'demo' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-200/70 px-2.5 py-[3px] text-[11px] font-bold text-amber-800 ring-1 ring-amber-300/50 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/20">
                演示数据
              </span>
            ) : app.dataMode === 'real' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-200/70 px-2.5 py-[3px] text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-300/50 dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/20">
                真实数据
              </span>
            ) : (
              <span className={CHIP}>数据视配置而定</span>
            )}
          </div>
          <p className="mt-2 text-[11.5px] text-zinc-500 dark:text-zinc-400">提供方：{app.provider}</p>

          {/* 长描述 */}
          <p className="mt-3 text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">{app.longDesc}</p>

          {/* 外卖互斥提示（delivery 类） */}
          {app.category === 'delivery' ? (
            <p className="mt-3 rounded-2xl bg-fuchsia-100/60 px-4 py-2.5 text-[11.5px] font-medium leading-relaxed text-fuchsia-800 ring-1 ring-fuchsia-200/60 dark:bg-fuchsia-400/10 dark:text-fuchsia-300 dark:ring-fuchsia-400/20">
              外卖互斥：开启后 AI 不再使用网站内置美团/淘宝下单，改用本 MCP 发下单卡片；全部关闭后自动恢复。
            </p>
          ) : null}

          {/* Key 配置区（kind='key'：输入框 + 保存，与设置页同一后端 API） */}
          {kc && kc.kind === 'key' && kc.fields ? (
            <section className={`mt-4 rounded-2xl p-4 ${GLASS}`} aria-label="Key 配置">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold">
                <KeyRound className="h-4 w-4 text-[#9D5CFF] dark:text-[#C4A6FF]" strokeWidth={2.2} aria-hidden="true" />
                {keyPending ? (
                  <span className="text-amber-600 dark:text-amber-400">待配置 Key（当前功能降级，配置后即时恢复）</span>
                ) : optionalKey ? (
                  <span className="text-zinc-500 dark:text-zinc-400">Key 可选（不配走免费源/卡片链路）</span>
                ) : (
                  <span className="text-emerald-600 dark:text-emerald-400">Key 已配置（存服务器，即时生效）</span>
                )}
              </p>
              {app.envKey ? (
                <p className="mt-1 text-[10.5px] text-zinc-400">环境变量参考：{app.envKey}</p>
              ) : null}

              {kc.fields.map((f) => {
                const saved = keySaved[f.field] || '';
                const dateSaved = f.dateField ? keySaved[f.dateField] || '' : '';
                const expiry = f.dateField ? expiryState(dateSaved) : null;
                return (
                  <div key={f.field} className="mt-3">
                    <p className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium">
                      {f.label}
                      {saved && f.dateField ? (
                        <span
                          className={`rounded-full px-1.5 py-[1px] text-[10px] font-medium ${
                            expiry === 'expired'
                              ? 'bg-red-100 text-red-600 dark:bg-red-400/15 dark:text-red-400'
                              : expiry === 'soon'
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
                          }`}
                        >
                          {expiry === 'expired' ? '已过期' : expiry === 'soon' ? `约 ${Math.max(1, daysLeft(dateSaved))} 天后到期` : `有效期至 ${dateSaved}`}
                        </span>
                      ) : null}
                    </p>
                    {f.hint ? <p className="mt-0.5 text-[10.5px] leading-snug text-zinc-400">{f.hint}</p> : null}
                    {saved ? (
                      <p className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] text-zinc-500 dark:bg-white/[0.06] dark:text-zinc-400">
                        <span className="truncate">已保存：{saved}</span>
                      </p>
                    ) : null}
                    <input
                      type="password"
                      value={keyInputs[f.field] || ''}
                      onChange={(e) => onFieldInput(f.field, e.target.value)}
                      placeholder={saved ? '输入新 Key 覆盖（留空保持原配置）' : '粘贴 Key 后点保存'}
                      className={`mt-1.5 ${INPUT_CLS}`}
                      aria-label={f.label}
                    />
                    {f.dateField ? (
                      <input
                        type="date"
                        value={keyInputs[f.dateField] || ''}
                        onChange={(e) => f.dateField && onFieldInput(f.dateField, e.target.value)}
                        className={`mt-2 ${INPUT_CLS}`}
                        aria-label="Key 有效期日期"
                      />
                    ) : null}
                    {expiry === 'soon' || expiry === 'expired' ? (
                      <p className="mt-1.5 rounded-xl bg-amber-100/70 px-3 py-1.5 text-[10.5px] font-medium text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">
                        {expiry === 'expired' ? '已过期：请到开放平台重新申请并更新' : `3 天内到期（${dateSaved}）：记得续期，过期后降级演示口径`}
                      </p>
                    ) : null}
                    {f.applyUrl ? (
                      <a
                        href={f.applyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1.5 inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#9D5CFF] transition active:opacity-70 dark:text-[#C4A6FF]"
                      >
                        {f.applyText || '免费申请'}
                        <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                );
              })}

              <div className="mt-3.5 flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={keyBusy}
                  onClick={onSaveKeys}
                  className={`h-11 px-5 text-[13px] font-semibold ${PRIMARY_BTN}`}
                  aria-label={`保存 ${app.name} 的 Key`}
                >
                  {keyBusy ? '保存中…' : '保存（即时生效）'}
                </button>
                {keyMsg ? <p className="min-w-0 flex-1 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">{keyMsg}</p> : null}
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-zinc-400">
                存服务器数据库、打码显示、保存需要管理员登录；留空项保持原配置。
              </p>
            </section>
          ) : null}

          {/* 免费直连提示（kind='free'） */}
          {kc && kc.kind === 'free' ? (
            <p className="mt-4 rounded-2xl bg-emerald-100/60 px-4 py-2.5 text-[11.5px] font-medium leading-relaxed text-emerald-800 ring-1 ring-emerald-200/60 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/20">
              🟢 官方/免费直连 · 无需配置，开箱即用
            </p>
          ) : null}

          {/* 演示数据黄条（kind='demo' · 机主令口径：「无需Key」≠「真实数据」） */}
          {kc && kc.kind === 'demo' ? (
            <p className="mt-4 rounded-2xl bg-amber-100/70 px-4 py-2.5 text-[11.5px] font-medium leading-relaxed text-amber-800 ring-1 ring-amber-200/60 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/20">
              🟡 社区开源 · 演示数据 · 未接官方凭证，结果仅供参考，链接可能失效
            </p>
          ) : null}

          {/* 授权类（kind='auth'：状态 + 接入指引） */}
          {kc && kc.kind === 'auth' ? (
            <div className="mt-4 rounded-2xl bg-zinc-100/70 px-4 py-2.5 ring-1 ring-zinc-200/60 dark:bg-white/[0.05] dark:ring-white/[0.08]">
              <p className="text-[11.5px] font-medium leading-relaxed text-zinc-600 dark:text-zinc-300">⚫ {kc.authHint}</p>
              {kc.authUrl ? (
                <a
                  href={kc.authUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#9D5CFF] transition active:opacity-70 dark:text-[#C4A6FF]"
                >
                  查看接入方式
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                </a>
              ) : null}
            </div>
          ) : null}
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
