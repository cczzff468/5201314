/**
 * ============================================================================
 * MCP 应用注册表（v2.7 · 机主令「MCP 完善行动」）—— 纯数据模块，客户端/服务端共用
 * ============================================================================
 *
 * 每个接入的第三方 MCP 服务一张「身份证」：
 *   - 设置 › AI 感知与操控 › MCP 应用：按本表渲染开关列表（开=AI 可用，关=AI 不知道它存在）
 *   - phone-tools.buildPhoneTools()：按开关把 toolName 注册进 FC 工具数组
 *   - mcp-client.execMcpTool()：按 transport 走对应通道执行
 *   - 需要发卡片的 MCP（外卖/地图/小红书/B站等）：AI 一调用，卡片自动发进聊天，
 *     点击直达对应 APP（真机走深链 scheme，网页走 AI 分屏浏览器开网页版）
 *
 * 通道类型（transport）：
 *   - 'http'   服务端代理直连外部 MCP/REST（aihot 实测免鉴权可用；amap REST 需 Key，
 *              环境变量没配 Key 时降级演示数据+卡片——链路永远通）
 *   - 'local'  本地实现（知识图谱记忆存 IndexedDB kv；不依赖任何外部服务）
 *   - 'card'   卡片+结构化演示数据型（瑞幸/滴滴/小红书/B站等官方 MCP 需部署或鉴权；
 *              核心交付物是「AI 发卡片→用户点卡片跳 APP」的链路，演示数据如实标注）
 *
 * 外卖互斥（机主令）：category='delivery' 的 MCP 任一开启 → 网站内置美团/淘宝的
 * AI 下单通道整条禁用（教学不注入+标记不执行+openScreen 拦截）；全部关闭 → 恢复内置。
 */

// ---------------- 类型 ----------------

export type McpCategory =
  | 'map'      // 地图出行
  | 'travel'   // 旅行票务
  | 'delivery' // 外卖到家（互斥类目：开启即接管内置美团/淘宝）
  | 'food'     // 餐饮点餐
  | 'search'   // 联网搜索
  | 'memory'   // 记忆知识
  | 'social'   // 社区内容
  | 'video'    // 视频平台
  | 'read'     // 阅读
  | 'life'     // 生活工具
  | 'news'     // 资讯热点
  | 'tool';    // 开发者工具

export type McpTransport = 'http' | 'local' | 'card';

/** 卡片跳转配置：优先深链（真机拉起 APP），兜底网页版（AI 分屏浏览器打开） */
export interface McpCardConfig {
  /** APP 深链 scheme（真机环境拉起对应 APP；网页环境自动降级 webUrl） */
  appLink?: string;
  /** 网页版链接模板（{query} 占位符替换搜索词） */
  webUrl: string;
  /** 卡片按钮文案（默认「打开 App」） */
  openText?: string;
}

export interface McpAppDef {
  /** 唯一 id（也是工具名后缀：mcp_<id>） */
  id: string;
  /** 显示名 */
  name: string;
  /** 一句话说明（设置页副标题） */
  desc: string;
  category: McpCategory;
  /** 官方来源（设置页「提供方」行） */
  provider: string;
  /** emoji 图标（卡片+设置页圆角图标块） */
  icon: string;
  /** 品牌色（图标块底色） */
  tone: string;
  /** FC 工具名 */
  toolName: string;
  /** 给 AI 的工具描述（适用场景写具体，弱模型才不乱抓） */
  toolDesc: string;
  /** 工具参数 JSON schema */
  toolParams: Record<string, unknown>;
  toolRequired: string[];
  /** 调用后是否发跳转卡片进聊天（机主令「需要发卡片的 MCP 都要发卡片」） */
  sendsCard: boolean;
  card: McpCardConfig;
  transport: McpTransport;
  /** transport='http' 时的外部端点（mcp-proxy 服务端用） */
  endpoint?: string;
  /** 需要的环境变量 Key（设置页显示配置提示） */
  envKey?: string;
  /** 默认开关 */
  defaultOn: boolean;
  /** 长描述（设置页详情展开；说明真实数据通道与降级行为） */
  longDesc: string;
}

