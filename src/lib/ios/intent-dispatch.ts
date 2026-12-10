'use client';

/**
 * ============================================================================
 * 代码级意图硬路由器（v6.0 · 机主令「AI 只负责对话人设，不负责选链路」）
 * ============================================================================
 *
 * 病根（机主令原文口径）：
 *   旧路由逻辑（错的）：
 *     "点麦当劳" → AI 自己选工具 → 受人设/惯性影响选了网页搜索或文字回应
 *     "用mcp点麦当劳" → 关键词"MCP"触发 → 才走 MCP
 *     问题：路由决策权在 AI 的临场判断，人设惯性总会压过规则。
 *
 *   新路由逻辑（对的）：
 *     "点麦当劳" → 意图识别命中（麦当劳/点外卖/吃X等等……）
 *       → 检查 MCP 开关状态
 *       → 开启  = 硬编码路由到麦当劳 MCP（本轮 FC 只注入 mcp_mcd +
 *                 tool_choice 指定函数名，AI 无权选择其他链路）
 *       → 关闭  = 代码直接执行降级卡片链路并提示配置（AI 只写人设话术）
 *
 *   核心：AI 只负责对话人设，不负责选链路；链路选择由本路由器在代码层完成。
 *
 * 与既有分层的关系：
 *   - tool-routing.applyToolRouting（排序/降级）依旧跑——本路由器在其之上做
 *     「首 FC 轮收窄」：意图命中且对应 MCP 开启时，首轮工具数组收缩为该 MCP
 *     单工具（模型物理上无第二选择）；调用成功后恢复全量工具让流程收尾。
 *   - action-guard（nudge/凭证核验）保留——硬路由是事前拦截，nudge 是事后
 *     兜底，双保险不冲突。
 *
 * 排除规则（防止误硬路由）：
 *   - 应用管理类意图（锁/冻结/卸载/关闭某 App）：不是内容消费意图，
 *     不硬路由（交给既有的模式分流 + 确定性兜底）；
 *   - 纯提及（"我今天路过麦当劳"没有点餐动词）不命中——正则全部是
 *     动作导向（点/叫/来/要/订/买/吃 + 品名），与 MCP_INTENT_ROUTES 同口径。
 */

import { getMcpEnabled } from './mcp-state';

// ---------------- 意图域定义 ----------------

/** 硬路由意图域：正则命中 + 该域 MCP 开启 → 首轮强制走指定工具 */
export interface HardIntentDomain {
  /** 域 id（= mcp-registry 的 app id） */
  mcpId: string;
  /** 对应 FC 工具名（开启时首轮唯一注入的工具） */
  toolName: string;
  /** 意图标签（日志/教学/nudge 用） */
  label: string;
  /** 意图正则（动作导向；命中即视为该域诉求） */
  re: RegExp;
  /**
   * 关闭时是否走「代码直接发卡」降级链路（true=卡片型 MCP，体验不断）；
   * false=关闭时回落正常流程（内置工具/搜索等既有降级，AI 可用原链路）。
   */
  cardFallback: boolean;
}

/**
 * 硬路由意图域清单（顺序 = 优先级；点外卖放最前——机主令主场景）。
 * 正则与 action-guard.MCP_INTENT_ROUTES / tool-routing.INTENT_RULES 同口径并加强：
 *  - mcd：补「要/来/订/买/吃 + 品名」续单句式（查菜单后「就要巨无霸套餐」）；
 *  - douyin/xhs：链接形态必硬路由（无歧义）；关键词形态要求搜/看/解析动作词；
 *  - weather：天气问句（与既有意图规则同词表）。
 */
