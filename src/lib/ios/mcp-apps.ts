'use client';

/**
 * ============================================================================
 * MCP 应用中心（v2.7.0 · 机主令「接 MCP」）——外部 MCP 服务注册表 + 开关 + 执行链
 * ============================================================================
 *
 * 【机主令摘要】
 *  - 主页面（设置主页）新增「MCP 应用」入口：每项 MCP 一个开关——
 *    关闭 = AI 完全不可用；打开 = AI 把它当真工具用（真实外部服务）。
 *  - 外卖互斥：外卖类 MCP（瑞幸/美团跑腿/麦当劳/滴滴）任一开启时，
 *    AI 停用站内「美团」「淘宝」App（openScreen 拒绝 + 系统提示词铁律）；
 *    全部关闭后恢复用站内应用。就是这个逻辑。
 *  - 卡片：AI 调外卖/地图/小红书/B站等 MCP 成功后，自动往聊天里发
 *    「App 跳转卡片」——机主点卡片直达对应 App（深链优先、网页兜底），
 *    AI 发的详细界面，机主不用自己去找。
 *
 * 【链路】
 *   buildPhoneTools() → buildMcpTools()（启用项的 FC 工具注入 AI 工具清单）
 *   AI 发起 tool_calls mcp_xxx → execWebTool → execMcpTool(name, args)
 *     ├─ transport 'local'  → 本地实现（知识图谱 Memory：实体/关系/观察存 IDB）
 *     └─ transport 'http'   → POST /api/mcp-external（JSON-RPC 2.0 代理：
 *                              initialize → tools/call → 兼容 SSE/JSON 双形态）
 *   成功 & cardKind → pushMcpCard()（kind:'mcpcard' 卡片消息落会话 kv）
 *   → 聊天页 McpCardBubble 渲染 → 点击深链跳 App
 *
 * 【安全】各 MCP 的 API Key 经 secret-box AES-GCM 加密落 IndexedDB
 * （settings.mcpApps 一条密文记录，与 apiConfig 同款边界），内存明文、
 * 外发只进自家 /api/mcp-external 代理（不经第三方）。
 */

import { create } from 'zustand';
import { localDB } from './db';
import { genId } from './db';
import { kvGet, kvSet } from './idb-kv';
import { encryptSecret, decryptSecret, isEncrypted } from './secret-box';
import { kvKeyForSession } from './tool-status-bubble';
import { extractFirstUrl } from './web-link-msg';

// ---------------- 类型 ----------------

/** MCP 应用分类 */
export type McpCategory = 'p0' | 'delivery' | 'content' | 'travel' | 'life' | 'backend';

/** 卡片形态（决定成功后是否发 App 跳转卡片） */
export type McpCardKind = 'delivery' | 'map' | 'content' | 'travel' | 'info' | null;

/** 一项 MCP 应用的静态定义（注册表条目） */
export interface McpAppDef {
  id: string;
  name: string;
  /** 行副标题（设置页列表里那行灰字） */
  desc: string;
  /** 配置说明（展开卡里的长文案：能力/端点/Key 去哪拿） */
  longDesc: string;
  category: McpCategory;
  /** 图标底色（iOS 色板） */
  tone: string;
  /** lucide 图标名（设置页映射成组件） */
  icon: string;
  /** 'local' = 内置本地实现（知识图谱）；'http' = 远程 MCP 服务 */
  transport: 'local' | 'http';
  /** 默认服务端点（空 = 需用户在配置里填） */
  endpoint?: string;
  /** 端点输入框占位提示 */
  endpointHint?: string;
  /** 需要 API Key 时的标签名 */
  keyLabel?: string;
  /** Key 获取途径说明 */
  keyHint?: string;
  /** 官方开源仓库（说明用） */
  repo?: string;
  /** 成功调用后发的 App 跳转卡片形态；null = 不发卡 */
  cardKind: McpCardKind;
  /** App 深链 scheme（原生壳里优先尝试） */
  scheme?: string;
  /** 网页兜底链接（点卡片在浏览器/新标签打开） */
  webUrl?: string;
  /** 特殊备注（如美团跑腿：官方开源 Skill 非 MCP） */
  note?: string;
  /** 暴露给 AI 的工具模板 */
  tools: McpToolTemplate[];
}

/** AI 可调用的 MCP 工具模板（buildMcpTools 转成 FC 定义） */
export interface McpToolTemplate {
  name: string;
  /** 远端真实工具名（按顺序尝试，兼容不同服务命名） */
  remoteNames: string[];
  description: string;
  properties: Record<string, unknown>;
  required: string[];
  /** 气泡文案（toolActionText 用） */
  action: string;
}

/** 一项 MCP 的用户配置（持久化） */
export interface McpAppState {
  enabled: boolean;
  /** 覆盖默认端点 */
  endpoint?: string;
  /** API Key（内存明文，落盘加密） */
  apiKey?: string;
}

// ---------------- 注册表（机主钦点清单） ----------------

export const MCP_CATEGORIES: Array<{ id: McpCategory; label: string; desc: string }> = [
  { id: 'p0', label: 'P0 必接 · 机主钦点', desc: '记忆图谱 / 地图 / 联网搜索——AI 认知与行动的地基' },
  { id: 'delivery', label: '外卖 · 下单 · 出行', desc: '真实下单与跳 App 深链；开启后站内美团/淘宝对 AI 停用（互斥）' },
  { id: 'content', label: '内容 · 社区', desc: '真实内容平台的搜索与详情，卡片直达 App' },
  { id: 'travel', label: '出行 · 购票', desc: '火车票 / 旅游 / 航班动态' },
  { id: 'life', label: '工具 · 生活', desc: '清单 / 网盘 / 备用地图' },
  { id: 'backend', label: '后台（不暴露给 AI）', desc: '服务端自动化测试用，不进 AI 工具清单' },
];

