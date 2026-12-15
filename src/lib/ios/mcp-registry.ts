/**
 * ============================================================================
 * MCP注册表（v4.4 · 机主令「删B站+接抖音+小红书免部署」）—— 纯数据模块，客户端/服务端共用
 * ============================================================================
 *
 * v4.4 变更（机主令三连）：
 *   - 删除哔哩哔哩：机主实测 AI 用不了 → MCP_TRUTH_VERSION v4.3→v4.4 触发三同步
 *     （Memory 清理 + 教学块 + 校验器），REMOVED_MCP_TERMS 补 B站/哔哩哔哩/bilibili
 *     词——AI 再声称「我帮你去B站搜」一律拦截重生成，如实说「B站通道删掉了」；
 *   - 新增抖音（video 类接棒）：Evil0ctal/Douyin_TikTok_Download_API（21.7k★）
 *     自部署 REST 通道（免登录访客池）：视频链接解析/评论列表/作者主页/作者视频
 *     真实数据；卡片深链 snssdk1128:// 直达抖音 App 搜索页；
 *   - 小红书免部署改托管：SocialDataX 云端托管端点 https://mcp.socialdatax.com/xhs/mcp
 *     （Streamable HTTP + Bearer API Key，socialdatax.com/ai 申请，44 工具实测在线）
 *     ——机主不再需要 Docker 自部署；仍保留 xpzouying 自部署兼容（自填端点+Cookie）。
 *   - 麦当劳三点改造（路由铁律/深链分流/付款确认页）见 mcp-client execMcd。
 *
 * v4.2 官方数据通道（保留）：
 *   - 麦当劳 transport='mcp'：官方 https://mcp.mcd.cn（Streamable HTTP + Bearer
 *     Token，open.mcd.cn/mcp 免费申请）。配了 Token = 真实菜单/下单数据；没配 =
 *     自动回落卡片链路（深链 mcdapp:// + 包名 com.mcdonalds.gma.cn 拉起 App，
 *     未装降级官网点餐页）；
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
 *   - 'http'  服务端代理直连外部公开/自部署 REST 接口（weather / douyin，真实数据）
 *   - 'card'  卡片链路（无真实数据通道时——AI 出卡片，机主点卡片跳官方渠道）
 *   - 'mcp'   官方/托管 MCP 数据通道（麦当劳 mcp.mcd.cn / 小红书 SocialDataX 托管——
 *             Streamable HTTP + Token/API Key，服务端 streamable-mcp.ts 执行；
 *             Key 未配时按 mcpNoKeyFallback 决定回落策略）
 */

// ---------------- 类型 ----------------

export type McpCategory = 'food' | 'video' | 'life';
export type McpTransport = 'http' | 'card' | 'mcp';

/** transport='mcp' 且 Key 未配置时的回落策略：'card'=发卡片链路（麦当劳）；
 *  'fail'=如实失败引导去配置（小红书——托管通道需 API Key，没有可回落的卡片链路） */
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

