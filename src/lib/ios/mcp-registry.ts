/**
 * ============================================================================
 * MCP注册表（v2.7 · 机主令「MCP 完善行动」）—— 纯数据模块，客户端/服务端共用
 * ============================================================================
 *
 * 每个接入的第三方 MCP 服务一张「身份证」：
 *   - 设置 › AI 感知与操控 › MCP：按本表渲染开关列表（开=AI 可用，关=AI 不知道它存在）
 *   - phone-tools.buildPhoneTools()：按开关把 toolName 注册进 FC 工具数组
 *   - mcp-client.execMcpTool()：按 transport 走对应通道执行
 *   - 需要发卡片的 MCP（外卖/地图/小红书/B站等）：AI 一调用，卡片自动发进聊天，
 *     点击经三级路由原样透传（v2.8.2）：L1 真实注册 scheme 直拉+2s 探测兜底 →
 *     L2 App Links 域/反内嵌域/外卖类走系统浏览器 → L3 其余进 AI 内嵌浏览器
 *     （拒嵌自动降级系统浏览器）——详见 lib/ios/card-link-router.ts
 *
 * 通道类型（transport）：
 *   - 'http'   服务端代理直连外部 MCP/REST（aihot 实测免鉴权可用；amap REST 需 Key，
 *              环境变量没配 Key 时降级演示数据+卡片——链路永远通）
 *   - 'local'  本地实现（知识图谱记忆存 IndexedDB kv；不依赖任何外部服务）
 *   - 'card'   卡片+结构化演示数据型（瑞幸/滴滴/小红书/B站等官方 MCP 需部署或鉴权；
 *              核心交付物是「AI 发卡片→用户点卡片跳 APP」的链路，演示数据如实标注）
 *
 * 外卖互斥（机主令）：category='delivery' 的 MCP 任一开启 → 网站内置美团/淘宝的
 * AI 下单通道整条禁用（教学不注入+标记不执行；v3.0 openScreen 工具已随「原生打开 App」整体删除）；全部关闭 → 恢复内置。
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
  | 'life'     // 生活工具
  | 'news'     // 资讯热点
  ;
export type McpTransport = 'http' | 'local' | 'card';

/** 卡片跳转配置（v3.1 · 全量体检后）：链接原样交给 card-link-router —— 原生 Intent 主动探测
 *  + setPackage 强制拉起已装 App（不赌 App Links 自动验证）→ 未装走系统浏览器开 fallback H5。 */