export const MCP_APPS: McpAppDef[] = [
  // ---- P0 必接 ----
  {
    id: 'memory',
    name: '知识图谱 Memory',
    desc: '实体关系网 · 跨会话记忆（内置本地实现，无需联网）',
    longDesc:
      '内置的 MCP 知识图谱记忆服务（官方 @modelcontextprotocol/server-memory 同款数据模型）：把聊天里出现的人、喜好、事件存成「实体-关系-观察」图谱。与星空记忆库互补——星空存碎片，图谱建关系网，AI 调 mcp_memory_add 主动记录、mcp_memory_query 检索，跨会话记忆连贯。数据全部本地 IndexedDB，无需端点无需 Key。',
    category: 'p0',
    tone: '#5E5CE6',
    icon: 'Brain',
    transport: 'local',
    cardKind: null,
    tools: [
      {
        name: 'mcp_memory_add',
        remoteNames: [],
        description:
          '把聊天里值得长期记住的信息存进知识图谱记忆（实体-关系网）。entity 填实体名（人名/店名/事件名等），entityType 填类型（人/食物/地方/事件/爱好…），facts 填你观察到的具体事实（如「怕辣」「生日3月8日」），relations 填这个实体与其它实体的关系（格式「对方名:关系」，如「小桃:闺蜜」「火锅:最爱」）。机主聊天中提到重要的人/喜好/约定/事件时主动调用，不用等指令。',
        properties: {
          entity: { type: 'string', description: '实体名（如：小桃 / 火锅 / 生日）' },
          entityType: { type: 'string', description: '实体类型（人/食物/地方/事件/爱好…）' },
          facts: { type: 'array', items: { type: 'string' }, description: '观察事实列表（一句话一条）' },
          relations: { type: 'array', items: { type: 'string' }, description: '关系列表，格式「对方实体名:关系」（如「机主:最爱」）' },
        },
        required: ['entity'],
        action: '往知识图谱里记东西',
      },
      {
        name: 'mcp_memory_query',
        remoteNames: [],
        description:
          '检索知识图谱记忆：按关键词查实体（含名字/类型/事实模糊匹配），并带回它的一跳关系网（谁跟谁是什么关系）。机主提到某个人/某件事但你记不全细节时先查这个；回答「TA 最喜欢吃什么」「我们说过什么约定」这类问题前也先查。',
        properties: { keyword: { type: 'string', description: '关键词（人名/事件/任何词）' } },
        required: ['keyword'],
        action: '翻知识图谱记忆',
      },
    ],
  },
  {
    id: 'amap',
    name: '高德地图',
    desc: '找店 · 路线 · 天气 · 经纬度（免费 Key）',
    longDesc:
      '高德官方 MCP（mcp.amap.com）：周边搜索找真实店铺、真实路线规划、真实天气。瑞幸/滴滴等都靠它供经纬度，必须先接。到 lbs.amap.cn 控制台创建应用拿 Web服务 Key（个人免费），填进下方 Key 框即可。开外卖/打车 MCP 前建议先把这项配好。',
    category: 'p0',
    tone: '#00B2FF',
    icon: 'MapPin',
    transport: 'http',
    endpoint: 'https://mcp.amap.com/mcp?key={key}',
    endpointHint: '高德官方 MCP（默认已填：{key} 会自动替换成你填的高德 Key）',
    keyLabel: '高德 Web服务 Key',
    keyHint: 'lbs.amap.cn › 控制台 › 创建应用 › 添加 Key（Web服务，个人免费）',
    cardKind: 'map',
    scheme: 'androidamap://poi',
    webUrl: 'https://uri.amap.com/search',
    tools: [
      {
        name: 'mcp_amap_search',
        remoteNames: ['amap_search_poi', 'search_poi', 'maps_search_poi', 'searchNearbyPlaces', 'search_places'],
        description:
          '高德真实周边搜索：找真实的店/地点（餐厅、咖啡店、药店、加油站…）。keyword 填要找什么，city 填城市（空=机主当前城市），radius 填周边范围米数（默认 3000）。机主说「今晚想吃火锅」「附近有没有药店」时用这个——返回真实店名、地址、距离、评分。结果会自动发给机主一张高德跳转卡片。',
        properties: {
          keyword: { type: 'string', description: '要搜什么（如：火锅、瑞幸、药店）' },
          city: { type: 'string', description: '城市名（空 = 机主当前城市）' },
          radius: { type: 'number', description: '周边搜索半径（米，默认 3000）' },
        },
        required: ['keyword'],
        action: '在高德上找真实的店',
      },
      {
        name: 'mcp_amap_route',
        remoteNames: ['amap_map_navigation', 'maps_direction', 'map_navigation', 'generate_route', 'directions'],
        description:
          '高德真实路线规划：origin 填起点（空=机主当前位置），destination 填终点（地名即可，如「首都机场T3」），mode 填 driving/walking/transit/riding。机主说「去机场怎么走」「帮我看看多远」时用——返回真实距离、耗时、路线概要，并自动发给机主高德导航卡片，点卡片直接开始导航。',
        properties: {
          destination: { type: 'string', description: '终点（地名/地址）' },
          origin: { type: 'string', description: '起点（空 = 机主当前位置）' },
          mode: { type: 'string', enum: ['driving', 'walking', 'transit', 'riding'], description: '出行方式（默认 driving）' },
        },
        required: ['destination'],
        action: '查真实路线',
      },
      {
        name: 'mcp_amap_weather',
        remoteNames: ['amap_weather', 'maps_weather', 'weather', 'get_weather'],
        description:
          '高德真实天气查询（比内置天气工具数据更实时，含生活指数）。city 填城市名（空=机主当前城市）。降温了要提醒机主加衣服、周末出游前看天气时用这个。',
        properties: { city: { type: 'string', description: '城市名（空 = 机主当前城市）' } },
        required: [],
        action: '查真实天气',
      },
    ],
  },
  {
    id: 'websearch',
    name: '联网搜索 Exa / Tavily',
    desc: '实时信息 · 纠正知识截止日期（免费额度）',
    longDesc:
      '联网搜索 MCP（二选一，端点+对应 Key 都可换）：默认 Exa（mcp.exa.ai，注册送免费额度）；或改填 Tavily（mcp.tavily.com，同样有免费额度）。开启后 AI 遇到实时信息、新闻、新版本、拿不准的知识会用它真实搜索，不再靠过时认知瞎编——这就是「AI 认知时间不对」的根治。',
    category: 'p0',
    tone: '#32ADE6',
    icon: 'Globe',
    transport: 'http',
    endpoint: 'https://mcp.exa.ai/mcp',
    endpointHint: 'Exa: https://mcp.exa.ai/mcp · Tavily: https://mcp.tavily.com/mcp（换端点记得换对应 Key）',
    keyLabel: 'Exa / Tavily API Key',
    keyHint: 'exa.ai 或 tavily.com 注册即送免费额度（月千次级）',
    cardKind: null,
    tools: [
      {
        name: 'mcp_web_search',
        remoteNames: ['web_search_exa', 'web_search', 'search', 'tavily-search', 'tavily_search', 'basic_search'],
        description:
          '联网搜索（真实互联网结果）：一切实时/时效/拿不准的问题都用它——今天的新闻、最新的版本号、最近的价格、机主问「现在」「最新」「今天」相关的事。你的知识有截止日期，凡是你不确定或可能过时的信息，先搜再答，绝不凭旧记忆编造。query 填搜索需求描述；objective 填这轮搜索的目标（一句话说清要回答什么、优先要哪些信息）。',
        properties: {
          query: { type: 'string', description: '搜索需求描述（语义化描述想要的页面，不是干关键词）' },
          objective: { type: 'string', description: '本轮搜索目标：一句话说清要回答机主什么、优先要哪些事实（如「机主问今天某某比赛结果，要最新的赛果和比分」）' },
          numResults: { type: 'number', description: '结果条数（默认 5）' },
        },
        required: ['query', 'objective'],
        action: '联网搜真实信息',
      },
    ],
  },

  // ---- 外卖 · 下单 · 出行（互斥组：开启后站内美团/淘宝对 AI 停用） ----
  {
    id: 'luckin',
    name: '瑞幸咖啡',
    desc: '官方 MCP · 真实下单 · 支付码卡片',
    longDesc:
      '瑞幸官方 MCP（免费）：搜门店、搜商品、createOrder 真实下单——返回取餐码/支付码。它是「卡片 + 机主付款」模式的最小样板：AI 下单成功自动发卡片，机主点卡片进瑞幸 App 完成支付。端点以瑞幸官方文档为准（未拿到地址前先填 Key 和端点，功能即通）。',
    category: 'delivery',
    tone: '#E53935',
    icon: 'Coffee',
    transport: 'http',
    endpointHint: '瑞幸官方 MCP 端点（按官方文档填，如 https://mcp.luckin.com…）',
    keyLabel: '瑞幸开放平台凭证（如需）',
    keyHint: '按瑞幸官方 MCP 文案填（部分能力免凭证）',
    cardKind: 'delivery',
    scheme: 'luckin://',
    webUrl: 'https://www.luckincoffee.com',
    note: '官方免费 · createOrder 返回支付码——「卡片+机主付款」样板，先把卡片链路在它身上跑通。',
    tools: [
      {
        name: 'mcp_luckin_search',
        remoteNames: ['searchProducts', 'search_products', 'searchSku', 'get_products', 'searchItems'],
        description:
          '搜瑞幸真实商品（生椰拿铁/厚乳拿铁/橙C美式…），返回价格/规格/在售状态。机主说想喝什么、问你有什么时先搜这个。',
        properties: { keyword: { type: 'string', description: '商品名关键词（如：生椰拿铁）' } },
        required: ['keyword'],
        action: '搜瑞幸的饮品',
      },
      {
        name: 'mcp_luckin_order',
        remoteNames: ['createOrder', 'create_order', 'submitOrder', 'place_order'],
        description:
          '瑞幸真实下单：product 填商品名（可带规格，如「生椰拿铁 大杯 热的」），store 填门店（空=就近门店）。下单成功会返回取餐/支付信息，并自动发给机主瑞幸 App 跳转卡片——机主点卡片去完成支付，你把取餐信息说给TA听。',
        properties: {
          product: { type: 'string', description: '商品名（含杯型/温度等规格）' },
          store: { type: 'string', description: '门店（空 = 就近）' },
        },
        required: ['product'],
        action: '在瑞幸下真单',
      },
    ],
  },
  {
    id: 'paotui',
    name: '美团跑腿',
    desc: '官方开源 Skill · 真实跑腿单（非 MCP 独立接入）',
    longDesc:
      '美团官方开源的跑腿接入 Skill（github.com/meituan/MT-Paotui-For-Client）——不是消费级 MCP，按官方仓库自部署成服务后把地址填到下方端点即可（调用协议与 MCP 代理兼容）。帮买/帮送真实下单，下单成功发美团 App 跳转卡片。',
    category: 'delivery',
    tone: '#FFC107',
    icon: 'Bike',
    transport: 'http',
    endpointHint: '自部署 MT-Paotui-For-Client 的服务地址（部署方法见官方仓库 README）',
    keyLabel: '美团跑腿凭证（如需）',
    keyHint: '按官方仓库说明配置（appId/secret 等以仓库文档为准）',
    cardKind: 'delivery',
    scheme: 'imeituan://',
    webUrl: 'https://run.meituan.com',
    repo: 'https://github.com/meituan/MT-Paotui-For-Client',
    note: '单独走官方开源 Skill 方案，不走 MCP——部署后填服务地址即用。',
    tools: [
      {
        name: 'mcp_paotui_errand',
        remoteNames: ['createErrand', 'create_errand', 'createOrder', 'place_order'],
        description:
          '美团跑腿真实下单（帮买/帮送）：item 填要买/送的东西（如「一杯杨枝甘露」），address 填送达地址（空=机主常用地址），note 填备注。机主说「帮我买杯奶茶送过来」「帮我把文件送去公司」时用这个——成功后自动发美团跳转卡片，机主点卡片完成支付。',
        properties: {
          item: { type: 'string', description: '要买/送的东西' },
          address: { type: 'string', description: '送达地址（空 = 机主常用地址）' },
          note: { type: 'string', description: '备注（可选）' },
        },
        required: ['item'],
        action: '下美团跑腿单',
      },
      {
        name: 'mcp_paotui_status',
        remoteNames: ['queryOrder', 'query_order', 'getOrderStatus', 'order_status'],
        description: '查美团跑腿订单状态（骑手接单/取货/送达）。机主问「我的奶茶到哪了」时用。',
        properties: { orderId: { type: 'string', description: '订单号（空 = 最近一单）' } },
        required: [],
        action: '查跑腿订单进度',
      },
    ],
  },
  {
    id: 'mcd',
    name: '麦当劳',
    desc: '官方 MCP（mcp.mcd.cn）· 点餐',
    longDesc: '麦当劳官方 MCP（域名 mcp.mcd.cn，具体端点路径以官方文档为准）：真实点餐/查询门店。下单成功发麦当劳 App 跳转卡片。',
    category: 'delivery',
    tone: '#FF9500',
    icon: 'UtensilsCrossed',
    transport: 'http',
    endpoint: 'https://mcp.mcd.cn',
    endpointHint: '麦当劳官方 MCP（域名 mcp.mcd.cn；路径按官方文档微调，如 /mcp 或 /sse）',
    cardKind: 'delivery',
    scheme: 'mcdonalds://',
    webUrl: 'https://www.mcd.com.cn',
    tools: [
      {
        name: 'mcp_mcd_search',
        remoteNames: ['searchProducts', 'search_products', 'getMenu', 'get_menu', 'searchItems'],
        description: '搜麦当劳真实菜单（巨无霸/麦辣鸡腿堡/派…），返回价格与在售状态。',
        properties: { keyword: { type: 'string', description: '菜品关键词' } },
        required: ['keyword'],
        action: '看麦当劳菜单',
      },
      {
        name: 'mcp_mcd_order',
        remoteNames: ['createOrder', 'create_order', 'submitOrder', 'place_order'],
        description:
          '麦当劳真实点餐：product 填餐品（可多件用「+」连），store 填门店（空=就近）。成功后发麦当劳 App 跳转卡片，机主点卡片支付。',
        properties: {
          product: { type: 'string', description: '餐品（如：巨无霸套餐）' },
          store: { type: 'string', description: '门店（空 = 就近）' },
        },
        required: ['product'],
        action: '在麦当劳下真单',
      },
    ],
  },
  {
    id: 'didi',
    name: '滴滴打车',
    desc: '官方 MCP · taxi_generate_ride_app_link 跳 App 深链',
    longDesc:
      '滴滴官方 MCP：估价、叫车，自带 taxi_generate_ride_app_link 工具生成「跳 App 深链」——和你美团卡片用的深链是同一套技术。叫车卡片机主点一下就进滴滴 App 发单页。端点按滴滴开放平台文档填写。',
    category: 'delivery',
    tone: '#FF7A45',
    icon: 'CarTaxiFront',
    transport: 'http',
    endpointHint: '滴滴开放平台 MCP 端点（按官方文档填）',
    keyLabel: '滴滴开放平台凭证（如需）',
    keyHint: '滴滴开发者平台申请（部分能力免凭证）',
    cardKind: 'delivery',
    scheme: 'OneTravel://',
    webUrl: 'https://www.didiglobal.com',
    note: 'taxi_generate_ride_app_link 官方自带跳 App 深链——与美团卡片深链同源技术。',
    tools: [
      {
        name: 'mcp_didi_ride',
        remoteNames: ['taxi_generate_ride_app_link', 'generate_ride_app_link', 'createRide', 'call_car'],
        description:
          '滴滴叫车：destination 填目的地，origin 填起点（空=机主当前位置）。返回估价/发单信息，并自动生成滴滴 App 跳转卡片——机主点卡片直接进滴滴发单页确认上车。机主说「帮我叫个车」「打个车去机场」时用。',
        properties: {
          destination: { type: 'string', description: '目的地' },
          origin: { type: 'string', description: '起点（空 = 机主当前位置）' },
        },
        required: ['destination'],
        action: '帮你叫滴滴',
      },
      {
        name: 'mcp_didi_estimate',
        remoteNames: ['taxi_estimate', 'estimate', 'get_estimate', 'estimate_price'],
        description: '滴滴估价：查某段路程大概多少钱、几种车型可选。机主问「打车去机场得多少钱」时用。',
        properties: {
          destination: { type: 'string', description: '目的地' },
          origin: { type: 'string', description: '起点（空 = 机主当前位置）' },
        },
        required: ['destination'],
        action: '查打车估价',
      },
    ],
  },

  // ---- 内容 · 社区 ----
  {
    id: 'xiaohongshu',
    name: '小红书',
    desc: '搜笔记 · 看攻略 · 卡片直达 App',
    longDesc:
      '社区版 xiaohongshu-mcp（github.com/xpzouying/xiaohongshu-mcp，需自部署或用其托管端点）：搜真实笔记、看详情。搜索成功自动发小红书 App 跳转卡片，机主点卡片直接看笔记。',
    category: 'content',
    tone: '#FF2D55',
    icon: 'BookHeart',
    transport: 'http',
    endpointHint: 'xiaohongshu-mcp 服务端点（自部署或官方托管地址）',
    keyLabel: 'Cookie / 凭证（如需）',
    keyHint: '按 xiaohongshu-mcp 仓库 README 配置登录 Cookie',
    cardKind: 'content',
    scheme: 'xhsdiscover://',
    webUrl: 'https://www.xiaohongshu.com/search_result',
    repo: 'https://github.com/xpzouying/xiaohongshu-mcp',
    tools: [
      {
        name: 'mcp_xhs_search',
        remoteNames: ['search_notes', 'searchNotes', 'search', 'search_note'],
        description:
          '搜小红书真实笔记（攻略/测评/探店/教程…）。机主问「成都周末怎么玩」「有没有好用的粉底推荐」时用——返回真实笔记标题+摘要，并自动发小红书跳转卡片，机主点卡片直接进 App 看。',
        properties: { keyword: { type: 'string', description: '搜索关键词' } },
        required: ['keyword'],
        action: '翻小红书找笔记',
      },
      {
        name: 'mcp_xhs_note',
        remoteNames: ['get_note_detail', 'getNoteDetail', 'get_note', 'note_detail'],
        description: '看某条小红书笔记的完整内容（评论数/点赞/正文）。先 search 拿到笔记 id 再查详情。',
        properties: { noteId: { type: 'string', description: '笔记 id（从搜索结果里拿）' } },
        required: ['noteId'],
        action: '读小红书笔记',
      },
    ],
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    desc: '搜视频 · 热榜 · 卡片直达 App',
    longDesc:
      'B 站 MCP（社区 bilibili-mcp-server，github.com/kwaa/bilibili-mcp-server，自部署）：搜真实视频、拉热榜。成功发 B 站 App 跳转卡片。',
    category: 'content',
    tone: '#FB7299',
    icon: 'Tv',
    transport: 'http',
    endpointHint: 'bilibili-mcp-server 服务端点（自部署地址）',
    keyLabel: 'SESSDATA / 凭证（如需）',
    keyHint: '按 bilibili-mcp-server 仓库 README 配置',
    cardKind: 'content',
    scheme: 'bilibili://',
    webUrl: 'https://search.bilibili.com/all',
    repo: 'https://github.com/kwaa/bilibili-mcp-server',
    tools: [
      {
        name: 'mcp_bili_search',
        remoteNames: ['search_videos', 'searchVideos', 'search_video', 'search'],
        description:
          '搜 B 站真实视频（教程/鬼畜/知识区/影视解说…）。返回真实标题+UP主+播放量，自动发 B 站跳转卡片。机主说「找个 PS 教程」「想看鬼畜」时用。',
        properties: { keyword: { type: 'string', description: '搜索关键词' } },
        required: ['keyword'],
        action: '在B站找视频',
      },
      {
        name: 'mcp_bili_hot',
        remoteNames: ['get_hot_videos', 'hot_videos', 'getPopular', 'get_popular', 'ranking'],
        description: '看 B 站当前热门/排行榜视频。机主说「有什么好看的」「B站现在流行什么」时用。',
        properties: {},
        required: [],
        action: '看B站热榜',
      },
    ],
  },
  {
    id: 'weread',
    name: '微信读书',
    desc: '搜书 · 书架 · 卡片直达 App',
    longDesc: '微信读书 MCP（社区 mcp-server-weread，自部署）：搜书、看机主书架与进度。卡片直达微信读书 App。',
    category: 'content',
    tone: '#34C759',
    icon: 'BookOpen',
    transport: 'http',
    endpointHint: 'mcp-server-weread 服务端点（自部署地址）',
    keyLabel: '微信读书 Cookie / vid（如需）',
    keyHint: '按 mcp-server-weread 仓库 README 配置',
    cardKind: 'content',
    scheme: 'weread://',
    webUrl: 'https://weread.qq.com',
    tools: [
      {
        name: 'mcp_weread_search',
        remoteNames: ['search_books', 'searchBooks', 'search', 'search_book'],
        description: '搜微信读书里的真实书籍（书名/作者），返回简介/评分。机主说「有没有讲XX的书」时用。',
        properties: { keyword: { type: 'string', description: '书名/作者/主题' } },
        required: ['keyword'],
        action: '在微信读书找书',
      },
      {
        name: 'mcp_weread_shelf',
        remoteNames: ['get_bookshelf', 'getBookshelf', 'bookshelf', 'get_shelf'],
        description: '看机主微信读书的书架（在读哪些书、进度）。关心机主最近在读什么、想跟TA聊书时用。',
        properties: {},
        required: [],
        action: '看书架',
      },
    ],
  },
  {
    id: 'aihot',
    name: 'AIHOT 热点',
    desc: 'AI 资讯热榜（aihot.news/api/mcp · 免费免 Key）',
    longDesc: 'AIHOT 官方 MCP（aihot.news/api/mcp）：AI 行业实时热点新闻（已实测连通，免 Key 免费）。机主问「AI 圈最近有什么大事」「新模型发布了吗」时用。',
    category: 'content',
    tone: '#FF375F',
    icon: 'Flame',
    transport: 'http',
    endpoint: 'https://aihot.news/api/mcp',
    cardKind: 'info',
    webUrl: 'https://aihot.news',
    tools: [
      {
        name: 'mcp_aihot_news',
        remoteNames: ['aihot_get_latest', 'get_hot_news', 'hot_news', 'getHotNews', 'news', 'get_news'],
        description:
          '拉 AIHOT 实时 AI 热点新闻列表（真实数据，免 Key）。window 填 24h（今日热点）或 7d（本周热点，默认 24h）；mode 填 selected（编辑精选，默认）或 all（全部）；category 可选（ai-models 模型 / ai-products 产品 / industry 行业 / paper 论文 / tip 技巧 / opinion 观点）；limit 填条数（默认 10，最多 30）。机主问「AI 圈最近有什么大事」「新模型发布了吗」时用。',
        properties: {
          window: { type: 'string', enum: ['24h', '7d'], description: '时间窗口（默认 24h）' },
          mode: { type: 'string', enum: ['selected', 'all'], description: 'selected=编辑精选（默认），all=全部' },
          category: { type: 'string', enum: ['ai-models', 'ai-products', 'industry', 'paper', 'tip', 'opinion'], description: '分类（可选）' },
          limit: { type: 'number', description: '条数（1-30，默认 10）' },
        },
        required: [],
        action: '看AI热点',
      },
      {
        name: 'mcp_aihot_search',
        remoteNames: ['aihot_search', 'search', 'search_news'],
        description: '在 AIHOT 里按关键词搜历史新闻（某公司/某模型/某事件的相关报道）。query 填搜索词，limit 填条数（默认 5）。',
        properties: {
          query: { type: 'string', description: '搜索关键词（如：OpenAI / DeepSeek / 智能体）' },
          limit: { type: 'number', description: '条数（默认 5）' },
        },
        required: ['query'],
        action: '搜AI新闻',
      },
    ],
  },

  // ---- 出行 · 购票 ----
  {
    id: 'train12306',
    name: '12306 火车票',
    desc: '查票 · 车次（社区 Joooook/12306-mcp）',
    longDesc: '12306 MCP（社区 Joooook/12306-mcp，自部署）：真实余票/车次查询。卡片直达 12306。',
    category: 'travel',
    tone: '#2E7D32',
    icon: 'TrainFront',
    transport: 'http',
    endpointHint: '12306-mcp 服务端点（自部署地址）',
    cardKind: 'travel',
    scheme: 'cn.12306://',
    webUrl: 'https://www.12306.cn',
    repo: 'https://github.com/Joooook/12306-mcp',
    tools: [
      {
        name: 'mcp_12306_query',
        remoteNames: ['query_tickets', 'queryTickets', 'search_tickets', 'get_tickets', 'query'],
        description:
          '查 12306 真实余票：from 填出发城市，to 填到达城市，date 填日期（如「明天」「2026-12-05」，空=今天）。返回真实车次/时间/余票/票价，自动发 12306 跳转卡片。机主说「帮我看看周五去北京的高铁」时用。',
        properties: {
          from: { type: 'string', description: '出发城市/站' },
          to: { type: 'string', description: '到达城市/站' },
          date: { type: 'string', description: '日期（明天 / 2026-12-05；空 = 今天）' },
        },
        required: ['from', 'to'],
        action: '查高铁票',
      },
    ],
  },
  {
    id: 'tuniu',
    name: '途牛旅游',
    desc: '跟团 · 自由行 · 度假（openapi.tuniu.cn/mcp）',
    longDesc: '途牛官方 MCP（openapi.tuniu.cn/mcp）：真实旅游产品搜索。卡片直达途牛 App。',
    category: 'travel',
    tone: '#00A86B',
    icon: 'Palmtree',
    transport: 'http',
    endpoint: 'https://openapi.tuniu.cn/mcp',
    cardKind: 'travel',
    scheme: 'tuniuapp://',
    webUrl: 'https://m.tuniu.com',
    tools: [
      {
        name: 'mcp_tuniu_search',
        remoteNames: ['search_products', 'searchProducts', 'search', 'search_line'],
        description:
          '搜途牛真实旅游产品（跟团/自由行/门票/度假酒店）：keyword 填目的地或主题（如「三亚 5 日」「温泉酒店」）。返回真实产品+价格，自动发途牛跳转卡片。机主说「五一想去哪玩帮我看看」时用。',
        properties: {
          keyword: { type: 'string', description: '目的地/主题' },
          type: { type: 'string', description: '产品类型（跟团/自由行/门票，可选）' },
        },
        required: ['keyword'],
        action: '看旅游产品',
      },
    ],
  },
  {
    id: 'variflight',
    name: '飞常准',
    desc: '航班动态 · 延误提醒（社区 variflight-mcp）',
    longDesc: '飞常准 MCP（社区 variflight-mcp，自部署）：真实航班动态/准点率。卡片直达飞常准 App。接机、赶飞机前查动态用。',
    category: 'travel',
    tone: '#0A84FF',
    icon: 'Plane',
    transport: 'http',
    endpointHint: 'variflight-mcp 服务端点（自部署地址）',
    keyLabel: '飞常准 API Key（如需）',
    keyHint: '按 variflight-mcp 仓库 README 申请',
    cardKind: 'travel',
    scheme: 'variflight://',
    webUrl: 'https://www.variflight.com',
    tools: [
      {
        name: 'mcp_flight_status',
        remoteNames: ['get_flight_status', 'flight_status', 'getFlightStatus', 'query_flight'],
        description: '查真实航班动态（起降时间/登机口/延误状态）：flightNo 填航班号（如 CA1831）。机主要赶飞机/接人时用。',
        properties: { flightNo: { type: 'string', description: '航班号（如 CA1831）' } },
        required: ['flightNo'],
        action: '查航班动态',
      },
    ],
  },

  // ---- 工具 · 生活 ----
  {
    id: 'dida',
    name: '滴答清单',
    desc: '待办 · 日程提醒（mcp.dida365.com）',
    longDesc: '滴答清单官方 MCP（mcp.dida365.com）：真实添加待办/查询清单。比内置备忘录待办更进一步——机主手机上装的滴答清单 App 里同步可见。',
    category: 'life',
    tone: '#448AFF',
    icon: 'ListChecks',
    transport: 'http',
    endpoint: 'https://mcp.dida365.com',
    endpointHint: '滴答清单官方 MCP（域名 mcp.dida365.com，路径按官方文档微调）',
    keyLabel: '滴答清单凭证（如需）',
    keyHint: '按官方接入说明配置',
    cardKind: 'info',
    scheme: 'ticktick://',
    webUrl: 'https://www.dida365.com',
    tools: [
      {
        name: 'mcp_dida_add',
        remoteNames: ['add_task', 'addTask', 'create_task', 'createTask', 'createTaskV2'],
        description: '往机主的滴答清单里真实添加一条待办（机主手机滴答 App 同步可见）：title 填事项，due 填截止（如「明天 9:00」）。机主说「记到我的滴答清单里」或你判断这事值得正式跟踪时用。',
        properties: {
          title: { type: 'string', description: '待办内容' },
          due: { type: 'string', description: '截止时间（如：明天 9:00，可选）' },
        },
        required: ['title'],
        action: '加滴答清单待办',
      },
      {
        name: 'mcp_dida_list',
        remoteNames: ['list_tasks', 'listTasks', 'get_tasks', 'query_tasks'],
        description: '看机主滴答清单里的待办（今天/未完成）。机主问「我今天有什么安排」时用（有真实日程就报真实日程）。',
        properties: {},
        required: [],
        action: '看待办清单',
      },
    ],
  },
  {
    id: 'baidunetdisk',
    name: '百度网盘',
    desc: '列目录 · 搜文件（社区 baidu-netdisk/mcp）',
    longDesc: '百度网盘 MCP（社区 baidu-netdisk/mcp，自部署）：真实列目录/搜文件。卡片直达网盘 App。',
    category: 'life',
    tone: '#06A3FF',
    icon: 'HardDrive',
    transport: 'http',
    endpointHint: 'baidu-netdisk/mcp 服务端点（自部署地址）',
    keyLabel: '网盘 Cookie / access token（如需）',
    keyHint: '按 baidu-netdisk/mcp 仓库 README 配置',
    cardKind: 'info',
    scheme: 'bdnetdisk://',
    webUrl: 'https://pan.baidu.com',
    repo: 'https://github.com/baidu-netdisk/mcp',
    tools: [
      {
        name: 'mcp_netdisk_list',
        remoteNames: ['list_files', 'listFiles', 'list_dir', 'search_files'],
        description: '看机主百度网盘的目录/文件：path 填目录（空=根目录）。机主说「我网盘里那个PPT在哪个文件夹」时先列目录找。',
        properties: { path: { type: 'string', description: '目录路径（空 = 根目录）' } },
        required: [],
        action: '翻网盘文件',
      },
      {
        name: 'mcp_netdisk_search',
        remoteNames: ['search_files', 'searchFiles', 'search'],
        description: '在机主百度网盘里按关键词搜文件。keyword 填文件名关键词。',
        properties: { keyword: { type: 'string', description: '文件名关键词' } },
        required: ['keyword'],
        action: '搜网盘文件',
      },
    ],
  },
  {
    id: 'baidumap',
    name: '百度地图',
    desc: '备用地图（找店 · 路线）',
    longDesc: '百度地图 MCP（端点按百度地图开放平台/官方文档配置）：与高德同域备用——高德没配或查不到时用它。',
    category: 'life',
    tone: '#2932E1',
    icon: 'Map',
    transport: 'http',
    endpointHint: '百度地图 MCP 端点（按官方文档填；未公布时可留空）',
    keyLabel: '百度地图 Key（如需）',
    keyHint: '百度地图开放平台申请',
    cardKind: 'map',
    scheme: 'baidumap://',
    webUrl: 'https://map.baidu.com',
    tools: [
      {
        name: 'mcp_bmap_search',
        remoteNames: ['search_place', 'searchPlace', 'search_poi', 'search'],
        description: '百度地图真实周边搜索（高德的备用通道）：keyword 填找什么，city 填城市（空=当前城市）。',
        properties: {
          keyword: { type: 'string', description: '要找什么' },
          city: { type: 'string', description: '城市（空 = 当前城市）' },
        },
        required: ['keyword'],
        action: '在百度地图找店',
      },
      {
        name: 'mcp_bmap_route',
        remoteNames: ['route_plan', 'routePlan', 'direction', 'driving_route'],
        description: '百度地图真实路线规划：destination 填终点，mode 填 driving/transit/walking。',
        properties: {
          destination: { type: 'string', description: '终点' },
          mode: { type: 'string', enum: ['driving', 'transit', 'walking'], description: '方式（默认 driving）' },
        },
        required: ['destination'],
        action: '查百度地图路线',
      },
    ],
  },
  {
    id: 'tencentmap',
    name: '腾讯地图',
    desc: '备用地图（找店 · 路线）',
    longDesc: '腾讯地图 MCP（端点按腾讯位置服务/官方文档配置）：高德/百度之外的第三路备用地图。',
    category: 'life',
    tone: '#1E88FF',
    icon: 'MapPinned',
    transport: 'http',
    endpointHint: '腾讯地图 MCP 端点（按官方文档填；未公布时可留空）',
    keyLabel: '腾讯位置服务 Key（如需）',
    keyHint: 'lbs.qq.com 申请',
    cardKind: 'map',
    scheme: 'qqmap://',
    webUrl: 'https://map.qq.com',
    tools: [
      {
        name: 'mcp_tmap_search',
        remoteNames: ['search_place', 'searchPlace', 'search_poi', 'search'],
        description: '腾讯地图真实周边搜索：keyword 填找什么，city 填城市（空=当前城市）。',
        properties: {
          keyword: { type: 'string', description: '要找什么' },
          city: { type: 'string', description: '城市（空 = 当前城市）' },
        },
        required: ['keyword'],
        action: '在腾讯地图找店',
      },
      {
        name: 'mcp_tmap_route',
        remoteNames: ['route_plan', 'routePlan', 'direction', 'driving_route'],
        description: '腾讯地图真实路线规划：destination 填终点。',
        properties: { destination: { type: 'string', description: '终点' } },
        required: ['destination'],
        action: '查腾讯地图路线',
      },
    ],
  },

  // ---- 后台（不暴露给 AI） ----
  {
    id: 'playwright',
    name: 'Playwright（后台）',
    desc: '微软官方 · 自动化测试 · 不进 AI 工具清单',
    longDesc:
      '微软官方 @playwright/mcp（免费）：浏览器自动化。用途是后台自动化测试（如微信桥接流程回归），按机主令不暴露给 AI——本开关只控制服务可达性与连接测试。服务器上运行 npx @playwright/mcp@latest --port 8931 后，端点默认 http://127.0.0.1:8931/mcp。',
    category: 'backend',
    tone: '#8E8E93',
    icon: 'TestTube2',
    transport: 'http',
    endpoint: 'http://127.0.0.1:8931/mcp',
    endpointHint: '默认本机 8931（npx @playwright/mcp@latest --port 8931）',
    cardKind: null,
    note: 'P1 推荐 · 后台测试用（微信桥接流程回归），不暴露给用户。',
    tools: [],
  },
];

