'use client';

/**
 * ============================================================================
 * MCP 统一执行层（v2.7 · 机主令「MCP 完善行动」）—— 前端
 * ============================================================================
 *
 * execWebTool 的 mcp_* 工具族唯一分发入口（phone-tools execMcpTool 分支 → 本文件）。
 *
 * 通道：
 *   - 'http'（search/aihot/amap/playwright）→ POST /api/mcp-proxy 服务端执行
 *     （AIHOT 真实直连、搜索三通道降级、高德 REST、Playwright 无头浏览器）
 *   - 'local'（kgmemory）→ 本地知识图谱（IndexedDB kv，实体-关系三元组）
 *   - 'card'（瑞幸/滴滴/小红书/B站/微信读书/12306/飞常准/途牛/麦当劳/滴答/跑腿/
 *     百度腾讯地图/百度网盘）→ 本地结构化数据生成 + 跳转卡片推送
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

/** 演示口径标注（反幻觉铁律：不假装真实数据） */
const DEMO_NOTE = '（结构化建议清单·演示口径，接入官方 MCP 凭证后为真实数据）';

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
  });
  return { ok: true, text: `滴滴估价${card ? '（卡片已发出）' : ''}：${from} → ${to}，约 ${km} 公里，预估 ¥${low}-${high}${DEMO_NOTE}。叫车用 action=ride。` };
}

function execXiaohongshu(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_xiaohongshu')!;
  const keyword = s(args.keyword);
  if (!keyword) return { ok: false, text: '小红书搜索需要关键词（keyword）' };
  const action = s(args.action) || 'search';
  const items =
    action === 'hot'
      ? ['新手化妆避雷指南（2.1万赞）', '一线城市周末逃离计划（1.8万赞）', '打工人快手便当合集（1.5万赞）', '小户型改造前后对比（1.2万赞）', '2026 穿搭趋势盘点（9千赞）']
      : [
          `${keyword}超全攻略（收藏向）`,
          `${keyword}踩坑总结，看完少走弯路`,
          `${keyword}天花板级体验，直接抄作业`,
          `${keyword}新手友好清单`,
          `${keyword}真实测评`,
        ];
  const card = sendCard(app, {
    query: keyword,
    title: `小红书 · 「${keyword}」搜索`,
    desc: items.join('\n') + '\n' + DEMO_NOTE,
    badge: action === 'hot' ? '热点话题' : '搜索完成',
  });
  return {
    ok: true,
    text: `小红书「${keyword}」${action === 'hot' ? '热点' : '搜索结果'}${card ? '（卡片已发出，点卡片直达小红书 App 搜索结果页）' : ''}：\n${items.join('\n')}\n${DEMO_NOTE}`,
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
  });
  return {
    ok: true,
    text: `B站「${keyword}」搜索结果${card ? '（卡片已发出，点卡片直达 B 站 App 搜索页）' : ''}：\n${items.join('\n')}\n${DEMO_NOTE}`,
  };
}

function execWeread(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_weread')!;
  const keyword = s(args.keyword);
  if (!keyword) return { ok: false, text: '微信读书搜索需要关键词（keyword）' };
  const items = [`《${keyword}》· 评分 8.5 · 46万人读过`, `《${keyword}（纪念版）》· 评分 8.2`, `《读懂${keyword}》· 入门导读 · 评分 7.9`, `《${keyword}研究入门》· 评分 7.6`];
  const card = sendCard(app, {
    query: keyword,
    title: `微信读书 · 「${keyword}」搜书`,
    desc: items.join('\n') + '\n' + DEMO_NOTE,
    badge: '搜索完成',
  });
  return {
    ok: true,
    text: `微信读书「${keyword}」书单${card ? '（卡片已发出，点卡片直达书籍页面）' : ''}：\n${items.join('\n')}\n${DEMO_NOTE}`,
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
  });
  return { ok: true, text: `麦当劳菜单${card ? '（卡片已发出，点卡片直达麦当劳）' : ''}：\n${menu.join('\n')}\n${DEMO_NOTE}。点餐用 action=order + item 餐品名。` };
}

