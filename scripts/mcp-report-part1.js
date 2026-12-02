// ClawBot MCP 接入调研报告 — docx generation (part 1: sections 1-5)
// Run: node /home/z/my-project/scripts/gen-mcp-report.js
const {
  Document, Packer, Paragraph, TextRun, PageBreak, AlignmentType, Header, Footer,
  PageNumber, NumberFormat, SectionType, TableOfContents, HeadingLevel,
} = require('docx');
const {
  PALETTE, COVER_PALETTE, buildCoverR1,
  h1, h2, h3, p, pNoIndent, caption, tableTitle, makeTable,
} = require('./mcp-report-helpers.js');

const OUT = '/home/z/my-project/download/ClawBot-MCP接入调研报告.docx';

// ---------------- Cover ----------------
const coverChildren = buildCoverR1({
  title: 'ClawBot MCP 接入调研报告',
  subtitle: '免费方案 · 官方资源盘点 · 优先级重排与落地路线',
  englishLabel: 'MCP INTEGRATION RESEARCH',
  metaLines: [
    '调研对象：5201314 仓库（Cove / ClawBot 应用）',
    '调研范围：八项候选 MCP + 用户自添加方案',
    '调研日期：2026 年 12 月 1 日',
    '核心结论：四项 P0 全部可零成本落地，其中两项已内建',
  ],
  footerLeft: '机主内部调研材料',
  footerRight: 'v1.0 · 2026-12',
  palette: COVER_PALETTE,
});

// ---------------- TOC section ----------------
const tocChildren = [
  new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 480, after: 360 },
    children: [new TextRun({ text: '目  录', bold: true, size: 32, font: { eastAsia: 'SimHei', ascii: 'Times New Roman' }, color: PALETTE.primary })],
  }),
  new TableOfContents('Table of Contents', { hyperlink: true, headingStyleRange: '1-3' }),
  new Paragraph({
    spacing: { before: 200 },
    children: [new TextRun({
      text: '注：本目录由域代码生成。编辑文档后请在目录上点击右键并选择「更新域」，以刷新页码。',
      italics: true, size: 18, color: '888888', font: { eastAsia: 'SimSun', ascii: 'Times New Roman' },
    })],
  }),
];

// ---------------- Body ----------------
const body = [];

// ===== 1. 摘要 =====
body.push(h1('一、摘要'));
body.push(p('本报告针对 ClawBot（5201314 仓库）的 MCP（Model Context Protocol）接入需求完成专项调研，逐项覆盖机主给出的八项候选：知识图谱记忆、联网搜索（Exa / Tavily）、高德地图、时间日历、美团跑腿、瑞幸咖啡、滴滴打车与 Playwright。调研时点为 2026 年 12 月 1 日，信息来源以各服务官方开放平台、GitHub 官方仓库与社区生态索引为准，报告只引用实际核对的资料，不做臆测。'));
body.push(p('总体结论乐观：四项 P0 需求全部可以零成本落地，且不需要企业资质。其中联网搜索与时间感知两项，ClawBot 应用内部已经内建了完整实现（searchWeb 工具链与 time-aware 时间感知块），接入 MCP 属于重复建设，建议把优先级降为「可选增强」。生活服务侧出现两个重要增量：瑞幸与滴滴均已提供官方 MCP 服务端，个人账号即可激活，免费接入且带真实下单能力，这正是陪伴场景里传播度最高的「帮我点杯咖啡」「帮我叫个车」。美团目前没有面向消费者的官方 MCP，只有商家侧开放平台接口与社区 Playwright 自动化方案，建议暂缓，用瑞幸与麦当劳先跑通同类场景。'));
body.push(tableTitle('表 1-1 结论速览'));
body.push(makeTable(
  ['候选 MCP', '原优先级', '建议优先级', '官方资源', '费用', '一句话结论'],
  [
    ['知识图谱 Memory', 'P0', 'P0 维持', '@modelcontextprotocol/server-memory', '免费（本地）', '实体自动建关系，与星空记忆库互补'],
    ['Exa / Tavily 搜索', 'P0', '降为 P2', 'mcp.tavily.com / mcp.exa.ai', '免费额度', '应用已有 searchWeb，仅作备份与增强'],
    ['高德地图', 'P0', 'P0 维持', '官方 MCP（npm / 托管）', '免费配额', '天气、周边、路线一站解决'],
    ['时间 / 日历', 'P0', '取消', '—（应用已内建）', '免费', 'time-aware 与日历提醒已覆盖'],
    ['美团跑腿', '场景', '暂缓', '无官方消费级 MCP', '—', '等官方开放，先用瑞幸替代'],
    ['瑞幸咖啡', '场景', 'P1 推荐', 'open.lkcoffee.com 官方', '免费激活', '八工具全流程，自取下单返回支付码'],
    ['滴滴打车', '场景', 'P1 推荐', 'mcp.didichuxing.com 官方', '免费激活', '个人 Key 即可用，含沙箱环境'],
    ['Playwright', '后台', 'P1 推荐', 'microsoft 官方 @playwright/mcp', '免费（本地）', '微信桥接流程自动化测试首选'],
  ],
  [17, 10, 12, 22, 12, 27],
));
body.push(caption('数据来源：各官方开放平台与 GitHub 仓库，2026-12-01 核对。'));
body.push(p('接入方式上，报告建议优先扩展现有 mini-services/mcp-server（cove-mcp-server，:3030 端口）为 MCP Hub：它已经实现 JSON-RPC 2.0 的 tools/list 与 tools/call 语义，只需增加对外部标准 MCP 服务端的桥接（本地 stdio 子进程与远程 Streamable HTTP 两种），即可把官方 MCP 工具聚合进现有工具注册表，网页端、真机与 App 三端共用一套链路。具体路线见第九章。'));