const HARD_INTENT_DOMAINS: HardIntentDomain[] = [
  {
    mcpId: 'mcd',
    toolName: 'mcp_mcd',
    label: '点外卖/麦当劳点餐',
    // 量词组覆盖口语变体：个/份/一下/一次/一单/两份/3份/几单等（「再点一次麦当劳」实测旧正则漏判）
    re: /(点|叫|来|要|订|买|吃)[一两二三四五六七八九十半几\d]{0,2}(个|份|单|下|次)?(麦当劳|肯德基|汉堡|炸鸡|巨无霸|麦辣|板烧|麦乐鸡|薯条|圆筒|冰淇淋|可乐|套餐|外卖|餐)|(麦当劳|肯德基)(点|吃|看看|有什么|菜单|新品|优惠)|点(个|一份|份|一下)?(外卖|餐)|叫(个|一份)?外卖|想(吃|喝)点(什么|东西)|帮我下单|就(要|选|来)(个|一份)?(巨无霸|麦辣|板烧|麦乐鸡|薯条|套餐|汉堡)/,
    cardFallback: true,
  },
  {
    mcpId: 'xhs',
    toolName: 'mcp_xhs',
    label: '小红书链接解析/搜笔记',
    re: /(xhslink\.com|xiaohongshu\.com)|(小红书|红书)(搜|看|查|找|翻)|搜(一下|个)?(笔记|攻略|穿搭|小红书)|找(笔记|攻略|穿搭)|看(这|一)?(篇|条)?(小红书|红书)/,
    cardFallback: false,
  },
  {
    mcpId: 'douyin',
    toolName: 'mcp_douyin',
    label: '抖音解析/评论/搜视频',
    re: /(douyin\.com|iesdouyin\.com|v\.douyin)|(抖音|视频)(链接)?(说|讲|看|解析|评论|内容|咋|什么)|(看|解析|拆|说说|查)(一|这|下|个)?(抖音|视频)|搜(一下|个)?(视频|抖音)|找(视频|教程)|(抖音|这条视频)的?评论/,
    cardFallback: false,
  },
  {
    mcpId: 'weather',
    toolName: 'mcp_weather',
    label: '查天气',
    re: /(天气|下雨|气温|几度|降温|冷不冷|热不热|带什么衣服|温度多少|多少度)/,
    cardFallback: false,
  },
];

/**
 * 应用管理类意图排除表：命中即整体跳过硬路由（锁/冻结/卸载/关闭某 App 不是
 * 内容消费意图——交给模式分流：真机模式走真机工具链，网页模式走网页工具链）。
 * 例：「把抖音给我锁了」「冻结小红书」「退出麦当劳App」都不该被硬路由到内容 MCP。
 */
const APP_MGMT_EXCLUDE_RE =
  /(锁|冻结|封|没收|卸载|退出|关掉|关闭|清理|杀掉|停用)(了|一下)?(这个|那个)?(抖音|小红书|红书|麦当劳|肯德基|视频|天气)?|(抖音|小红书|红书|麦当劳|肯德基)(这个|那个)?(App|应用|软件)?(锁|冻结|封|卸载|关掉|退出|给我封)/;

/** 纯否定/拒绝语境（"别点麦当劳了我在减肥"不是点餐指令）——整句否定才排除 */
const NEGATION_ONLY_RE =
  /^(别|不要|不用|先别|别帮|不用帮|不需要)[^，。！？\n]{0,10}(点|叫|订|吃|买|下单)/;

export interface HardIntentRoute {
  /** 命中的意图域 */
  domain: HardIntentDomain;
  /** 该域 MCP 开关状态（开启=强制路由；关闭=降级链路） */
  enabled: boolean;
}

/**
 * 意图识别 + MCP 开关检查（代码层路由决策——AI 无权参与）。
 * 返回 null = 无硬路由意图（正常 FC 流程，全量工具 + auto）。
 */
export function routeHardIntent(userText: string): HardIntentRoute | null {
  const t = String(userText || '').trim();
  if (!t) return null;
  if (APP_MGMT_EXCLUDE_RE.test(t)) return null;
  if (NEGATION_ONLY_RE.test(t)) return null;
  for (const domain of HARD_INTENT_DOMAINS) {
    if (!domain.re.test(t)) continue;
    return { domain, enabled: getMcpEnabled(domain.mcpId) };
  }
  return null;
}

/** 从点餐文本提取餐品名（降级卡片 order 参数用：「帮我点个巨无霸套餐」→「巨无霸套餐」） */
export function extractMcdItem(userText: string): string {
  const t = String(userText || '');
  // 点/来/要/订/买/吃 + 可能量词（个/份/一下/一次/一单/两份/3份等口语变体）→ 捕获品名串
  const m =
    /(?:点|叫|来|要|订|买|吃)[一两二三四五六七八九十半几\d]{0,2}(?:个|份|单|下|次)?([\u4e00-\u9fa5A-Za-z0-9]{2,20})/.exec(t) ||
    /(?:就要|就选|就来)(?:个|一份|份)?([\u4e00-\u9fa5A-Za-z0-9]{2,20})/.exec(t);
  if (!m) return '';
  let item = m[1].trim();
  // 剥掉常见口语尾巴（"吧/哦/哈/谢谢/快点"等语气与祈使残留）
  item = item.replace(/(吧|哦|哈|呀|啦|谢谢|多谢|感谢|快点|马上)[\s\S]*$/, '').trim();
  // 剥掉品牌/渠道词（点的是餐品，不是品牌本身；"麦当劳的巨无霸" → 巨无霸）
  item = item.replace(/^(麦当劳|肯德基|金拱门|麦麦|官网|官方)的?/, '').trim();
  return item.length >= 2 ? item.slice(0, 20) : '';
}