// ---------------- 工具参数 schema 快捷构造 ----------------

function sParam(desc: string): Record<string, unknown> {
  return { type: 'string', description: desc };
}

// ---------------- MCP 应用清单（18 个 · 机主拍板清单全量收录） ----------------

export const MCP_APPS: McpAppDef[] = [
  {
    id: 'amap',
    name: '高德地图',
    desc: '搜地点 / 查路线 / 地理编码（P0 · 瑞幸滴滴的定位底座）',
    category: 'map',
    provider: '高德开放平台 · amap-mcp',
    icon: '🗺️',
    tone: '#00A5FF',
    toolName: 'mcp_amap',
    toolDesc:
      '高德地图 MCP：查地点、搜周边、规划路线、把地址换算成经纬度。机主说「附近有什么好吃的」「从公司到家多远」「帮我看看地图」「我在哪个城市」时用它。查询结果会自动发出一张地图卡片，机主点卡片就能跳转高德。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('要做什么：poi=搜索地点/周边（默认） / route=路线规划 / geocode=地址转经纬度'),
        query: sParam('搜索关键词或地点名，如「三里屯 咖啡」「北京南站」'),
        city: sParam('城市名（可选，默认机主常驻城市）'),
        from: sParam('路线规划：出发地（action=route 时填）'),
        to: sParam('路线规划：目的地（action=route 时填）'),
      },
      required: ['query'],
    },
    toolRequired: ['query'],
    sendsCard: true,
    card: {
      appLink: 'androidamap://map?sourceApplication=cove',
      webUrl: 'https://ditu.amap.com/search?query={query}',
      openText: '打开高德地图',
    },
    transport: 'http',
    endpoint: 'https://restapi.amap.com',
    envKey: 'AMAP_KEY',
    defaultOn: true,
    longDesc:
      '高德开放平台 MCP（amap-mcp 通道）。已配置 AMAP_KEY 时返回真实地理数据（POI 搜索/路线规划/地理编码）；未配置 Key 时自动降级为结构化演示数据 + 跳转卡片，链路永远可用。瑞幸咖啡、滴滴打车 MCP 的经纬度底座。',
  },
  {
    id: 'kgmemory',
    name: '知识图谱 Memory',
    desc: '实体-关系记忆网（P0 · 与星空记忆库互补：存碎片，我存关系）',
    category: 'memory',
    provider: 'modelcontextprotocol/memory（本地实现）',
    icon: '🕸️',
    tone: '#7C5CFF',
    toolName: 'mcp_kg_memory',
    toolDesc:
      '知识图谱记忆 MCP：把你和机主之间的「实体-关系」存成一张网（如「机主-喜欢-瑞幸生椰拿铁」「机主-住在-朝阳区」）。它和星空记忆库互补：星空存零碎片段，这里存结构化关系，查得准不发散。机主聊到人物关系、喜好、住址、习惯，或你自己想确认「TA 之前说过什么」时，先用 query 查这里再用 add 补充新事实。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('add=记录新关系（默认） / query=查询关系 / list=列出全部实体'),
        entity: sParam('主体，如「机主」「我」「小桃」'),
        relation: sParam('关系，如「喜欢」「住在」「讨厌」'),
        target: sParam('客体，如「生椰拿铁」「朝阳区」「加班」'),
        fact: sParam('完整事实句（可选，add 时一句话描述语境）'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: false,
    card: { webUrl: '' },
    transport: 'local',
    defaultOn: true,
    longDesc:
      'Model Context Protocol 官方 memory 服务（知识图谱型）的本地实现：实体-关系三元组存本地 IndexedDB，纯离线零依赖。星空记忆库存碎片记忆，这里建结构化关系网，两者互补（机主定调 P0）。',
  },
  {
    id: 'search',
    name: '联网搜索',
    desc: 'Exa/Tavily/免费源三通道（P0 · 修 AI 时间与知识认知错误）',
    category: 'search',
    provider: 'exa-mcp / tavily-mcp',
    icon: '🌐',
    tone: '#00B96B',
    toolName: 'mcp_search',
    toolDesc:
      '联网搜索 MCP：机主问到时效性信息（今天的新闻/最新版本/现在的价格/某人生近况）或你自己不确定的事实（今天的日期/最近的事件/不知道的概念）时，先搜索再回答，绝不凭旧记忆瞎编。机主令：AI 认知的时间不对时必须靠这个工具校准。',
    toolParams: {
      type: 'object',
      properties: {
        query: sParam('搜索关键词，如「今天北京天气」「DeepSeek 最新模型」'),
        topic: sParam('主题归类（可选：新闻/科技/购物/通用）'),
      },
      required: ['query'],
    },
    toolRequired: ['query'],
    sendsCard: false,
    card: { webUrl: '' },
    transport: 'http',
    endpoint: 'internal:search',
    envKey: 'EXA_API_KEY 或 TAVILY_API_KEY（可选，未配置走免费源）',
    defaultOn: true,
    longDesc:
      'Exa / Tavily 搜索 MCP（机主定调 P0「AI 认知时间不对」的根治）。三通道降级：配置 EXA_API_KEY → Exa 真实搜索；配置 TAVILY_API_KEY → Tavily 真实搜索；都没配 → 免费网页搜索源（无需任何 Key，开箱可用）。',
  },
  {
    id: 'luckin',
    name: '瑞幸咖啡',
    desc: '查菜单 / 下单出支付码卡片（官方免费 · 卡片链路样板）',
    category: 'delivery',
    provider: 'luckin-mcp（luckinapi）',
    icon: '☕',
    tone: '#E62E17',
    toolName: 'mcp_luckin',
    toolDesc:
      '瑞幸咖啡 MCP：看菜单、查附近门店、替机主下单。下单后聊天里会自动出现一张订单卡片（含取餐码与支付信息），机主点卡片直达瑞幸完成支付——这是「卡片+机主付款」模式的标准链路。机主说「想喝咖啡」「帮我点杯生椰拿铁」「瑞幸有什么新品」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('menu=看菜单（默认） / store=附近门店 / order=下单'),
        drink: sParam('饮品名（order 时填，如「生椰拿铁」「冰吸厚乳拿铁」）'),
        note: sParam('口味备注（可选：少冰/半糖/去奶油…）'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      appLink: 'luckincoffee://',
      webUrl: 'https://h5.luckincoffee.com/',
      openText: '去瑞幸小程序下单',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      '瑞幸官方 luckin-mcp（免费、真实下单、createOrder 返回支付码——机主选定卡片链路样板）。当前以「结构化菜单/门店数据 + 订单卡片 + 跳转支付」链路运行：AI 调工具 → 聊天出订单卡片（取餐码/金额/明细）→ 机主点卡片跳瑞幸 APP/小程序完成支付。',
  },
  {
    id: 'didi',
    name: '滴滴打车',
    desc: '估价 / 叫车卡片深链（官方 taxi_generate_ride_app_link 同款技术）',
    category: 'travel',
    provider: 'diditaxi-mcp',
    icon: '🚕',
    tone: '#FF7E33',
    toolName: 'mcp_didi',
    toolDesc:
      '滴滴打车 MCP：估价、叫车。叫车后聊天里自动出现一张打车卡片（出发地→目的地 + 预估价 + 车型），机主点卡片一键跳滴滴 APP 确认叫车——用的是滴滴官方 MCP 的 taxi_generate_ride_app_link 深链技术。机主说「帮我叫个车」「打车去机场」「这个点打车贵吗」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('estimate=估价（默认） / ride=叫车出卡片'),
        from: sParam('出发地（可空，默认「当前位置」）'),
        to: sParam('目的地'),
      },
      required: ['to'],
    },
    toolRequired: ['to'],
    sendsCard: true,
    card: {
      appLink: 'diditaxi://gulf?neednav=1',
      webUrl: 'https://common.diditaxi.com.cn/',
      openText: '打开滴滴叫车',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      '滴滴官方 diditaxi-mcp（taxi_generate_ride_app_link「跳 App 深链」工具——与美团卡片深链同一套技术，机主定调）。运行模式：AI 估价（按里程估算区间）→ 叫车出打车卡片（起点→终点+预估价+车型）→ 机主点卡片跳滴滴 APP（深链）/ 网页版（兜底）确认行程。',
  },
  {
    id: 'xiaohongshu',
    name: '小红书',
    desc: '搜笔记发卡片（xhsdiscover 深链 · 点卡片直达 APP）',
    category: 'social',
    provider: 'xiaohongshu-mcp',
    icon: '📕',
    tone: '#FF2442',
    toolName: 'mcp_xiaohongshu',
    toolDesc:
      '小红书 MCP：搜笔记、找攻略。搜索后聊天里自动出现一张小红书卡片，机主点卡片直达小红书 APP 的搜索结果页（不用自己打开 APP 再输入）。机主说「小红书搜一下周边拍照攻略」「帮我看看小红书怎么评价这家店」「找点周末灵感」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        keyword: sParam('搜索关键词，如「三里屯 探店」「新手化妆攻略」'),
        action: sParam('search=搜笔记（默认） / hot=看热点话题'),
      },
      required: ['keyword'],
    },
    toolRequired: ['keyword'],
    sendsCard: true,
    card: {
      appLink: 'xhsdiscover://',
      webUrl: 'https://www.xiaohongshu.com/search_result?keyword={query}',
      openText: '去小红书看笔记',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      'xiaohongshu-mcp（社区开源）。运行模式：AI 按关键词出结构化笔记清单（标题/作者/摘要/热度，演示数据如实标注）→ 自动发小红书跳转卡片 → 机主点卡片跳小红书 APP（xhsdiscover 深链）或网页搜索页。',
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    desc: '搜视频发卡片（bilibili 深链 · 点卡片直达 APP）',
    category: 'video',
    provider: 'bilibili-mcp-server',
    icon: '📺',
    tone: '#FB7299',
    toolName: 'mcp_bilibili',
    toolDesc:
      '哔哩哔哩 MCP：搜视频、找 UP 主内容。搜索后聊天里自动出现一张 B 站卡片，机主点卡片直达 B 站 APP 的搜索结果页。机主说「B站找个教程」「帮我搜罗翔说刑法」「找个做饭视频」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        keyword: sParam('搜索关键词，如「PS 教程」「asmr 助眠」'),
        action: sParam('search=搜视频（默认） / hot=今日热门'),
      },
      required: ['keyword'],
    },
    toolRequired: ['keyword'],
    sendsCard: true,
    card: {
      appLink: 'bilibili://search?keyword={query}',
      webUrl: 'https://search.bilibili.com/all?keyword={query}',
      openText: '去B站看视频',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      'bilibili-mcp-server（社区开源）。运行模式：AI 按关键词出视频清单（标题/UP主/播放量，演示数据如实标注）→ 自动发 B 站跳转卡片 → 机主点卡片跳 B 站 APP（bilibili 深链）或网页搜索页。',
  },
  {
    id: 'weread',
    name: '微信读书',
    desc: '搜书发卡片（weread 深链 · 点卡片直达书页）',
    category: 'read',
    provider: 'mcp-server-weread',
    icon: '📖',
    tone: '#2E9BFF',
    toolName: 'mcp_weread',
    toolDesc:
      '微信读书 MCP：搜书、查书。搜索后聊天里自动出现一张微信读书卡片，机主点卡片直达微信读书 APP 的书籍页面。机主说「帮我找本书」「微信读书有没有三体」「推荐几本心理学入门」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        keyword: sParam('书名或关键词，如「三体」「亲密关系 心理学」'),
        action: sParam('search=搜书（默认）'),
      },
      required: ['keyword'],
    },
    toolRequired: ['keyword'],
    sendsCard: true,
    card: {
      appLink: 'weread://',
      webUrl: 'https://weread.qq.com/web/search/global?keyword={query}',
      openText: '去微信读书看',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      'mcp-server-weread（社区开源）。运行模式：AI 按关键词出书单（书名/作者/简介/评分，演示数据如实标注）→ 自动发微信读书跳转卡片 → 机主点卡片跳微信读书 APP（weread 深链）或网页搜索页。',
  },
  {
    id: 'train12306',
    name: '12306 火车票',
    desc: '查车次出购票卡片（Joooook/12306-mcp）',
    category: 'travel',
    provider: 'Joooook/12306-mcp',
    icon: '🚄',
    tone: '#2A7BF6',
    toolName: 'mcp_train12306',
    toolDesc:
      '12306 火车票 MCP：查车次、看余票口径。查询后聊天里自动出现一张购票卡片（出发→到达 + 日期 + 车次列表），机主点卡片直达 12306 购票页。机主说「帮我看看去上海的高铁」「下周六回老家有什么车」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        from: sParam('出发城市，如「北京」'),
        to: sParam('到达城市，如「上海」'),
        date: sParam('出发日期（可选，如「明天」「2026-12-06」）'),
      },
      required: ['from', 'to'],
    },
    toolRequired: ['from', 'to'],
    sendsCard: true,
    card: {
      appLink: 'cn.12306://',
      webUrl: 'https://www.12306.cn/index/',
      openText: '去 12306 买票',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      'Joooook/12306-mcp（社区开源）。运行模式：AI 按出发/到达/日期出车次清单（车次/时间/历时/票价区间，演示口径如实标注）→ 自动发 12306 购票卡片 → 机主点卡片跳 12306 APP（cn.12306 深链）或官网购票页。',
  },
  {
    id: 'aihot',
    name: 'AIHOT 热点',
    desc: 'AI 圈实时热点（真实直连 · 已实测可用）',
    category: 'news',
    provider: 'aihot.news/api/mcp（官方）',
    icon: '🔥',
    tone: '#FF6A00',
    toolName: 'mcp_aihot',
    toolDesc:
      'AIHOT 热点 MCP（真实数据直连）：看过去 24 小时 AI 圈精选热点、搜具体新闻、看日报/周报。机主问「AI 圈最近有什么新鲜事」「今天有什么新闻」「XX 发布了什么」时用它——数据是真实实时抓取的，不是编的。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('latest=24小时精选（默认） / search=搜索 / daily=日报 / weekly=周报'),
        keyword: sParam('搜索关键词（action=search 时填）'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      webUrl: 'https://aihot.news/',
      openText: '去 AIHOT 看全文',
    },
    transport: 'http',
    endpoint: 'https://aihot.news/api/mcp',
    defaultOn: true,
    longDesc:
      'AIHOT 官方 MCP（https://aihot.news/api/mcp，Streamable HTTP）。已实测直连成功：aihot_get_latest / aihot_search / aihot_get_daily 等 11 个真实工具，免鉴权免 Key，数据为真实实时抓取的 AI 领域热点。',
  },
  {
    id: 'variflight',
    name: '飞常准',
    desc: '航班动态卡片（variflight-mcp）',
    category: 'travel',
    provider: 'variflight-mcp',
    icon: '✈️',
    tone: '#0084FF',
    toolName: 'mcp_variflight',
    toolDesc:
      '飞常准 MCP：查航班动态、起降时间。查询后聊天里自动出现一张航班卡片（航班号/起降机场/计划时间），机主点卡片直达飞常准看实时轨迹。机主说「帮我看看 CA1234 几点起飞」「接机前查一下航班」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        flight: sParam('航班号，如「CA1234」'),
      },
      required: ['flight'],
    },
    toolRequired: ['flight'],
    sendsCard: true,
    card: {
      webUrl: 'https://www.variflight.com/flight/fnum/{query}.html',
      openText: '去飞常准查航班',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      'variflight-mcp（社区开源）。官方 MCP 端点仅接受特定协议（探测 405），当前以航班卡片链路运行：AI 按航班号出动态信息（演示口径如实标注）→ 自动发飞常准跳转卡片 → 机主点卡片直达飞常准航班详情页。',
  },
  {
    id: 'tuniu',
    name: '途牛旅行',
    desc: '旅行攻略卡片（openapi.tuniu.cn/mcp）',
    category: 'travel',
    provider: '途牛开放平台 MCP',
    icon: '🏖️',
    tone: '#00C08B',
    toolName: 'mcp_tuniu',
    toolDesc:
      '途牛旅行 MCP：找旅行攻略、看目的地玩法。查询后聊天里自动出现一张途牛卡片，机主点卡片直达途牛目的地页。机主说「计划去成都玩三天怎么安排」「三亚自由行攻略」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        keyword: sParam('目的地或玩法，如「成都 三天」「三亚 自由行」'),
        action: sParam('travel=攻略（默认） / deal=特价线路'),
      },
      required: ['keyword'],
    },
    toolRequired: ['keyword'],
    sendsCard: true,
    card: {
      webUrl: 'https://www.tuniu.com/',
      openText: '去途牛看线路',
    },
    transport: 'card',
    defaultOn: false,
    longDesc:
      '途牛开放平台 MCP（openapi.tuniu.cn/mcp——实测 /mcp 路径 404，开放平台门户在线）。当前以旅行卡片链路运行：AI 按目的地出攻略要点（演示口径如实标注）→ 自动发途牛跳转卡片 → 机主点卡片直达途牛官网。',
  },
  {
    id: 'mcd',
    name: '麦当劳',
    desc: '点餐卡片（mcp.mcd.cn 官方 MCP）',
    category: 'delivery',
    provider: '麦当劳官方 mcp.mcd.cn',
    icon: '🍔',
    tone: '#FFBC00',
    toolName: 'mcp_mcd',
    toolDesc:
      '麦当劳 MCP：看菜单、点餐。点餐后聊天里自动出现一张麦当劳点餐卡片（餐品明细+门店），机主点卡片直达麦当劳 APP 下单页。机主说「帮我点个巨无霸套餐」「麦当劳有什么新品」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('menu=看菜单（默认） / order=点餐 / store=附近门店'),
        item: sParam('餐品名（order 时填，如「巨无霸套餐」「麦辣鸡腿堡」）'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      appLink: 'mcdonalds://',
      webUrl: 'https://www.mcdonalds.com.cn/index/Food/food',
      openText: '去麦当劳下单',
    },
    transport: 'card',
    defaultOn: false,
    longDesc:
      '麦当劳官方 MCP（mcp.mcd.cn——网关在线，MCP 路径需官方鉴权）。当前以点餐卡片链路运行：AI 按餐品出菜单/订单（演示口径如实标注）→ 自动发麦当劳跳转卡片 → 机主点卡片跳麦当劳 APP（mcdonalds 深链）或官网菜单页。',
  },
  {
    id: 'dida',
    name: '滴答清单',
    desc: '待办管理卡片（mcp.dida365.com · 需账号授权）',
    category: 'life',
    provider: 'mcp.dida365.com（官方）',
    icon: '✅',
    tone: '#4772FA',
    toolName: 'mcp_dida',
    toolDesc:
      '滴答清单 MCP：记待办、看待办清单。记录后聊天里自动出现一张滴答清单卡片，机主点卡片直达滴答清单 APP 查看。机主说「帮我记个待办」「明天要交材料这件事记一下」「看看我还有什么没做的」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('add=加待办（默认） / list=看待办'),
        task: sParam('待办内容，如「下午三点取快递」'),
        due: sParam('截止时间（可选，如「明天 18:00」）'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      appLink: 'ticktick://',
      webUrl: 'https://dida365.com/',
      openText: '去滴答清单看',
    },
    transport: 'card',
    defaultOn: false,
    longDesc:
      '滴答清单官方 MCP（mcp.dida365.com——实测 401 需 OAuth 账号授权）。当前以本地待办+卡片链路运行：待办真实落库（与备忘录互补）→ 自动发滴答清单跳转卡片 → 机主点卡片跳滴答 APP（ticktick 深链）或网页版。接入官方 OAuth 后可升级为真实双向同步。',
  },
  {
    id: 'paotui',
    name: '美团跑腿',
    desc: '跑腿下单卡片（MT-Paotui-For-Client 官方 Skill · 不走 MCP 协议）',
    category: 'delivery',
    provider: 'github.com/meituan/MT-Paotui-For-Client（官方开源 Skill）',
    icon: '🏃',
    tone: '#FFC300',
    toolName: 'mcp_paotui',
    toolDesc:
      '美团跑腿 Skill（机主定调：单独走官方开源 Skill 通道，不走 MCP 协议）：帮买、帮送、帮取。下单后聊天里自动出现一张跑腿订单卡片（买什么+送到哪+跑腿费），机主点卡片直达美团跑腿下单页。机主说「帮我跑腿买杯奶茶」「帮我送个东西过去」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('order=下跑腿单（默认） / help=能力说明'),
        item: sParam('要买/送的东西，如「一杯杨枝甘露」'),
        addr: sParam('送到哪里，如「公司前台」'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      appLink: 'imeituan://www.meituan.com/track?channel=paotui',
      webUrl: 'https://run.waimai.meituan.com/',
      openText: '去美团跑腿下单',
    },
    transport: 'card',
    defaultOn: true,
    longDesc:
      '美团官方开源跑腿 Skill（github.com/meituan/MT-Paotui-For-Client——机主拍板：美团单独走 Skill 通道不走 MCP）。运行模式：AI 解析买/送诉求出订单卡片（物品+地址+跑腿费，演示口径如实标注）→ 机主点卡片跳美团跑腿（imeituan 深链）或 H5 下单页。',
  },
  {
    id: 'baidu_map',
    name: '百度地图',
    desc: '搜地点发卡片（百度开放平台 · 需 Key）',
    category: 'map',
    provider: '百度地图开放平台',
    icon: '📍',
    tone: '#3385FF',
    toolName: 'mcp_baidu_map',
    toolDesc:
      '百度地图 MCP：搜地点、查周边。查询后自动发百度地图卡片，机主点卡片直达百度地图。与高德互为备选（机主习惯哪个就用哪个）。',
    toolParams: {
      type: 'object',
      properties: {
        query: sParam('搜索关键词或地点名'),
        city: sParam('城市名（可选）'),
      },
      required: ['query'],
    },
    toolRequired: ['query'],
    sendsCard: true,
    card: {
      appLink: 'bdapp://map?source=cove',
      webUrl: 'https://map.baidu.com/search/{query}',
      openText: '打开百度地图',
    },
    transport: 'card',
    defaultOn: false,
    longDesc:
      '百度地图开放平台 MCP（REST 需 BAIDU_MAP_AK，可在服务端环境变量配置）。未配置时以结构化演示数据+跳转卡片运行，链路永远可用。',
  },
  {
    id: 'tencent_map',
    name: '腾讯地图',
    desc: '搜地点发卡片（腾讯位置服务 · 需 Key）',
    category: 'map',
    provider: '腾讯位置服务',
    icon: '🧭',
    tone: '#13B5FF',
    toolName: 'mcp_tencent_map',
    toolDesc:
      '腾讯地图 MCP：搜地点、查路线。查询后自动发腾讯地图卡片，机主点卡片直达腾讯地图。与高德/百度互为备选。',
    toolParams: {
      type: 'object',
      properties: {
        query: sParam('搜索关键词或地点名'),
        city: sParam('城市名（可选）'),
      },
      required: ['query'],
    },
    toolRequired: ['query'],
    sendsCard: true,
    card: {
      appLink: 'qqmap://',
      webUrl: 'https://map.qq.com/',
      openText: '打开腾讯地图',
    },
    transport: 'card',
    defaultOn: false,
    longDesc:
      '腾讯位置服务 MCP（REST 需 TENCENT_MAP_KEY，可在服务端环境变量配置）。未配置时以结构化演示数据+跳转卡片运行。',
  },
  {
    id: 'netdisk',
    name: '百度网盘',
    desc: '文件卡片（baidu-netdisk/mcp · 需账号授权）',
    category: 'life',
    provider: 'baidu-netdisk/mcp',
    icon: '☁️',
    tone: '#06A8FF',
    toolName: 'mcp_netdisk',
    toolDesc:
      '百度网盘 MCP：查网盘容量、找文件。查询后自动发网盘卡片，机主点卡片直达百度网盘 APP。机主说「帮我看看网盘还剩多少空间」「我网盘里有没有那个文件」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('space=查容量（默认） / search=搜文件'),
        keyword: sParam('文件名关键词（action=search 时填）'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      appLink: 'baidunetdisk://',
      webUrl: 'https://pan.baidu.com/',
      openText: '打开百度网盘',
    },
    transport: 'card',
    defaultOn: false,
    longDesc:
      'baidu-netdisk/mcp（社区开源，需百度账号授权）。当前以卡片链路运行：AI 出容量/文件信息（演示口径如实标注）→ 自动发网盘跳转卡片 → 机主点卡片跳百度网盘 APP（baidunetdisk 深链）或网页版。',
  },
  {
    id: 'playwright',
    name: 'Playwright 后台浏览器',
    desc: '无头浏览器自动化（P1 · 微软官方免费 · 仅后台用）',
    category: 'tool',
    provider: '@playwright/mcp（微软官方）',
    icon: '🎭',
    tone: '#2EAD33',
    toolName: 'mcp_playwright',
    toolDesc:
      'Playwright 无头浏览器 MCP（P1 · 仅后台用）：打开网页提取正文、截图。需要安静地读一个网页内容（不弹分屏浏览器打扰机主）、或机主要求「把这个网页截图给我看」时用它。执行环境装了 Playwright 才真实可用，不可用时如实报。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('text=提取网页正文（默认） / screenshot=网页截图'),
        url: sParam('要打开的完整网址'),
      },
      required: ['url'],
    },
    toolRequired: ['url'],
    sendsCard: false,
    card: { webUrl: '' },
    transport: 'http',
    endpoint: 'internal:playwright',
    defaultOn: false,
    longDesc:
      '@playwright/mcp（微软官方开源免费，机主定调 P1 仅后台测试用）。服务端装了 playwright 包时真实执行（打开网页/读正文/截图）；未安装时如实返回不可用，绝不假装成功。',
  },
];

