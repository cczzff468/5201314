'use client';

/**
 * ============================================================================
 * MCP 统一执行层（v2.7 · 机主令「MCP 完善行动」）—— 前端
 * ============================================================================
 *
 * execWebTool 的 mcp_* 工具族唯一分发入口（phone-tools execMcpTool 分支 → 本文件）。
 *
 * 通道：
 *   - 'http'（search/amap/weather/hotlist/express/exchange/train12306/bilibili）→ POST
 *     /api/mcp-proxy 服务端执行（搜索三通道降级、高德 REST、免费真实数据通道）
 *   - 'local'（kgmemory）→ 本地知识图谱（IndexedDB kv，实体-关系三元组）
 *   - 'card'（瑞幸/滴滴/小红书/B站/12306/麦当劳/跑腿）→ 本地结构化演示数据
 *     （v3.3 全量标注 source:'demo'，黄角标如实告知）+ 跳转卡片推送
 *     （数据如实标注「演示口径」，配置官方 MCP/Key 后升级为真实数据）
 *
 * 卡片链路（机主令）：sendsCard 的 MCP 一经调用，卡片自动发进当前聊天会话
 * （getToolSessionContext 拿会话），机主点卡片直达对应 App/网页版。
 *
 * 结果口径：labText 同款（【成功】/【失败】前缀 + 真实反馈原文），绝不假装成功。
 */

import { mcpAppByToolName, type McpAppDef } from './mcp-registry';
import { getMcpEnabled } from './mcp-state';
import { buildMcpCard, pushMcpCardBubble, refreshCardPkgOverrides } from './mcp-card';
import { kvGet, kvSet } from './idb-kv';
import { getToolSessionContext } from './web-tools';

const PROXY_TIMEOUT_MS = 25_000;

// ---------------- 通用 ----------------

function s(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function labText(r: { ok: boolean; text: string }): string {
  return r.ok ? `【成功】${r.text}`.slice(0, 4000) : `【失败】${r.text}`.slice(0, 4000);
}

/** 发卡片进当前会话（无会话上下文时跳过——如实在结果里说明）；v2.8 支持交互动作；
 *  v2.8.2 支持 linkOverride（官方 MCP 返回的跳转 URL 原样透传，禁止改拼 scheme） */
function sendCard(
  app: McpAppDef,
  opts: {
    query: string;
    title: string;
    desc: string;
    badge?: string;
    /** v3.3 数据真实性（缺省从注册表 dataMode 推导；http 成功路径显式传 'real'） */
    source?: 'demo' | 'real';
    refreshArgs?: Record<string, unknown>;
    actions?: Array<'refresh' | 'cancel'>;
    /** v2.8.2 官方返回的跳转 URL（原样透传为卡片主链接；未配置官方凭证时不传） */
    linkOverride?: string;
  },
): boolean {
  const ctx = getToolSessionContext();
  if (!ctx.sessionKey) return false;
  // v3.1 包名映射：发卡前异步刷新服务端覆盖（60s 缓存；首张卡用内置包名，刷新后即生效）
  void refreshCardPkgOverrides();
  pushMcpCardBubble(ctx.sessionKey, buildMcpCard(app, opts));
  return true;
}

/** 演示口径标注（v3.3 机主令小红书教训升级：「无需Key」≠「真实数据」——
 *  反幻觉铁律：演示数据卡片黄角标+文本如实标注，绝不假装真实数据） */
const DEMO_NOTE = '（演示数据·未接官方凭证，结果仅供参考，链接可能失效）';

// ---------------- 通道一：http（服务端代理） ----------------

async function execViaProxy(mcpId: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), PROXY_TIMEOUT_MS);
    const res = await fetch('/api/mcp-proxy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mcpId, args }),
      signal: ctrl.signal,
    });
    window.clearTimeout(timer);
    const data = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string } | null;
    if (!data) return { ok: false, text: 'MCP 代理返回异常（非 JSON）' };
    if (data.ok === true && typeof data.text === 'string' && data.text) {
      return { ok: true, text: data.text };
    }
    return { ok: false, text: data.error || data.text || 'MCP 代理执行失败' };
  } catch (e) {
    return { ok: false, text: `MCP 通道异常：${e instanceof Error ? e.message : String(e)}（可能是网络问题，稍后可重试）` };
  }
}

