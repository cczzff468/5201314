'use client';

/**
 * ============================================================================
 * MCP 统一执行层（v4.4 · 删B站+接抖音+麦当劳付款确认页）—— 前端
 * ============================================================================
 *
 * execWebTool 的 mcp_* 工具族唯一分发入口（phone-tools execMcpTool 分支 → 本文件）。
 *
 * 通道：
 *   - 'http'（weather/douyin）→ POST /api/mcp-proxy 服务端执行
 *     （weather=Open-Meteo 公开免费；douyin=Evil0ctal 自部署 REST 免登录访客池——
 *     视频解析/评论/作者真实数据）
 *   - 'mcp'（麦当劳/小红书）→ POST /api/mcp-proxy → 服务端 streamable-mcp.ts
 *     官方/托管通道（mcp.mcd.cn Bearer Token / SocialDataX 云端托管 API Key）。
 *     Key 未配置时按注册表 noKeyFallback 回落：麦当劳=卡片链路（体验不断）；
 *     小红书=如实失败
 *   - 'card' → 点餐卡片链路（AI 出菜单/订单卡片 → 机主点卡片跳官方渠道）
 *
 * v4.4 麦当劳三点改造（机主令）：
 *   ① 路由铁律：MCP 开启=唯一通道（教学/意图路由层强制，用户无需说「用mcp」；
 *      仅 Token 未配置或通道故障时降级卡片链路，且必须说明降级原因——见下方
 *      execOfficial/execMcd 的降级文案）；
 *   ② 卡片深链分流：卡片点击 → card-link-router 原生 Intent 主动探测（pkg=
 *      com.mcdonalds.gma.cn）→ 已装 App 深链拉起（mcdapp://），未装/拉起失败
 *      自动降级官方网页点餐页（www.mcdonalds.com.cn，绝不弹报错）；
 *   ③ 下单流程走到付款页：action=order → 【付款确认页卡片】（门店/取餐方式/
 *      品项清单+小计+合计/优惠说明/醒目「去付款」按钮）——付款动作留在机主手里
 *      （深链到麦当劳官方付款，支付安全由官方渠道承担）。
 *
 * v4.4 删B站：execBilibili/mcp_bilibili 整体下线（注册表已删、校验器已加 B站词）。
 *
 * 结果口径：labText 同款（【成功】/【失败】前缀 + 真实反馈原文），绝不假装成功。
 */

import { mcpAppByToolName, type McpAppDef } from './mcp-registry';
import { getMcpEnabled } from './mcp-state';
import { buildMcpCard, pushMcpCardBubble, refreshCardPkgOverrides } from './mcp-card';
import { getToolSessionContext } from './web-tools';

const PROXY_TIMEOUT_MS = 25_000;
/** 官方 MCP 调用超时（点餐下单链路较长） */
const OFFICIAL_TIMEOUT_MS = 40_000;
/** 代理 URL：浏览器走相对路径（同源）；Node/bun 测试环境补绝对地址 */
const PROXY_URL =
  typeof window !== 'undefined' ? '/api/mcp-proxy' : `${process.env.MCP_PROXY_BASE || 'http://127.0.0.1:3000'}/api/mcp-proxy`;

// ---------------- 通用 ----------------

function s(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function labText(r: { ok: boolean; text: string }): string {
  return r.ok ? `【成功】${r.text}`.slice(0, 4000) : `【失败】${r.text}`.slice(0, 4000);
}

/** 发卡片进当前会话（无会话上下文时跳过）；v2.8 支持交互动作；v2.8.2 支持 linkOverride；
 *  v4.4 支持按钮文案覆盖（麦当劳「去付款」） */
function sendCard(
  app: McpAppDef,
  opts: {
    query: string;
    title: string;
    desc: string;
    badge?: string;
    refreshArgs?: Record<string, unknown>;
    actions?: Array<'refresh' | 'cancel'>;
    /** 官方返回的跳转 URL（原样透传为卡片主链接） */
    linkOverride?: string;
    /** 按钮文案覆盖（付款确认卡「去付款」） */
    openText?: string;
  },
): boolean {
  const ctx = getToolSessionContext();
  if (!ctx.sessionKey) return false;
  void refreshCardPkgOverrides();
  pushMcpCardBubble(ctx.sessionKey, buildMcpCard(app, opts));
  return true;
}

// ---------------- 通道一：http（服务端代理） ----------------

async function execViaProxy(
  mcpId: string,
  args: Record<string, unknown>,
  timeoutMs = PROXY_TIMEOUT_MS,
): Promise<{ ok: boolean; text: string; code?: string }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs); // SSR/Node 兼容（原 window.setTimeout 在无 window 环境炸）
    const res = await fetch(PROXY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mcpId, args }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const data = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string; code?: string } | null;
    if (!data) return { ok: false, text: 'MCP 代理返回异常（非 JSON）' };
    if (data.ok === true && typeof data.text === 'string' && data.text) {
      return { ok: true, text: data.text, code: data.code };
    }
    return { ok: false, text: data.error || data.text || 'MCP 代理执行失败', code: data.code };
  } catch (e) {
    return { ok: false, text: `MCP 通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，稍后可重试）` };
  }
}