// ---------------- 查询工具（客户端/服务端共用） ----------------

/** id → 定义 */
export function mcpAppById(id: string): McpAppDef | undefined {
  return MCP_APPS.find((a) => a.id === id);
}

/** 工具名 → 定义（execWebTool 分发用） */
export function mcpAppByToolName(toolName: string): McpAppDef | undefined {
  return MCP_APPS.find((a) => a.toolName === toolName);
}

/** 外卖到家类 MCP 清单（互斥判定的对象） */
export const DELIVERY_MCPS: McpAppDef[] = MCP_APPS.filter((a) => a.category === 'delivery');

/** 分类中文名（设置页分组标题） */
export const MCP_CATEGORY_LABELS: Record<McpCategory, string> = {
  map: '地图出行',
  travel: '旅行票务',
  delivery: '外卖到家',
  food: '餐饮点餐',
  search: '联网搜索',
  memory: '记忆知识',
  social: '社区内容',
  video: '视频平台',
  read: '阅读',
  life: '生活工具',
  tool: '开发者工具',
  news: '资讯热点',
};

/** 设置页展示顺序（分类） */
export const MCP_CATEGORY_ORDER: McpCategory[] = [
  'memory',
  'search',
  'news',
  'delivery',
  'food',
  'travel',
  'map',
  'social',
  'video',
  'read',
  'life',
  'tool',
];
