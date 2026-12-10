'use client';

/**
 * ============================================================================
 * MCP 跳转卡片气泡（v5.1 · 付款确认卡分区布局 + 通用卡片）
 * ============================================================================
 *
 * 两套渲染：
 * 1. data.payCard 存在（麦当劳下单路径）→ 【付款确认卡】（机主令【二】视觉重设计）：
 *    - 顶部品牌色头部条：logo + 门店名(+距离) + 取餐方式点选切换（到店取餐/麦乐送外送）
 *    - 品项列表：每行 [缩略图(官方图/品类图标)] 名称×数量 单价；浅灰分割线
 *    - 优惠行（绿色高亮：已省 ¥XX）；小计/配送费/合计右对齐（合计加粗放大）
 *      ——拿不到的字段【直接隐藏该行】；合计旁仅保留小字「金额以官方结算页为准」
 *    - 底部：取消订单(左灰字) + 去付款(右主按钮·品牌黄·圆角)；订单号缩小次要位
 *    - 圆角16px、投影柔和；全卡零内部术语（Token/链路/MCP 字样）
 *    - 黄标「演示数据」只在 source=demo（真拿不到官方数据）时显示
 * 2. 其余 → 通用 MCP 卡片（图标块+标题+摘要+跳转按钮+刷新/取消/详情）。
 *
 * 点击统一交 card-link-router 唯一收口（原样透传，禁止自拼 scheme）。
 * 付款卡跳转：webUrl（官方返回链接优先，其次官方点餐页）直开——不带包名强制拉起
 * （麦当劳 App 对官网域只回主页，浏览器开官方点餐页才能真的选餐/看价/支付）。
 */

import { useState } from 'react';
import { ArrowUpRight, Bike, ChevronDown, ChevronUp, RefreshCw, Store, Ticket, UtensilsCrossed, XCircle } from 'lucide-react';
import { openCardLink } from '@/lib/ios/card-link-router';
import { updateMcpCardBubble, cardPkgsOf, refreshCardPkgOverrides, type McpAppCardData, type McpPayCardData } from '@/lib/ios/mcp-card';
import { execMcpTool } from '@/lib/ios/mcp-client';
import { McpGlyph } from '@/components/apps/mcp-icon';

/** 麦当劳品牌色（注册表 tone 为图标主色；头部条/按钮用官方红黄） */
const MCD_RED = '#DA291C';
const MCD_YELLOW = '#FFC72C';

const yuan = (n: number): string => (Number.isInteger(n) ? `¥${n}` : `¥${n.toFixed(1)}`);

/** 品项缩略图：官方返回图 → 真图；没有 → 品类图标（品牌色浅底） */
function PayItemThumb({ img, tone }: { img?: string; tone: string }) {
  if (img && /^https?:\/\//i.test(img)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={img}
        alt="菜品图"
        loading="lazy"
        referrerPolicy="no-referrer"
        className="h-[40px] w-[40px] shrink-0 rounded-[9px] object-cover"
        onError={(e): void => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
        }}
      />
    );
  }
  return (
    <span
      className="grid h-[40px] w-[40px] shrink-0 place-items-center rounded-[9px]"
      style={{ backgroundColor: `${tone}14`, color: tone }}
      aria-hidden="true"
    >
      <UtensilsCrossed className="h-[17px] w-[17px]" strokeWidth={1.9} />
    </span>
  );
}

/**
 * 付款确认卡（机主令【二】分区布局）：头部品牌条 / 品项 / 金额 / 底部操作栏。
 */