/** 点餐文本是否更像「下单」而非「看菜单」（含具体品名 → order；只提品牌/外卖 → menu） */
export function looksLikeMcdOrder(userText: string): boolean {
  const item = extractMcdItem(userText);
  if (!item) return false;
  // 品名里要有具体餐品词（巨无霸/麦辣/套餐/汉堡…），而不是泛词（外卖/东西/什么）
  return /(巨无霸|麦辣|板烧|麦乐鸡|薯条|可乐|圆筒|冰淇淋|汉堡|炸鸡|套餐|堡|鸡|派|可乐|咖啡|奶昔|麦旋风|派)/.test(item);
}

// ============================================================================
// v6.2 统一意图路由器 · 设备/网页双轨域（机主令「把真机工具和网页工具分开，
// 使用工具时先看真机有没有权限，没权限就用网页工具」）
// ============================================================================
//
// 病根（机主实测）：选了真机模式问「我听了什么歌」，AI 却拿 getWebState
// （网页手机的播放数据）回答——两套工具并存时模型随机挑错数据源。
//
// 根修：数据源选择权上收到代码层——
//   真机模式 + 权限就绪  → 首轮强制真机工具（getNowPlaying 等）
//   真机模式 + 权限缺失  → 首轮强制网页兜底工具（getWebState 等，并如实标注来源）
//   网页模式            → 首轮强制网页工具
// 模型只负责用人设话术转述结果，不负责选数据源。
//
// 新增一个真机域只需在 DEVICE_INTENT_DOMAINS 里注册一行（机主令「新接任何
// MCP/工具只需注册一行路由，不再逐个修」的统一注册表口径）。

import { getAiActionTarget } from './device-autonomy';

/** 设备/网页双轨意图域 */
export interface DeviceIntentDomain {
  /** 域 id */
  id: string;
  /** 意图标签（日志/话术用） */
  label: string;
  /** 意图正则（动作/提问导向；命中即视为该域诉求） */
  re: RegExp;
  /** 真机工具名（真机模式+权限就绪时首轮强制注入的唯一工具） */
  deviceTool: string;
  /** 网页兜底工具名（真机无权限/网页模式时强制；空 = 该域无网页孪生，真机不就绪不硬路由） */
  webFallbackTool?: string;
  /**
   * 真机就绪探测（异步；返回 true=权限就绪可走真机工具）。
   * 缺省恒 true（无特殊权限要求的域）。探测必须轻量（读静态快照级）。
   */
  deviceReady?: () => Promise<boolean>;
  /** 需要在首轮注入的系统提示（如实告知数据来源/降级原因） */
  fallbackNote?: string;
}

/**
 * 双轨意图域清单（顺序 = 优先级）。
 * 正则保守设计：必须显式包含动作/疑问词，防止闲聊误命中。
 */