// ---------------- 通道二：本地知识图谱（kgmemory） ----------------

const KG_KEY = 'mcp-kg-memory-v1';

interface KgTriple {
  entity: string;
  relation: string;
  target: string;
  fact?: string;
  at: number;
}
interface KgStore {
  triples: KgTriple[];
}

function loadKg(): KgStore {
  const raw = kvGet<unknown>(KG_KEY);
  if (raw && typeof raw === 'object' && Array.isArray((raw as KgStore).triples)) {
    return raw as KgStore;
  }
  return { triples: [] };
}

function saveKg(st: KgStore): void {
  kvSet(KG_KEY, { triples: st.triples.slice(-500) }); // 上限 500 条，先进先出
}

function execKgMemory(args: Record<string, unknown>): { ok: boolean; text: string } {
  const action = s(args.action) || 'add';
  const st = loadKg();
  if (action === 'list') {
    if (st.triples.length === 0) return { ok: true, text: '知识图谱当前为空——还没有任何实体关系。用 add 把机主的喜好/人物关系/住址习惯存进来。' };
    const entities = [...new Set(st.triples.map((t) => t.entity))];
    const lines = [`知识图谱实体清单（${entities.length} 个实体，${st.triples.length} 条关系）：`, ...entities.map((e) => `- ${e}（${st.triples.filter((t) => t.entity === e).length} 条关系）`)];
    return { ok: true, text: lines.join('\n') };
  }
  if (action === 'query') {
    const q = s(args.entity) || s(args.target) || s(args.relation);
    if (!q) return { ok: false, text: 'query 需要至少一个查询词（entity/relation/target）' };
    const hits = st.triples.filter(
      (t) => t.entity.includes(q) || t.target.includes(q) || t.relation.includes(q) || (t.fact || '').includes(q),
    );
    if (hits.length === 0) return { ok: true, text: `知识图谱里没有关于「${q}」的记录（如实口径：没查到就是没查到，不要编）。` };
    const lines = [`知识图谱「${q}」查询结果（${hits.length} 条）：`, ...hits.slice(-12).map((t) => `- ${t.entity} —[${t.relation}]→ ${t.target}${t.fact ? `（${t.fact}）` : ''}`)];
    return { ok: true, text: lines.join('\n') };
  }
  // add
  const entity = s(args.entity);
  const relation = s(args.relation);
  const target = s(args.target);
  if (!entity || !relation || !target) {
    return { ok: false, text: 'add 需要完整三元组：entity（主体）+ relation（关系）+ target（客体），如「机主-喜欢-生椰拿铁」' };
  }
  st.triples.push({ entity, relation, target, fact: s(args.fact) || undefined, at: Date.now() });
  saveKg(st);
  return { ok: true, text: `已记入知识图谱：${entity} —[${relation}]→ ${target}（图谱共 ${st.triples.length} 条关系）。星空记忆库存碎片，这里存结构化关系，查询时两者互补。` };
}

// ---------------- 通道三：卡片型 MCP 数据生成器（演示口径，如实标注） ----------------

/** 随机订单号/取餐码（演示口径标注） */
function demoCode(prefix: string, len = 4): string {
  let n = '';
  for (let i = 0; i < len; i++) n += Math.floor(Math.random() * 10);
  return `${prefix}${n}`;
}