function McpPayCardView({
  data,
  pay,
  sessionKey,
  msgId,
  onCancel,
}: {
  data: McpAppCardData;
  pay: McpPayCardData;
  sessionKey: string;
  msgId: string;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<'pickup' | 'delivery'>(pay.mode || 'pickup');
  const isMcd = data.mcpId === 'mcd';
  const brand = isMcd ? MCD_RED : data.tone;
  const btnBg = isMcd ? MCD_YELLOW : data.tone;
  const btnFg = isMcd ? '#3B2A00' : '#FFFFFF';
  const canCancel = !!(data.actions?.includes('cancel') && !data.cancelled && sessionKey && msgId);
  const itemCount = pay.items.reduce((acc, it) => acc + (it.qty || 1), 0);

  const open = (): void => {
    if (data.cancelled) return;
    // 官方返回链接（原样透传）优先；否则官方点餐页——不带包名（App 对官网域只回主页，
    // 浏览器开官方点餐页才能真的选餐/看价/支付）。
    openCardLink({
      mcpId: data.mcpId,
      appLink: '',
      webUrl: data.linkOverride || data.webUrl,
      pkg: '',
      pkgAlt: '',
    });
  };

  // 外送模式才显示配送费行（拿不到 → 隐藏）；到店取餐无配送费
  const showFee = mode === 'delivery' && pay.deliveryFee != null;
  const total = mode === 'delivery' && pay.total == null && pay.subtotal != null && pay.deliveryFee != null
    ? pay.subtotal + pay.deliveryFee
    : pay.total;

  return (
    <div
      data-testid="mcp-pay-card-bubble"
      role="button"
      aria-label={`订单卡片：共${itemCount}件，点击去付款`}
      onClick={open}
      className="relative block w-[288px] cursor-pointer overflow-hidden rounded-[16px] bg-white text-left shadow-[0_10px_28px_rgba(0,0,0,0.12)] transition-transform duration-150 active:scale-[0.98]"
    >
      {/* 顶部：品牌色头部条（logo + 店名 + 距离 + 演示角标） */}
      <div className="flex items-center gap-2 px-3.5 py-2.5" style={{ backgroundColor: brand }}>
        <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] bg-white/20 text-white" aria-hidden="true">
          <McpGlyph mcpId={data.mcpId} className="h-[15px] w-[15px]" strokeWidth={2.1} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-bold leading-[1.25] text-white">
            {pay.store ? pay.store : isMcd ? '麦当劳' : data.appName}
          </span>
          {pay.storeDistance ? (
            <span className="block text-[10.5px] leading-[1.3] text-white/75">距离 {pay.storeDistance}</span>
          ) : null}
        </span>
        {data.source === 'demo' ? (
          <span
            data-testid="mcp-card-demo-badge"
            className="shrink-0 rounded-[5px] bg-white/95 px-[6px] py-[2px] text-[10px] font-bold leading-[1.3]"
            style={{ color: '#8A6D00', backgroundColor: '#FFF3CD' }}
            title="演示数据：未接官方凭证，结果仅供参考"
          >
            演示数据
          </span>
        ) : data.cancelled ? (
          <span className="shrink-0 rounded-[5px] bg-black/30 px-[6px] py-[2px] text-[10px] font-bold leading-[1.3] text-white">已取消</span>
        ) : null}
      </div>

      {/* 取餐方式：点选切换（不放括号说明） */}
      <div className="flex items-center gap-1.5 px-3.5 pt-2.5">
        {(['pickup', 'delivery'] as const).map((m) => {
          const active = mode === m;
          return (
            <button
              key={m}
              type="button"
              onClick={(e): void => {
                e.stopPropagation();
                setMode(m);
              }}
              aria-pressed={active}
              className={`flex items-center gap-[3px] rounded-full px-[9px] py-[3px] text-[10.5px] font-semibold transition-colors ${
                active ? 'text-white' : 'bg-black/[0.05] text-black/50'
              }`}
              style={active ? { backgroundColor: brand } : undefined}
            >
              {m === 'pickup' ? <Store className="h-[10px] w-[10px]" strokeWidth={2.3} /> : <Bike className="h-[10px] w-[10px]" strokeWidth={2.3} />}
              {m === 'pickup' ? '到店取餐' : '麦乐送外送'}
            </button>
          );
        })}
      </div>

      {/* 品项列表：每行 [缩略图] 名称×数量 单价；浅灰分割线 */}
      <div className="px-3.5 pt-2">
        {pay.items.slice(0, 8).map((it, i) => (
          <div key={`${it.name}-${i}`} className={`flex items-center gap-2.5 py-[7px] ${i > 0 ? 'border-t border-black/[0.05]' : ''}`}>
            <PayItemThumb img={it.img} tone={brand} />
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-[1.35] text-black/85">
              {it.name}
              {it.qty > 1 ? <span className="text-black/40"> ×{it.qty}</span> : null}
            </span>
            <span className={`shrink-0 text-[12.5px] font-semibold ${it.price != null ? 'text-black/85' : 'text-black/25'}`}>
              {it.price != null ? yuan(it.price * it.qty) : '—'}
            </span>
          </div>
        ))}
      </div>

      {/* P1 机主令「点单卡片自动预填偏好」：口味备注行（savePreference 存的 food/drink
          域偏好自动附上，如「口味备注：热饮要热的、蛋要现做的」）；无偏好 → 整行隐藏 */}
      {pay.prefNote ? (
        <div className="mx-3.5 mt-1.5 flex items-center gap-1.5 rounded-[9px] bg-[#FFF8E6] px-2.5 py-[6px]">
          <UtensilsCrossed className="h-[12px] w-[12px] shrink-0 text-[#8A6D00]" strokeWidth={2.2} aria-hidden="true" />
          <span className="min-w-0 flex-1 text-[11px] font-medium leading-[1.4] text-[#8A6D00]">
            口味备注：{pay.prefNote}
          </span>
        </div>
      ) : null}

      {/* 优惠行（绿色高亮）：官方券/活动；拿不到 → 整行隐藏 */}
      {pay.couponSaved != null && pay.couponSaved > 0 ? (
        <div className="mx-3.5 mt-1 flex items-center gap-1.5 rounded-[9px] bg-[#EAF7EC] px-2.5 py-[6px]">
          <Ticket className="h-[12px] w-[12px] shrink-0 text-[#1F9D3B]" strokeWidth={2.2} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-[#1F9D3B]">{pay.coupon || '已享优惠'}</span>
          <span className="shrink-0 text-[11.5px] font-bold text-[#1F9D3B]">已省 ¥{pay.couponSaved}</span>
        </div>
      ) : pay.coupon ? (
        <div className="mx-3.5 mt-1 flex items-center gap-1.5 rounded-[9px] bg-[#EAF7EC] px-2.5 py-[6px]">
          <Ticket className="h-[12px] w-[12px] shrink-0 text-[#1F9D3B]" strokeWidth={2.2} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-[#1F9D3B]">{pay.coupon}</span>
        </div>
      ) : null}

      {/* 金额区：小计/配送费右对齐；合计加粗放大（拿不到 → 该行隐藏） */}
      <div className="px-3.5 pb-1 pt-2">
        {pay.subtotal != null ? (
          <div className="flex items-baseline justify-between py-[2px]">
            <span className="text-[11.5px] text-black/45">小计</span>
            <span className="text-[11.5px] font-medium text-black/70">{yuan(pay.subtotal)}</span>
          </div>
        ) : null}
        {showFee ? (
          <div className="flex items-baseline justify-between py-[2px]">
            <span className="text-[11.5px] text-black/45">配送费</span>
            <span className="text-[11.5px] font-medium text-black/70">{pay.deliveryFee! > 0 ? yuan(pay.deliveryFee!) : '免配送费'}</span>
          </div>
        ) : null}
        {total != null ? (
          <div className="flex items-baseline justify-between pt-1">
            <span className="text-[12.5px] font-semibold text-black/70">合计</span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-[9.5px] text-black/35">金额以官方结算页为准</span>
              <span className="text-[18px] font-extrabold leading-none text-black/90">{yuan(total)}</span>
            </span>
          </div>
        ) : (
          <div className="flex items-baseline justify-between py-1">
            <span className="text-[12.5px] font-semibold text-black/70">合计</span>
            <span className="text-[9.5px] text-black/35">金额以官方结算页为准</span>
          </div>
        )}
      </div>

      {/* 底部操作栏：取消订单(左灰字) + 去付款(右主按钮·品牌黄·圆角) */}
      <div className="flex items-center justify-between px-3.5 pb-2.5 pt-2">
        {canCancel ? (
          <button
            type="button"
            onClick={(e): void => {
              e.stopPropagation();
              onCancel();
            }}
            className="shrink-0 px-1 py-[3px] text-[11.5px] font-medium text-black/40 underline decoration-black/20 underline-offset-2 transition-colors active:text-black/60"
            aria-label="取消订单"
          >
            取消订单
          </button>
        ) : (
          <span className="shrink-0" />
        )}
        <button
          type="button"
          onClick={(e): void => {
            e.stopPropagation();
            open();
          }}
          disabled={data.cancelled}
          className="flex shrink-0 items-center gap-[4px] rounded-full px-[16px] py-[6.5px] text-[13px] font-bold transition-transform active:scale-95 disabled:opacity-40"
          style={{ backgroundColor: data.cancelled ? '#B0B0B5' : btnBg, color: btnFg }}
          aria-label="去付款"
        >
          {data.cancelled ? '已取消' : data.openText || '去付款'}
          <ArrowUpRight className="h-[13px] w-[13px]" strokeWidth={2.6} />
        </button>
      </div>

      {/* 订单号：底部次要信息位（拿不到 → 不显示） */}
      {pay.orderId ? (
        <div className="border-t border-black/[0.04] px-3.5 py-[6px]">
          <span className="text-[10px] tracking-wide text-black/30">订单号 {pay.orderId}</span>
        </div>
      ) : null}
    </div>
  );
}

export function McpAppCardBubble({
  data,
  side = 'left',
  sessionKey = '',
  msgId = '',
}: {
  data: McpAppCardData;
  side?: 'left' | 'right';
  /** v2.8 交互动作落点会话（刷新/取消原地更新需要） */
  sessionKey?: string;
  /** v2.8 本条消息 id（原地更新定位用） */
  msgId?: string;
}) {
  const [busy, setBusy] = useState<'' | 'refresh'>('');
  const [expanded, setExpanded] = useState(false);
  const canRefresh = !!(data.actions?.includes('refresh') && data.refresh && sessionKey && msgId);
  const canCancel = !!(data.actions?.includes('cancel') && !data.cancelled && sessionKey && msgId);

  /** v2.8 取消订单：本卡原地置「已取消」终态 */
  const onCancel = (): void => {
    if (data.cancelled) return;
    updateMcpCardBubble(sessionKey, msgId, {
      badge: '已取消',
      cancelled: true,
    });
  };

  // 付款确认卡：新视觉分区布局（数据全来自结构化 payCard——字段拿不到直接隐藏）
  if (data.payCard) {
    return (
      <McpPayCardView data={data} pay={data.payCard} sessionKey={sessionKey} msgId={msgId} onCancel={onCancel} />
    );
  }

  const open = (): void => {
    // v3.1（机主令「https 主动探测 + setPackage 拉起已装 App」）：已取消订单不跳转；
    // 点击时应用服务端可配包名覆盖（60s 缓存，后台异步刷新下次生效）后交给
    // card-link-router 唯一收口——原生层主动探测已装 App 强制拉起，未装自动开网页版。
    // v3.3 preferAppLink（小红书防404三段策略）：主链接取 scheme 带搜索词，webUrl 兑底。
    if (data.cancelled) return;
    const pkgs = cardPkgsOf(data.mcpId, data.pkg, data.pkgAlt);
    void refreshCardPkgOverrides();
    openCardLink({
      mcpId: data.mcpId,
      appLink: data.appLink,
      webUrl: data.linkOverride || data.webUrl,
      pkg: pkgs[0],
      pkgAlt: pkgs[1],
      preferAppLink: data.preferAppLink,
    });
  };

  /** v2.8 刷新：用快照参数重跑工具，真实结果原地更新进本卡 */
  const onRefresh = async (): Promise<void> => {
    if (!data.refresh || busy) return;
    setBusy('refresh');
    try {
      const res = await execMcpTool(`mcp_${data.refresh.mcpId}`, data.refresh.args);
      const ok = res.startsWith('【成功】');
      const text = res.replace(/^【(成功|失败)】/, '').slice(0, 600);
      const hhmm = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      updateMcpCardBubble(sessionKey, msgId, {
        desc: text || '（刷新无返回）',
        badge: ok ? `已刷新 ${hhmm}` : '刷新失败',
      });
    } catch (e) {
      const hhmm = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      updateMcpCardBubble(sessionKey, msgId, {
        badge: `刷新失败 ${hhmm}`,
        desc: `${data.desc}\n（刷新异常：${e instanceof Error ? e.message : String(e)}）`.slice(0, 600),
      });
    } finally {
      setBusy('');
    }
  };

  const stop = (e: React.MouseEvent): void => {
    e.stopPropagation();
  };

  return (
    <div
      data-testid="mcp-app-card-bubble"
      role="button"
      aria-label={`${data.appName}卡片：${data.title}，点击跳转对应应用`}
      onClick={open}
      className="relative block w-[252px] cursor-pointer rounded-[14px] bg-white p-3 text-left shadow-[0_5px_16px_rgba(0,0,0,0.10)] transition-transform duration-150 active:scale-[0.97]"
    >
      {/* 箭头指向头像侧（我发出 → 右；AI 发来 → 左）——v3.4 锚定规则：行顶+24px
          （头像中心，机主令「卡片尾巴 = 行顶+头像中心」）恒定不随下方内容漂移 */}
      <span
        aria-hidden="true"
        className={`absolute top-[24px] h-[11px] w-[11px] rotate-45 rounded-[2px] bg-white ${side === 'left' ? '-left-[4px]' : '-right-[4px]'}`}
      />

      {/* 头部：品牌色图标块 + 应用名 + v3.3 演示数据黄角标 + 状态徽标 */}
      <span className="flex items-center gap-2">
        <span
          className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[8px]"
          style={{ backgroundColor: `${data.tone}1F`, color: data.tone }}
          aria-hidden="true"
        >
          <McpGlyph mcpId={data.mcpId} className="h-[16px] w-[16px]" strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-black/60">{data.appName}</span>
        {data.source === 'demo' ? (
          <span
            data-testid="mcp-card-demo-badge"
            className="shrink-0 rounded-[5px] bg-[#FFF3CD] px-[6px] py-[2px] text-[10px] font-bold leading-[1.3] text-[#8A6D00] ring-1 ring-[#F0DC8A]"
            title="演示数据：未接官方凭证，结果仅供参考，链接可能失效"
          >
            演示数据
          </span>
        ) : null}
        {data.badge ? (
          <span
            className={`shrink-0 rounded-full px-[7px] py-[2px] text-[10px] font-semibold ${data.cancelled ? 'bg-black/25 text-white' : 'text-white'}`}
            style={data.cancelled ? undefined : { backgroundColor: data.tone }}
          >
            {data.badge}
          </span>
        ) : null}
      </span>

      {/* 标题 + 明细摘要（折叠态 4 行，展开态全文） */}
      <p className="mt-2 line-clamp-2 text-[13.5px] font-bold leading-[1.4] text-black/90">{data.title}</p>
      {data.desc ? (
        <p
          className={`mt-1 whitespace-pre-line text-[12px] leading-[1.5] text-black/55 ${expanded ? '' : 'line-clamp-4'}`}
        >
          {data.desc}
        </p>
      ) : null}

      {/* v2.8 交互行：刷新 / 取消订单 / 详情（stopPropagation 不触发跳转） */}
      {canRefresh || canCancel || (data.desc || '').length > 120 ? (
        <span className="mt-1.5 flex items-center gap-1.5" aria-hidden={false}>
          {canRefresh ? (
            <button
              type="button"
              disabled={busy === 'refresh'}
              onClick={(e) => {
                stop(e);
                void onRefresh();
              }}
              className="flex shrink-0 items-center gap-[3px] rounded-full bg-black/[0.05] px-[9px] py-[3px] text-[10.5px] font-semibold text-black/60 transition-colors active:bg-black/10 disabled:opacity-50"
              aria-label="刷新卡片数据"
            >
              <RefreshCw className={`h-[10.5px] w-[10.5px] ${busy === 'refresh' ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              {busy === 'refresh' ? '刷新中…' : '刷新'}
            </button>
          ) : null}
          {canCancel ? (
            <button
              type="button"
              onClick={(e) => {
                stop(e);
                onCancel();
              }}
              className="flex shrink-0 items-center gap-[3px] rounded-full bg-[#FFF0F0] px-[9px] py-[3px] text-[10.5px] font-semibold text-[#D43030] transition-colors active:bg-[#FFE0E0]"
              aria-label="取消订单"
            >
              <XCircle className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />
              取消订单
            </button>
          ) : null}
          {(data.desc || '').length > 120 ? (
            <button
              type="button"
              onClick={(e) => {
                stop(e);
                setExpanded((v) => !v);
              }}
              className="flex shrink-0 items-center gap-[2px] rounded-full bg-black/[0.05] px-[9px] py-[3px] text-[10.5px] font-semibold text-black/60 transition-colors active:bg-black/10"
              aria-label={expanded ? '收起详情' : '展开详情'}
            >
              {expanded ? <ChevronUp className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} /> : <ChevronDown className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />}
              {expanded ? '收起' : '详情'}
            </button>
          ) : null}
        </span>
      ) : null}

      {/* 底部：跳转按钮 */}
      <span
        className="mt-2.5 flex items-center justify-between border-t border-black/[0.06] pt-1.5"
        aria-hidden="true"
      >
        <span className="truncate text-[10.5px] text-black/35">{data.source === 'demo' ? '演示数据 · 仅供参考' : '点击直达'}</span>
        <span
          className="flex shrink-0 items-center gap-[3px] rounded-full px-[10px] py-[3px] text-[10.5px] font-bold text-white"
          style={{ backgroundColor: data.cancelled ? '#B0B0B5' : data.tone }}
        >
          {data.openText || '打开 App'}
          <ArrowUpRight className="h-[10.5px] w-[10.5px]" strokeWidth={2.4} />
        </span>
      </span>
    </div>
  );
}