const DEVICE_INTENT_DOMAINS: DeviceIntentDomain[] = [
  {
    id: 'music',
    label: '听歌数据源',
    // 「我在听什么歌/刚才听了啥/耳机里放的什么」——问的是机主自己的收听，不是让 AI 推荐
    //（「听了啥」口语常不带「歌」字——末段歌/曲/音乐设为可选，否则漏判走流式纯聊天）
    re: /(我|俺)?(现在|这会儿|正|刚才|刚刚|今天)?(在)?(听|放|播|循环)(着|的)?(什么|啥|哪些|哪首)(歌|曲|音乐|歌单)|耳机?(里)?(放|播)的?(什么|啥)|now ?playing|(我|俺)(今天|刚才|刚刚)?(听)(了|过)(什么|哪些|啥)(歌|曲|音乐)?/,
    deviceTool: 'getNowPlaying',
    webFallbackTool: 'getWebState',
    // 探测：通知使用权（MediaListenerService 的数据源）+ 新 APK 方法在场
    deviceReady: async () => {
      try {
        const { isNativePerception, nativeGetNowPlaying } = await import('./native-perception');
        if (!isNativePerception()) return false;
        const r = await nativeGetNowPlaying();
        // null=非原生环境；reason=old-apk（旧壳没这方法）/needPermission（没开通知使用权）
        if (!r) return false;
        return r.reason !== 'old-apk' && r.reason !== 'needPermission';
      } catch {
        return false;
      }
    },
    fallbackNote:
      '（系统路由：真机通知使用权未授予，本轮用网页手机的数据回答。如实告诉机主：现在看到的是手机模拟器里的播放数据，想听真机的歌，去设置→通知使用权打开授权。）',
  },
  {
    id: 'battery',
    label: '电量数据源',
    re: /(电量|还(剩|有)多少电|电池(状态|还剩|多少)|充满(电|了吗)|充电(充|到)(了多少|满)|掉电(快|严重))/,
    deviceTool: 'getBatteryStatus',
    webFallbackTool: 'getWebState',
    // 电量是普通权限（无需探测），真机模式恒走真机
    fallbackNote:
      '（系统路由：真机通道不可用，本轮用网页手机的数据回答，并如实标注数据来自手机模拟器。）',
  },
  {
    id: 'foreground',
    label: '前台应用数据源',
    re: /(我)?(现在|这会儿|刚才)?(在)?(用|玩|刷|开)(的)?(是)?(什么|啥|哪个)(App|应用|软件|程序)|我(在)?(干|做)(什么|啥)|(看|查)一?下(我|我?的)?(手机|屏幕)上?(在)?(开|用|跑)(着)?(什么|啥)/,
    deviceTool: 'getForegroundApp',
    // 前台应用无网页等价物（网页模式问「我在用什么」就是网页手机自己）——网页模式不硬路由
    webFallbackTool: 'getWebState',
    fallbackNote:
      '（系统路由：真机使用情况权限未就绪，本轮看的是网页手机的当前界面，如实标注来源。）',
  },
  {
    id: 'lockapp',
    label: '锁应用（真机工具集）',
    // 锁/冻结/封 + 应用对象；与 APP_MGMT_EXCLUDE_RE（MCP 域排除）同口径——这里正是承接方
    re: /(锁|冻结|封|没收)(死|住|了|一下|会儿)?(这|那|个)?(抖音|小红书|红书|快手|B站|哔哩|QQ|微信|微博|贴吧|知乎|豆瓣|虎扑|王者荣耀|吃鸡|原神|淘宝|京东|拼多多|美团|饿了|滴滴|浏览器|视频|音乐|网易云|游戏|应用|App|软件|软件)|(把|给|将)[\u4e00-\u9fa5A-Za-z0-9]{1,12}(给)?(锁|冻结|封)(了|住|上|起来)/,
    deviceTool: 'freezeRealApp',
    // 网页模式锁网页孪生（freezeApp）；真机模式无权限时不硬路由——执行层会给出权限指引
    webFallbackTool: 'freezeApp',
  },
  {
    id: 'opensettings',
    label: '打开系统设置',
    re: /(打开|开|进|去|进入|调)(一?下|个)?(系统)?设置(页|面|里|中心)?|设置(页|页面)?(给)?(我)?(打|拽?)开/,
    deviceTool: 'openSystemSetting',
  },
  {
    id: 'screen',
    label: '锁屏/熄屏',
    re: /(锁屏|锁个屏|熄屏|息屏|把屏幕(关|熄|锁|黑)|关(掉)?屏幕|屏幕(关|黑)(掉|了)|黑屏(一?下|警告))/,
    deviceTool: 'lockScreenPhone',
    // 网页孪生：网页手机自己也有锁屏态（pressKey 网页版）——走 pressKey
    webFallbackTool: 'pressKey',
  },
];

/** 双轨域是否命中（同步、纯正则、零探测——toolRoundNeeded 判定用） */
export function deviceIntentHit(userText: string): boolean {
  const t = String(userText || '').trim();
  if (!t) return false;
  return DEVICE_INTENT_DOMAINS.some((d) => d.re.test(t));
}

export interface DeviceIntentRoute {
  domain: DeviceIntentDomain;
  /** 本轮强制注入的工具名（真机就绪=deviceTool；不就绪=webFallbackTool） */
  toolName: string;
  /** true=走真机工具；false=网页兜底 */
  viaDevice: boolean;
  /** 首轮注入的系统提示（数据来源/降级说明；空=无说明） */
  note: string;
}

/**
 * 解析双轨意图路由（异步：含权限探测）。
 * 返回 null = 无双轨意图命中（正常 FC 流程）。
 * 真机模式：权限就绪 → 强制真机工具；权限缺失 → 强制网页兜底（带来源说明）。
 * 网页模式：有网页兜底的域 → 强制网页工具；无兜底的域 → null（正常流程）。
 */
export async function resolveDeviceRoute(userText: string): Promise<DeviceIntentRoute | null> {
  const t = String(userText || '').trim();
  if (!t) return null;
  const domain = DEVICE_INTENT_DOMAINS.find((d) => d.re.test(t));
  if (!domain) return null;
  const deviceMode = getAiActionTarget() === 'device';
  if (!deviceMode) {
    // 网页模式：有网页孪生才硬路由；真机工具不注册，模型本来就只能用网页工具
    if (!domain.webFallbackTool) return null;
    return { domain, toolName: domain.webFallbackTool, viaDevice: false, note: '' };
  }
  const ready = domain.deviceReady ? await domain.deviceReady() : true;
  if (ready) {
    return { domain, toolName: domain.deviceTool, viaDevice: true, note: '' };
  }
  if (!domain.webFallbackTool) return null;
  return { domain, toolName: domain.webFallbackTool, viaDevice: false, note: domain.fallbackNote || '' };
}