// ===== 2. 调研背景与范围 =====
body.push(h1('二、调研背景与范围'));
body.push(p('机主在需求中给出了明确的调研指令：去 GitHub 看看怎么接 MCP、有没有免费的办法、接哪个，并附了一份优先级表。表内 P0 为知识图谱 Memory、Exa / Tavily 联网搜索、高德地图与时间日历 MCP；场景级为美团跑腿、瑞幸咖啡、滴滴打车；Playwright 定位为后台自动化测试微信桥接流程，不暴露给用户。同时机主要求评估「让用户自己添加 MCP」的可行性，本轮只做调查、不做实现。'));
body.push(p('本报告的调研范围覆盖三个层面。协议层：MCP 2026 年现行规范、传输方式与官方注册表现状；资源层：八项候选各自有没有官方服务端、鉴权方式、免费额度与接入配置；架构层：结合 5201314 仓库现状给出接入点、风险控制与分周落地路线。报告不覆盖协议底层实现细节与商业化方案（如阶跃 Amoo、支付宝阿宝等面向厂商的生态），如无特别说明，「官方」一词均指服务提供方自己维护并开放的能力。'));
body.push(p('信息核对方法：每个候选至少打开其官方文档或仓库首页核对工具清单、鉴权与配额；免费额度以官方定价页或开放平台配额页为准；对无法核实的信息（例如滴滴按次计费细则），报告明确标注为「需在控制台确认」，不写入未经验证的具体数字。'));