// ---------------- 通道二：卡片型 MCP（点餐/搜索卡片链路） ----------------

/** 订单号生成（点餐卡片展示用） */
function orderCode(prefix: string, len = 6): string {
  let n = '';
  for (let i = 0; i < len; i++) n += Math.floor(Math.random() * 10);
  return `${prefix}${n}`;
}

/** 麦当劳官方网上点餐页（v6.0 根修：旧 www.mcdonalds.com.cn/index/Food/food 实测
 *  在浏览器里渲染成空白页——官网菜单页已失效，机主实测「点卡片打不开」的直接根因；
 *  换成官方订餐站 mcd.cn（麦乐送网上点餐，实测可正常渲染登录下单）。付款卡/菜单卡
 *  全部指向它；官网 www.mcdonalds.com.cn 仅作品牌展示页，不再作点餐兜底） */
const MCD_WEB_HOME = 'https://mcd.cn/';
/** 麦当劳菜单/下单页（与 HOME 同源——mcd.cn 首页即菜单点餐页） */
const MCD_WEB_MENU = 'https://mcd.cn/';
/** v6.0 演示卡片配置提示（机主令「降级卡片链路并提示配置」）：所有参考菜单数据的
 *  卡片都带上 MCP 开关 + Token 配置指引，机主看到演示角标就知道去哪配真数据 */
const MCD_DEMO_CONFIG_HINT =
  '【提示】当前为参考菜单数据。想要官方实时菜单/真实下单：主屏 MCP App → 打开麦当劳开关，并在接入配置里填 open.mcd.cn 免费申请的 Token。';

/** 卡片链路参考菜单（v4.0 起与官方菜单同源口径；Token 配置后走官方真实数据） */
const MCD_FALLBACK_MENU: Array<{ name: string; price: number }> = [
  { name: '巨无霸套餐', price: 39 },
  { name: '麦辣鸡腿堡套餐', price: 36 },
  { name: '板烧鸡腿堡套餐', price: 37 },
  { name: '双吉士堡', price: 15 },
  { name: '麦乐鸡 5块', price: 13.5 },
  { name: '圆筒冰淇淋', price: 5 },
];