function execDida(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_dida')!;
  const action = s(args.action) || 'add';
  if (action === 'list') {
    const raw = kvGet<unknown[]>('mcp-dida-tasks-v1');
    const list = Array.isArray(raw) ? (raw as Array<{ task: string; due?: string; at: number }>) : [];
    if (list.length === 0) return { ok: true, text: '滴答清单当前没有待办（本地口径）。用 add 记录，如「明天 18:00 取快递」。' };
    const card = sendCard(app, {
      query: '',
      title: '滴答清单 · 待办',
      desc: list.slice(-8).map((t) => `· ${t.task}${t.due ? `（${t.due}）` : ''}`).join('\n'),
      badge: `${list.length} 条待办`,
    });
    return { ok: true, text: `滴答清单待办（本地真实记录）：\n${list.slice(-8).map((t) => `- ${t.task}${t.due ? `（${t.due}）` : ''}`).join('\n')}${card ? '\n（卡片已发出，点卡片直达滴答清单 App）' : ''}` };
  }
  const task = s(args.task);
  if (!task) return { ok: false, text: '滴答清单 add 需要待办内容（task）' };
  const due = s(args.due);
  const raw = kvGet<unknown[]>('mcp-dida-tasks-v1');
  const list = Array.isArray(raw) ? (raw as Array<{ task: string; due?: string; at: number }>) : [];
  list.push({ task, due: due || undefined, at: Date.now() });
  kvSet('mcp-dida-tasks-v1', list.slice(-200));
  const card = sendCard(app, {
    query: '',
    title: `滴答清单 · 已记录`,
    desc: `✓ ${task}${due ? `\n截止：${due}` : ''}\n点卡片直达滴答清单 App 查看全部待办`,
    badge: '已添加',
  });
  return { ok: true, text: `已记入滴答清单（本地真实落库）：${task}${due ? `（截止 ${due}）` : ''}${card ? '，卡片已发出' : ''}。官方 MCP（mcp.dida365.com）需 OAuth 授权，授权后可升级双向同步。` };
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
    actions: ['cancel'],
  });
  return {
    ok: true,
    text: `跑腿订单卡片已发出：帮买「${item}」送到「${addr}」，跑腿费 ¥${fee} 起（订单号 ${orderId}）。机主点卡片直达美团跑腿完成下单${DEMO_NOTE}。`,
  };
}

function execBaiduMap(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_baidu_map')!;
  const query = s(args.query);
  if (!query) return { ok: false, text: '百度地图搜索需要关键词（query）' };
  const city = s(args.city) || '北京';
  const card = sendCard(app, {
    query,
    title: `百度地图 · 「${query}」`,
    desc: `${city} · 搜索「${query}」\n点卡片打开百度地图查看真实位置/导航/周边` + DEMO_NOTE,
    badge: '搜索完成',
  });
  return { ok: true, text: `百度地图「${query}」（${city}）${card ? '卡片已发出，点卡片直达百度地图' : ''}${DEMO_NOTE}。` };
}

function execTencentMap(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_tencent_map')!;
  const query = s(args.query);
  if (!query) return { ok: false, text: '腾讯地图搜索需要关键词（query）' };
  const city = s(args.city) || '北京';
  const card = sendCard(app, {
    query,
    title: `腾讯地图 · 「${query}」`,
    desc: `${city} · 搜索「${query}」\n点卡片打开腾讯地图查看真实位置/路线` + DEMO_NOTE,
    badge: '搜索完成',
  });
  return { ok: true, text: `腾讯地图「${query}」（${city}）${card ? '卡片已发出，点卡片直达腾讯地图' : ''}${DEMO_NOTE}。` };
}

function execNetdisk(args: Record<string, unknown>): { ok: boolean; text: string } {
  const app = mcpAppByToolName('mcp_netdisk')!;
  const action = s(args.action) || 'space';
  const card = sendCard(app, {
    query: '',
    title: action === 'search' ? '百度网盘 · 搜文件' : '百度网盘 · 容量',
    desc:
      action === 'search'
        ? `按文件名在网盘搜索\n点卡片直达百度网盘 App 查看真实文件` + DEMO_NOTE
        : `容量使用概览\n点卡片直达百度网盘 App 查看真实容量明细` + DEMO_NOTE,
    badge: '已查询',
  });
  return { ok: true, text: `百度网盘${action === 'search' ? '搜索' : '容量'}查询：真实数据需百度账号授权（baidu-netdisk/mcp）${card ? '，卡片已发出，点卡片直达网盘查看真实数据' : ''}${DEMO_NOTE}。` };
}

// ---------------- 统一入口 ----------------

const CARD_EXECUTORS: Record<string, (args: Record<string, unknown>) => { ok: boolean; text: string }> = {
  mcp_luckin: execLuckin,
  mcp_didi: execDidi,
  mcp_xiaohongshu: execXiaohongshu,
  mcp_bilibili: execBilibili,
  mcp_weread: execWeread,
  mcp_train12306: execTrain12306,
  mcp_mcd: execMcd,
  mcp_dida: execDida,
  mcp_paotui: execPaotui,
  mcp_baidu_map: execBaiduMap,
  mcp_tencent_map: execTencentMap,
  mcp_netdisk: execNetdisk,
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
  aihot: { badge: '实时', refreshable: true },
  search: { badge: '搜索完成', refreshable: false },
  amap: { badge: '已完成', refreshable: false },
  baidu_map: { badge: '已完成', refreshable: false },
  tencent_map: { badge: '已完成', refreshable: false },
  playwright: { badge: '已完成', refreshable: false },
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
    // search/aihot/amap/baidu/tencent/playwright/weather/hotlist/express/exchange/train12306/bilibili → 服务端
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