export interface McpCardConfig {
  /** APP 深链 scheme（仅限真实注册白名单：imeituan/diditaxi/xhsdiscover/bilibili/weread/
   *  ticktick/androidamap/bdapp/qqmap/baidunetdisk；mcdonalds://、cn.12306://、
   *  luckincoffee:// 无注册佐证已删——麦当劳黑屏根修）。缺省则直接走 https+setPackage。 */
  appLink?: string;
  /** 网页版链接模板（{query} 占位符替换搜索词）——【v3.1 铁律】必须「浏览器打开有真实内容」
   *  才允许配置（禁止 App 专用路由页当 fallback：实测黑屏页已全部换血，见 mcp-card-audit.md） */
  webUrl: string;
  /** v3.1 目标 App 包名（机主令：包名映射表，服务端可配覆盖）：https 链接主动探测已装
   *  → ACTION_VIEW + setPackage(pkg) 强制拉起（麦当劳 com.mcdonalds.gma 实例）；
   *  未装/探测不到 → 系统浏览器开 fallback。包名全部经商店/官方文档核实（见体检表） */
  pkg?: string;
  /** v3.1 备选包名（同应用国内/国际双包名场景，如滴答清单 cn.ticktick.task/com.ticktick.task）：
   *  探测时逐个尝试，任一已装即拉起 */
  pkgAlt?: string;
  /** 卡片按钮文案（默认「打开 App」） */
  openText?: string;
  /** v3.3 搜索词策略（机主令「拿到不可信的具体链接时，跳搜索词而不是跳链接本身」）：
   *  true = 跳转优先走 appLink（scheme 带搜索词，如 xhsdiscover://discover/search/?keyword=…），
   *  https webUrl 作为未装 App 的降级兜底——演示/不可信数据 MCP 的通用防 404 原则 */
  preferAppLink?: boolean;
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
  /** v3.3 数据真实性分层（机主令「demo/real 强制标记」）：'demo' = 演示数据（卡片黄角标
   *  「演示数据」+ 设置页黄条，绝不假装真实）；'real' = 真实接口数据；缺省 = 视配置而定
   *  （如高德配 Key 后 real、未配降级演示） */
  dataMode?: 'demo' | 'real';
  /**
   * v2.8 Key/授权配置（机主令「每个工具管自己的钥匙」「付费的全归用户配」）：
   * - kind='free'：官方免费/自托管，无需任何配置（行内不渲染 Key 区，标「官方·无需配置」）；
   * - kind='key'：需要 Key/Token（行内展开渲染输入框 + 申请直达链接 + 打码保存）；
   * - kind='auth'：需要账号授权/OAuth（渲染授权状态说明 + 接入指引链接）；
   * - kind='demo'：v3.3 演示数据口径（机主令小红书教训：「无需Key」≠「真实数据」——
   *   社区开源 MCP 没接官方 API，数据 AI 生成、链接 AI 编造；黄条如实标注，
   *   禁止再写「官方/免费直连·开箱即用」）。
   */
  keyConfig?: {
    kind: 'key' | 'auth' | 'free' | 'demo';
    /** key 类的可配字段（多数 1 个；联网搜索有 Exa+Tavily 两个） */
    fields?: Array<{
      /** AppConfig mcpKeys 行的字段名 */
      field: string;
      label: string;
      /** 申请/控制台直达链接（只放确定真实的官网） */
      applyUrl?: string;
      applyText?: string;
      /** 未配时的降级说明（行内如实标注） */
      hint?: string;
      /** 有效期日期字段（瑞幸 Token 类：到期前 3 天行内提醒） */
      dateField?: string;
    }>;
    /** auth 类：当前状态说明 + 接入指引 */
    authHint?: string;
    authUrl?: string;
  };
}

// ---------------- 工具参数 schema 快捷构造 ----------------

function sParam(desc: string): Record<string, unknown> {
  return { type: 'string', description: desc };
}

