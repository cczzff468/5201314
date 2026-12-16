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
import { buildMcpCard, pushMcpCardBubble, refreshCardPkgOverrides, type McpPayCardData } from './mcp-card';
import { getToolSessionContext } from './web-tools';
// P1 偏好记忆（偏好列表拉取与缓存）+ P3 链路可视化（分步进度气泡，写入同款 kv 通道）
import {
  pushToolStatusBubble,
  updateLastToolStatus,
  updateToolStatusById,
  kvKeyForSession,
  toolPillLabel,
} from './tool-status-bubble';
import { kvGet } from './idb-kv';

const PROXY_TIMEOUT_MS = 25_000;
/** 官方 MCP 调用超时（点餐下单链路较长） */
const OFFICIAL_TIMEOUT_MS = 40_000;
/** v4.9.42 自动点单整链（门店→菜单→匹配→算价→真实下单，~9 次官方调用）放宽到 60s */
const AUTO_ORDER_TIMEOUT_MS = 60_000;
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
 *  v4.4 支持按钮文案覆盖（麦当劳「去付款」）；v5.1 支持付款确认卡结构化数据 */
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
    /** v5.1 付款确认卡结构化数据（渲染层按新视觉分区布局） */
    payCard?: McpPayCardData;
    /** v5.1 数据源口径（real=官方真实数据 / demo=参考演示数据） */
    source?: 'demo' | 'real';
  },
): boolean {
  const ctx = getToolSessionContext();
  if (!ctx.sessionKey) return false;
  void refreshCardPkgOverrides();
  pushMcpCardBubble(ctx.sessionKey, buildMcpCard(app, opts));
  return true;
}

// ---------------- P1 机主偏好记忆（点单卡片自动预填 · 机主令「偏好记忆要落地存 DB」） ----------------

/** 偏好接口地址（浏览器走相对路径；Node 环境补绝对地址——与 PROXY_URL 同款兑底） */
const PREF_URL =
  typeof window !== 'undefined' ? '/api/preferences' : `${process.env.MCP_PROXY_BASE || 'http://127.0.0.1:3000'}/api/preferences`;
/** 偏好缓存刷新间隔：60 秒内不重复拉（点单高频场景别打爆接口） */
const PREF_REFRESH_INTERVAL_MS = 60_000;
/** food/drink 域偏好缓存（同步供卡片链路读；最多 5 条） */
let mcdPrefCache: string[] = [];
let mcdPrefCacheAt = 0;

/**
 * 拉取机主偏好（GET /api/preferences，取 food/drink 域最多 5 条）刷新缓存。
 * 任何失败一律静默跳过——偏好接口挂了卡片照发，绝不因它断点单链路（机主令）。
 * savePreference 工具存完也会调它立即刷新（phone-tools 执行器内）；执行 mcd 工具
 * 且缓存过期时在 execMcpTool 入口同步 await 一次（3s 超时，失败保旧值）。
 */
export async function refreshMcdPrefCache(): Promise<void> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(PREF_URL, { signal: ctrl.signal });
    clearTimeout(timer);
    const data = (await res.json().catch(() => null)) as
      | { preferences?: Array<{ domain?: string; content?: string }> }
      | null;
    if (data && Array.isArray(data.preferences)) {
      mcdPrefCache = data.preferences
        .filter((p) => (p.domain === 'food' || p.domain === 'drink') && typeof p.content === 'string' && p.content.trim())
        // v4.9.75 tsc 收口：filter 里的类型收窄进不了 map 闭包——?? '' 兑底（filter 已保证非空）
        .map((p) => (p.content ?? '').trim())
        .slice(0, 5);
    }
  } catch {
    /* 偏好接口失败：静默跳过（缓存保持旧值，卡片照发） */
  }
  mcdPrefCacheAt = Date.now();
}

/** 点单卡片口味备注串（缓存快照；最多 5 条顿号连接，空 = 无偏好不预填） */
function mcdPrefNote(): string {
  return mcdPrefCache.slice(0, 5).join('、');
}

// 模块加载即预热一次（浏览器侧）：MCP 关闭时 phone-tools 直发的降级卡片链路不经
// execMcpTool 的刷新点，预热保证那条路也能带上偏好（失败静默，不影响任何链路）
if (typeof window !== 'undefined') void refreshMcdPrefCache();

// ---------------- P3 链路可视化（mcd 分步进度气泡 · 机主令「点麦当劳看到分步进度」） ----------------

/** mcd 分步进度气泡句柄（ownId = 接管/自推气泡的消息 id；收尾按 id 精确回写防串台） */
interface McdStepBubble {
  sessionKey: string;
  ownId?: string;
}

