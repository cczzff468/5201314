'use client';

/**
 * MCP App 跳转卡片气泡（v2.7.0 MCP 应用中心配套）。
 *
 * AI 调用外卖/地图/小红书/B站等 MCP 成功后，execMcpTool 自动往会话里推
 * kind:'mcpcard' 消息（pushMcpCard），渲染成本卡片：
 * - 应用图标芯片（App 品牌色渐变 + lucide 图标）+ App 名 + MCP 徽标；
 * - 标题 + 结果摘要 + 动作词徽标；
 * - 「打开 XX ›」CTA——点击直达对应 App：
 *   原生壳（Capacitor）里先试 App 深链 scheme（2.2s 内没切走再兜底网页链接），
 *   纯网页环境直接新标签打开 https 链接（手机浏览器上很多是 App 的 Universal Link，
 *   一样会唤起 App）。
 * - 样式与 WebLinkBubble 同族（252px 宽白卡 + 箭头小方块），双向 side。
 */

import { useRef, useState } from 'react';
import {
  Bike,
  BookHeart,
  BookOpen,
  CarTaxiFront,
  Coffee,
  Flame,
  Globe,
  HardDrive,
  ListChecks,
  Map,
  MapPinned,
  MapPin,
  Plane,
  TrainFront,
  Tv,
  UtensilsCrossed,
  TestTube2,
  ArrowUpRight,
  type LucideIcon,
} from 'lucide-react';

export interface McpCardBubbleData {
  appId: string;
  appName: string;
  title: string;
  desc: string;
  badge?: string;
  kind: 'delivery' | 'map' | 'content' | 'travel' | 'info';
  link: string;
  scheme?: string;
  tone: string;
}

/** appId → lucide 图标（与 mcp-apps 注册表对应） */
const APP_ICONS: Record<string, LucideIcon> = {
  amap: MapPin,
  baidumap: Map,
  tencentmap: MapPinned,
  luckin: Coffee,
  paotui: Bike,
  mcd: UtensilsCrossed,
  didi: CarTaxiFront,
  xiaohongshu: BookHeart,
  bilibili: Tv,
  weread: BookOpen,
  aihot: Flame,
  train12306: TrainFront,
  tuniu: Plane,
  variflight: Plane,
  dida: ListChecks,
  baidunetdisk: HardDrive,
  websearch: Globe,
  playwright: TestTube2,
};

/** 卡片形态 → CTA 副色 */
const KIND_HINT: Record<McpCardBubbleData['kind'], string> = {
  delivery: '去完成支付 ›',
  map: '打开地图查看 ›',
  content: '进 App 看详情 ›',
  travel: '去查询 / 下单 ›',
  info: '查看详情 ›',
};

function darken(tone: string): string {
  // 品牌色深化一档做渐变尾色（十六进制手工降亮，避免引入色彩库）
  const m = tone.replace('#', '');
  if (m.length !== 6) return tone;
  const r = Math.max(0, parseInt(m.slice(0, 2), 16) - 36);
  const g = Math.max(0, parseInt(m.slice(2, 4), 16) - 36);
  const b = Math.max(0, parseInt(m.slice(4, 6), 16) - 36);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function McpCardBubble({ data, side = 'left' }: { data: McpCardBubbleData; side?: 'left' | 'right' }) {
  const [opening, setOpening] = useState(false);
  const opened = useRef(false);
  const Icon = APP_ICONS[data.appId] ?? Globe;
  const tone = /^#[0-9a-fA-F]{6}$/.test(data.tone) ? data.tone : '#5E5CE6';
  const grad = `linear-gradient(135deg, ${tone}, ${darken(tone)})`;
  const hint = KIND_HINT[data.kind] ?? '打开查看 ›';

  const jump = (): void => {
    if (opened.current) return; // 已在跳转中：防连点双开
    opened.current = true;
    setOpening(true);
    const isNative = typeof window !== 'undefined' && !!(window as unknown as { AIPhoneNative?: unknown }).AIPhoneNative;
    if (isNative && data.scheme) {
      // 原生壳：先试深链 scheme；2.2s 内页面没被切走（App 没装/唤不起）→ 兜底网页
      let left = true;
      const onHide = (): void => {
        left = false;
      };
      document.addEventListener('visibilitychange', onHide, { once: true });
      try {
        window.location.href = data.scheme;
      } catch {
        /* scheme 非法：走兜底 */
      }
      window.setTimeout(() => {
        document.removeEventListener('visibilitychange', onHide);
        if (left && document.visibilityState === 'visible') window.open(data.link, '_blank', 'noopener');
        setOpening(false);
        opened.current = false;
      }, 2_200);
      return;
    }
    // 网页环境：新标签打开（https 链接，移动端多为 Universal Link 会直接唤起 App）
    window.open(data.link, '_blank', 'noopener');
    window.setTimeout(() => {
      setOpening(false);
      opened.current = false;
    }, 600);
  };

  return (
    <div
      data-testid="mcp-card-bubble"
      role="button"
      aria-label={`${data.appName}·MCP卡片：${data.title}，点击跳转 ${data.appName}`}
      onClick={jump}
      className="relative block w-[252px] cursor-pointer rounded-[14px] bg-white p-3 text-left shadow-[0_5px_16px_rgba(0,0,0,0.10)] transition-transform duration-150 active:scale-[0.97]"
    >
      {/* 箭头指向头像侧（我发出 → 右；AI 发来 → 左） */}
      <span aria-hidden="true" className={`absolute top-[13px] h-[11px] w-[11px] rotate-45 rounded-[2px] bg-white ${side === 'left' ? '-left-[4px]' : '-right-[4px]'}`} />

      {/* 头部：应用图标芯片 + App 名 + MCP 徽标 */}
      <span className="flex items-center gap-2">
        <span
          className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] text-white shadow-[0_2px_6px_rgba(0,0,0,0.14)]"
          style={{ background: grad }}
        >
          <Icon className="h-[15px] w-[15px]" strokeWidth={2.2} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-black/70">{data.appName}</span>
        <span className="shrink-0 rounded-[5px] bg-black/[0.055] px-[5px] py-[1.5px] text-[9.5px] font-semibold tracking-wide text-black/45">
          MCP
        </span>
      </span>

      {/* 标题 + 摘要 */}
      <p className="mt-2 line-clamp-2 text-[13.5px] font-bold leading-[1.4] text-black/90">{data.title}</p>
      {data.desc ? <p className="mt-1 line-clamp-2 text-[12px] leading-[1.5] text-black/55">{data.desc}</p> : null}

      {/* CTA 底条 */}
      <span className="mt-2 flex items-center gap-1 border-t border-black/[0.06] pt-1.5" style={{ color: tone }}>
        <ArrowUpRight className="h-[11px] w-[11px] shrink-0" strokeWidth={2.6} />
        <span className="truncate text-[11px] font-semibold">{opening ? '正在打开…' : `${hint.replace(' ›', '')} · ${data.appName} ›`}</span>
      </span>
    </div>
  );
}
