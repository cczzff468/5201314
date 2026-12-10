// ClawBot MCP 接入调研报告 — part 2: sections 6-9 + appendix + assembly
const {
  Document, Packer, Paragraph, TextRun, PageBreak, AlignmentType, Header, Footer,
  PageNumber, NumberFormat, SectionType,
} = require('docx');
const {
  PALETTE, h1, h2, h3, p, pNoIndent, caption, tableTitle, makeTable,
} = require('./mcp-report-helpers.js');
const { body, coverChildren, tocChildren, OUT } = require('./mcp-report-part1.js');

// ===== 6. 扩展候选 =====
body.push(h1('六、扩展候选：还有什么可以接'));
body.push(p('除机主点名的八项外，调研顺带核对了国内生态里与陪伴场景契合、且免费或有免费额度的服务端。下表按场景归类，标注官方性与鉴权方式，供后续排期挑选。总体原则：官方优先（升级与安全有保障）、免费优先、读操作优先于写操作。'));
body.push(tableTitle('表 6-1 值得纳入候选池的 MCP 服务端'));
body.push(makeTable(
  ['类别', '服务', '官方性', '鉴权', '费用', '陪伴场景'],
  [
    ['出行', '12306 火车票（Joooook/12306-mcp）', '社区 2.3k 星', '免鉴权', '免费', '回家 / 接站话题，车票余量查询'],
    ['出行', '途牛（openapi.tuniu.cn/mcp）', '官方远程', 'API Key 头', '免费额度', '旅行规划闲聊与真实询价'],
    ['出行', '飞常准 variflight-mcp', '官方', 'API Key / OAuth', '免费额度', '航班动态、接机时间提醒'],
    ['餐饮', '麦当劳（mcp.mcd.cn）', '官方远程', 'Bearer Token', '免费', '「帮你订个堡」，下单返回支付链接'],
    ['效率', '滴答清单（mcp.dida365.com）', '官方远程', 'OAuth / Token', '免费', '外部任务清单与习惯打卡'],
    ['内容', '小红书 xiaohongshu-mcp', '社区 16.2k 星', '扫码登录', '免费', '搜笔记、看穿搭与探店灵感'],
    ['内容', '微信读书 mcp-server-weread', '社区', 'Cookie', '免费', '读书笔记与书摘共享'],
    ['内容', 'Bilibili bilibili-mcp-server', '社区', '免鉴权', '免费', '视频搜索与热门话题'],
    ['资讯', 'AIHOT（aihot.news/api/mcp）', '官方', '免鉴权', '免费', '中文 AI 资讯早报，主动话题素材'],
    ['金融', 'AKShare / FinanceMCP', '社区', '免鉴权 / Token', '免费', 'A股行情，陪伴式理财闲聊'],
    ['金融', '华尔街见闻 MCP', '官方远程', 'Token', '免费额度', '全球财经快讯'],
    ['工具', 'MinerU 文档解析 MCP', '官方', '免鉴权 / Key', '免费档', 'PDF / 图片转 Markdown 喂给 TA'],
    ['工具', '百度网盘 baidu-netdisk/mcp', '官方', 'OAuth', '免费', '网盘文件检索与分享'],
    ['地图备选', '百度地图 / 腾讯地图', '官方', 'API Key', '免费配额', '高德故障时的降级路线源'],
  ],
  [10, 26, 14, 14, 10, 26],
));
body.push(caption('来源：awesome-china-mcp 索引与各项目官方文档，2026-12-01 核对；星数为近似值。'));
body.push(p('三个值得一提的聚合入口：阿里云百炼 MCP 市场与魔搭 ModelScope MCP 广场提供托管式一键连接（OAuth 代管），适合做成应用内的「MCP 市场」预置列表；awesome-china-mcp 是开源自托管路线的精选索引，还维护一份 78 个「有 API 但无 MCP」的服务缺口清单，如果哪天想自建某个垂类的服务端，可以从这份清单里挑题。消费品牌侧，麦当劳中国是首个把「读会员账户、替用户下单、回传支付链接」整串挂上 MCP 的官方案例（33 个工具，2025 年 12 月上线），这说明餐饮消费类的官方开放正在发生，美团跟进只是时间问题，值得保持关注。'));