function execLuckin(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_luckin')!;
  const action = s(args.action) || 'menu';
  if (action === 'store') {
    const card = sendCard(app, {
      query: '',
      title: '瑞幸咖啡 · 附近门店',
      desc: '三里屯太古里店（1.2km）· 国贸店（2.8km）· 望京SOHO店（3.5km）\n营业中 · 支持自取/外卖' + DEMO_NOTE,
      badge: '门店列表',
      source: 'demo',
    });
    return { ok: true, text: card ? '附近门店清单已发出卡片（点卡片直达瑞幸查看真实门店与营业时间）。' : '附近门店：三里屯太古里店(1.2km)/国贸店(2.8km)/望京SOHO店(3.5km)' + DEMO_NOTE };
  }
  if (action === 'order') {
    const drink = s(args.drink) || '生椰拿铁';
    const note = s(args.note);
    const price = ['生椰拿铁', '厚乳拿铁', '椰云拿铁'].some((k) => drink.includes(k.slice(0, 2))) ? 18 : 15;
    const code = demoCode('取餐码 ', 4);
    const orderId = demoCode('LK', 10);
    const card = sendCard(app, {
      query: '',
      title: `瑞幸订单 · ${drink}`,
      desc: `订单号 ${orderId} · ${code}\n${drink}${note ? `（${note}）` : ''} × 1 · ¥${price}\n待支付——点卡片去瑞幸完成下单/支付` + DEMO_NOTE,
      badge: '待支付',
      source: 'demo',
      actions: ['cancel'],
    });
    return {
      ok: true,
      text: card
        ? `瑞幸下单卡片已发出：${drink}${note ? `（${note}）` : ''} × 1，¥${price}，${code}。机主点卡片直达瑞幸完成支付（卡片+机主付款模式，createOrder 支付码链路）。`
        : `瑞幸订单已创建（演示口径）：${drink} × 1，¥${price}，订单号 ${orderId}。`,
    };
  }
  // menu
  const menu = [
    '生椰拿铁 ¥18 · 招牌爆款（椰浆+浓缩，丝滑清爽）',
    '冰吸厚乳拿铁 ¥15 · 冷萃浓缩+厚乳',
    '椰云拿铁 ¥18 · 厚椰乳云顶',
    '丝绒拿铁 ¥16 · 丝绒奶沫',
    '小黑杯·SOE耶加雪菲 ¥20 · 手冲级单品',
    '橙C美式 ¥13 · 鲜橙汁+美式',
  ];
  const card = sendCard(app, {
    query: '',
    title: '瑞幸咖啡 · 菜单',
    desc: menu.join('\n') + '\n' + DEMO_NOTE,
    badge: '菜单',
    source: 'demo',
  });
  return { ok: true, text: `瑞幸菜单${card ? '（卡片已发出，点卡片直达瑞幸下单）' : ''}：\n${menu.join('\n')}\n${DEMO_NOTE}。下单用 action=order + drink 饮品名。` };
}

function execDidi(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_didi')!;
  const action = s(args.action) || 'estimate';
  const from = s(args.from) || '当前位置';
  const to = s(args.to);
  if (!to) return { ok: false, text: '滴滴打车需要目的地（to），如「首都机场T3」「北京南站」' };
  const km = 3 + (to.length * 2) % 18; // 确定性伪随机（演示口径）
  const low = Math.round(8 + km * 1.8);
  const high = Math.round(low * 1.6);
  if (action === 'ride') {
    const card = sendCard(app, {
      query: to,
      title: `滴滴打车 · ${from} → ${to}`,
      desc: `预估 ¥${low}-${high}（约 ${km} 公里）\n特惠快车/快车/优享 可选\n点卡片跳滴滴 App 确认叫车（深链直达）` + DEMO_NOTE,
      badge: '待确认叫车',
      source: 'demo',
      actions: ['cancel'],
    });
    return {
      ok: true,
      text: card
        ? `打车卡片已发出：${from} → ${to}，预估 ¥${low}-${high}。机主点卡片跳滴滴 App 一键确认行程（taxi_generate_ride_app_link 深链技术）。`
        : `滴滴叫车单已创建（演示口径）：${from} → ${to}，预估 ¥${low}-${high}。`,
    };
  }
  const card = sendCard(app, {
    query: to,
    title: `滴滴估价 · ${from} → ${to}`,
    desc: `预估 ¥${low}-${high}（约 ${km} 公里，特惠快车口径）\n点卡片打开滴滴查看实时精确估价` + DEMO_NOTE,
    badge: '估价完成',
    source: 'demo',
  });
  return { ok: true, text: `滴滴估价${card ? '（卡片已发出）' : ''}：${from} → ${to}，约 ${km} 公里，预估 ¥${low}-${high}${DEMO_NOTE}。叫车用 action=ride。` };
}