/**
 * mcd 菜单/下单执行前推「正在查询…」pending 气泡（执行前 push，返回后 update）：
 * - 主循环（runPhoneToolRound）为本轮工具调用已推了一条 pending 气泡 → 原地接管
 *   （分步改文案，绝不另推新气泡把外层那条晾成永远转圈）；
 * - 没有活的 pending 气泡（proactive/语音智能体等无外层气泡路径）→ 自己推一条并记 id；
 * - 拿不到会话上下文 → 返回 null 整体跳过，不影响主链路（机主令）。
 */
function mcdStepBegin(title: string): McdStepBubble | null {
  const ctx = getToolSessionContext();
  const sessionKey = ctx.sessionKey;
  if (!sessionKey) return null;
  const label = toolPillLabel('mcp_mcd');
  try {
    const list = kvGet<unknown[]>(kvKeyForSession(sessionKey));
    if (Array.isArray(list)) {
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i] as Record<string, unknown>;
        if (m && m.kind === 'tool_status' && typeof m.tool === 'object' && m.tool) {
          const t = m.tool as { status?: string };
          if (t.status === 'pending') {
            // 最近一条是活的 pending：接管它（有消息 id 按 id 回写更稳，无 id 兑底 updateLast）
            const id = typeof m.id === 'string' ? m.id : undefined;
            if (id) updateToolStatusById(sessionKey, id, { title, status: 'pending', label });
            else updateLastToolStatus(sessionKey, { title, status: 'pending', label });
            return { sessionKey, ownId: id };
          }
          break; // 最近一条已终态：没有活的 pending 气泡，走自己推一条
        }
      }
    }
  } catch {
    /* 读取失败：按无活气泡处理（自己推） */
  }
  const id = pushToolStatusBubble(sessionKey, { title, status: 'pending', label });
  return id ? { sessionKey, ownId: id } : null;
}

/** mcd 官方返回后收尾气泡（done/fail；无句柄直接跳过） */
function mcdStepEnd(step: McdStepBubble | null, title: string, status: 'done' | 'fail'): void {
  if (!step) return;
  if (step.ownId) updateToolStatusById(step.sessionKey, step.ownId, { title, status });
  else updateLastToolStatus(step.sessionKey, { title, status });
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
 *  在浏览器里渲染成空白页；换成官方订餐站 mcd.cn，实测可正常渲染登录下单） */
const MCD_WEB_HOME = 'https://mcd.cn/';
/** 麦当劳菜单/下单页（与 HOME 同源——mcd.cn 首页即菜单点餐页） */
const MCD_WEB_MENU = 'https://mcd.cn/';
/** v5.1 官方点餐页（付款卡无官方支付链接时的跳转目标：能选餐/看价/下单/支付） */
const MCD_WEB_ORDER = 'https://mcd.cn/';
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
function parseMcdItems(raw: string): Array<{ name: string; qty: number; price: number | null }> {
  return raw
    .split(/[、,，和跟+/]|(?=双)|(?=巨)|(?=麦)/)
    .map((x) => {
      const qm = /[×xX*]\s*(\d+)\s*$/.exec(x.trim());
      const name = (qm ? x.slice(0, qm.index) : x).replace(/[×xX*]\s*\d+|x\s*\d+/g, '').trim();
      return { name, qty: qm ? Number(qm[1]) : 1 };
    })
    .filter((it) => it.name)
    .slice(0, 8)
    .map((it) => {
      const hit = MCD_FALLBACK_MENU.find((m) => it.name.includes(m.name.replace(/套餐|5块| /g, '').slice(0, 2)) || m.name.includes(it.name.slice(0, 2)));
      return { name: it.name, qty: Math.max(1, it.qty), price: hit ? hit.price : null };
    });
}

/**
 * v5.1 官方订单数据解析（机主令【一】卡片数据源切换为 MCP 真实返回）：从官方 MCP 返回
 * 文本里提取真实品项/单价/数量/图片/合计/订单号/门店/距离/配送费/优惠——卡片所有字段
 * 必须真实反映官方接口数据，提不到的字段返回 null/undefined（渲染层直接隐藏该行）。
 * 两种口径：
 *  ① 官方返回是 JSON（文本形态的 JSON-RPC content）→ 深度多键名容错提取；
 *  ② 纯文本 → 行级「名称+¥价格」扫描 + 合计/订单号正则。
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

/** 数字清洗（官方价常带「¥39.0」/「39.00元」/ 3900 分口径兜底） */
function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const m = /(\d+(?:\.\d+)?)/.exec(v.replace(/[¥￥元,，\s]/g, ''));
    return m ? Number(m[1]) : null;
  }
  return null;
}

