/**
 * ============================================================================
 * MCP注册表（v4.2 · 机主令「接官方 MCP 真实数据」）—— 纯数据模块，客户端/服务端共用
 * ============================================================================
 *
 * v4.2 官方数据通道（机主调研实证）：
 *   - 麦当劳升级 transport='mcp'：官方 https://mcp.mcd.cn（根路径即端点，Streamable
 *     HTTP + Bearer Token，open.mcd.cn/mcp 手机号免费申请，33 个工具含真实点餐
 *     下单，600 次/分钟）。配了 Token = 真实菜单/下单数据；没配 = 自动回落卡片
 *     链路（深链 mcdapp:// + 包名 com.mcdonalds.gma.cn 拉起 App，未装降级官网）；
 *   - 新增小红书：xpzouying/xiaohongshu-mcp 自部署（Docker 端口 18060，端点 /mcp，
 *     Cookie 登录），搜索/看笔记/发布/评论全套真实数据；卡片深链 xhsdiscover:// 直达
 *     小红书 App 搜索页；
 *   - 卡片深链实证修正保留（v4.1）：mcdapp:// + com.mcdonalds.gma.cn（中国版包名）。
 *
 * v4.0 大精简（机主令原文）保留：
 *   - 删除的 7 个 MCP 与两个分类不回潮；「演示数据」等营销标签不回潮。
 *
 * 每个接入的第三方 MCP 服务一张「身份证」：
 *   - MCP App（主屏独立应用）：按本表渲染 已启用/未启用 两个分页的开关列表 +
 *     keyConfig 的接入配置区（Token/端点/Cookie 可填可存可测）；
 *   - phone-tools.buildPhoneTools()：按开关把 toolName 注册进 FC 工具数组；
 *   - mcp-client.execMcpTool()：按 transport 走对应通道执行；
 *   - 需要发卡片的 MCP：AI 一调用，卡片自动发进聊天，点击经三级路由原样透传。
 *
 * 通道类型（transport）：
 *   - 'http'  服务端代理直连外部公开接口（weather / bilibili——免费无 Key，真实数据）
 *   - 'card'  卡片链路（无真实数据通道时——AI 出卡片，机主点卡片跳官方渠道）
 *   - 'mcp'   官方 MCP 数据通道（麦当劳 mcp.mcd.cn / 小红书自部署——Streamable HTTP
 *             + Token/Cookie，服务端 streamable-mcp.ts 执行；Key 未配时按
 *             mcpNoKeyFallback 决定回落策略）
 */

// ---------------- 类型 ----------------

export type McpCategory = 'food' | 'video' | 'life';
export type McpTransport = 'http' | 'card' | 'mcp';

/** transport='mcp' 且 Key 未配置时的回落策略：'card'=发卡片链路（麦当劳）；
 *  'fail'=如实失败引导去配置（小红书——没有可回落的卡片链路） */
export type McpNoKeyFallback = 'card' | 'fail';

/** 卡片跳转配置：链接原样交给 card-link-router —— 原生 Intent 主动探测
 *  + setPackage 强制拉起已装 App → 未装走系统浏览器开官方页。 */
export interface McpCardConfig {
  /** APP 深链 scheme（仅限真实注册白名单） */
  appLink?: string;
  /** 网页版链接模板（{query} 占位符替换搜索词）——必须「浏览器打开有真实内容」 */
  webUrl: string;
  /** 目标 App 包名：https 链接主动探测已装 → setPackage(pkg) 强制拉起 */
  pkg?: string;
  /** 备选包名（同应用国内/国际双包名场景） */
  pkgAlt?: string;
  /** 卡片按钮文案 */
  openText?: string;
  /** true = 跳转优先走 appLink，https 作为未装 App 的降级兜底 */
  preferAppLink?: boolean;
}