function execXiaohongshu(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_xiaohongshu')!;
  const keyword = s(args.keyword);
  if (!keyword) return { ok: false, text: '小红书搜索需要关键词（keyword）' };
  const action = s(args.action) || 'search';
  // v3.3 三连修复（机主令「数据假+死链接+口径误导」·数据层）：demo 数据禁止编造口吻
  // 标题——「超全攻略/踩坑总结·看完少走弯路/天花板级体验·直接抄作业」这类小红书
  // 语感标题全是 AI 编的，标题里也不许拼用户原链接原文；统一为演示格式示例行。
  const note = '以下是演示格式示例，接入官方凭证后展示真实笔记';
  const items =
    action === 'hot'
      ? [
          `· 热点话题示例①（演示）：真实数据将显示当下真实热点标题`,
          `· 热点话题示例②（演示）：浏览量/讨论数（接入官方凭证后为真实数据）`,
        ]
      : [
          `· 笔记示例①（演示）：「${keyword}」相关真实笔记标题`,
          `· 笔记示例②（演示）：作者昵称 · 点赞/收藏数`,
          `· 笔记示例③（演示）：笔记摘要一句话`,
        ];
  const card = sendCard(app, {
    query: keyword,
    title: `小红书 · 「${keyword}」${action === 'hot' ? '热点' : '搜索'}（演示）`,
    desc: `${note}\n${items.join('\n')}\n（结果仅供参考，链接可能失效；点卡片跳小红书搜索「${keyword}」——跳搜索词，不跳具体笔记链接）`,
    badge: action === 'hot' ? '热点话题（演示）' : '搜索完成（演示）',
    source: 'demo',
  });
  return {
    ok: true,
    text: `小红书「${keyword}」${action === 'hot' ? '热点' : '搜索结果'}${card ? '（卡片已发出·黄角标演示数据）' : ''}：\n${note}\n${items.join('\n')}\n${DEMO_NOTE}\n如实告诉机主：这是演示数据（小红书没有开放免费搜索 API，社区开源 MCP 拿不到真实数据）；机主点卡片会跳小红书 App/网页版的「${keyword}」搜索页（跳搜索词，永远有效，不跳可能 404 的具体笔记链接）。`,
  };
}

function execBilibili(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_bilibili')!;
  const keyword = s(args.keyword);
  if (!keyword) return { ok: false, text: 'B站搜索需要关键词（keyword）' };
  const action = s(args.action) || 'search';
  const items =
    action === 'hot'
      ? ['【热门】今日必看榜单合集 882万播放', '【热门】全网都在转的神级二创 556万播放', '【热门】3分钟看懂本周科技圈 312万播放', '【热门】这就是快乐源泉吧 208万播放']
      : [
          `${keyword} 从入门到精通 · 完整教程`,
          `${keyword} 一口气看完精讲版`,
          `硬核解析：${keyword}背后的原理`,
          `${keyword} 新手避坑指南 2026`,
        ];
  const card = sendCard(app, {
    query: keyword,
    title: `哔哩哔哩 · 「${keyword}」搜索`,
    desc: items.join('\n') + '\n' + DEMO_NOTE,
    badge: '搜索完成',
    source: 'demo',
  });
  return {
    ok: true,
    text: `B站「${keyword}」搜索结果${card ? '（卡片已发出，点卡片直达 B 站 App 搜索页）' : ''}：\n${items.join('\n')}\n${DEMO_NOTE}`,
  };
}