// ===== 7. 用户自添加 MCP =====
body.push(h1('七、用户自添加 MCP 的设计预案'));
body.push(p('机主要求的「让用户自己添加 MCP」有成熟范式可抄：Cherry Studio、Claude Desktop、Cursor、WorkBuddy 等客户端都用同一份 mcpServers JSON 描述外部服务端——本地进程型写 command / args / env，远程 HTTP 型写 url / headers。ClawBot 只需把这个配置面做成产品化页面，不需要发明新格式。'));
body.push(h2('7.1 配置模型'));
body.push(pNoIndent('建议新增「设置 - MCP 服务器」页（或并入 ClawBot 页第四个标签），每条记录包含：名称、类型（stdio / streamable http）、命令与参数或服务端 URL、环境变量或鉴权头、启用开关。配置持久化到 IndexedDB，沿用本地优先架构，不上传服务器。连接成功后调用 tools/list 预览工具清单，按服务器粒度启用，再按工具粒度授权（只读工具默认放行，写操作一律要求确认），工具名统一加前缀隔离（如 mcp_服务名_工具名），避免与内置工具冲突。'));
body.push(h2('7.2 链路与安全'));
body.push(pNoIndent('浏览器直连远程服务端会遇到 CORS 限制，统一经现有 Caddy 网关代理（?XTransformPort= 的既有模式）转发；本地 stdio 型服务端无法在浏览器里跑，由服务端 / mini-services 侧的 Hub 代为管理子进程。安全底线四条：鉴权材料只存本机并脱敏展示（参考瑞幸官方 Skill 对 Token 的处理规范，日志与回复里不得出现完整 Token）；写操作与支付类工具强制走确认弹窗；默认拒绝内网地址与 file 协议的 URL，防 SSRF；用户移除服务器时同步清理其缓存与凭证。市场化可以后置：从 awesome-china-mcp 精选十来个官方服务端做一键添加列表，再逐步对接百炼 / ModelScope 市场。'));

// ===== 8. 费用与风险 =====
body.push(h1('八、费用总览与风险控制'));
body.push(tableTitle('表 8-1 推荐接入项费用总览'));
body.push(makeTable(
  ['项目', '接入形态', '免费额度', '超出后', '月成本预估'],
  [
    ['知识图谱 Memory', '本地 stdio 子进程', '无限制', '—', '0 元'],
    ['高德地图', '官方托管 / npm', '基础 5000 次/日，天气 5000 次/月', '按量计费', '0 元（个人量级）'],
    ['瑞幸咖啡', '官方远程 MCP', '工具全部 0 计费', '—', '0 元（咖啡钱自理）'],
    ['滴滴打车', '官方远程 MCP', '激活免费，沙箱免费', '车费照常，调用费需控制台确认', '0 元（车费自理）'],
    ['Playwright', '本地浏览器驱动', '无限制', '—', '0 元（服务器资源）'],
    ['Tavily（可选）', '官方远程 MCP', '1000 credits/月', '按量计费', '0 元'],
  ],
  [18, 20, 26, 20, 16],
));
body.push(caption('结论：推荐方案在个人使用量级下全部零成本，无一项需要企业资质或付费订阅。'));
body.push(p('风险与对策按重要度排列。第一，真实订单类工具（瑞幸 createOrder、滴滴 taxi_create_order、麦当劳下单）必须强制用户确认并禁止自动重试，两家官方文档都写明了这条约束，应用内已有确认弹窗模式可直接复用。第二，参考服务器是教学件：锁精确版本、外面包一层校验，避免裸用。第三，鉴权材料生命周期：瑞幸 Token 约 30 天过期，需要到期提醒与更新入口；所有 Token 走安全存储，日志脱敏。第四，配额风险：高德搜索类约每日 100 次，做结果缓存与超限降级（降级话术如实说「今天查不了附近」，与反幻觉铁律一致）。第五，浏览器直连的 CORS 与安全边界统一走网关代理，禁内网地址。第六，工具结果回传必须继续遵守仓库的 TOOL_RESULT_HONESTY_RULES 四条铁律，真实数据说进话里、失败如实转述，防止接了 MCP 之后反而出现「已帮你下好单」式的编造。'));