// ===== 3. MCP 协议与生态现状 =====
body.push(h1('三、MCP 协议与生态现状（2026-12）'));
body.push(h2('3.1 协议要点'));
body.push(p('MCP（Model Context Protocol）是 Anthropic 提出的模型上下文协议，本质是一套 JSON-RPC 2.0 消息规范：服务端通过 tools（工具）、resources（资源）、prompts（提示模板）三类原语向模型暴露能力，宿主应用决定把哪些能力放进上下文。现行版本支持两种传输：本地 stdio（子进程标准输入输出，适合本地工具）与 Streamable HTTP（远程服务，适合云端服务），旧的 SSE 传输已弃用。2026 年 7 月 28 日的协议修订去掉了 initialize 握手，改为每个请求自带协议版本与能力声明，对客户端实现是减负。'));
body.push(p('对 ClawBot 而言最重要的信息是：官方在 modelcontextprotocol.io 维护了 MCP 注册表（registry.modelcontextprotocol.io），目前收录约 9700 个服务端，是找服务的第一入口；TypeScript 与 Python 官方 SDK（@modelcontextprotocol/sdk 等）提供现成的客户端与服务端封装，StreamableHTTPClientTransport 与 StdioClientTransport 两个传输类即可覆盖全部接入场景。'));
body.push(h2('3.2 官方参考服务器现状'));
body.push(p('GitHub 上 87k 星的 modelcontextprotocol/servers 仓库如今只维护七个活跃参考服务器：Everything（协议测试）、Fetch（网页抓取）、Filesystem（文件操作）、Git、Memory（知识图谱记忆）、Sequential Thinking（结构化推理）与 Time（时区转换）；另有十四个早期服务器（GitHub、Brave Search、Google Maps、Postgres、Puppeteer、Slack 等）已归档到 servers-archived 只读仓库，官方明确声明归档项不再获得安全更新。剩余七项的定位是「面向开发者的教学示例，而非生产就绪方案」，其中 Memory 与 Filesystem 在 2026 年 11 月仍频繁发版，最新一版 v2.4.0（2026-11-11）集中修复了 Filesystem、Git 与 Fetch 的六项安全漏洞。'));
body.push(p('这带来两条工程纪律：第一，凡采用 npm / PyPI 分发的参考服务器，必须像官方示例那样锁定精确版本（例如 npx -y @modelcontextprotocol/server-memory@2.2.2），避免自动升级引入破坏性变更；第二，参考服务器外面要包一层自己的调用与校验逻辑，不能当作生产件裸用。'));
body.push(h2('3.3 中国服务生态'));
body.push(p('国内服务端生态已经相当成体系。社区索引 awesome-china-mcp 按「官方优先」收录了可连接高德、百度地图、12306、小红书、飞书、语雀、支付宝、阿里云等国内应用的 MCP 服务端，并维护一份 78 个「有官方 API 但尚无 MCP」的缺口清单；托管市场方面，阿里云百炼 MCP 市场约 184 个官方加 2900 余个第三方服务端，魔搭 ModelScope MCP 广场超过 1400 个，是国内最大的两个 MCP 聚合入口。总体判断：地图出行与办公协作类官方最齐，社交与电商类以社区实现（扫码登录或 Cookie 鉴权）为主，生活服务类正在快速补位。'));

// ===== 4. ClawBot 现有能力盘点 =====
body.push(h1('四、ClawBot 现有能力盘点'));
body.push(p('给出接入建议前，先盘点 5201314 仓库已经具备的能力，避免重复建设。这一步很关键：机主优先级表里有两项 P0，其实应用内已经有内建实现。'));
body.push(h2('4.1 已有自研 MCP 通道'));
body.push(p('仓库里的 mini-services/mcp-server（cove-mcp-server，:3030 端口）已经是一个 MCP 语义的 JSON-RPC 中枢：外部通过 POST 发起 tools/list 与 tools/call，它把调用路由给注册进来的设备（安卓 App 的 Java 层 McpClientService 经 HTTP 长轮询取任务并回传结果），并在 tools/list 里聚合所有设备注册的工具。前端经 Caddy 网关以 ?XTransformPort=3030 形式访问，mcp-bridge.ts 负责降级：任何一步不通就回落旧 WebView 桥。也就是说，MCP 的「工具发现—调用—回传」链路在 ClawBot 里已经跑通，缺的只是对外部标准 MCP 服务端的桥接。'));
body.push(h2('4.2 工具调用链'));
body.push(p('聊天侧的工具体系在 phone-tools.ts：buildPhoneTools() 组装 OpenAI function-calling 风格的工具注册表（名称、描述、参数 Schema），runPhoneToolRound() 驱动工具轮，execWebTool() 负责执行。链路上已注入反幻觉四条铁律（真实数据必须说进回复、空数据如实说没查到、原因只许复述工具原文、回执要人设化）。任何 MCP 工具并入后都自动享受这套口径，这是现成的质量保障。'));
body.push(h2('4.3 已内建的两项 P0 能力'));
body.push(p('联网搜索：/api/web-tools/search 已用 z-ai SDK 的 web_search 实现真实网络搜索（60 秒结果缓存、每分钟 20 次限流），配套 /api/web-tools/read 读网页正文，前端工具名 searchWeb / webSearch。也就是说「模型读不到的信息实时查」这个诉求已经满足，Exa / Tavily 的价值退化为「换更好的源、做故障备份」。时间感知：time-aware.ts 会把当前时间（北京时间）、季节、节假日、事件时长参照、场所营业状态与距离上次聊天的间隔注入 system 提示，AI 不再活在真空里；配合日历 App、提醒事项与主动消息 / 主动来电体系，「明早 8 点叫我起床」这类主动行为链路也已存在。'));
body.push(tableTitle('表 4-1 优先级表与仓库现状对照'));
body.push(makeTable(
  ['机主诉求', '仓库现状', '缺口判断'],
  [
    ['联网搜索，解决知识截止', 'searchWeb 已内建（z-ai SDK）', '无核心缺口，可作增强'],
    ['时间感知 / 定时提醒', 'time-aware + 日历 + 提醒 + 主动来电', '无缺口，无需 MCP'],
    ['实体自动建关系、跨会话连贯', '星空记忆库（按联系人碎片）', '有缺口，正是 Memory 强项'],
    ['附近店 / 路线 / 真天气', 'weather 调用存在，路线与 POI 缺', '有缺口，高德 MCP 补齐'],
    ['真实点单 / 打车', '美团 / 淘宝为应用内模拟体验', '有缺口，瑞幸与滴滴官方 MCP 可补'],
  ],
  [30, 42, 28],
));
body.push(caption('来源：5201314 仓库源码核对（src/lib/time-aware.ts、src/app/api/web-tools/、src/lib/ios/phone-tools.ts 等）。'));
body.push(p('盘点结论：接入重点应放在三个真正的增量上——知识图谱记忆（补跨会话关系网）、高德地图（补路线与 POI）、瑞幸与滴滴（补真实下单），并同步把 Playwright 用作后台测试工具。以下逐项展开。'));