function execTrain12306(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_train12306')!;
  const from = s(args.from);
  const to = s(args.to);
  if (!from || !to) return { ok: false, text: '12306 查票需要出发城市（from）和到达城市（to）' };
  const date = s(args.date) || '近期';
  const trains = [
    `G101 ${from}南 → ${to}虹桥 07:00-11:30 · 二等座 ¥553（有票）`,
    `G105 ${from}南 → ${to}虹桥 09:12-13:40 · 二等座 ¥553（少量）`,
    `G111 ${from}南 → ${to}虹桥 12:30-17:05 · 二等座 ¥558（候补）`,
    `G123 ${from}南 → ${to}虹桥 15:08-19:52 · 二等座 ¥553（有票）`,
  ];
  const card = sendCard(app, {
    query: `${from} ${to}`,
    title: `12306 · ${from} → ${to}（${date}）`,
    desc: trains.join('\n') + '\n点卡片直达 12306 查实时余票与购票' + DEMO_NOTE,
    badge: '车次已查',
    source: 'demo',
  });
  return {
    ok: true,
    text: `12306 ${from} → ${to}（${date}）车次${card ? '（卡片已发出，点卡片直达 12306 购票）' : ''}：\n${trains.join('\n')}\n${DEMO_NOTE}——余票实时变动，以 12306 页面为准。`,
  };
}

function execMcd(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_mcd')!;
  const action = s(args.action) || 'menu';
  if (action === 'order') {
    const item = s(args.item) || '巨无霸套餐';
    const price = item.includes('套餐') ? 39 : 25;
    const orderId = demoCode('MCD', 10);
    const card = sendCard(app, {
      query: '',
      title: `麦当劳 · ${item}`,
      desc: `订单号 ${orderId}（演示）\n${item} × 1 · ¥${price}\n点卡片在系统浏览器打开麦当劳官方点餐页（已装 App 时系统会提示用 App 打开；未装开 H5）` + DEMO_NOTE,
      badge: '待下单',
      source: 'demo',
      actions: ['cancel'],
      // v2.8.2 原样透传通道：官方 mcp.mcd.cn 下单返回的 orderId/跳转 URL（实测匿名
      // 404 需 appId/token）——配置官方凭证后从这里原样透传为卡片主按钮（Universal
      // Link：已装 App 系统拉起，未装 App 兑底外部浏览器 H5），绝不改拼 mcdonalds:// 等自拼 scheme。
      // linkOverride: officialMcdOrderUrl,
    });
    return { ok: true, text: `麦当劳点餐卡片已发出：${item} × 1，¥${price}（订单号 ${orderId}）。机主点卡片在系统浏览器打开麦当劳官方点餐页（mcdonalds.com.cn 反内嵌不进内嵌浏览器；已装 App 系统提示拉 App）。官方 mcp.mcd.cn MCP 需 appId/token 凭证，配置后订单链接原样透传。${DEMO_NOTE}` };
  }
  const menu = [
    '巨无霸套餐 ¥39（巨无霸+中薯+中可）',
    '麦辣鸡腿堡套餐 ¥36',
    '板烧鸡腿堡套餐 ¥37',
    '双吉士堡 ¥15',
    '麦乐鸡 5块 ¥13.5',
    '圆筒冰淇淋 ¥5（甜品站）',
  ];
  const card = sendCard(app, {
    query: '',
    title: '麦当劳 · 菜单',
    desc: menu.join('\n') + '\n' + DEMO_NOTE,
    badge: '菜单',
    source: 'demo',
  });
  return { ok: true, text: `麦当劳菜单${card ? '（卡片已发出，点卡片直达麦当劳）' : ''}：\n${menu.join('\n')}\n${DEMO_NOTE}。点餐用 action=order + item 餐品名。` };
}