export interface McpAppDef {
  /** 唯一 id（也是工具名后缀：mcp_<id>） */
  id: string;
  /** 显示名 */
  name: string;
  /** 一句话说明 */
  desc: string;
  category: McpCategory;
  /** 官方来源（详情页「提供方」行） */
  provider: string;
  /** emoji 图标（卡片+开关列表圆角图标块） */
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
  /** 调用后是否发跳转卡片进聊天 */
  sendsCard: boolean;
  card: McpCardConfig;
  transport: McpTransport;
  /** transport='http'/'mcp' 时的外部端点（mcp-proxy 服务端用；xhs 的端点可被接入配置覆盖） */
  endpoint?: string;
  /** transport='mcp'：Key 未配置时的回落（mcd=card / xhs=fail） */
  noKeyFallback?: McpNoKeyFallback;
  /** 默认开关 */
  defaultOn: boolean;
  /** 详情页说明 */
  longDesc: string;
  /**
   * Key 配置：kind='key' 需要 Key（输入框+保存）；kind='free' 免费无需配置；
   * 缺省 = 不渲染 Key 区。
   */
  keyConfig?: {
    kind: 'key' | 'free';
    /** 接入配置字段（MCP App 详情页「接入配置」区渲染输入框） */
    fields?: Array<{
      field: string;
      label: string;
      /** 输入形态（password 脱敏显示） */
      input?: 'text' | 'password';
      applyUrl?: string;
      applyText?: string;
      hint?: string;
    }>;
  };
}

// ---------------- 工具参数 schema 快捷构造 ----------------

function sParam(desc: string): Record<string, unknown> {
  return { type: 'string', description: desc };
}

// ---------------- MCP清单（v4.2：4 个 · 全部真实可连接） ----------------