// ===== 5. 逐项调研 =====
body.push(h1('五、优先级清单逐项结论'));

body.push(h2('5.1 知识图谱 Memory（P0 维持，免费）'));
body.push(p('官方资源为 @modelcontextprotocol/server-memory（npm 参考实现，v2.2.2，2026-11-27 发版），MIT 许可、完全免费、本地运行。它用一张知识图谱做持久记忆：实体（人名、组织、事件，带类型与观察列表）、关系（实体间的有向连接）、观察（挂在实体上的原子事实，可独立增删）三个原语，配合九个工具：create_entities、create_relations、add_observations、delete_entities、delete_observations、delete_relations、read_graph、search_nodes、open_nodes。存储是单个 JSONL 文件（环境变量 MEMORY_FILE_PATH 指定路径），启动命令为 npx -y @modelcontextprotocol/server-memory@2.2.2，官方还提供了四阶段系统提示词范式：会话开始检索记忆、对话中监听新信息、会话结束更新实体与关系。'));
body.push(p('与星空记忆库的关系是互补而非替代：星空按联系人 / 会话存记忆碎片，Memory 把「机主喜欢喝生椰拿铁」「小柚在冰岛出差」这类事实抽成实体网络，跨会话、跨联系人都能查。落地建议：作为服务端 stdio 子进程常驻（沿用 mini-services 的守护脚本模式），每轮对话结束由模型判断值得记住的实体与关系并写入，会话开始用 search_nodes 按当前联系人名检索并注入上下文；写入操作建议走「AI 提议、应用确认」的半自动模式，防止记忆被污染。费用为零，风险点是 schema 在 2.0 大版本有过破坏性变更，务必锁版本。'));

body.push(h2('5.2 联网搜索：Exa / Tavily（降为 P2 增强）'));
body.push(p('先说结论：searchWeb 已满足核心诉求，本章只评估「值得再接哪个免费源」。三家候选都有免费额度。Tavily：官方远程 MCP（mcp.tavily.com/mcp）支持 OAuth 2.0 免硬编码密钥，免费层每月 1000 credits、无需信用卡，社区口碑与工具链（tavily-mcp，约 2500 星）都成熟。Exa：托管服务端 mcp.exa.ai/mcp，免费 Starter 每月 10 美元额度（注册再送 10 美元），搜索起步价每千次 4 美元；注意其 agent_run 深度研究工具在高 effort 下单次可达 1 美元，接入时建议只开放 web_search_exa 与 web_fetch_exa 两个工具。You.com：提供免登录免费档（api.you.com/mcp?profile=free），每天 100 次查询，适合零配置兜底。'));
body.push(p('建议：短期不动现有链路；若要加备份源，优先 Tavily 免费 1000 次 / 月（OAuth 远程模式接入成本最低），You.com 免登录档作为应急。Brave Search（每月 5 美元免费额度）与自建 SearXNG（完全免费但需运维）作为备选记录在案，不推荐首选。'));