/** 机主点的餐品串（「巨无霸套餐和麦乐鸡」）→ 品项清单（含参考价匹配） */
function parseMcdItems(raw: string): Array<{ name: string; price: number | null }> {
  return raw
    .split(/[、,，和跟+/]|(?=双)|(?=巨)|(?=麦)/)
    .map((x) => x.replace(/[×xX*]\s*\d+|x\s*\d+/g, '').trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((name) => {
      const hit = MCD_FALLBACK_MENU.find((m) => name.includes(m.name.replace(/套餐|5块| /g, '').slice(0, 2)) || m.name.includes(name.slice(0, 2)));
      return { name, price: hit ? hit.price : null };
    });
}

/**
 * v5.0 官方订单数据解析（机主令【二】卡片 UI 与真实数据绑定）：从官方 MCP 返回文本里
 * 提取真实品项/单价/合计/订单号/门店——【实付金额】【商品列表】必须真实反映官方接口
 * 的数据，不再用参考菜单价冒充。两种口径：
 *  ① 官方返回是 JSON（文本形态的 JSON-RPC content）→ 深度多键名容错提取；
 *  ② 纯文本 → 行级「名称+¥价格」扫描 + 合计/订单号正则。
 * 提不到就返回 null（调用方回落现有参考价口径并标注「以官方结算页为准」）。
 */
function pickFirst<T>(o: unknown, paths: string[][]): T | undefined {
  for (const p of paths) {
    let cur: unknown = o;
    for (const k of p) {
      if (cur === null || cur === undefined || typeof cur !== 'object') {
        cur = undefined;
        break;
      }
      cur = (cur as Record<string, unknown>)[k];
    }
    if (cur !== undefined && cur !== null && cur !== '') return cur as T;
  }
  return undefined;
}

function parseMcdRealOrder(text: string): {
  items: Array<{ name: string; price: number | null }>;
  total: number | null;
  orderId?: string;
  store?: string;
} | null {
  const t = (text || '').trim();
  if (!t) return null;
  // ① JSON 口径（官方 tools/call 的 content 常是 JSON 字符串；mcp.mcd.cn 会把 JSON
  // 包在「# API Response Information …」markdown 壳里 → 先整段试，再剥第一个 {...} 试）
  const tryObj = (obj: unknown): ReturnType<typeof parseMcdRealOrder> => {
    if (!obj || typeof obj !== 'object') return null;
    const itemsRaw = pickFirst<unknown[]>(obj, [
      ['items'], ['orderItems'], ['order', 'items'], ['order', 'orderItems'],
      ['data', 'items'], ['data', 'orderItems'], ['data', 'order', 'items'],
      ['products'], ['goods'], ['cart', 'items'],
    ]);
    const items: Array<{ name: string; price: number | null }> = [];
    if (Array.isArray(itemsRaw)) {
      for (const it of itemsRaw.slice(0, 12)) {
        const name = pickFirst<string>(it, [['name'], ['productName'], ['product_name'], ['title'], ['itemName'], ['foodName']]);
        if (!name) continue;
        const price = pickFirst<number | string>(it, [['price'], ['unitPrice'], ['unit_price'], ['amount'], ['salePrice'], ['payAmount'], ['totalPrice']]);
        const p = typeof price === 'number' ? price : typeof price === 'string' && price !== '' && /^\d+(\.\d+)?$/.test(price) ? Number(price) : null;
        const qty = pickFirst<number | string>(it, [['quantity'], ['qty'], ['count'], ['num']]);
        const q = typeof qty === 'number' ? qty : typeof qty === 'string' && /^\d+$/.test(qty) ? Number(qty) : 1;
        items.push({ name: q > 1 ? `${name} x${q}` : name, price: p });
      }
    }
    const totalRaw = pickFirst<number | string>(obj, [
      ['total'], ['totalAmount'], ['total_amount'], ['payAmount'], ['pay_amount'], ['amount'],
      ['order', 'total'], ['order', 'payAmount'], ['data', 'total'], ['data', 'payAmount'], ['data', 'order', 'total'],
    ]);
    const total = typeof totalRaw === 'number' ? totalRaw : typeof totalRaw === 'string' && totalRaw !== '' && /^\d+(\.\d+)?$/.test(totalRaw) ? Number(totalRaw) : null;
    const orderId = pickFirst<string>(obj, [
      ['orderId'], ['order_id'], ['orderNo'], ['order_no'], ['id'],
      ['order', 'orderId'], ['order', 'orderNo'], ['data', 'orderId'], ['data', 'order', 'orderId'],
    ]);
    const store = pickFirst<string>(obj, [
      ['storeName'], ['store_name'], ['restaurantName'], ['shopName'],
      ['order', 'storeName'], ['data', 'storeName'], ['store', 'name'],
    ]);
    if (items.length > 0 || total != null || orderId) {
      return {
        items: items.length > 0 ? items : [{ name: '本次订单品项', price: null }],
        total,
        orderId: orderId ? String(orderId) : undefined,
        store: store ? String(store).slice(0, 30) : undefined,
      };
    }
    return null;
  };
  try {
    const direct = tryObj(JSON.parse(t) as unknown);
    if (direct) return direct;
  } catch {
    /* 不是纯 JSON → 尝试从 markdown 壳里剥第一个 {...} */
  }
  {
    // 字符串感知地找第一个配平的顶层 {...}（官方响应常是「# API Response…\n{"success":true,…}」）
    const start = t.indexOf('{');
    if (start >= 0) {
      let depth = 0;
      let inStr = false;
      for (let j = start; j < t.length && j < start + 4000; j++) {
        const ch = t[j];
        if (inStr) {
          if (ch === '\\') j++;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              const embedded = tryObj(JSON.parse(t.slice(start, j + 1)) as unknown);
              if (embedded) return embedded;
            } catch {
              /* 壳内不是合法 JSON → 继续文本扫描 */
            }
            break;
          }
        }
      }
    }
  }
  // ② 文本口径：行级「名称 + ¥价格」扫描 + 合计/订单号
  const items: Array<{ name: string; price: number | null }> = [];
  const lineRe = /^[^\n]{1,40}?[¥￥\s](\d+(?:\.\d+)?)\s*$/gm;
  let lm: RegExpExecArray | null;
  let last = 0;
  while ((lm = lineRe.exec(t)) !== null) {
    const name = t.slice(last, lm.index).split(/[\n\r]/).pop()?.replace(/^[\s·\-*\d.、]+/, '').trim();
    if (name && name.length <= 24) items.push({ name, price: Number(lm[1]) });
    last = lm.index + lm[0].length;
  }
  const totalM = /(?:合计|总计|实付|应付|总价|订单金额)[^\d\n]{0,8}(\d+(?:\.\d+)?)/.exec(t);
  const idM = /(?:订单号|订单编号|order[_\s-]?id)[：:\s]*([A-Za-z0-9-]{4,24})/i.exec(t);
  if (items.length > 0 || totalM) {
    return {
      items: items.length > 0 ? items.slice(0, 12) : [{ name: '本次订单品项', price: null }],
      total: totalM ? Number(totalM[1]) : null,
      orderId: idM ? idM[1] : undefined,
    };
  }
  return null;
}