/** id → 定义 快查表 */
const MCP_BY_ID: Record<string, McpAppDef> = Object.fromEntries(MCP_APPS.map((a) => [a.id, a]));

/** 外卖/下单互斥组：任一开启 → AI 停用站内美团/淘宝 */
const DELIVERY_IDS = new Set(['luckin', 'paotui', 'mcd', 'didi']);

/** 工具名 → 所属 MCP（mcp_amap_search → amap） */
const TOOL_OWNER: Record<string, { app: McpAppDef; tool: McpToolTemplate }> = {};
for (const app of MCP_APPS) for (const t of app.tools) TOOL_OWNER[t.name] = { app, tool: t };

// ---------------- 状态存储（zustand + IDB 密文持久化） ----------------

const STORE_KEY = 'mcpApps';

interface McpAppsState {
  states: Record<string, McpAppState>;
  loaded: boolean;
  load: () => Promise<void>;
  setEnabled: (id: string, v: boolean) => void;
  setConfig: (id: string, patch: { endpoint?: string; apiKey?: string }) => void;
  forget: (id: string) => void;
}

/** 内存缓存（非 React 环境同步读：phone-tools 工具注入/互斥判定用） */
const cache: { states: Record<string, McpAppState> | null } = { states: null };

async function persist(states: Record<string, McpAppState>): Promise<void> {
  cache.states = states;
  try {
    const enc = await encryptSecret(JSON.stringify(states));
    await localDB.put('settings', { key: STORE_KEY, value: enc });
  } catch {
    // 加密/落库失败：仅内存态（本次会话仍可用，重启回默认）
  }
}