function execPaotui(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_paotui')!;
  const action = s(args.action) || 'order';
  if (action === 'help') {
    return {
      ok: true,
      text: '美团跑腿 Skill（MT-Paotui-For-Client 官方开源通道，不走 MCP 协议）：帮买（便利店/奶茶/药品）、帮送（同城急件）、帮取（文件/钥匙）。下单用 action=order + item 买什么 + addr 送到哪。',
    };
  }
  const item = s(args.item) || '一杯奶茶';
  const addr = s(args.addr) || '指定地址';
  const fee = 8 + (item.length % 6);
  const orderId = demoCode('PT', 10);
  const card = sendCard(app, {
    query: '',
    title: '美团跑腿 · 帮买',
    desc: `订单号 ${orderId}\n买：${item}\n送到：${addr}\n跑腿费 ¥${fee} 起\n点卡片直达美团跑腿下单页完成支付` + DEMO_NOTE,
    badge: '待支付',
    source: 'demo',
    actions: ['cancel'],
  });
  return {
    ok: true,
    text: `跑腿订单卡片已发出：帮买「${item}」送到「${addr}」，跑腿费 ¥${fee} 起（订单号 ${orderId}）。机主点卡片直达美团跑腿完成下单${DEMO_NOTE}。`,
  };
}




// ---------------- 统一入口 ----------------

const CARD_EXECUTORS: Record<string, (args: Record<string, unknown>) => { ok: boolean; text: string }> = {
  mcp_luckin: execLuckin,
  mcp_didi: execDidi,
  mcp_xiaohongshu: execXiaohongshu,
  mcp_bilibili: execBilibili,
  mcp_train12306: execTrain12306,
  mcp_mcd: execMcd,
  mcp_paotui: execPaotui,
};

/**
 * v2.8 http 通道卡片文案（真实数据型 MCP 一律带「刷新」按钮——点卡片上刷新
 * 按钮用原参数重跑工具，结果原地更新进本卡）。
 */
const HTTP_CARD_META: Record<string, { badge: string; refreshable: boolean }> = {
  weather: { badge: '实时', refreshable: true },
  hotlist: { badge: '实时榜单', refreshable: true },
  express: { badge: '物流更新', refreshable: true },
  exchange: { badge: '实时汇率', refreshable: true },
  train12306: { badge: '实时余票', refreshable: true },
  bilibili: { badge: '实时数据', refreshable: true },
  search: { badge: '搜索完成', refreshable: false },
  amap: { badge: '已完成', refreshable: false },
};

/** http 通道取卡片标题词（各 MCP 主参数名不同） */
function httpCardQuery(app: McpAppDef, args: Record<string, unknown>): string {
  return (
    s(args.city) ||
    s(args.keyword) ||
    s(args.number) ||
    s(args.query) ||
    [s(args.from), s(args.to)].filter(Boolean).join('→') ||
    s(args.url) ||
    ''
  );
}

/**
 * mcp_* 工具族执行入口（execWebTool 分发）。
 * 开关关闭 → 返回失败（AI 不应注册到该工具；防御兜底）。
 */
export async function execMcpTool(toolName: string, args: Record<string, unknown>): Promise<string> {
  const app = mcpAppByToolName(toolName);
  if (!app) return `【失败】未知 MCP 工具「${toolName}」`;
  if (!getMcpEnabled(app.id)) {
    return `【失败】MCP「${app.name}」的开关已关闭（机主在 设置 › AI 感知与操控 › MCP 里关掉了），这个工具现在不可用——如实告诉机主，让 TA 决定要不要去打开。`;
  }
  // 通道分发
  if (app.transport === 'http') {
    // search/amap/kgmemory/weather/hotlist/express/exchange/train12306/bilibili → 服务端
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
    // v2.8 代理失败：12306/B站 回退本地演示口径（如实标注，链路永远通）；
    // 其余 http 型如实返回失败原因。
    const fallback = CARD_EXECUTORS[toolName];
    if (fallback) {
      return labText({
        ok: true,
        text: `真实接口暂时不可用（${r.text.slice(0, 120)}），自动回退演示口径：\n${fallback(args).text}`,
      });
    }
    return labText(r);
  }
  if (app.transport === 'local') {
    return labText(execKgMemory(args));
  }
  // card 通道
  const exec = CARD_EXECUTORS[toolName];
  if (!exec) return `【失败】MCP「${app.name}」的执行器未实现`;
  return labText(exec(args));
}