/**
 * v4.4 麦当劳付款确认页卡片（机主令【三】下单流程走到付款页）：
 * 门店/取餐方式/品项清单+小计/配送费/优惠说明/合计 + 醒目「去付款」按钮——
 * 付款动作留在机主手里（深链麦当劳官方渠道，支付安全由官方承担）。
 * v5.0（机主令【二】真实数据绑定）：real 路径优先用官方返回的【真实品项/单价/合计】
 * （parseMcdRealOrder 提取）——【实付金额】【商品列表】直接反映官方接口数据；
 * 官方没给的项才回落参考价并如实标注「以官方结算页为准」。
 */
function sendMcdPayCard(args: {
  items: Array<{ name: string; price: number | null }>;
  orderId: string;
  real?: boolean;
  realText?: string;
  /** v5.0 官方真实合计（有则【实付金额/合计】用它） */
  realTotal?: number | null;
  /** v5.0 官方真实订单号 */
  realOrderId?: string;
  /** v5.0 官方真实门店名 */
  realStore?: string;
}): boolean {
  const app = mcpAppByToolName('mcp_mcd')!;
  const subtotal = args.items.reduce((acc, it) => acc + (it.price ?? 0), 0);
  const hasUnknown = args.items.some((it) => it.price == null);
  const itemCount = args.items.reduce((acc, it) => acc + 1, 0);
  const itemLines = args.items.map((it) => `· ${it.name} ×1　${it.price != null ? `¥${it.price}` : '价格以门店为准'}`);
  const total = args.realTotal != null ? args.realTotal : subtotal;
  const orderId = args.realOrderId || args.orderId;
  const desc = [
    `订单号 ${orderId}`,
    args.realStore
      ? `【门店/取餐方式】${args.realStore} · ${'到店取餐（可在官方下单页改麦乐送外送）'}`
      : '【门店/取餐方式】到店取餐 · 最近麦当劳门店（点卡片进麦当劳后自动定位门店，可改麦乐送外送）',
    '【品项清单】',
    ...itemLines,
    `【小计】${hasUnknown ? '部分品项价格以门店结算为准' : `¥${subtotal}`}`,
    '【配送费】到店取餐免配送费（外送以门店实收为准）',
    args.real
      ? '【优惠券】官方通道已自动匹配（详情见官方下单页）'
      : '【优惠券】官方通道配好 Token 后自动匹配（当前卡片链路以官方结算页为准）',
    `【实付金额/合计】${args.realTotal != null ? `¥${args.realTotal}（官方接口实时合计）` : hasUnknown ? '以官方结算页为准' : `¥${total}`}`,
    '——点「去付款」到麦当劳官方完成支付（已装 App 直接拉起，未装开官方点餐页 mcd.cn）',
    ...(args.real ? [] : ['', MCD_DEMO_CONFIG_HINT]),
    ...(args.realText ? ['', '【官方通道返回】', args.realText.slice(0, 260)] : []),
  ].join('\n');
  return sendCard(app, {
    query: '',
    title: `麦当劳 · 付款确认（${itemCount} 件）`,
    desc,
    badge: '待付款',
    source: args.real ? 'real' : 'demo',
    actions: ['cancel'],
    linkOverride: MCD_WEB_HOME,
    openText: '去付款',
  });
}