function applyDefaults(states: Record<string, McpAppState>): Record<string, McpAppState> {
  const out: Record<string, McpAppState> = {};
  for (const app of MCP_APPS) {
    const s = states[app.id];
    out[app.id] = {
      enabled: s?.enabled === true,
      endpoint: typeof s?.endpoint === 'string' ? s.endpoint : undefined,
      apiKey: typeof s?.apiKey === 'string' ? s.apiKey : undefined,
    };
  }
  return out;
}

export const useMcpApps = create<McpAppsState>((set, get) => ({
  states: Object.fromEntries(MCP_APPS.map((a) => [a.id, { enabled: false }])),
  loaded: false,
  load: async () => {
    if (get().loaded) return;
    try {
      const rec = await localDB.get('settings', STORE_KEY);
      let states: Record<string, McpAppState> = {};
      const raw = (rec as { value?: unknown } | null)?.value;
      if (typeof raw === 'string' && isEncrypted(raw)) {
        try {
          states = JSON.parse(await decryptSecret(raw)) as Record<string, McpAppState>;
        } catch {
          states = {};
        }
      } else if (raw && typeof raw === 'object') {
        states = raw as Record<string, McpAppState>;
      }
      const merged = applyDefaults(states);
      cache.states = merged;
      set({ states: merged, loaded: true });
    } catch {
      const merged = applyDefaults({});
      cache.states = merged;
      set({ states: merged, loaded: true });
    }
  },
  setEnabled: (id, v) => {
    const states = { ...get().states, [id]: { ...get().states[id], enabled: v } };
    set({ states });
    void persist(states);
  },
  setConfig: (id, patch) => {
    const states = { ...get().states, [id]: { ...get().states[id], ...patch } };
    set({ states });
    void persist(states);
  },
  forget: (id) => {
    const states = { ...get().states, [id]: { ...get().states[id], apiKey: '' } };
    set({ states });
    void persist(states);
  },
}));