body.push(h2('5.3 高德地图（P0 维持，免费配额）'));
body.push(p('高德提供官方 MCP，两种接法任选：其一，npm 本地运行 npx -y @amap/amap-maps-mcp-server（stdio 传输，环境变量 AMAP_MAPS_API_KEY 传密钥）；其二，直接用官方托管服务（https://mcp.amap.com/sse?key= 你的Key，SSE 远程）。工具覆盖：地理编码、逆地理编码、IP 定位、天气查询、驾车 / 公交 / 步行 / 骑行路径规划、距离测量、关键词搜索、周边搜索、详情搜索，还有生成专属地图与发起导航。陪伴场景的三个杀手级问题——「今晚想吃火锅」（周边搜索）、「明天怎么去机场」（路径规划）、「降温了记得加衣服」（天气查询）——一个服务端全覆盖。'));
body.push(p('免费额度对个人认证开发者相当宽裕：地理编码、逆地理、路径规划等基础能力每日 5000 次（约合每月 15 万次），天气查询每月 5000 次；需要留意的是搜索类配额偏紧，关键词 / 周边搜索约每日 100 次，建议对搜索结果做缓存（同商圈同关键词 10 分钟内复用）。注册流程：lbs.amap.com 注册并个人实名认证，控制台创建应用后添加 Key，平台类型必须选「Web 服务」，选成 Web 端 JS API 会报 USERKEY_PLAT_NOMATCH。滴滴与瑞幸的工具都需要经纬度入参，高德正好是坐标供给方，建议作为第一批接入。'));

body.push(h2('5.4 时间 / 日历（建议取消，已内建）'));
body.push(p('这项 P0 在仓库里没有缺口：time-aware.ts 已经把当前时间、季节、节日、事件时长与距上次聊天间隔注入每轮对话；日历 App、提醒事项、主动消息与主动来电构成了「到点做事」的完整链路。官方 mcp-server-time 只提供当前时间与时区转换（uvx mcp-server-time@2026.11.27 运行），相对内建能力没有增量，不值得为它引入一个新进程。如果未来想要「外部任务清单」（比如把提醒同步到滴答清单），滴答清单有官方远程 MCP（mcp.dida365.com，OAuth 或 API Token，含写入操作），可以作为可选项记录，同样不建议现在接。'));

body.push(h2('5.5 美团跑腿（暂缓，无官方消费级 MCP）'));
body.push(p('调研确认美团目前没有面向消费者的官方 MCP。可查到的资源分两类：一类是商家侧开放平台（developer.meituan.com），提供门店映射、多业务授权、外卖接单等 API，定位是 ERP / SaaS 服务商对接商家系统，需要商务签约与商家授权，与「帮我买杯奶茶送过来」的消费者场景完全不同；另一类是社区项目 Meituan-Mcp-Server-WIP（GitHub，基于 Playwright 自动化点餐，保存登录态），成熟度低（WIP 状态、长期未更新、安全评分 F），不适合放进产品。'));
body.push(p('建议：暂缓美团，转用两条可行路径先跑通「AI 帮我点单」的用户体验。第一，瑞幸与麦当劳的官方 MCP（下一节与第六章）已能覆盖饮品与快餐的真实下单；第二，如果一定要美团，把 Playwright 自动化放在后台做内部实验（与机主「不暴露给用户」的定位一致），等官方开放消费级能力再转正。阶跃 Amoo 生态虽已聚合大量国内服务（含支付宝阿宝的生活服务能力），但目前面向终端厂商，没有面向个人开发者的公开接入通道。'));