/** v4.4 抖音兑底卡片（REST 失败时链路保持可用：点卡片直达抖音搜索页） */
function execDouyin(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_douyin')!;
  const link = s(args.link) || s(args.url);
  const keyword = s(args.keyword);
  const query = keyword || (link ? '抖音视频' : '抖音');
  const card = sendCard(app, {
    query,
    title: keyword ? `抖音 · 「${keyword}」搜索` : '抖音 · 视频解析',
    desc: keyword
      ? `点卡片直达抖音 App/网页版「${keyword}」搜索页`
      : link
        ? `解析的链接：${link.slice(0, 80)}\n点卡片打开抖音查看`
        : '点卡片打开抖音',
    badge: '跳转',
  });
  return {
    ok: true,
    text: card
      ? `抖音卡片已发出：机主点卡片直达抖音（真实解析数据通道暂时不可用，稍后可重试）。`
      : `机主可以自己打开抖音看；解析通道暂时不可用，稍后可重试。`,
  };
}

function execMcd(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_mcd')!;
  const action = s(args.action) || 'menu';
  if (action === 'store') {
    const card = sendCard(app, {
      query: '门店',
      title: '麦当劳 · 附近门店',
      desc: '点卡片打开麦当劳（App/官网）查看附近门店与营业时间',
      badge: '门店',
    });
    return { ok: true, text: card ? '门店卡片已发出：机主点卡片查看附近麦当劳门店。' : '机主点麦当劳 App 可看附近门店。' };
  }
  if (action === 'order') {
    // v4.4【三】下单流程走到付款确认页：品项清单+小计+配送费+合计+「去付款」按钮
    const itemRaw = s(args.item) || s(args.keyword) || '巨无霸套餐';
    const items = parseMcdItems(itemRaw);
    const orderId = orderCode('MCD');
    const hasUnknown = items.some((it) => it.price == null);
    const subtotal = items.reduce((acc, it) => acc + (it.price ?? 0), 0);
    const card = sendMcdPayCard({ items, orderId });
    const itemNames = items.map((it) => it.name).join('、');
    return {
      ok: true,
      text: card
        ? `麦当劳付款确认卡片已发出：${itemNames}（${hasUnknown ? '价格以门店结算为准' : `小计 ¥${subtotal}`}，订单号 ${orderId}）。流程停在付款确认页——付款动作留给机主：引导 TA 点卡片上的「去付款」按钮，到麦当劳官方渠道完成支付（已装 App 直接拉起，未装开官网点餐页）。不要说「已经付好了」——你只能送到付款页，付款由机主本人完成。`
        : `麦当劳点餐单：${itemNames}（约 ¥${subtotal || '以门店为准'}）。机主可打开麦当劳 App 下单（本会话没有卡片通道，卡片没发出——如实说明）。`,
    };
  }
  // menu（默认）：菜单卡片 + 下单流程引导（v4.4【三】查菜单→选品→下单→付款页）
  const menuLines = MCD_FALLBACK_MENU.map((m) => `${m.name} ¥${m.price}`);
  const card = sendCard(app, {
    query: '菜单',
    title: '麦当劳 · 菜单',
    desc: menuLines.join('\n') + '\n点卡片看完整菜单并下单（mcd.cn 官方点餐页）' + `\n${MCD_DEMO_CONFIG_HINT}`,
    badge: '菜单',
    linkOverride: MCD_WEB_MENU,
  });
  return {
    ok: true,
    text: `麦当劳菜单${card ? '（卡片已发出，点卡片直达麦当劳官方点餐页 mcd.cn——已装 App 拉起，未装开官方点餐页）' : ''}：\n${menuLines.join('\n')}\n${MCD_DEMO_CONFIG_HINT}\n下单流程：把菜单转述给机主选品 → 机主选好后用 action=order + item 餐品名下单 → 系统发付款确认卡片（品项/金额/「去付款」按钮）——流程必须走到付款确认卡片为止，绝不半路停。`,
  };
}