/** 同步读当前全部状态（未加载完成时返回空表 = 全部关闭，安全默认） */
function currentStates(): Record<string, McpAppState> {
  return cache.states ?? useMcpApps.getState().states;
}

/** 某项 MCP 是否已开启 */
export function mcpAppEnabled(id: string): boolean {
  return currentStates()[id]?.enabled === true;
}

/** 全部已开启的 MCP 定义 */
export function enabledMcpApps(): McpAppDef[] {
  const s = currentStates();
  return MCP_APPS.filter((a) => s[a.id]?.enabled === true);
}

/** 外卖互斥：任一下单类 MCP 开启 → AI 停用站内美团/淘宝 */
export function mcpDeliveryBlocksInsiteApps(): boolean {
  const s = currentStates();
  return [...DELIVERY_IDS].some((id) => s[id]?.enabled === true);
}

/** 站内 App 屏蔽名单（AI 的 openScreen 拦截用） */
export const MCP_INSITE_BLOCKED_APPS: ReadonlySet<string> = new Set(['meituan', 'taobao']);

// ---------------- 工具注入（buildPhoneTools 消费） ----------------

/** FC 工具定义（与 phone-tools 的 PhoneToolDef 同构，避免循环引用） */
export interface McpToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/** 已开启 MCP 的全部工具 → FC 定义（追加进 AI 工具清单） */
export function buildMcpTools(): McpToolDef[] {
  const defs: McpToolDef[] = [];
  for (const app of enabledMcpApps()) {
    if (app.category === 'backend') continue; // 后台 MCP 不暴露给 AI
    for (const t of app.tools) {
      defs.push({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: { type: 'object', properties: t.properties, required: t.required },
        },
      });
    }
  }
  return defs;
}