// ===== 9. 落地路线图 =====
body.push(h1('九、落地路线图'));
body.push(h2('9.1 推荐实现路径'));
body.push(p('两条可选路径。路径 A（推荐）：扩展 cove-mcp-server 为 MCP Hub——在现有 :3030 服务里增加「外部服务端」注册表，用 @modelcontextprotocol/sdk 的 StdioClientTransport 管理本地子进程（Memory 等），用 StreamableHTTPClientTransport 连远程服务端（高德、瑞幸、滴滴），把它们的工具并入 tools/list 聚合输出、按前缀路由 tools/call。优点是架构与现有设备路由完全同构，网页端、真机、App 三端与网关代理全部复用，前端 mcp-bridge 的降级逻辑也不用改。路径 B：在 Next.js 服务端直挂 SDK 客户端，把 MCP 工具合并进 buildPhoneTools 工具注册表。实现更快，但真机 WebView 冻结场景下走不到（工具轮在客户端跑），与现有 MCP 常驻通道的设计初衷相悖。结论：先按路径 A 落地远程型（高德 / 瑞幸 / 滴滴），Memory 这种本地 stdio 型按路径 A 由 Hub 托管子进程，两者共用一个桥。'));
body.push(h2('9.2 分周计划'));
body.push(tableTitle('表 9-1 三周落地计划'));
body.push(makeTable(
  ['阶段', '内容', '交付物'],
  [
    ['第一周', '高德接入（托管 SSE 或 npm）+ 工具轮打通：天气、周边搜索、路线规划；瑞幸 Token 流与只读链路（查门店、搜商品、预览订单）', '「今晚吃什么 / 明天怎么去机场」可用；瑞幸可查不可下单'],
    ['第二周', '瑞幸 createOrder + 确认弹窗 + 微信支付二维码卡片；滴滴沙箱联调（estimate + 确认 + create_order 沙箱）', '真实点咖啡闭环；打车链路沙箱跑通'],
    ['第三周', 'Memory 常驻子进程 + 会话注入（search_nodes 开场、轮末提议写入）；Playwright MCP 跑通微信桥接冒烟用例', '跨会话记忆连贯；桥接流程可自动化回归'],
    ['后续', '用户自添加 MCP 页 + 工具级权限 + 精选市场列表；滴滴切生产环境；美团保持观察', 'MCP 生态位补全'],
  ],
  [12, 52, 36],
));
body.push(p('验收口径建议沿用仓库现有 E2E 习惯：每接入一项，在 Agent 浏览器里过一遍真实交互（设置入口可见、工具调用有回传、失败有如实话术），并对照反幻觉四条铁律抽查回复样本。优先级顺序上，先高德（无登录、见效最快）、再瑞幸（体验最惊艳）、后滴滴（沙箱先行），Memory 与 Playwright 并行推进不受用户侧感知影响。'));