/**
 * v6.0 代码级意图硬路由 · MCP 关闭时的降级发卡入口（机主令「关闭=降级卡片链路
 * 并提示配置」）：不经 AI 选链路，由 intent-dispatch 直接调用——菜单/付款卡照发
 * （参考菜单数据 + 配置提示），AI 只负责用这段结果写人设话术。
 */
export function execMcdCardDirect(args: Record<string, unknown>): { ok: boolean; text: string } {
  return execMcd(args);
}

// ---------------- 统一入口 ----------------

const CARD_EXECUTORS: Record<string, (args: Record<string, unknown>) => { ok: boolean; text: string }> = {
  mcp_douyin: execDouyin,
  mcp_mcd: execMcd,
};

/**
 * v2.8 http 通道卡片文案（真实数据型 MCP 一律带「刷新」按钮——点卡片上刷新
 * 按钮用原参数重跑工具，结果原地更新进本卡）。
 */
const HTTP_CARD_META: Record<string, { badge: string; refreshable: boolean }> = {
  weather: { badge: '实时', refreshable: true },
  douyin: { badge: '实时数据', refreshable: true },
};

/** v4.2 官方 MCP 通道卡片文案（真实数据；xhs 可刷新，mcd 下单类不带刷新防重复下单） */
const OFFICIAL_CARD_META: Record<string, { badge: string; refreshable: boolean }> = {
  mcd: { badge: '实时数据', refreshable: false },
  xhs: { badge: '实时数据', refreshable: true },
};

/** http/mcp 通道取卡片标题词（各 MCP 主参数名不同） */
function httpCardQuery(app: McpAppDef, args: Record<string, unknown>): string {
  return (
    s(args.city) ||
    s(args.keyword) ||
    s(args.link) ||
    s(args.number) ||
    s(args.query) ||
    [s(args.from), s(args.to)].filter(Boolean).join('→') ||
    s(args.url) ||
    s(args.item) ||
    ''
  );
}