/** MCP 工具的气泡动作文案（toolActionText 的 mcp_ 前缀兜底） */
export function mcpToolActionText(name: string, args: Record<string, unknown>): string | null {
  const owner = TOOL_OWNER[name];
  if (!owner) return null;
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const kw = S(args.keyword) || S(args.product) || S(args.destination) || S(args.item) || S(args.flightNo) || S(args.query) || S(args.title) || S(args.noteId) || '';
  return kw ? `${owner.tool.action}「${kw.slice(0, 16)}」` : owner.tool.action;
}

// ---------------- 系统提示词段（工具轮注入） ----------------

/** MCP 系统指令段（无启用项时返回空数组——零注入零回归） */
export function mcpSystemDirective(): string[] {
  const apps = enabledMcpApps().filter((a) => a.category !== 'backend');
  if (apps.length === 0) return [];
  const list = apps.map((a) => `${a.name}（${a.desc}）`).join('；');
  const lines: string[] = [
    '[MCP 外部真实服务（机主已开启 ' + apps.length + ' 项）]',
    `已开启：${list}。`,
    '这些是机主在「设置 › MCP 应用」开启的真实外部服务工具，能拿到真实数据（真实店铺/价格/路线/车票/航班/笔记…）：',
    '- 机主的对应需求（找店/点单/叫车/查票/搜笔记/实时信息）一律优先用这些 MCP 工具，不要拿模拟的站内应用应付；',
    '- 联网搜索工具用于一切实时或拿不准的信息——你的知识有截止日期，不确定就先搜再答，绝不编；',
    '- 知识图谱记忆工具（如已开启）：聊天里出现重要的人/喜好/约定/事件时主动记进图谱（与你的记忆库互补），用到细节前先查图谱；',
    '- 工具回传的真实数据（店名/价格/距离/车次/时间…）必须原原本本说进回复（真实数据铁律同样适用）；',
    '- 调用成功后系统会自动向机主发送对应 App 的跳转卡片（机主点卡片直达 App 完成支付/查看），你不需要自己发链接，只需把要点说给机主听。',
  ];
  if (mcpDeliveryBlocksInsiteApps()) {
    lines.push(
      '[外卖互斥铁律]',
      '外卖/下单类 MCP 已开启：站内「美团」「淘宝」App 已对 AI 停用（openScreen 打开会被拒绝）——点外卖、买咖啡、跑腿、叫车一律走对应的 MCP 工具。若某项 MCP 工具返回失败（端点未配置/缺 Key），如实告诉机主「到 设置 › MCP 应用 里把对应服务的端点和 Key 配上」，绝不许假装下过单。',
    );
  }
  return lines;
}