body.push(h2('5.6 瑞幸咖啡（P1 推荐，官方免费）'));
body.push(p('瑞幸已开放官方 MCP（开放平台 open.lkcoffee.com），端点 https://gwmcp.lkcoffee.com/order/user/mcp，Streamable HTTP 传输，手机号登录开放平台后复制个人 Bearer Token（有效期约 30 天）即可接入，配置就是一段标准 mcpServers JSON。八个工具覆盖点单全流程：queryShopList（按经纬度查门店）、searchProductForMcp（按用户原话搜商品）、switchProduct（切杯型 / 温度 / 糖度）、queryProductDetailInfo（商品详情）、previewOrder（下单前预览价格与优惠券）、createOrder（创建真实订单）、queryOrderDetailInfo（查订单状态与取餐码）、cancelOrder（取消订单）。'));
body.push(p('费用与边界：全部工具 0 计费，花的是用户自己账号的钱；仅支持到店自取（外送意图应拒绝），支付由 createOrder 返回微信支付链接与二维码、用户本人扫码完成，不存在静默扣款；平台对 createOrder 强制要求先获得用户确认，且不应自动重试。这些约束与 ClawBot 现有的确认弹窗模式天然契合。注意事项有三：Token 约 30 天过期，需要过期提醒（可复用微信登录过期提醒的交互模式）；门店查询依赖准确经纬度，需要配合高德先做地理编码；支付二维码建议渲染成消息卡片（类似现有的代付卡），只展示必要信息。'));

body.push(h2('5.7 滴滴打车（P1 推荐，官方免费激活）'));
body.push(p('滴滴提供官方 MCP Server（mcp.didichuxing.com），Streamable HTTP 传输，用已注册的滴滴个人账号登录开发者控制台激活个人 MCP Key 即可。能力分两组：网约车六工具（taxi_estimate 车型与价格预估、taxi_create_order 创建订单、taxi_query_order 查询订单与司机信息、taxi_cancel_order 取消、taxi_get_driver_location 司机实时位置、taxi_generate_ride_app_link 生成跳 App 深链）与地图八工具（关键词 POI 搜索、逆地理编码、周边搜索、驾车 / 公交 / 步行 / 骑行路线规划等）。生产端点产生真实订单与费用，另有沙箱端点（mcp-servers-sandbox）返回 Mock 数据，开发阶段全程走沙箱。'));
body.push(p('工程约束写在官方文档里，实现时必须遵守：所有经纬度参数必须以字符串传递且格式为「经度,纬度」；坐标必须先用 maps_textsearch 实时获取，禁止使用模型记忆中的坐标（这条与仓库的反幻觉铁律同源）；taxi_create_order 调用前必须向用户展示车型与价格并获得明确确认，禁止自动下单；traceId 有时效性，预估后应立即进入确认流程。费用方面，激活与查询免费，打车费用按行程正常计费；按次调用是否收费文档未写明，需在控制台确认。若与高德二选一：滴滴的地图工具集与高德重叠度高，但高德免费配额更宽、天气与 POI 更全，建议高德为主、滴滴只开打车组工具。'));

body.push(h2('5.8 Playwright（P1 推荐，微软官方免费）'));
body.push(p('Playwright MCP 是微软官方项目（npm 包 @playwright/mcp，npx @playwright/mcp@latest 运行），通过浏览器无障碍快照驱动真实 Chromium，免费本地运行，是自动化测试的标配。机主定位很明确：后台用它自动化测试微信桥接流程，不暴露给用户。相比直接写 Playwright 脚本，走 MCP 的好处是测试步骤可以用自然语言描述、由模型编排，探索性测试（例如「打开设置，进 ClawBot，切到 QQ 标签，检查接入页是否渲染」）的编写成本低得多。'));
body.push(p('落地要点：测试运行在开发机或 CI 容器里（需要预装 chromium），不要部署进用户环境；长会话注意内存回收（每个用例开新上下文）；如果要测真机网页端，配合现有的 agent-browser / E2E 流程即可。另有一个潜在加分用法：未来若重启美团自动化，Playwright MCP 可以复用同一套浏览器驱动能力，登录态保存到独立 profile。'));

module.exports = { body, coverChildren, tocChildren, OUT };