// ---------------- MCP清单（v2.8：21 个 · 机主拍板清单 + 本轮真实数据升级） ----------------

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
      pkg: 'com.autonavi.minimap', // 小米商店/LBS 官方文档核实
      openText: '打开高德地图',
    },
    transport: 'http',
    endpoint: 'https://restapi.amap.com',
    envKey: 'AMAP_KEY',
    defaultOn: true,
    longDesc:
      '高德开放平台 MCP（amap-mcp 通道）。已配置 AMAP_KEY 时返回真实地理数据（POI 搜索/路线规划/地理编码）；未配置 Key 时自动降级为结构化演示数据 + 跳转卡片，链路永远可用。瑞幸咖啡、滴滴打车 MCP 的经纬度底座。',
    keyConfig: {
      kind: 'key',
      fields: [{ field: 'amap', label: '高德 Web 服务 Key', applyUrl: 'https://lbs.amap.com/', applyText: '免费申请', hint: '未配置：降级为跳转卡片（不给真实 POI 数据）' }],
    },
  },
  {
    id: 'kgmemory',
    name: '知识图谱 Memory',
    desc: '实体-关系记忆网（MCP官方 server-memory 常驻 · 与星空记忆库双库协同）',
    category: 'memory',
    provider: '@modelcontextprotocol/server-memory@2.2.2（官方·stdio 常驻）',
    icon: '🕸️',
    tone: '#7C5CFF',
    toolName: 'mcp_kg_memory',
    toolDesc:
      '知识图谱记忆 MCP（官方 server-memory）：把你和机主之间的「实体-关系」存成一张网（如「凡凡-喜欢-生椰拿铁」「凡凡-住在-朝阳区」「妍妍-是妹妹-凡凡」）。写入走 create_entities + create_relations（系统先弹毛玻璃确认给机主核对，允许才落库）；查询走 search_nodes（会话开始系统自动把已知事实注入你的记忆）。指令式记忆铁律：机主说「记住XX」「把这个记入知识图谱」时，必须解析语义拆成 entity+relation+target 三元组写入，禁止把整句话原样塞进一个实体；说了「记住了」就必须有写入回执，没写不许说记住了。机主聊到人物关系、喜好、习惯时用 query 查证，发现新事实用 add 补充。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('add=记录新关系（create_entities+create_relations，默认） / query=查询（search_nodes） / list=列出全部（read_graph）'),
        entity: sParam('主体，如「凡凡」「妍妍」「我」'),
        relation: sParam('关系，如「喜欢」「住在」「是妹妹」「讨厌」'),
        target: sParam('客体，如「生椰拿铁」「朝阳区」「蛋糕」'),
        fact: sParam('完整事实句（可选，add 时一句话语境，如「12月2日说的」）'),
        keyword: sParam('query 时的查询词，如「蛋糕」「妹妹」'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: false,
    card: { webUrl: '' },
    transport: 'http',
    endpoint: 'internal:memory-mcp',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'MCP 官方记忆服务落地（任务B）：npx -y @modelcontextprotocol/server-memory@2.2.2 stdio 子进程常驻（锁版本+守护，崩溃自动重启），MEMORY_FILE_PATH 持久化 .data/memory-graph.json（重启记忆不丢），启动失败如实报错。指令式记忆：机主下令「记住XX」→ 结构化三元组写入（弹窗展示=实际写入内容）→ 确认 → create_entities/create_relations 真实落库 → Toast 回执「已记入知识图谱」。双库协同：星空记忆库存碎片（[过往总结]），本库存关系（[已知事实]），会话开始合并注入。',
    keyConfig: { kind: 'free' },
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
    dataMode: 'real',
    longDesc:
      'Exa / Tavily 搜索 MCP（机主定调 P0「AI 认知时间不对」的根治）。三通道降级：配置 EXA_API_KEY → Exa 真实搜索；配置 TAVILY_API_KEY → Tavily 真实搜索；都没配 → 免费网页搜索源（无需任何 Key，开箱可用）。',
    keyConfig: {
      kind: 'key',
      fields: [
        { field: 'exa', label: 'Exa API Key（付费）', applyUrl: 'https://exa.ai/', applyText: '前往 exa.ai', hint: '不配也行：自动走免费搜索源' },
        { field: 'tavily', label: 'Tavily API Key（免费额度）', applyUrl: 'https://tavily.com/', applyText: '免费注册', hint: 'Exa 未配/失败时走它' },
      ],
    },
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
      // v2.8.2 黑屏根修：删自拼 scheme「luckincoffee://」（无注册佐证）；h5.luckincoffee.com
      // 沙箱实测 DNS 解析失败 → 换官方主域（实测 HTTP 200「Luckin Coffee」有真实内容）
      pkg: 'com.lucky.luckyclient', // 机主提供（瑞幸官方包名）
      webUrl: 'https://www.luckincoffee.com/',
      openText: '去瑞幸下单',
    },
    transport: 'card',
    defaultOn: true,
    dataMode: 'demo',
    longDesc:
      '瑞幸官方 luckin-mcp（免费、真实下单、createOrder 返回支付码——机主选定卡片链路样板）。当前以「结构化菜单/门店数据 + 订单卡片 + 跳转支付」链路运行：AI 调工具 → 聊天出订单卡片（取餐码/金额/明细）→ 机主点卡片跳瑞幸 APP/小程序完成支付。',
    keyConfig: {
      kind: 'key',
      fields: [{ field: 'luckin_token', label: '瑞幸开放平台 Token', hint: '官方 Bearer Token（约 30 天有效期，到期行内提醒）', dateField: 'luckin_expires' }],
    },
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
      // v3.1 fallback 换血：common.diditaxi.com.cn 实测 HTTP 200 空壳（0 字节无 title）——
      // 换滴滴官网（实测「首页-滴滴官网」有真实内容；无匿名可用打车 H5，官网可下载 App）
      webUrl: 'https://www.didiglobal.com/',
      pkg: 'com.sdu.didi.psnger', // 机主提供（滴滴乘客端包名）
      openText: '打开滴滴叫车',
    },
    transport: 'card',
    defaultOn: true,
    dataMode: 'demo',
    longDesc:
      '滴滴官方 diditaxi-mcp（taxi_generate_ride_app_link「跳 App 深链」工具——与美团卡片深链同一套技术，机主定调）。运行模式：AI 估价（按里程估算区间）→ 叫车出打车卡片（起点→终点+预估价+车型）→ 机主点卡片跳滴滴 APP（深链）/ 网页版（兜底）确认行程。',
    keyConfig: {
      kind: 'key',
      fields: [{ field: 'didi_key', label: '滴滴开放平台 Key（企业正式接入用）', hint: '个人使用无需填（卡片链路即可用）' }],
    },
  },
  {
    id: 'xiaohongshu',
    name: '小红书',
    desc: '搜笔记发卡片（演示数据·跳搜索词策略防404）',
    category: 'social',
    provider: 'xiaohongshu-mcp（社区开源）',
    icon: '📕',
    tone: '#FF2442',
    toolName: 'mcp_xiaohongshu',
    toolDesc:
      '小红书 MCP（演示数据·未接官方凭证）：搜笔记、找攻略。搜索后聊天里自动出现一张带「演示数据」黄角标的小红书卡片，机主点卡片直达小红书 APP 的搜索结果页（跳「搜索词」而不是跳具体笔记链接——演示数据里的链接是编的，跳搜索词永远有效）。机主说「小红书搜一下周边拍照攻略」「帮我看看小红书怎么评价这家店」时用它；结果仅供参考，接入官方凭证后自动升级真实数据。',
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
      // v3.3 三连修复（机主令「数据假+死链接+口径误导」）：跳转改三段搜索词策略——
      // a. 已装小红书 → xhsdiscover://discover/search/ 进 App 搜索页（搜这个词，
      //     不跳 xhslink.cn 短链——App 内分享短链浏览器打开大概率 404/要求进 App）；
      // b. 未装 → 系统浏览器开网页版搜索页（keyword 原样透传）；
      // c. 都失败 → 原生层如实 Toast + 重试/网页版按钮（关4兜底闭环）。
      // 关键转变（机主原则）：演示数据模式下「具体笔记链接」是编的，只有「搜索词」永远有效。
      appLink: 'xhsdiscover://discover/search/?keyword={query}',
      webUrl: 'https://www.xiaohongshu.com/search_result?keyword={query}',
      pkg: 'com.xingin.xhs', // 多商店核实（行吟信息科技）
      openText: '去小红书看笔记',
      preferAppLink: true,
    },
    transport: 'card',
    defaultOn: true,
    dataMode: 'demo',
    longDesc:
      'xiaohongshu-mcp（社区开源·演示数据）。小红书没有开放免费搜索 API——这个社区开源 MCP 拿不到真实数据，返回的笔记清单是 AI 生成的演示数据（卡片带黄角标如实标注），链接可能失效。跳转策略：点卡片进小红书 App 搜索页（跳搜索词，不跳可能 404 的具体笔记短链）；未装 App 开网页版搜索页。接入小红书官方 MCP 凭证后切换 real 数据源，角标自动消失。',
    keyConfig: { kind: 'demo' },
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    desc: '搜视频/排行榜（B站公开接口 · 真实数据）',
    category: 'video',
    provider: 'B站公开接口 + bilibili-mcp-server',
    icon: '📺',
    tone: '#FB7299',
    toolName: 'mcp_bilibili',
    toolDesc:
      '哔哩哔哩 MCP（真实数据）：搜视频、看排行榜。搜索后聊天里自动出现一张 B 站卡片，机主点卡片直达 B 站 APP 的搜索结果页。机主说「B站找个教程」「帮我搜罗翔说刑法」「B站今天有什么热门视频」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        keyword: sParam('搜索关键词，如「PS 教程」「asmr 助眠」'),
        action: sParam('search=搜视频（默认） / rank=排行榜'),
      },
      required: ['keyword'],
    },
    toolRequired: ['keyword'],
    sendsCard: true,
    card: {
      appLink: 'bilibili://search?keyword={query}',
      webUrl: 'https://search.bilibili.com/all?keyword={query}',
      pkg: 'tv.danmaku.bili', // 机主提供（B站官方包名）
      openText: '去B站看视频',
    },
    transport: 'http',
    endpoint: 'https://api.bilibili.com',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'v2.8 升级为真实数据：服务端走 B站公开接口（视频搜索 + 排行榜，buvid 引导后实测可用）——标题/UP主/播放量都是真的。接口风控时自动降级排行榜，再不可用回退前端演示口径（如实标注）。卡片深链照常直达 B 站 APP。',
    keyConfig: { kind: 'free' },
  },

  {
    id: 'train12306',
    name: '12306 火车票',
    desc: '查车次/余票（12306 官方接口 · 真实数据）',
    category: 'travel',
    provider: '12306 官方公开接口',
    icon: '🚄',
    tone: '#2A7BF6',
    toolName: 'mcp_train12306',
    toolDesc:
      '12306 火车票 MCP（真实数据）：查车次、时刻、余票。查询后聊天里自动出现一张购票卡片（出发→到达 + 日期 + 车次列表），机主点卡片直达 12306 购票页。机主说「帮我看看去上海的高铁」「下周六回老家有什么车」「明天去杭州还有票吗」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        from: sParam('出发站名，如「北京南」「上海虹桥」'),
        to: sParam('到达站名，如「杭州东」'),
        date: sParam('出发日期（可选，如「2026-12-06」；默认明天）'),
      },
      required: ['from', 'to'],
    },
    toolRequired: ['from', 'to'],
    sendsCard: true,
    card: {
      // v2.8.2：删自拼 scheme「cn.12306://」（12306 不注册该自定义 scheme）；
      // v3.1 实测：www.12306.cn/index/ HTTP 200「中国铁路12306网站」有真实内容（可查车次）
      webUrl: 'https://www.12306.cn/index/',
      pkg: 'com.MobileTicket', // 小米商店官方页核实（铁路12306 官方包名）
      openText: '去 12306 买票',
    },
    transport: 'http',
    endpoint: 'https://kyfw.12306.cn',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'v2.8 升级为真实数据：服务端直连 12306 官方余票查询（cookie 引导 + 端点重定向跟随，实测可用）——车次/时刻/历时/余票状态都是真的。「有」=有票，数字=剩余张数。官方接口偶发限流时如实报错并回退前端演示口径（如实标注）。',
    keyConfig: { kind: 'free' },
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
      // v3.1 双根修（机主实锤「装着麦当劳App却被送去浏览器看白屏」）：
      // ① https 链接不再赌 App Links 自动验证（assetlinks 服务器侧不可控）——原生层主动
      //    探测已装 App（queryIntentActivities + 包名映射）→ ACTION_VIEW + setPackage
      //    强制拉起（com.mcdonalds.gma，机主提供包名）；未装 → 系统浏览器开 fallback；
      // ② fallback 换血：index/Food/food 实测 HTTP 200 空壳（0 字节无 title，App 专用
      //    路由页依赖 App 内环境）——换官网首页（实测「麦当劳官网」1.5 万字节真实内容）。
      //    v3.1 铁律：所有 fallback 必须「浏览器打开有真实内容」才允许配置。
      webUrl: 'https://www.mcdonalds.com.cn/',
      pkg: 'com.mcdonalds.gma', // 机主提供（麦当劳中国官方包名）
      openText: '去麦当劳下单',
    },
    transport: 'card',
    defaultOn: false,
    dataMode: 'demo',
    longDesc:
      '麦当劳官方 MCP（mcp.mcd.cn——网关在线，MCP 路径需官方鉴权，实测匿名 404 需 appId/token）。当前以点餐卡片链路运行（演示数据·黄角标如实标注）：AI 按餐品出菜单/订单 → 自动发麦当劳跳转卡片 → 机主点卡片在系统浏览器打开官方点餐页（已装 App 系统会提示用 App 打开）。配置官方凭证后升级真实下单链路。',
    keyConfig: { kind: 'demo' },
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
      // v2.8.2：run.waimai.meituan.com 沙箱实测 DNS 解析失败 → 换美团外卖官方主域
      // （v3.1 实测 HTTP 200「美团外卖」2.8 万字节真实内容）
      webUrl: 'https://waimai.meituan.com/',
      pkg: 'com.sankuai.meituan', // 机主提供（美团官方包名）
      openText: '去美团跑腿下单',
    },
    transport: 'card',
    defaultOn: true,
    dataMode: 'demo',
    longDesc:
      '美团官方开源跑腿 Skill（github.com/meituan/MT-Paotui-For-Client——机主拍板：美团单独走 Skill 通道不走 MCP）。运行模式：AI 解析买/送诉求出订单卡片（物品+地址+跑腿费，演示口径如实标注）→ 机主点卡片跳美团跑腿（imeituan 深链）或 H5 下单页。',
    keyConfig: {
      kind: 'auth',
      authHint: '官方开源 Skill（MT-Paotui-For-Client）· 首次使用时扫码授权',
      authUrl: 'https://github.com/meituan/MT-Paotui-For-Client',
    },
  },




  {
    id: 'weather',
    name: '天气',
    desc: '实时天气+3天预报+穿衣建议（Open-Meteo · 真实数据）',
    category: 'life',
    provider: 'Open-Meteo（免费无 Key）',
    icon: '⛅',
    tone: '#0095FF',
    toolName: 'mcp_weather',
    toolDesc:
      '天气 MCP（真实数据）：查任意城市实时天气、未来 3 天预报、穿衣出行建议，并自动发一张天气卡片。机主说「今天天气怎么样」「明天北京冷不冷」「上海周末适合出门吗」「出差去杭州带什么衣服」时用它——气温湿度风速都是真实数据。',
    toolParams: {
      type: 'object',
      properties: {
        city: sParam('城市名，如「北京」「上海」「杭州」'),
      },
      required: ['city'],
    },
    toolRequired: ['city'],
    sendsCard: true,
    card: {
      webUrl: 'https://tianqi.moji.com/',
      openText: '看天气详情',
    },
    transport: 'http',
    endpoint: 'https://api.open-meteo.com',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'v2.8 新接入：Open-Meteo 免费无 Key（开源气象数据聚合，实测可用）。城市名→经纬度→实时天气+3天预报+穿衣建议，全链路真实数据。卡片可点「刷新」实时更新。天气数据也是早安简报的数据源之一。',
    keyConfig: { kind: 'free' },
  },
  {
    id: 'hotlist',
    name: '全网热搜',
    desc: '微博/知乎/头条热榜（实时真实数据）',
    category: 'news',
    provider: '60s.viki.moe（开源聚合）',
    icon: '🔥',
    tone: '#FF3B30',
    toolName: 'mcp_hotlist',
    toolDesc:
      '全网热搜 MCP（真实数据）：看微博热搜、知乎热榜、今日头条热榜，一榜一张卡片。机主说「今天有什么热搜」「微博热搜第一是什么」「知乎大家在讨论什么」「最近有什么大事」时用它——榜单是实时抓取的真实数据。',
    toolParams: {
      type: 'object',
      properties: {
        source: sParam('weibo=微博热搜（默认） / zhihu=知乎热榜 / toutiao=今日头条 / all=三榜聚合'),
      },
      required: [],
    },
    toolRequired: [],
    sendsCard: true,
    card: {
      webUrl: 'https://s.weibo.com/top/summary',
      openText: '去看完整热榜',
    },
    transport: 'http',
    endpoint: 'https://60s.viki.moe',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'v2.8 新接入：60s.viki.moe 开源聚合接口（免费无 Key，实测可用）。微博/知乎/头条三榜实时数据，热度值真实。卡片可点「刷新」拉最新榜单。AIHOT 负责垂直的 AI 领域热点，本 MCP 负责大众全网热搜，两者互补。',
    keyConfig: { kind: 'free' },
  },
  {
    id: 'express',
    name: '快递查询',
    desc: '输单号查物流轨迹（快递100 · 真实数据）',
    category: 'life',
    provider: '快递100 公开查询',
    icon: '📦',
    tone: '#FF8C00',
    toolName: 'mcp_express',
    toolDesc:
      '快递物流 MCP（真实数据）：输入快递单号查物流轨迹（到哪了/什么时候更新），支持顺丰/中通/圆通/韵达/申通/京东/EMS/德邦/极兔，公司未知时自动探测。机主说「帮我查下快递到哪了」「SF1234567890123 这个件到哪了」「我的快递怎么还不来」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        number: sParam('快递单号，如「SF1562628977493」'),
        company: sParam('快递公司（可选，如「顺丰」；不填自动探测）'),
      },
      required: ['number'],
    },
    toolRequired: ['number'],
    sendsCard: true,
    card: {
      webUrl: 'https://www.kuaidi100.com/',
      openText: '去快递100看全程',
    },
    transport: 'http',
    endpoint: 'https://www.kuaidi100.com',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'v2.8 新接入：快递100 公开查询接口（免费无 Key，实测可用）。未填公司时按顺丰/中通/圆通/韵达/申通/京东/EMS/德邦/极兔逐个探测，返回真实物流轨迹（时间+节点）。单号未揽收或查不到时如实说明。卡片可点「刷新」查最新轨迹。',
    keyConfig: { kind: 'free' },
  },
  {
    id: 'exchange',
    name: '汇率换算',
    desc: '实时汇率+金额换算（欧洲央行 · 真实数据）',
    category: 'life',
    provider: 'frankfurter.dev（欧洲央行数据）',
    icon: '💱',
    tone: '#30B0C7',
    toolName: 'mcp_exchange',
    toolDesc:
      '汇率换算 MCP（真实数据）：查实时汇率、把金额在币种间换算（美元/欧元/日元/英镑/港币/韩元 等主流货币与人民币互查）。机主说「美元汇率多少」「1000 日元是多少人民币」「帮我把 500 美元换算成人民币」时用它——牌价来自欧洲央行。',
    toolParams: {
      type: 'object',
      properties: {
        from: sParam('源币种代码（默认 USD），如 USD/EUR/JPY/GBP/HKD/KRW'),
        to: sParam('目标币种代码（默认 CNY）'),
        amount: sParam('金额（可选，如 1000；填了直接给出换算结果）'),
      },
      required: [],
    },
    toolRequired: [],
    sendsCard: true,
    card: {
      webUrl: 'https://www.boc.cn/sourcedb/whpj/',
      openText: '看银行实时牌价',
    },
    transport: 'http',
    endpoint: 'https://api.frankfurter.dev',
    defaultOn: true,
    dataMode: 'real',
    longDesc:
      'v2.8 新接入：frankfurter.dev（免费无 Key，欧洲央行牌价，实测可用）。主流币种实时汇率+金额换算，非央行牌价币种（加密货币/卢布等）如实报不支持。实际兑换以银行结算价为准（工具结果里也注明）。',
    keyConfig: { kind: 'free' },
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
  life: '生活工具',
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
  'life',
];