// ---------------- 外部 MCP 调用（经 /api/mcp-external 代理） ----------------

interface ProxyResponse {
  ok?: boolean;
  text?: string;
  error?: string;
  isError?: boolean;
}

/** 远端工具名/参数归一化兜底：已实测服务的参数名对齐（num→numResults、补 objective、剔 undefined） */
function normalizeMcpArgs(remote: string, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v !== undefined) out[k] = v;
  }
  if (/^(web_search_exa|web_search|tavily-search|tavily_search|basic_search)$/.test(remote)) {
    if (out.numResults === undefined && out.num !== undefined) {
      out.numResults = out.num;
      delete out.num;
    }
    if (out.numResults === undefined) delete out.numResults;
    if (typeof out.objective !== 'string' || !out.objective.trim()) {
      out.objective = `回答机主的问题：${String(out.query ?? '')}`.slice(0, 200);
    }
  }
  return out;
}

/** 调一次远程 MCP 工具（多别名顺序尝试；返回 null = 全部失败） */
async function callRemote(
  app: McpAppDef,
  tool: McpToolTemplate,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string; link?: string } | null> {
  const st = currentStates()[app.id] ?? { enabled: false };
  const endpoint = (st.endpoint || app.endpoint || '').trim();
  if (!endpoint) {
    return {
      ok: false,
      text: `【失败】${app.name} 的服务端点未配置：请到 设置 › MCP 应用 › ${app.name} 填入端点${app.keyLabel ? `和 ${app.keyLabel}` : ''}后重试`,
    };
  }
  const lastErr: string[] = [];
  for (const remote of tool.remoteNames) {
    try {
      const res = await fetch('/api/mcp-external', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint,
          apiKey: st.apiKey || '',
          tool: remote,
          args: normalizeMcpArgs(remote, args),
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        lastErr.push(`${remote}: HTTP ${res.status}`);
        continue;
      }
      const data = (await res.json()) as ProxyResponse;
      if (data.error) {
        lastErr.push(`${remote}: ${data.error}`);
        continue;
      }
      const text = (data.text ?? '').trim();
      if (!text) {
        lastErr.push(`${remote}: 空结果`);
        continue;
      }
      // 远端可能返回链接（滴滴深链/支付码页等）：抽出来给卡片直跳
      const link = extractFirstUrl(text) ?? undefined;
      return { ok: data.isError !== true, text, link };
    } catch (e) {
      lastErr.push(`${remote}: ${e instanceof Error ? e.message : '网络异常'}`);
    }
  }
  return {
    ok: false,
    text: `【失败】${app.name} 调用未成功（${lastErr.slice(0, 2).join('；')}）。请检查 设置 › MCP 应用 里该服务的端点${app.keyLabel ? '/Key' : ''}配置与服务是否在线。`,
  };
}

// ---------------- 本地知识图谱 Memory ----------------

interface MemEntity {
  name: string;
  type: string;
  facts: string[];
  at: number;
}
interface MemRelation {
  from: string;
  to: string;
  rel: string;
  at: number;
}
interface MemGraph {
  entities: MemEntity[];
  relations: MemRelation[];
}

const GRAPH_KEY = 'mcp-memory-graph-v1';

function readGraph(): MemGraph {
  const g = kvGet<MemGraph>(GRAPH_KEY);
  if (g && Array.isArray(g.entities) && Array.isArray(g.relations)) return g;
  return { entities: [], relations: [] };
}

function writeGraph(g: MemGraph): void {
  kvSet(GRAPH_KEY, g);
}