export const MCP_APPS: McpAppDef[] = [
  {
    id: 'weather',
    name: '天气',
    desc: '查城市实时天气 + 3 天预报 + 穿衣建议',
    category: 'life',
    provider: 'Open-Meteo',
    icon: '⛅',
    tone: '#0095FF',
    toolName: 'mcp_weather',
    toolDesc:
      '天气 MCP：查任意城市实时天气、未来 3 天预报、穿衣出行建议，并自动发一张天气卡片（可点「刷新」实时更新）。机主说「今天天气怎么样」「明天北京冷不冷」「上海周末适合出门吗」「出差去杭州带什么衣服」时用它。',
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
    longDesc: '城市名 → 经纬度 → 实时天气 + 3 天预报 + 穿衣建议。卡片可点「刷新」实时更新，也是早安简报的数据源之一。',
    keyConfig: { kind: 'free' },
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    desc: '搜视频 / 看排行榜，卡片直达 B 站',
    category: 'video',
    provider: '哔哩哔哩公开接口',
    icon: '📺',
    tone: '#FB7299',
    toolName: 'mcp_bilibili',
    toolDesc:
      '哔哩哔哩 MCP：搜视频、看排行榜。搜索后聊天里自动出现一张 B 站卡片，机主点卡片直达 B 站 APP 的搜索结果页。机主说「B站找个教程」「帮我搜罗翔说刑法」「B站今天有什么热门视频」时用它。',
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
      pkg: 'tv.danmaku.bili',
      openText: '去B站看视频',
    },
    transport: 'http',
    endpoint: 'https://api.bilibili.com',
    defaultOn: true,
    longDesc: '视频搜索 + 排行榜：标题/UP主/播放量都是接口返回的真实数据。卡片深链直达 B 站 APP 搜索页。',
    keyConfig: { kind: 'free' },
  },
  {
    id: 'mcd',
    name: '麦当劳',
    desc: '官方真实菜单 / 点餐下单（mcp.mcd.cn），卡片直达 App',
    category: 'food',
    provider: '麦当劳 mcp.mcd.cn（官方）',
    icon: '🍔',
    tone: '#FFBC00',
    toolName: 'mcp_mcd',
    toolDesc:
      '麦当劳 MCP（官方通道）：查菜单、营养、附近门店、优惠券，真实点餐下单。action=menu 查菜单（可带 item 关键词）/ order 点餐（item 餐品名）/ store 附近门店 / coupon 优惠券 / nutrition 营养 / tools 列出官方全部工具。也可 tool=官方工具名 + params=JSON 参数直连任意官方工具（工具清单用 action=tools 查看）。点餐后发点餐卡片，机主点卡片直达麦当劳 App 下单。机主说「帮我点个巨无霸套餐」「麦当劳有什么新品」「附近麦当劳在哪」「麦当劳有什么优惠」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('menu=查菜单（默认） / order=点餐 / store=附近门店 / coupon=优惠券 / nutrition=营养 / tools=列出官方全部工具'),
        item: sParam('餐品名/关键词（如「巨无霸套餐」「麦辣鸡腿堡」「低卡」）'),
        tool: sParam('直连模式：官方工具名（action=tools 可看全部 33 个），填了就跳过映射直连该工具'),
        params: sParam('直连模式：该工具的参数 JSON 字符串，如 {"keyword":"巨无霸","limit":10}'),
      },
      required: ['action'],
    },
    toolRequired: ['action'],
    sendsCard: true,
    card: {
      /* v4.1 深链实证修正（官方 APK AndroidManifest 解析：cdn.mcd.cn/cma/download/app-release.apk）：
       * 中国版包名 com.mcdonalds.gma.cn（原登记 com.mcdonalds.gma 是国际版包名，中国区
       * 应用宝/官方渠道均为 .cn 后缀）；URL scheme mcdapp://（LaunchActivity 注册，任意
       * 路径可拉起）。preferAppLink=true：点卡片原生 Intent 直抛 mcdapp:// 拉起麦当劳 App，
       * 未装时 1.5s 探测降级官网点餐页 */
      appLink: 'mcdapp://',
      webUrl: 'https://www.mcdonalds.com.cn/',
      pkg: 'com.mcdonalds.gma.cn',
      pkgAlt: 'com.mcdonalds.gma',
      preferAppLink: true,
      openText: '去麦当劳下单',
    },
    transport: 'mcp',
    endpoint: 'https://mcp.mcd.cn',
    noKeyFallback: 'card',
    defaultOn: true,
    longDesc:
      '官方数据通道：mcp.mcd.cn（Streamable HTTP + Bearer Token，33 个工具含真实点餐下单）。在接入配置里填 open.mcd.cn 免费申请的 Token 后，菜单/营养/门店/优惠券/下单全部走官方真实数据；未配置 Token 时自动回落卡片链路（点卡片已装 App 直接拉起，未装开官网点餐页）。订单在麦当劳官方渠道内完成，支付安全可靠。',
    keyConfig: {
      kind: 'key',
      fields: [
        {
          field: 'token',
          label: 'MCP Token',
          input: 'password',
          applyUrl: 'https://open.mcd.cn/mcp',
          applyText: '去 open.mcd.cn 免费申请',
          hint: '手机号验证码登录 → 控制台 → 激活 → 生成 Token；配好即走官方真实菜单/下单数据',
        },
      ],
    },
  },
  {
    id: 'xhs',
    name: '小红书',
    desc: '搜笔记 / 看笔记 / 发布评论（自部署），卡片直达小红书',
    category: 'life',
    provider: 'xpzouying/xiaohongshu-mcp（自部署）',
    icon: '📕',
    tone: '#FF2442',
    toolName: 'mcp_xhs',
    toolDesc:
      '小红书 MCP：搜索笔记、看笔记详情、发布笔记/评论（xpzouying/xiaohongshu-mcp 自部署真实数据）。keyword 搜笔记（默认 action=search）；action=feed 看笔记（keyword/link 填笔记链接）；action=tools 列出全部可用工具。也可 tool=工具名 + params=JSON 直连任意工具（search_feeds 搜笔记 / get_feed 看笔记 / publish_content 发笔记 / publish_comment 评论——发布类必须用直连模式明确参数）。搜索后发小红书卡片，机主点卡片直达小红书 App 搜索页。机主说「小红书搜冬季穿搭」「帮我看看这篇小红笔记」「发一篇小红书」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('search=搜笔记（默认） / feed=看笔记详情 / tools=列出全部工具'),
        keyword: sParam('搜索关键词或笔记链接，如「冬季穿搭」「东京旅行攻略」'),
        tool: sParam('直连模式：工具名（如 search_feeds / get_feed / publish_content / publish_comment），填了就直连该工具'),
        params: sParam('直连模式：工具参数 JSON 字符串，如 {"keyword":"穿搭","limit":10}'),
      },
      required: ['keyword'],
    },
    toolRequired: ['keyword'],
    sendsCard: true,
    card: {
      /* v3.3 搜索词策略：xhsdiscover:// 带关键词（永远有效），webUrl 小红书网页搜索页
       * 兑底；包名 com.xingin.xhs（小红书中国版包名，公开资料佐证） */
      appLink: 'xhsdiscover://discover/search/?keyword={query}',
      webUrl: 'https://www.xiaohongshu.com/search_result?keyword={query}',
      pkg: 'com.xingin.xhs',
      preferAppLink: true,
      openText: '去小红书看',
    },
    transport: 'mcp',
    endpoint: 'http://127.0.0.1:18060/mcp',
    noKeyFallback: 'fail',
    defaultOn: false,
    longDesc:
      '自部署数据通道：xpzouying/xiaohongshu-mcp（Docker 部署端口 18060，MCP 端点 /mcp，需小红书账号 Cookie 登录——部署侧挂载 cookies.json）。在接入配置里填服务端点后，搜笔记/看笔记/发布/评论全部走真实数据；搜索结果卡片深链直达小红书 App 搜索页。',
    keyConfig: {
      kind: 'key',
      fields: [
        {
          field: 'endpoint',
          label: '服务端点',
          input: 'text',
          hint: 'Docker 部署后默认 http://127.0.0.1:18060/mcp（docker run -d -p 18060:18060 xpzouying/xiaohongshu-mcp）',
        },
        {
          field: 'cookie',
          label: '小红书 Cookie（选填）',
          input: 'password',
          hint: '部署侧已配 cookies.json 可留空；填了将随请求透传（适合网关型部署）',
        },
      ],
    },
  },
];

