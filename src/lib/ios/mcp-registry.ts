/**
 * ============================================================================
 * MCP注册表（v4.0 · 机主令「MCP 精简行动」）—— 纯数据模块，客户端/服务端共用
 * ============================================================================
 *
 * v4.0 大精简（机主令原文）：
 *   - 删除：全网热搜 / 联网搜索 / 12306 火车票 / 滴滴打车 / 高德地图 / 快递查询 /
 *     汇率换算 7 个 MCP，以及「记忆知识」「外卖到家」两个分类（知识图谱、瑞幸、
 *     美团跑腿一并下线）；
 *   - 保留的都是真实可连接的服务：天气（Open-Meteo 免费无 Key）、哔哩哔哩
 *     （B站公开接口）、麦当劳（官方点餐卡片链路，点卡片直达 App/官网下单）；
 *   - 外卖互斥机制整体移除（delivery 分类已不存在，内置美团/淘宝通道恢复常开）；
 *   - 「演示数据」「真实数据」「官方/免费直连」等营销标签全部移除。
 *
 * 每个接入的第三方 MCP 服务一张「身份证」：
 *   - MCP App（主屏独立应用）：按本表渲染 已启用/未启用 两个分页的开关列表；
 *   - phone-tools.buildPhoneTools()：按开关把 toolName 注册进 FC 工具数组；
 *   - mcp-client.execMcpTool()：按 transport 走对应通道执行；
 *   - 需要发卡片的 MCP：AI 一调用，卡片自动发进聊天，点击经三级路由原样透传。
 *
 * 通道类型（transport）：
 *   - 'http'  服务端代理直连外部公开接口（weather / bilibili——免费无 Key，真实数据）
 *   - 'card'  卡片+点餐链路（麦当劳——AI 出菜单/订单卡片，机主点卡片跳官方渠道下单）
 */

// ---------------- 类型 ----------------

export type McpCategory = 'food' | 'video' | 'life';
export type McpTransport = 'http' | 'card';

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
  /** transport='http' 时的外部端点（mcp-proxy 服务端用） */
  endpoint?: string;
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
    fields?: Array<{
      field: string;
      label: string;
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

// ---------------- MCP清单（v4.0：3 个 · 全部真实可连接） ----------------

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
    desc: '看菜单 / 点餐出卡片，直达官方渠道下单',
    category: 'food',
    provider: '麦当劳 mcp.mcd.cn',
    icon: '🍔',
    tone: '#FFBC00',
    toolName: 'mcp_mcd',
    toolDesc:
      '麦当劳 MCP：看菜单、点餐。点餐后聊天里自动出现一张麦当劳点餐卡片（餐品明细+订单），机主点卡片直达麦当劳 APP 下单页（已装 App 强制拉起，未装开官网点餐页）。机主说「帮我点个巨无霸套餐」「麦当劳有什么新品」「想吃麦当劳」时用它。',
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
    transport: 'card',
    defaultOn: true,
    longDesc: '点餐链路：AI 按餐品出菜单/订单卡片 → 机主点卡片 → 已装麦当劳 App 直接拉起到下单页，未装则开官网点餐页。订单在麦当劳官方渠道内完成，支付安全可靠。',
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

/** 分类中文名 */
export const MCP_CATEGORY_LABELS: Record<McpCategory, string> = {
  food: '餐饮点餐',
  video: '视频平台',
  life: '生活工具',
};

/** 展示顺序（分类） */
export const MCP_CATEGORY_ORDER: McpCategory[] = ['food', 'video', 'life'];