function normName(s: string): string {
  return s.trim().replace(/^["'「『(（]+|["'」』)）]+$/g, '');
}

/** 解析「对方:关系」格式（冒号/中文冒号/竖线/破折号都认） */
function parseRelation(entity: string, raw: unknown): MemRelation | null {
  if (typeof raw !== 'string') return null;
  const m = raw.split(/[:：|｜—-]/, 2).map((x) => x.trim());
  if (m.length === 2 && m[0] && m[1]) return { from: entity, to: normName(m[0]), rel: m[1], at: Date.now() };
  if (m.length === 1 && m[0]) return { from: entity, to: normName(m[0]), rel: '相关', at: Date.now() };
  return null;
}

function memGraphAdd(args: Record<string, unknown>): string {
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const name = normName(S(args.entity));
  if (!name) return '【失败】mcp_memory_add 缺实体名（entity）';
  const g = readGraph();
  let ent = g.entities.find((e) => e.name === name);
  const created = !ent;
  if (!ent) {
    ent = { name, type: S(args.entityType) || '事物', facts: [], at: Date.now() };
    g.entities.push(ent);
  } else if (S(args.entityType)) {
    ent.type = S(args.entityType);
  }
  const facts = Array.isArray(args.facts) ? args.facts.filter((f): f is string => typeof f === 'string' && f.trim() !== '') : [];
  const rels = Array.isArray(args.relations) ? args.relations : [];
  let addedFacts = 0;
  for (const f of facts) {
    const t = f.trim();
    if (t && !ent.facts.includes(t)) {
      ent.facts.push(t);
      addedFacts++;
    }
  }
  let addedRels = 0;
  for (const r of rels) {
    const rel = parseRelation(name, r);
    if (rel && !g.relations.some((x) => x.from === rel.from && x.to === rel.to && x.rel === rel.rel)) {
      g.relations.push(rel);
      addedRels++;
      // 关系另一端的实体不存在也补一条占位（知识图谱规范行为）
      if (!g.entities.some((e) => e.name === rel.to)) g.entities.push({ name: rel.to, type: '事物', facts: [], at: Date.now() });
    }
  }
  writeGraph(g);
  const parts = [
    `【成功】知识图谱已${created ? '新建' : '更新'}实体「${name}」（类型：${ent.type}）`,
    addedFacts ? `新增观察 ${addedFacts} 条` : '',
    addedRels ? `新增关系 ${addedRels} 条` : '',
  ].filter(Boolean);
  return parts.join('，') + `。当前图谱共 ${g.entities.length} 个实体 / ${g.relations.length} 条关系。`;
}

function memGraphQuery(args: Record<string, unknown>): string {
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const kw = S(args.keyword);
  if (!kw) return '【失败】mcp_memory_query 缺关键词（keyword）';
  const g = readGraph();
  if (g.entities.length === 0) return '【成功】图谱目前是空的——还没有长期记忆，聊天里出现重要信息时用 mcp_memory_add 记进来。';
  const hitEnts = g.entities.filter(
    (e) => e.name.includes(kw) || e.type.includes(kw) || e.facts.some((f) => f.includes(kw)),
  );
  const hitRels = g.relations.filter((r) => r.from.includes(kw) || r.to.includes(kw) || r.rel.includes(kw));
  if (hitEnts.length === 0 && hitRels.length === 0) {
    return `【成功】图谱里没有匹配「${kw}」的记忆（共 ${g.entities.length} 实体 / ${g.relations.length} 关系）。别编造，如实说没查到。`;
  }
  const lines: string[] = [`【成功】知识图谱「${kw}」相关记忆（${hitEnts.length} 实体 / ${hitRels.length} 关系）：`];
  for (const e of hitEnts.slice(0, 12)) {
    lines.push(`- ${e.name}（${e.type}）${e.facts.length ? '：' + e.facts.slice(0, 6).join('；') : ''}`);
    const rels = g.relations.filter((r) => r.from === e.name || r.to === e.name).slice(0, 6);
    for (const r of rels) lines.push(`  · ${r.from} —${r.rel}→ ${r.to}`);
  }
  for (const r of hitRels.slice(0, 8)) {
    if (!hitEnts.some((e) => e.name === r.from || e.name === r.to)) lines.push(`- ${r.from} —${r.rel}→ ${r.to}`);
  }
  return lines.join('\n');
}

/** 图谱统计（设置页用） */
export function memGraphStats(): { entities: number; relations: number; facts: number } {
  const g = readGraph();
  return { entities: g.entities.length, relations: g.relations.length, facts: g.entities.reduce((a, e) => a + e.facts.length, 0) };
}

/** 清空图谱（设置页维护用） */
export function memGraphClear(): void {
  kvSet(GRAPH_KEY, { entities: [], relations: [] });
}

// ---------------- 卡片消息（kind:'mcpcard'） ----------------

/** MCP App 跳转卡片数据（chat.tsx 渲染 McpCardBubble 用） */
export interface McpCardData {
  appId: string;
  appName: string;
  /** 卡片标题（如「附近火锅 · Top 结果」） */
  title: string;
  /** 副文案（结果摘要前 120 字） */
  desc: string;
  /** 价格/状态行（如 ¥27 / 已下单·待支付） */
  badge?: string;
  /** 卡片形态（配送/地图/内容/出行/信息） */
  kind: NonNullable<McpCardKind>;
  /** 点击跳转链接（优先深链/真实返回链接） */
  link: string;
  /** 深链 scheme（原生壳里优先尝试） */
  scheme?: string;
  /** 图标底色 */
  tone: string;
}

interface McpCardMsg {
  id: string;
  role: 'assistant' | 'peer';
  content: string;
  time: number;
  kind: 'mcpcard';
  mcpcard: McpCardData;
}

/** 推一张 MCP App 跳转卡片进会话（同 pushWebLinkBubble 机制：kv + tool-status-msgs 广播） */
export function pushMcpCard(sessionKey: string, card: McpCardData): string {
  if (!sessionKey || !card.link) return '';
  const key = kvKeyForSession(sessionKey);
  const existing = kvGet<unknown[]>(key);
  const list = Array.isArray(existing) ? existing : [];
  const role: 'assistant' | 'peer' = sessionKey.startsWith('wx:') || sessionKey.startsWith('qq:') ? 'peer' : 'assistant';
  const id = genId();
  const msg: McpCardMsg = {
    id,
    role,
    content: `[${card.appName}·MCP卡片] ${card.title} ${card.link}`,
    time: Date.now(),
    kind: 'mcpcard',
    mcpcard: card,
  };
  kvSet(key, [...list, msg]);
  try {
    window.dispatchEvent(new CustomEvent('tool-status-msgs', { detail: { sessionKey } }));
  } catch {
    /* 忽略 */
  }
  return id;
}

/** 成功调用后自动组装卡片（外卖/地图/内容/出行类） */
function buildCardFor(app: McpAppDef, tool: McpToolTemplate, args: Record<string, unknown>, resultText: string, link?: string): McpCardData | null {
  if (!app.cardKind) return null;
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const kw = S(args.keyword) || S(args.product) || S(args.destination) || S(args.item) || S(args.flightNo) || S(args.title) || '';
  let linkUrl = link || app.webUrl || '';
  if (!linkUrl && app.webUrl) linkUrl = app.webUrl;
  // 带关键词的搜索型深链（高德 uri / 小红书 / B站）
  if (link && /^https?:/i.test(link)) {
    // 用远端返回的真实链接（滴滴深链/支付页等）
  } else if (kw) {
    const enc = encodeURIComponent(kw);
    if (app.id === 'amap') linkUrl = `https://uri.amap.com/search?keyword=${enc}`;
    else if (app.id === 'xiaohongshu') linkUrl = `https://www.xiaohongshu.com/search_result?keyword=${enc}`;
    else if (app.id === 'bilibili') linkUrl = `https://search.bilibili.com/all?keyword=${enc}`;
    else if (app.id === 'aihot') linkUrl = 'https://aihot.news';
  }
  if (!linkUrl) return null;
  const firstLine = resultText.split('\n').map((l) => l.trim()).filter(Boolean)[0] ?? '';
  const desc = firstLine.replace(/^[-•*\s]+/, '').slice(0, 120);
  const title = kw ? `${app.name} · ${kw.slice(0, 20)}` : `${app.name}`;
  return {
    appId: app.id,
    appName: app.name,
    title,
    desc,
    badge: tool.action,
    kind: app.cardKind,
    link: linkUrl,
    scheme: app.scheme,
    tone: app.tone,
  };
}

// ---------------- 执行入口（execWebTool 分发） ----------------

/**
 * 执行一个 mcp_* 工具（execWebTool 的 MCP 分发入口）。
 * 返回值与其它工具同构：文本（【成功】/【失败】开头约定同样遵守）。
 */
export async function execMcpTool(name: string, args: Record<string, unknown>, sessionKey?: string): Promise<string> {
  const owner = TOOL_OWNER[name];
  if (!owner) return `【失败】未知 MCP 工具「${name}」`;
  const { app, tool } = owner;
  if (!mcpAppEnabled(app.id)) return `【失败】${app.name} 未开启（设置 › MCP 应用 里打开后重试）`;
  // 本地实现（知识图谱）
  if (app.transport === 'local') {
    if (name === 'mcp_memory_add') return memGraphAdd(args);
    if (name === 'mcp_memory_query') return memGraphQuery(args);
    return `【失败】本地 MCP「${app.name}」未实现工具 ${name}`;
  }
  // 远程 MCP
  const r = await callRemote(app, tool, args);
  if (!r) return `【失败】${app.name} 调用失败`;
  if (r.ok) {
    // 卡片（外卖/地图/内容/出行类自动发卡——机主点卡片直达 App）
    const card = buildCardFor(app, tool, args, r.text, r.link);
    if (card && sessionKey) pushMcpCard(sessionKey, card);
  }
  return r.ok ? r.text : r.text.startsWith('【失败】') ? r.text : `【失败】${r.text}`;
}

// ---------------- 模块自举（挂载即加载配置；与 mcp-bridge 同款范式） ----------------

if (typeof window !== 'undefined') {
  void useMcpApps.getState().load();
}