// ===== 附录 =====
body.push(h1('附录：信息来源'));
const sources = [
  'MCP 官方文档与示例服务器：modelcontextprotocol.io/examples（参考服务器清单与运行命令）',
  'MCP 官方注册表：registry.modelcontextprotocol.io',
  'MCP 中文生态与协议解读：mcpcn.com（协议修订、注册表与 Inspector 说明）',
  '官方参考服务器状态与版本矩阵：agentbreakwatch.com/c/official-reference（17 个包的版本、星数与归档状态）',
  'Memory / Filesystem / Time 等参考服务器工具细节：tufusi.com《MCP Servers 官方参考实现与生态工具集》',
  '瑞幸咖啡开放平台：open.luckincoffee.com（工具文档共 8 个工具）；接入约束：openclawlaunch.com/zh/luckin-mcp 与 mcpstore.co/server/6ae518a062879a2f78b15fb5',
  '滴滴 MCP Server 官方文档：mcp.didichuxing.com/api（工具参数、约束与沙箱端点）',
  '高德 MCP 官方文档：lbs.amap.com/api/mcp-server；配额参考：amap.apifox.cn/doc-541078 与腾讯云开发者社区教程',
  'Exa 定价页：exa.ai/pricing（免费 Starter 每月 10 美元额度与工具价格）',
  'Tavily / You.com / Brave 免费搜索服务端对比：you.com/resources/free-web-search-mcp 与 publicapis.dev/blog/tavily-alternatives',
  '中国 MCP 服务索引：github.com/zackchewa/awesome-china-mcp（官方优先收录与 78 项缺口清单）',
  '美团开放平台（商家侧）：developer.meituan.com；社区自动化方案：LewisChen1219/Meituan-Mcp-Server-WIP',
  '麦当劳中国 MCP 案例：M-China/mcd-mcp-server 与掘金《某餐饮品牌开放 MCP 接口被玩成消费级 Agent》',
  'Playwright MCP：microsoft 官方包 @playwright/mcp（paralect.com/mcp/top-mcp-servers-for-web-data 核对）',
  '5201314 仓库现状：src/lib/ios/mcp-bridge.ts、mini-services/mcp-server/index.ts、src/lib/ios/phone-tools.ts、src/app/api/web-tools/search/route.ts、src/lib/time-aware.ts',
];
sources.forEach((s, i) => {
  body.push(new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    indent: { left: 360, hanging: 360 },
    spacing: { after: 60, line: 312 },
    children: [new TextRun({ text: (i + 1) + '. ' + s, size: 21, color: '404040', font: { eastAsia: 'SimSun', ascii: 'Times New Roman' } })],
  }));
});
body.push(p('本报告基于 2026 年 12 月 1 日可公开核对的信息撰写；各服务的免费额度与鉴权方式可能随时调整，正式接入前请以各官方平台当日页面为准。'));

// ---------------- Assemble document ----------------
const pageMargin = { top: 1440, bottom: 1440, left: 1701, right: 1417 };

const bodyHeader = new Header({
  children: [new Paragraph({
    alignment: AlignmentType.RIGHT,
    border: { bottom: { style: 'single', size: 2, color: PALETTE.accent, space: 4 } },
    children: [new TextRun({ text: 'ClawBot MCP 接入调研报告', size: 16, color: PALETTE.secondary, font: { eastAsia: 'SimSun', ascii: 'Times New Roman' } })],
  })],
});
const bodyFooter = new Footer({
  children: [new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: PALETTE.secondary, font: { eastAsia: 'SimSun' } })],
  })],
});

const doc = new Document({
  creator: 'ClawBot 调研',
  title: 'ClawBot MCP 接入调研报告',
  styles: {
    default: {
      document: { run: { font: { eastAsia: 'SimSun', ascii: 'Times New Roman' }, size: 24, color: '000000' } },
    },
  },
  features: { updateFields: true },
  sections: [
    // Section 1: cover (margin 0, no header/footer)
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: coverChildren,
    },
    // Section 2: TOC (no page numbers)
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: { width: 11906, height: 16838 }, margin: pageMargin },
      },
      children: tocChildren,
    },
    // Section 3: body (arabic page numbers starting at 1)
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: {
          size: { width: 11906, height: 16838 }, margin: pageMargin,
          pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL },
        },
      },
      headers: { default: bodyHeader },
      footers: { default: bodyFooter },
      children: body,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  require('fs').writeFileSync(OUT, buf);
  console.log('WROTE', OUT, buf.length, 'bytes');
});