/** 从官方返回文本提取第一条 http(s) 链接（linkOverride 原样透传给卡片，禁止改拼） */
function extractHttpsLink(text: string): string {
  const m = /https?:\/\/[^\s"'<>\n\u4e00-\u9fff]+/i.exec(text || '');
  return m ? m[0] : '';
}

/**
 * v4.2 官方 MCP 通道（麦当劳/小红书）：先走服务端官方数据通道；
 *  - 成功 → 真实数据卡片（source=real，官方 https 链接原样透传 linkOverride）+ labText；
 *    v4.4 麦当劳 action=order 成功 → 【付款确认页卡片】（机主令【三】流程走到付款页）；
 *    v4.4 麦当劳 action=menu 成功 → 菜单卡片带官方菜单页深链；
 *  - Key 未配（code=key-missing）→ 按注册表 noKeyFallback 回落：麦当劳=卡片链路
 *    （体验不断，必须说明降级原因）；小红书=如实失败引导去配置；
 *  - 真实失败 → 麦当劳回落卡片（附真实原因）；小红书如实失败。
 */
/**
 * v5.0 小红书笔记结构化卡片文案（机主令【三】解析结果渲染成卡片：笔记标题/正文
 * 摘要/图片列表）：官方/托管返回的 JSON 或文本 → 【标题】+【正文摘要】+【图片】N 张
 * +【作者】结构块；提不到结构就回落原文摘要（事实一字不丢，只是没结构块）。
 */
function xhsNoteCardDesc(text: string): { title: string; desc: string } {
  const t = (text || '').trim();
  if (!t) return { title: '小红书 · 笔记', desc: '（解析结果为空）' };
  try {
    const obj = JSON.parse(t) as unknown;
    if (obj && typeof obj === 'object') {
      const note = (pickFirst<unknown>(obj, [['data'], ['note'], ['data', 'note']]) ?? obj) as unknown;
      const title = pickFirst<string>(note, [['title'], ['note_title'], ['xhsTitle'], ['name']]) || '';
      const content = pickFirst<string>(note, [['desc'], ['content'], ['text'], ['note_text'], ['description']]) || '';
      const author = pickFirst<string>(note, [['nickname'], ['author'], ['author', 'nickname'], ['user', 'nickname'], ['userName']]) || '';
      const imagesRaw = pickFirst<unknown[]>(note, [['images'], ['image_list'], ['imageList'], ['imgs'], ['medias'], ['medias', 'images']]);
      const images = Array.isArray(imagesRaw) ? imagesRaw.length : 0;
      const likes = pickFirst<number | string>(note, [['likedCount'], ['liked_count'], ['likes'], ['likeCount'], ['interact_info', 'likedCount']]);
      const lines: string[] = [];
      if (title) lines.push(`【笔记标题】${String(title).slice(0, 40)}`);
      if (content) lines.push(`【正文摘要】${String(content).replace(/\s+/g, ' ').slice(0, 180)}`);
      if (images > 0) lines.push(`【图片】共 ${images} 张（点卡片进小红书看全部）`);
      if (author) lines.push(`【作者】${String(author).slice(0, 20)}${likes != null && likes !== '' ? `（获赞 ${likes}）` : ''}`);
      if (lines.length > 0) {
        // 原文尾部带上（卡片正文上限 600 字，摘要优先）
        const rest = t.slice(0, Math.max(0, 560 - lines.join('\n').length));
        return {
          title: title ? `小红书 · ${String(title).slice(0, 24)}` : '小红书 · 笔记',
          desc: lines.join('\n') + (rest ? `\n\n【原文】${rest}` : ''),
        };
      }
    }
  } catch {
    /* 不是 JSON：走文本口径 */
  }
  return { title: '小红书 · 笔记', desc: t.slice(0, 400) };
}

async function execOfficial(app: McpAppDef, args: Record<string, unknown>): Promise<string> {
  const r = await execViaProxy(app.id, args, OFFICIAL_TIMEOUT_MS);
  if (r.ok) {
    const meta = OFFICIAL_CARD_META[app.id];
    if (app.sendsCard && meta && app.card.webUrl) {
      const action = s(args.action);
      // v4.4 麦当劳下单成功 → 付款确认页卡片（品项/金额/「去付款」；流程终点站）
      if (app.id === 'mcd' && (action === 'order' || action === 'cart' || action === 'checkout')) {
        const itemRaw = s(args.item) || s(args.keyword);
        // v5.0【二】真实数据绑定：优先用官方返回的真实品项/合计/订单号/门店——
        // 【实付金额】【商品列表】直接反映官方接口数据；提不到才回落参考价口径。
        const real = parseMcdRealOrder(r.text);
        const items = real?.items ?? (itemRaw ? parseMcdItems(itemRaw) : [{ name: '本次订单品项', price: null }]);
        sendMcdPayCard({
          items,
          orderId: orderCode('MCD'),
          real: true,
          realText: r.text,
          realTotal: real?.total ?? null,
          realOrderId: real?.orderId,
          realStore: real?.store,
        });
        const itemNames = items.map((it) => it.name).join('、');
        const realTotalLine = real?.total != null ? `，官方合计 ¥${real.total}` : '（合计以官方结算页为准）';
        return labText({
          ok: true,
          text: `${r.text}\n——付款确认卡片已发出（官方真实订单数据：${itemNames}${realTotalLine}）：引导机主点卡片「去付款」到麦当劳官方完成支付；付款动作留在机主手里，绝不说「已经付好了」。`,
        });
      }
      const query = httpCardQuery(app, args);
      if (query) {
        // v5.0【三】小红书解析结果渲染成结构化卡片（笔记标题/正文摘要/图片列表）
        if (app.id === 'xhs') {
          if (action === 'feed' || action === 'note' || /https?:\/\/|xhslink\.com|xiaohongshu\.com/i.test(query)) {
            const structured = xhsNoteCardDesc(r.text);
            sendCard(app, {
              query,
              title: structured.title,
              desc: structured.desc,
              badge: meta.badge,
              source: 'real',
              refreshArgs: meta.refreshable ? args : undefined,
              actions: meta.refreshable ? ['refresh'] : undefined,
              linkOverride: extractHttpsLink(r.text) || undefined,
            });
            return labText(r);
          }
        }
        sendCard(app, {
          query,
          title: `${app.name} · ${query}`,
          desc: r.text.slice(0, 400),
          badge: meta.badge,
          source: 'real',
          refreshArgs: meta.refreshable ? args : undefined,
          actions: meta.refreshable ? ['refresh'] : undefined,
          // v4.4 麦当劳菜单卡深链官网菜单页（已装 App 仍优先深链拉起）
          linkOverride: app.id === 'mcd' ? MCD_WEB_MENU : extractHttpsLink(r.text) || undefined,
        });
      }
    }
    return labText(r);
  }
  // Key 未配置：按回落策略分流（降级必须说明原因——机主令【一】路由铁律）
  if (r.code === 'key-missing') {
    if (app.noKeyFallback === 'card' && app.id === 'mcd') {
      return labText({
        ok: true,
        text: `【降级说明】官方 Token 未配置（${r.text.slice(0, 120)}），本轮已降级卡片链路（数据为参考菜单价，非官方实时数据）：\n${execMcd(args).text}`,
      });
    }
    return `【失败】${r.text}`;
  }
  // 官方通道真实失败：麦当劳回落卡片链路（附真实原因），小红书如实失败
  if (app.noKeyFallback === 'card' && app.id === 'mcd') {
    const fallback = execMcd(args);
    return labText({
      ok: true,
      text: `【降级说明】官方通道暂时不可用（${r.text.slice(0, 160)}），已降级卡片链路：\n${fallback.text}`,
    });
  }
  return labText(r);
}

/**
 * mcp_* 工具族执行入口（execWebTool 分发）。
 * 开关关闭 → 返回失败（AI 不应注册到该工具；防御兜底）。
 */
export async function execMcpTool(toolName: string, args: Record<string, unknown>): Promise<string> {
  const app = mcpAppByToolName(toolName);
  if (!app) return `【失败】未知 MCP 工具「${toolName}」`;
  if (!getMcpEnabled(app.id)) {
    return `【失败】MCP「${app.name}」的开关已关闭（机主在主屏的 MCP App 里关掉了），这个工具现在不可用——如实告诉机主，让 TA 决定要不要去打开。`;
  }
  // 通道分发
  if (app.transport === 'http') {
    // weather/douyin → 服务端
    const r = await execViaProxy(app.id, args);
    if (r.ok) {
      const meta = HTTP_CARD_META[app.id];
      if (app.sendsCard && meta && app.card.webUrl) {
        const query = httpCardQuery(app, args);
        if (query) {
          sendCard(app, {
            query,
            title: `${app.name} · ${query}`,
            desc: r.text.slice(0, 400),
            badge: meta.badge,
            // v3.3 数据分层：http 通道成功 = 真实接口数据（无演示角标；代理失败回退
            // 演示口径路径由 CARD_EXECUTORS 发卡时显式标 demo）
            source: 'real',
            refreshArgs: meta.refreshable ? args : undefined,
            actions: meta.refreshable ? ['refresh'] : undefined,
          });
        }
      }
      return labText(r);
    }
    // 代理失败：douyin 回退跳转卡片（链路永远通）；其余 http 型如实返回失败原因。
    const fallback = CARD_EXECUTORS[toolName];
    if (fallback) {
      return labText({
        ok: true,
        text: `接口暂时不可用（${r.text.slice(0, 120)}），已改发跳转卡片：\n${fallback(args).text}`,
      });
    }
    return labText(r);
  }
  // v4.2 官方 MCP 数据通道（麦当劳官方 / 小红书云端托管或自部署）
  if (app.transport === 'mcp') {
    return await execOfficial(app, args);
  }
  // card 通道
  const exec = CARD_EXECUTORS[toolName];
  if (!exec) return `【失败】MCP「${app.name}」的执行器未实现`;
  return labText(exec(args));
}