/** 距离清洗（「1.2km」/「850m」/数字（默认米）→ 展示串） */
function toDistance(v: unknown): string | undefined {
  if (v == null) return undefined;
  if (typeof v === 'number' && Number.isFinite(v)) {
    return v >= 1000 ? `${(v / 1000).toFixed(1)}km` : `${Math.round(v)}m`;
  }
  const s = String(v).trim();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return toDistance(Number(s));
  return /km|米|m|公里/i.test(s) ? s : undefined;
}

interface McdRealOrder {
  items: Array<{ name: string; qty: number; price: number | null; img?: string }>;
  total: number | null;
  subtotal?: number | null;
  deliveryFee?: number | null;
  couponSaved?: number | null;
  coupon?: string;
  orderId?: string;
  store?: string;
  storeDistance?: string;
}

function parseMcdRealOrder(text: string): McdRealOrder | null {
  const t = (text || '').trim();
  if (!t) return null;
  // ① JSON 口径（官方 tools/call 的 content 常是 JSON 字符串；mcp.mcd.cn 会把 JSON
  // 包在「# API Response Information …」markdown 壳里 → 先整段试，再剥第一个 {...} 试）
  const tryObj = (obj: unknown): McdRealOrder | null => {
    if (!obj || typeof obj !== 'object') return null;
    const itemsRaw = pickFirst<unknown[]>(obj, [
      ['items'], ['orderItems'], ['order', 'items'], ['order', 'orderItems'],
      ['data', 'items'], ['data', 'orderItems'], ['data', 'order', 'items'],
      ['products'], ['goods'], ['cart', 'items'], ['order', 'products'],
    ]);
    const items: Array<{ name: string; qty: number; price: number | null; img?: string }> = [];
    if (Array.isArray(itemsRaw)) {
      for (const it of itemsRaw.slice(0, 12)) {
        const name = pickFirst<string>(it, [['name'], ['productName'], ['product_name'], ['title'], ['itemName'], ['foodName']]);
        if (!name) continue;
        const price = toNum(pickFirst<unknown>(it, [['price'], ['unitPrice'], ['unit_price'], ['salePrice'], ['priceInfo', 'price']]));
        const qtyRaw = toNum(pickFirst<unknown>(it, [['quantity'], ['qty'], ['count'], ['num']]));
        const qty = qtyRaw && qtyRaw > 0 ? Math.floor(qtyRaw) : 1;
        const img = pickFirst<string>(it, [
          ['image'], ['imageUrl'], ['image_url'], ['thumbnail'], ['thumb'], ['pic'], ['picture'], ['img'], ['productImage'],
        ]);
        items.push({ name: String(name).slice(0, 24), qty, price, img: /^https?:\/\//i.test(img || '') ? img : undefined });
      }
    }
    const total = toNum(pickFirst<unknown>(obj, [
      ['total'], ['totalAmount'], ['total_amount'], ['payAmount'], ['pay_amount'], ['amount'], ['orderAmount'],
      ['order', 'total'], ['order', 'payAmount'], ['data', 'total'], ['data', 'payAmount'], ['data', 'order', 'total'],
    ]));
    const subtotal = toNum(pickFirst<unknown>(obj, [
      ['subtotal'], ['subTotal'], ['goodsAmount'], ['productAmount'], ['order', 'subtotal'], ['data', 'subtotal'],
    ]));
    const deliveryFee = toNum(pickFirst<unknown>(obj, [
      ['deliveryFee'], ['delivery_fee'], ['freight'], ['freightFee'], ['shippingFee'], ['shipping_fee'], ['postFee'],
      ['order', 'deliveryFee'], ['data', 'deliveryFee'],
    ]));
    const couponSaved = toNum(pickFirst<unknown>(obj, [
      ['discountAmount'], ['discount_amount'], ['couponAmount'], ['coupon_amount'], ['savedAmount'], ['discount'],
      ['order', 'discountAmount'], ['data', 'discountAmount'],
    ]));
    const coupon = pickFirst<string>(obj, [
      ['couponName'], ['coupon_name'], ['promotionName'], ['activityName'], ['discountDesc'], ['couponDesc'],
      ['order', 'couponName'], ['data', 'couponName'],
    ]);
    const orderId = pickFirst<string>(obj, [
      ['orderId'], ['order_id'], ['orderNo'], ['order_no'], ['id'],
      ['order', 'orderId'], ['order', 'orderNo'], ['data', 'orderId'], ['data', 'order', 'orderId'],
    ]);
    const store = pickFirst<string>(obj, [
      ['storeName'], ['store_name'], ['restaurantName'], ['shopName'],
      ['order', 'storeName'], ['data', 'storeName'], ['store', 'name'],
    ]);
    const storeDistance = toDistance(pickFirst<unknown>(obj, [
      ['distance'], ['storeDistance'], ['store_distance'], ['store', 'distance'], ['order', 'distance'],
    ]));
    if (items.length > 0 || total != null || orderId) {
      return {
        items: items.length > 0 ? items : [],
        total,
        subtotal,
        deliveryFee,
        couponSaved,
        coupon: coupon ? String(coupon).slice(0, 30) : undefined,
        orderId: orderId ? String(orderId).slice(0, 32) : undefined,
        store: store ? String(store).slice(0, 30) : undefined,
        storeDistance,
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
  const items: Array<{ name: string; qty: number; price: number | null }> = [];
  const lineRe = /^[^\n]{1,40}?[¥￥\s](\d+(?:\.\d+)?)\s*$/gm;
  let lm: RegExpExecArray | null;
  let last = 0;
  while ((lm = lineRe.exec(t)) !== null) {
    const raw = t.slice(last, lm.index).split(/[\n\r]/).pop()?.replace(/^[\s·\-*\d.、]+/, '').trim() || '';
    // 「板烧鸡腿堡套餐 ×2」尾部数量提取
    const qm = /[×xX*]\s*(\d+)\s*$/.exec(raw);
    const name = (qm ? raw.slice(0, qm.index) : raw).trim();
    if (name && name.length <= 24) items.push({ name, qty: qm ? Number(qm[1]) : 1, price: Number(lm[1]) });
    last = lm.index + lm[0].length;
  }
  const totalM = /(?:合计|总计|实付|应付|总价|订单金额)[^\d\n]{0,8}(\d+(?:\.\d+)?)/.exec(t);
  const idM = /(?:订单号|订单编号|order[_\s-]?id)[：:\s]*([A-Za-z0-9-]{4,24})/i.exec(t);
  const deliveryM = /(?:配送费|外送费|运费)[^\d\n]{0,6}(?:¥|￥)?(\d+(?:\.\d+)?)/.exec(t);
  const storeM = /(?:门店|餐厅)[：:\s]*([^\n（(,，]{2,20})/.exec(t);
  if (items.length > 0 || totalM) {
    return {
      items: items.slice(0, 12),
      total: totalM ? Number(totalM[1]) : null,
      deliveryFee: deliveryM ? Number(deliveryM[1]) : undefined,
      orderId: idM ? idM[1] : undefined,
      store: storeM ? storeM[1].trim() : undefined,
    };
  }
  return null;
}

/**
 * v5.1 官方门店查询解析（机主令【一】门店名：MCP 查最近门店返回的真实店名+距离）：
 * action=store 的官方返回 → 首个门店名 + 距离。JSON/文本双口径。
 */
export function parseMcdStore(text: string): { store?: string; storeDistance?: string; storeCode?: string } {
  const t = (text || '').trim();
  if (!t) return {};
  const tryObj = (obj: unknown): { store?: string; storeDistance?: string; storeCode?: string } | null => {
    if (!obj || typeof obj !== 'object') return null;
    const list = pickFirst<unknown[]>(obj, [
      ['stores'], ['data', 'stores'], ['data', 'list'], ['list'], ['storeList'], ['data'], ['nearbyStores'],
    ]);
    const first = Array.isArray(list) && list.length > 0 ? list[0] : obj;
    const store = pickFirst<string>(first, [['storeName'], ['store_name'], ['name'], ['restaurantName'], ['title']]);
    if (!store) return null;
    const storeDistance = toDistance(pickFirst<unknown>(first, [['distance'], ['storeDistance'], ['dist']]));
    const storeCode = pickFirst<string>(first, [['storeCode'], ['store_code'], ['code'], ['restaurantId'], ['storeId']]);
    return { store: String(store).slice(0, 30), storeDistance, storeCode: storeCode ? String(storeCode).slice(0, 24) : undefined };
  };
  try {
    const direct = tryObj(JSON.parse(t) as unknown);
    if (direct) return direct;
  } catch {
    /* 非 JSON → 文本口径 */
  }
  {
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
              /* 壳内不是合法 JSON */
            }
            break;
          }
        }
      }
    }
  }
  const m = /(?:门店|餐厅)[：:\s]*([^\n（(,，]{2,20})/.exec(t);
  const d = /(\d+(?:\.\d+)?\s*(?:km|公里|m|米))/i.exec(t);
  return m ? { store: m[1].trim(), storeDistance: d ? d[1] : undefined } : {};
}

/**
 * v5.1 麦当劳付款确认页卡片（机主令【一】数据源切换 + 【二】视觉重设计）：
 * 全部字段走结构化 payCard（门店+距离/取餐方式点选/品项缩略图×数量×单价/优惠绿色
 * 高亮/小计/配送费/合计加粗放大/取消+去付款底栏/订单号缩小次要位）——拿不到的字段
 * 由渲染层直接隐藏该行（本层只传真实值，绝不编造）。官方返回真实订单时 source='real'
 * （无演示角标）；Token 未配置/官方通道失败降级参考菜单时 source='demo'（黄角标）。
 */
function sendMcdPayCard(args: {
  items: Array<{ name: string; qty: number; price: number | null; img?: string }>;
  orderId?: string;
  real?: boolean;
  realText?: string;
  /** 官方真实合计 */
  realTotal?: number | null;
  /** 官方真实小计 */
  realSubtotal?: number | null;
  /** 官方真实订单号 */
  realOrderId?: string;
  /** 官方真实门店名 + 距离 */
  realStore?: string;
  realStoreDistance?: string;
  /** 官方配送费 */
  realDeliveryFee?: number | null;
  /** 官方优惠（说明 + 已省金额） */
  realCoupon?: string;
  realCouponSaved?: number | null;
  /** 取餐方式（beType=2 外送 / 默认到店） */
  mode?: 'pickup' | 'delivery';
  /** 官方返回的支付/订单页链接（原样透传，点击直达） */
  payUrl?: string;
  /** P1 机主令「点单卡片自动预填偏好」：机主口味偏好备注串（savePreference 存的
   *  food/drink 域偏好，最多 5 条顿号连接；空 = 无偏好/拉取失败则不预填） */
  prefNote?: string;
}): boolean {
  const app = mcpAppByToolName('mcp_mcd')!;
  // 小计：全部单价已知才展示（有官方小计优先用官方的；有未知单价 → 隐藏小计行）
  const allPriced = args.items.length > 0 && args.items.every((it) => it.price != null);
  const subtotal = args.realSubtotal ?? (allPriced ? args.items.reduce((acc, it) => acc + (it.price ?? 0) * it.qty, 0) : null);
  // 合计：官方合计 > 小计+配送（外送模式） > 小计；都拿不到 → null（隐藏）
  const fee = args.mode === 'delivery' ? (args.realDeliveryFee ?? 0) : 0;
  const total = args.realTotal ?? (subtotal != null ? subtotal + fee : null);
  const orderId = args.realOrderId || args.orderId;
  const itemCount = args.items.reduce((acc, it) => acc + it.qty, 0);
  const pay = {
    store: args.realStore,
    storeDistance: args.realStoreDistance,
    mode: args.mode || 'pickup',
    items: args.items,
    coupon: args.realCoupon,
    couponSaved: args.realCouponSaved ?? null,
    subtotal,
    deliveryFee: args.realDeliveryFee ?? null,
    total,
    orderId,
    // P1 机主令「点单卡片自动预填偏好」：口味备注进结构化 payCard（卡片渲染备注行）
    prefNote: args.prefNote,
  };
  // desc（AI 上下文序列化用）：只写拿到的真实字段，拿不到的只字不提
  const lines: string[] = [];
  if (args.realStore) lines.push(`门店：${args.realStore}${args.realStoreDistance ? `（${args.realStoreDistance}）` : ''}`);
  lines.push(`${pay.mode === 'delivery' ? '麦乐送外送' : '到店取餐'}，共 ${itemCount} 件`);
  for (const it of args.items) lines.push(`· ${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''}${it.price != null ? ` ¥${it.price}` : ''}`);
  // 机主令（P1「偏好记忆落地·点单卡片自动预填」）：savePreference 存的 food/drink 域
  // 偏好（最多 5 条）附在卡片备注区——机主说过「热饮要热的、蛋要现做的」，点单卡自动
  // 带上【口味备注】一行（偏好拉取失败/无偏好则不预填，卡片照发绝不断链路）
  if (args.prefNote) lines.push(`【口味备注】${args.prefNote}`);
  if (subtotal != null) lines.push(`小计 ¥${subtotal}`);
  if (pay.mode === 'delivery' && args.realDeliveryFee != null) lines.push(`配送费 ¥${args.realDeliveryFee}`);
  if (args.realCouponSaved != null && args.realCouponSaved > 0) lines.push(`已优惠 ¥${args.realCouponSaved}`);
  if (total != null) lines.push(`合计 ¥${total}（金额以官方结算页为准）`);
  if (orderId) lines.push(`订单号 ${orderId}`);
  return sendCard(app, {
    query: '',
    title: `麦当劳订单 · 共${itemCount}件`,
    desc: lines.join('\n'),
    badge: args.real ? '待付款' : '演示',
    source: args.real ? 'real' : 'demo',
    actions: ['cancel'],
    linkOverride: args.payUrl || MCD_WEB_ORDER,
    openText: '去付款',
    payCard: pay,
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
      desc: '点卡片打开麦当劳查看附近门店与营业时间',
      badge: '门店',
    });
    return { ok: true, text: card ? '门店卡片已发出：机主点卡片查看附近麦当劳门店。' : '机主点麦当劳 App 可看附近门店。' };
  }
  if (action === 'order' || action === 'cart' || action === 'checkout') {
    // v5.1 下单流程走到付款确认页：结构化 payCard（参考菜单价 = 演示口径，黄角标如实标）
    const itemRaw = s(args.item) || s(args.keyword) || '巨无霸套餐';
    const items = parseMcdItems(itemRaw);
    const orderId = orderCode('MCD');
    const subtotal = items.reduce((acc, it) => acc + (it.price ?? 0) * it.qty, 0);
    const mode: 'pickup' | 'delivery' = /外送|配送|麦乐送|delivery|beType[=:"]?2/i.test(`${s(args.action)} ${s(args.item)} ${s(args.keyword)}`) ? 'delivery' : 'pickup';
    // P1 机主令「点单卡片自动预填偏好」：参考菜单付款卡同样带口味备注（偏好缓存快照）
    const card = sendMcdPayCard({ items, orderId, mode, prefNote: mcdPrefNote() });
    const itemNames = items.map((it) => `${it.name}${it.qty > 1 ? `×${it.qty}` : ''}`).join('、');
    return {
      ok: true,
      text: card
        ? `麦当劳付款确认卡片已发出：${itemNames}（参考价小计 ¥${subtotal}，订单号 ${orderId}，卡片已标「演示」——官方通道未接入，价格为参考菜单价）。引导机主点卡片上的「去付款」按钮到麦当劳官方完成下单支付。不要说「已经付好了」——付款永远由机主本人完成。${MCD_DEMO_CONFIG_HINT}`
        : `麦当劳点餐单：${itemNames}。本会话没有卡片通道，卡片没发出——如实说明。${MCD_DEMO_CONFIG_HINT}`,
    };
  }
  // menu（默认）：菜单卡片 + 下单流程引导（查菜单→选品→下单→付款页）
  const menuLines = MCD_FALLBACK_MENU.map((m) => `${m.name} ¥${m.price}`);
  const card = sendCard(app, {
    query: '菜单',
    title: '麦当劳 · 菜单',
    desc: menuLines.join('\n') + '\n点卡片看完整菜单并下单（mcd.cn 官方点餐页）',
    badge: '菜单',
    linkOverride: MCD_WEB_MENU,
  });
  return {
    ok: true,
    text: `麦当劳菜单${card ? '（卡片已发出，点卡片直达 mcd.cn 官方点餐页——已装 App 拉起，未装开官方点餐页）' : ''}：\n${menuLines.join('\n')}\n${MCD_DEMO_CONFIG_HINT}\n下单流程：把菜单转述给机主选品 → 机主选好后用 action=order + item 餐品名下单 → 系统发付款确认卡片（品项/金额/「去付款」按钮）——流程必须走到付款确认卡片为止，绝不半路停。`,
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
  // P3 链路可视化（机主令「点麦当劳看到分步进度，而不是只有一坨最终结果」）：
  // 菜单/下单执行前推「正在查询…」pending 气泡，官方返回后收尾 done/fail；
  // 仅 mcd 的 menu/order 链路发（门店/优惠券等即时动作不发）；无会话上下文自动跳过
  const act = s(args.action);
  const charName = getToolSessionContext().charName?.trim() || 'TA';
  const mcdOrdering = app.id === 'mcd' && ['order', 'cart', 'checkout'].includes(act);
  const mcdMenu = app.id === 'mcd' && (act === '' || act === 'menu');
  const step = mcdOrdering
    ? mcdStepBegin(`${charName}正在查询附近门店…`)
    : mcdMenu
      ? mcdStepBegin(`${charName}正在查询麦当劳门店与菜单…`)
      : null;
  // v4.9.42 自动点单定位（一级兜底）：下单前取浏览器定位（6s 尽力而为，拿不到不挡链路——
  // 服务端还有联机档案坐标 + 城市中心两级兜底）。机主令「和地址权限合起来」。
  let callArgs = args;
  if (mcdOrdering && typeof args.lat !== 'number' && typeof navigator !== 'undefined' && navigator.geolocation) {
    try {
      const pos = await new Promise<GeolocationPosition | null>((resolve) => {
        navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { timeout: 6000, maximumAge: 300_000 });
      });
      if (pos && Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)) {
        callArgs = { ...args, lat: pos.coords.latitude, lng: pos.coords.longitude };
      }
    } catch {
      /* 定位拒绝/超时：静默走服务端兜底 */
    }
  }
  // v4.9.42 自动点单整链（门店→菜单→匹配→真实下单）服务端要 6~12s：超时放宽到 60s
  const r = await execViaProxy(app.id, callArgs, mcdOrdering ? AUTO_ORDER_TIMEOUT_MS : OFFICIAL_TIMEOUT_MS);
  if (r.ok) {
    const meta = OFFICIAL_CARD_META[app.id];
    if (app.sendsCard && meta && app.card.webUrl) {
      const action = s(args.action);
      // v5.1 麦当劳下单成功 → 结构化付款确认卡（全字段官方真实返回，提不到的渲染层隐藏该行）
      if (app.id === 'mcd' && (action === 'order' || action === 'cart' || action === 'checkout')) {
        const itemRaw = s(args.item) || s(args.keyword);
        const real = parseMcdRealOrder(r.text);
        const mode: 'pickup' | 'delivery' = /外送|配送|麦乐送|delivery|beType[=:"]?2/i.test(`${action} ${itemRaw}`) ? 'delivery' : 'pickup';
        // 官方解析出品项 → 全用官方的；没解析出 → 用机主点单原文（价格留空隐藏，绝不编数字）
        const items = real && real.items.length > 0
          ? real.items
          : itemRaw
            ? parseMcdItems(itemRaw).map((it) => ({ ...it, price: null }))
            : [{ name: itemRaw || '本次订单品项', qty: 1, price: null }];
        // P1 机主令「点单卡片自动预填偏好」：官方真实订单卡同样带上机主口味备注
        const prefNote = mcdPrefNote();
        sendMcdPayCard({
          items,
          orderId: orderCode('MCD'),
          real: true,
          realTotal: real?.total ?? null,
          realSubtotal: real?.subtotal ?? null,
          realOrderId: real?.orderId,
          realStore: real?.store,
          realStoreDistance: real?.storeDistance,
          realDeliveryFee: real?.deliveryFee ?? null,
          realCoupon: real?.coupon,
          realCouponSaved: real?.couponSaved ?? null,
          mode,
          // 官方返回的支付/订单页链接（原样透传优先；没有 → 官方点餐页）
          payUrl: extractHttpsLink(r.text) || '',
          prefNote,
        });
        // P3 链路可视化：下单链路收尾——「已生成订单（详见付款卡）」
        mcdStepEnd(step, `${charName}已生成订单（详见付款卡）`, 'done');
        const itemNames = items.map((it) => `${it.name}${it.qty > 1 ? `×${it.qty}` : ''}`).join('、');
        const realTotalLine = real?.total != null ? `，官方合计 ¥${real.total}` : '（金额以官方结算页为准）';
        return labText({
          ok: true,
          text: `${r.text}\n——付款确认卡片已发出（官方真实订单数据：${itemNames}${realTotalLine}）：引导机主点卡片「去付款」到麦当劳官方完成支付；付款动作留在机主手里，绝不说「已经付好了」。${prefNote ? `卡片已自动带上机主口味备注（${prefNote}），转述时提醒 TA 官方按备注做。` : ''}`,
        });
      }
      // v5.1 麦当劳门店查询成功 → 门店卡（真实店名+距离从官方返回解析）
      if (app.id === 'mcd' && (action === 'store' || action === 'restaurant')) {
        const st = parseMcdStore(r.text);
        const card = sendCard(app, {
          query: '门店',
          title: st.store ? `麦当劳 · ${st.store}` : '麦当劳 · 附近门店',
          desc: st.store
            ? `最近门店：${st.store}${st.storeDistance ? `（距离 ${st.storeDistance}）` : ''}\n点卡片打开麦当劳查看营业时间与导航`
            : r.text.slice(0, 200),
          badge: '实时数据',
          source: 'real',
          linkOverride: extractHttpsLink(r.text) || MCD_WEB_HOME,
        });
        return labText({
          ok: true,
          text: `${r.text}${card ? `\n——门店卡片已发出（${st.store ? `最近门店 ${st.store}${st.storeDistance ? `，距离 ${st.storeDistance}` : ''}` : '官方门店数据'}）` : ''}`,
        });
      }
      // v6.2 验收断点根修：mcd menu 不带关键词（action=menu 无 item/keyword——
      // "我要吃麦当劳"的典型形状）时 httpCardQuery 返回空 → 卡片整段被跳过 →
      // AI 嘴上说"卡片发你了"实际聊天里没有卡（凭证核验也拦不住它说谎话）。
      // 兜底：mcd 菜单卡 query 恒有值（'菜单'），官方菜单数据永远上卡。
      const query = httpCardQuery(app, args) || (app.id === 'mcd' && (action === 'menu' || !action) ? '菜单' : '');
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
    // P3 链路可视化：菜单查询链路收尾——「已匹配菜单」（官方数据到手即收尾，
    // 后续菜单卡/转述照常走）
    if (mcdMenu) mcdStepEnd(step, `${charName}已匹配菜单`, 'done');
    return labText(r);
  }
  // 失败（含 key-missing）：mcd 分步气泡收尾 fail（链路本身会降级卡片继续，气泡如实说连不上）
  if (step) mcdStepEnd(step, `${charName}尝试连官方通道失败了（已降级卡片链路）`, 'fail');
  // Key 未配置：按回落策略分流（降级必须说明原因——机主令【一】路由铁律）
  if (r.code === 'key-missing') {
    if (app.noKeyFallback === 'card' && app.id === 'mcd') {
      return labText({
        ok: true,
        text: `【降级说明】官方 Token 未配置（${r.text.slice(0, 120)}），本轮已降级卡片链路（数据为参考菜单价，非官方实时数据）：\n${execMcd(args).text}（收尾话术指引：如实告诉机主官方 Token 还没配置、这轮走的是参考菜单卡片——语气自然不甩锅，引导 TA 去主屏 MCP App 的接入配置里填 open.mcd.cn 免费申请的 Token 就有官方实时数据；再问机主想吃什么，点卡片照样能下单。绝不许只甩「调用失败」四个字。）`,
      });
    }
    // 小红书 Key 未配置（如实失败路径）：附人设化话术指引（P2 机主令——不许只甩一句失败）
    return `【失败】${r.text}（话术指引：如实告诉机主小红书通道的 Key 还没配置——语气自然不甩锅，引导 TA 去主屏 MCP App 的接入配置里填 socialdatax.com 申请的 API Key；别只甩「调用失败」。）`;
  }
  // 官方通道真实失败：麦当劳回落卡片链路（附真实原因），小红书如实失败
  if (app.noKeyFallback === 'card' && app.id === 'mcd') {
    const fallback = execMcd(args);
    return labText({
      ok: true,
      // P2 机主令（人设化降级话术）：附收尾话术指引——MCP 挂时绝不许只甩「调用失败」四个字
      text: `【降级说明】官方通道暂时不可用（${r.text.slice(0, 160)}），已降级卡片链路：\n${fallback.text}（收尾话术指引：先安抚机主——比如「宝宝，官方通道这会儿连不上」，说明已经改用参考菜单卡片、点卡片还是能去官方点餐页下单，再问机主想吃什么、等通道恢复马上帮 TA 点。绝不许只甩「调用失败」四个字。）`,
    });
  }
  // 小红书等真实失败（如实失败路径）：附人设化话术指引（P2 机主令——如实说原因 + 自然语气不甩锅）
  return labText({
    ok: false,
    text: `${r.text}（话术指引：如实告诉机主这次连接失败的原因，让 TA 检查接入配置或稍后再试——语气自然不甩锅，比如「这会儿通道没连上，可能是 Key 到期或服务在忙，你稍等我再试一次」，别编造成功，也别只甩「调用失败」。）`,
  });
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
  // P1 偏好记忆：mcd 链路执行前静默刷新偏好缓存（超过 60s 才拉；失败静默保旧值——
  // 卡片照发，绝不因偏好接口挂了断点单链路）
  if (app.id === 'mcd' && Date.now() - mcdPrefCacheAt > PREF_REFRESH_INTERVAL_MS) {
    await refreshMcdPrefCache();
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
    // weather 失败（无卡片回落）：如实返回 + 人设化转述指引（P2 机主令——
    // 「MCP 挂时要说人话，不许只甩一句失败」；系统提示让 AI 转述时用自然语气）
    if (app.id === 'weather') {
      return labText({
        ok: false,
        text: `${r.text}（转述指引：别只甩「调用失败」——用自然语气告诉机主天气接口这会儿没连上，比如「天气接口这会儿没连上，你先看天/穿厚点稳妥，一会儿我再帮你查」。）`,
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