// ---------------- 查询工具（客户端/服务端共用） ----------------

/** id → 定义 */
export function mcpAppById(id: string): McpAppDef | undefined {
  return MCP_APPS.find((a) => a.id === id);
}

// ---------------- v4.3 工具清单单一事实源（机主令「删了的 MCP 不许再进 AI 的嘴」） ----------------

/**
 * 工具注册表版本号（单一事实源版本戳）：
 * MCP_APPS 增删/变更时递增。客户端 mcp-truth.ts 对比本地记录的版本，不一致即触发
 * 「三个同步点」：清 Memory 毒记忆 + 刷新教学清单 + 校验器按新名单拦截。
 */
export const MCP_TRUTH_VERSION = 'v4.3';

/**
 * 已删除的 MCP 能力词（v4.0 大精简 + 历轮下线的服务名/品牌词）：
 * ——用途（三处，全部只消费这一份名单）：
 *   1. 校验器：AI 回复里「无否定语境地提及」这些词（假装在用/声称可用）→ 拦截重生成；
 *   2. Memory 清理：知识图谱三元组 + 记忆碎片里提及这些词的「工具可用性」毒事实 → 软删除；
 *   3. 教学块：明确告诉 AI 这些服务已下线，机主要时如实说「没接上」。
 * ——误杀防护：词命中≠违规。detectRemovedMcpMention 只在同句出现使用承诺/谎报/可用性
 *   声称且无否定豁免（没接/未接入/暂不支持…）时才判违规——「瑞幸现在没接上哦」是正确话术。
 * ——「美团」不在名单：站内美团 App 是真实能力；「知识图谱」不在名单：内部记忆通道仍真实存在。
 */
export const REMOVED_MCP_TERMS: readonly string[] = [
  '瑞幸',
  'luckin',
  '跑腿',
  '滴滴',
  '12306',
  '火车票',
  '高铁票',
  '车次',
  '高德',
  '百度地图',
  '腾讯地图',
  '快递查询',
  '快递单号',
  '汇率',
  '热搜',
  '热榜',
  '全网热搜',
  '联网搜索',
  '微信读书',
  'AIHOT',
  '途牛',
  '飞常准',
  '滴答清单',
  '滴答',
  '百度网盘',
  'Playwright',
];

/** 当前真实 MCP 能力中文名（教学块/nudge 话术拼装用；以 MCP_APPS 为唯一源头） */
export function realMcpLabels(): string {
  return MCP_APPS.map((a) => a.name).join('、');
}

/** 工具名 → 定义（execWebTool 分发用） */
export function mcpAppByToolName(toolName: string): McpAppDef | undefined {
  return MCP_APPS.find((a) => a.toolName === toolName);
}

/** 分类中文名 */
export const MCP_CATEGORY_LABELS: Record<McpCategory, string> = {
  food: '餐饮点餐',
  video: '视频平台',
  life: '生活工具',
};

/** 展示顺序（分类） */
export const MCP_CATEGORY_ORDER: McpCategory[] = ['food', 'video', 'life'];