// ---------------- MCP清单（v4.4：5 个 · 全部真实可连接） ----------------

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
    /* v4.4 新增（机主令「添加抖音」）：Evil0ctal/Douyin_TikTok_Download_API（21.7k★）
     * 自部署 REST 通道——免登录访客池（headless 浏览器自动铸造访客身份），
     * 视频链接解析/评论/作者主页/作者视频列表全部真实数据；抖音关键词搜索需
     * 登录态（官方 2483 风控），访客池搜不了——如实失败并引导贴视频链接。 */
    id: 'douyin',
    name: '抖音',
    desc: '解析抖音视频链接 / 看评论 / 查作者（真实数据）',
    category: 'video',
    provider: 'Evil0ctal/Douyin_TikTok_Download_API（自部署）',
    icon: '🎬',
    tone: '#FE2C55',
    toolName: 'mcp_douyin',
    toolDesc:
      '抖音 MCP（真实数据通道）：解析抖音视频/分享链接拿标题、作者、点赞评论数、无水印地址；查某条视频的评论列表；查作者主页和 TA 发的视频列表。action=parse 解析视频链接（默认，link 填抖音视频/分享链接）；action=comments 看视频评论（link 填视频链接，cursor/count 翻页）；action=user 查作者主页（link 填作者主页链接或 sec_user_id）；action=posts 看作者视频列表；action=search 按关键词搜（注：抖音关键词搜索需要登录态，访客池可能搜不了，失败时如实告诉机主并请 TA 贴视频链接）。机主发抖音链接让你看、问「这条抖音什么内容」「视频底下评论说什么」「这个博主发了什么」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('parse=解析视频链接（默认） / comments=看视频评论 / user=查作者主页 / posts=作者视频列表 / search=关键词搜索'),
        link: sParam('抖音视频/分享/作者页链接，如 https://v.douyin.com/xxxx 或 https://www.douyin.com/video/xxxx；也可填 sec_user_id（action=user/posts 时）'),
        keyword: sParam('搜索关键词（action=search 时用）'),
        cursor: sParam('翻页游标（评论/作者视频列表翻页，首页不填）'),
        count: sParam('每页数量（评论/列表，默认 20，最大 50）'),
      },
      required: ['link'],
    },
    toolRequired: ['link'],
    sendsCard: true,
    card: {
      /* 抖音深链实证：snssdk1128:// 为抖音主 scheme（搜索页 search_result 带关键词）；
       * 网页版搜索页 douyin.com/search/{query} 实测 200；包名 com.ss.android.ugc.aweme */
      appLink: 'snssdk1128://search_result?keyword={query}',
      webUrl: 'https://www.douyin.com/search/{query}',
      pkg: 'com.ss.android.ugc.aweme',
      preferAppLink: true,
      openText: '去抖音看',
    },
    transport: 'http',
    endpoint: 'http://127.0.0.1:8000',
    defaultOn: true,
    longDesc:
      '自部署真实数据通道：Evil0ctal/Douyin_TikTok_Download_API（GitHub 21.7k★，docker compose 部署，REST /api/v1，免登录访客池自动铸造访客身份）。部署后在本页接入配置填服务端点（默认 http://127.0.0.1:8000）+ API Key（dtk_ 开头，实例开启公开端点时可留空）即可用：解析视频链接/查评论/查作者全部真实数据。注意：抖音关键词搜索需要登录态，访客池搜不了（官方 2483 风控），失败时会如实提示贴链接解析。',
    keyConfig: {
      kind: 'key',
      fields: [
        {
          field: 'endpoint',
          label: '服务端点',
          input: 'text',
          applyUrl: 'https://github.com/Evil0ctal/Douyin_TikTok_Download_API',
          applyText: '看部署文档（GitHub 21.7k★）',
          hint: 'docker compose 部署后默认 http://127.0.0.1:8000（REST /api/v1，免登录访客池）',
        },
        {
          field: 'apiKey',
          label: 'API Key（选填）',
          input: 'password',
          hint: 'dtk_ 开头（部署实例「Access › API keys」生成；实例开启公开端点时可留空）',
        },
      ],
    },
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
      '麦当劳 MCP（官方通道）：查菜单、营养、附近门店、优惠券，真实点餐下单。action=order 点餐（item 餐品名，可多个顿号分隔；说「外送/麦乐送」走外送，缺省到店取餐）——【一次调用走完整链】：系统自动按定位/联机档案坐标选最近营业门店→菜单匹配品名（没指定品名则点招牌组合）→真实下单→发【付款确认卡】（品项/金额/订单号/去付款按钮，点卡直达官方支付页），你不需要分步查门店查菜单，也绝不说「等一下/安排上了」；action=menu 查菜单（可带 item 关键词）/ store 附近门店 / coupon 优惠券 / nutrition 营养 / tools 列出官方全部工具；也可 tool=官方工具名 + params=JSON 直连任意官方工具。点单自动带机主口味偏好（savePreference 存的）。机主说「帮我点个巨无霸套餐」「点个麦当劳外卖」「附近麦当劳在哪」「麦当劳有什么优惠」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('menu=查菜单（默认） / order=点餐下单（一次调用走完整链：选门店→选品→真实下单→发付款卡） / store=附近门店 / coupon=优惠券 / nutrition=营养 / tools=列出官方全部工具'),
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
       * 未装时 1.5s 探测降级官方点餐页。
       * v6.0：webUrl 由 www.mcdonalds.com.cn（官网菜单页 /index/Food/food 已渲染空白、
       * 打不开）换成 mcd.cn（官方网上订餐站，实测可正常渲染登录下单） */
      appLink: 'mcdapp://',
      webUrl: 'https://mcd.cn/',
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
      '官方数据通道：mcp.mcd.cn（Streamable HTTP + Bearer Token，33 个工具含真实点餐下单）。在接入配置里填 open.mcd.cn 免费申请的 Token 后，菜单/营养/门店/优惠券/下单全部走官方真实数据；未配置 Token 时自动回落卡片链路（点卡片已装 App 直接拉起，未装开官网点餐页）。路由铁律：本 MCP 开启时，所有麦当劳/点外卖意图一律且只能走 mcp_mcd——不走站内网站外卖、不发普通网页链接；仅当 Token 未配置或通道故障时降级卡片链路并说明原因。v4.9.42 自动点单：action=order 一次调用走完整链（定位/地址权限选最近营业门店→菜单匹配→真实下单），卡片链接直达官方支付页（m.mcd.cn 支付页，装了 App 会拉起 App）；付款动作留在机主手里，支付安全由官方渠道承担。',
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
    /* v4.4 免部署化（机主令「找部署好的，不需要部署的」）：SocialDataX 云端托管端点
     * https://mcp.socialdatax.com/xhs/mcp（实测在线，initialize 200ms / tools/list 44
     * 工具免鉴权可列，调用按点数计费）。托管通道只需 API Key（socialdatax.com/ai
     * 申请）；仍兼容 xpzouying 自部署（改端点+挂 Cookie）。 */
    id: 'xhs',
    name: '小红书',
    desc: '搜笔记 / 看笔记 / 看评论（云端托管免部署），卡片直达小红书',
    category: 'life',
    provider: 'SocialDataX 云端托管（socialdatax.com）',
    icon: '📕',
    tone: '#FF2442',
    toolName: 'mcp_xhs',
    toolDesc:
      '小红书 MCP（云端托管真实数据）：搜索笔记、看笔记详情和评论。keyword 搜笔记（默认 action=search）；action=feed 看笔记详情（keyword/link 填笔记链接）；action=comments 看笔记评论（keyword/link 填笔记链接）；action=tools 列出全部可用工具。也可 tool=工具名 + params=JSON 直连任意工具（xhs_search_notes 搜笔记 / xhs_get_note_detail 看笔记 / xhs_get_note_comments 看评论）。搜索后发小红书卡片，机主点卡片直达小红书 App 搜索页。机主说「小红书搜冬季穿搭」「帮我看看这篇小红书笔记」「评论区都怎么说」时用它。',
    toolParams: {
      type: 'object',
      properties: {
        action: sParam('search=搜笔记（默认） / feed=看笔记详情 / comments=看笔记评论 / tools=列出全部工具'),
        keyword: sParam('搜索关键词或笔记链接，如「冬季穿搭」「东京旅行攻略」'),
        tool: sParam('直连模式：工具名（如 xhs_search_notes / xhs_get_note_detail），填了就直连该工具'),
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
    endpoint: 'https://mcp.socialdatax.com/xhs/mcp',
    noKeyFallback: 'fail',
    defaultOn: false,
    longDesc:
      '云端托管数据通道（免部署）：SocialDataX 托管的小红书 MCP 端点 https://mcp.socialdatax.com/xhs/mcp（Streamable HTTP + Bearer API Key，44 个工具实测在线）。在接入配置里填 socialdatax.com/ai 申请的 API Key 即可搜笔记/看笔记/看评论，全部真实数据（按点数计费）；高级用法可用直连模式调任意官方工具。也可切换 xpzouying/xiaohongshu-mcp 自部署端点（改服务端点+挂 Cookie）。',
    keyConfig: {
      kind: 'key',
      fields: [
        {
          field: 'apiKey',
          label: 'SocialDataX API Key',
          input: 'password',
          applyUrl: 'https://socialdatax.com/ai?from=github',
          applyText: '去 socialdatax.com 申请 API Key',
          hint: '托管端点默认已配（mcp.socialdatax.com）；申请的 Key 填这里即通，按点数计费',
        },
        {
          field: 'endpoint',
          label: '服务端点（选填·自部署切换）',
          input: 'text',
          hint: '留空 = 云端托管 https://mcp.socialdatax.com/xhs/mcp；要切换 xpzouying 自部署时填 http://127.0.0.1:18060/mcp',
        },
        {
          field: 'cookie',
          label: '小红书 Cookie（选填·自部署用）',
          input: 'password',
          hint: '仅 xpzouying 自部署需要；托管通道留空即可',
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
export const MCP_TRUTH_VERSION = 'v4.4';

/**
 * 已删除的 MCP 能力词（v4.0 大精简 + v4.4 删 B站 + 历轮下线的服务名/品牌词）：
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
  // v4.4 删B站（机主令「ai还是不能用哔哩哔哩，把哔哩哔哩mcp删除」）——
  // AI 再提「帮你去B站搜/上B站找」无否定语境 → 拦截重生成；
  // 正确话术「B站通道删掉了/现在没接上」含否定豁免词，不会误杀
  '哔哩哔哩',
  'B站',
  'b站',
  'bilibili',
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

// ---------------- v4.9.43 工具名模糊归一（机主实测泄漏根因之二） ----------------

/**
 * 弱模型手写工具调用时经常把工具名抄错（机主实测泄漏形状：
 * [mcd_mcd(action="order", item="双层吉士汉堡套餐,大份薯条,冰可乐", address="凡凡老地方")]——
 * 名字少了个 p，写成 mcd_mcd）。调用不执行 → 卡片不发 → AI 嘴上说「点好了」全是空话。
 * 本函数把这类近似名归一成注册表里的真名：
 *  - 精确命中 → 原样返回；
 *  - 剥掉手误前缀（mcd_/mc_/mp_…）后按 id 命中：mcd_mcd → mcp_mcd / mcd_weather → mcp_weather；
 *  - 「id 双写」形态（mcd_mcd / weather_weather）取尾段按 id 命中；
 *  - 与真名编辑距离 ≤ 1 的近似名（mcp_mds → mcp_mcd）。
 * 归不出来的返回 null（调用方按未知处理）。只对 MCP 族做模糊——手机工具名近形词多，
 * 模糊匹配误伤风险高，保持精确匹配不动。
 */
function levenshtein1(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - short.length > 1) return false;
  // 一次遍历双指针判定 替换/插入/删除 ≤1
  let i = 0;
  let j = 0;
  let diff = 0;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i++;
      j++;
      continue;
    }
    if (++diff > 1) return false;
    if (short.length === long.length) {
      i++;
      j++;
    } else {
      j++; // 插入/删除：长串多走一格
    }
  }
  return diff <= 1 && long.length - j <= 1;
}

export function resolveMcpToolName(name: string): string | null {
  const n = String(name || '').trim().toLowerCase();
  if (!n || !/^[a-z0-9_]+$/.test(n)) return null;
  const exact = MCP_APPS.find((a) => a.toolName === n);
  if (exact) return exact.toolName;
  if (!/^m[a-z]*_/.test(n) && !n.startsWith('mcp')) {
    // 不带 mcp 前缀的裸 id（weather(…)/mcd(…) 形态）也认——按 id 直配
    const byBareId = MCP_APPS.find((a) => a.id === n);
    if (byBareId) return byBareId.toolName;
  }
  // 手误前缀剥除：mcd_/mc_/mp_/cp_/pc_/pm_ → 剩余段按 id 配
  const stripped = n.replace(/^(?:mcp|mcd|mc|mp|cp|pc|pm)_?/, '').replace(/^_+/, '');
  const byId = MCP_APPS.find((a) => a.id === stripped);
  if (byId) return byId.toolName;
  // id 双写形态：mcd_mcd / weather_weather → 尾段按 id 配
  const segs = n.split('_').filter(Boolean);
  if (segs.length >= 2) {
    const last = segs[segs.length - 1];
    const byTail = MCP_APPS.find((a) => a.id === last);
    if (byTail) return byTail.toolName;
    // 前段按 id 配（mcd_order 这类：前段 mcd 命中，后段当动作词忽略）
    const head = segs[0];
    const byHead = MCP_APPS.find((a) => a.id === head);
    if (byHead && head.length >= 3) return byHead.toolName;
  }
  // 编辑距离 ≤ 1 全名近似（mcp_mds → mcp_mcd）
  for (const a of MCP_APPS) {
    if (levenshtein1(n, a.toolName)) return a.toolName;
  }
  return null;
}

/** 分类中文名 */
export const MCP_CATEGORY_LABELS: Record<McpCategory, string> = {
  food: '餐饮点餐',
  video: '视频平台',
  life: '生活工具',
};

/** 展示顺序（分类） */
export const MCP_CATEGORY_ORDER: McpCategory[] = ['food', 'video', 'life'];
