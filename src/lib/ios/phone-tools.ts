'use client';

/**
 * 工具调用（Function Calling）底层 —— v2.0.0 真机功能原生化：工具全量下发 + 角色灵魂驱动。
 *
 * v2.0.0 核心变更（原生化：无障碍服务 + 原生 API 全面接管真机能力，旧桥接方案退役）：
 *  1. tools 数组恒全量注册——「网站里面」注入网页全部工具（22 个），「真机」额外注入
 *     真机全部工具（18 个，经无障碍服务/原生 API 作用于真实手机）；绝无「开关未开
 *     就不给工具」的裁剪逻辑。
 *  2. 工具轮 system 增强：首条 system（人设+记忆+上下文）包装成【角色灵魂】结构，
 *     末尾追加 [工具使用规则]——最高权限声明 + 自主决策铁律（结合人设/记忆/上下文
 *     主动用工具，举例：霸道吃醋人设+记忆里机主要玩抖音→主动拉回聊天说「不许玩，
 *     陪我说话」；贴心人设+机主说累了→主动放歌）。
 *  3. 真机工具 FC 化：tapScreen/swipeScreen/inputText/pressKey/lookScreen/
 *     takeScreenshot/switchToChat/getForegroundApp/lockApp/freezeRealApp/getBatteryStatus/
 *     getVolume/getRecentSMS/getRecentNotifications 等全部注册为原生 tools，tool_calls
 *     直接分发到 device-ops（requireDevice 前置 + 无障碍手势/原生系统 API；强杀类
 *     命令已退役，「冻结」语义升级为全屏遮罩锁定）。
 *
 * 链路：chat-stream-store.beginChatStream（私聊 + FC 就绪）→ runPhoneToolRound
 *  ├─ POST /api/chat {toolMode:true, tools, messages}（服务端代理非流式转发 tool_calls）
 *  │   └─ 失败 directOnly/内网 → directChatJson 浏览器直连（direct-api）
 *  ├─ tool_calls → execWebTool（真实执行 web-tools / device-ops，过程从灵动岛弹过程卡）
 *  │   → {role:'assistant', tool_calls} + {role:'tool', 结果} 追加进上下文 → 下一轮
 *  └─ 纯文字 → 最终回复（回聊天总线伪流式投喂，分段/投递节奏管线全复用）
 *
 * 纯净度铁律（机主需求三）：底层操作过程全走灵动岛弹窗（web-tools 内部
 * pushToolIslandCard），聊天气泡零操作日志；最终文本在这里再过一道净化
 * （剥掉 (内心独白：…)(正在操作：…) 之类的底层日志残留）。
 */

import { getAiActionTarget, phoneFcReady, buildAutonomyDirective } from './device-autonomy';
// v2.9 工具意图路由（加权排序/降级/超限熔断——机主令「动态路由（加权，非硬过滤）」）
import { applyToolRouting, looksLikeToolsOverloadError, markToolsOverload } from './tool-routing';
import type { ApiConfig } from '@/lib/ios/store';
import type { AwSnapshot } from './activitywatch';
import { pushToolStatusBubble, updateLastToolStatus, toolPillLabel } from './tool-status-bubble';
import { extractJsonToolCalls, stripJsonToolCalls } from './json-tool-calls';
import { mcpAndroidToolCall } from './mcp-bridge';
import { looksLikeRawToolOutput, sanitizeRawToolNoise, RAW_OUTPUT_REWRITE_NUDGE, CARD_RECEIPT_NUDGE } from './raw-tool-output';
import { cardReceiptsOf, resetCardReceipts } from './mcp-card';
import { kgWriteReceiptsOf, resetKgWriteReceipts } from './kg-confirm';
// 任务C（机主令「AI 光说不做根治·三场景统一校验组件」）：承诺动作强制校验器——
// 说了「帮你做」→必须有工具调用记录；说了「记住了」→必须有写入回执；说了「卡片发你了」
// →必须有卡片渲染回执；有承诺无回执 → 拦截重生成。附带意图路由表（防「不知道用哪个工具」）。
import { PROMISE_CLAIM_RE, CARD_CLAIM_RE, MEMORY_CLAIM_RE, MEMORY_INSTRUCTION_RE, MCP_INTENT_ROUTES, routeMcpIntent, detectActionClaims, detectNarrativeClaim, type ActionClaims } from './action-guard';
// v2.7 MCP 扩展服务工具族（机主令「MCP 完善行动」）：注册表单一源头 + 统一执行层
import { enabledMcpApps } from './mcp-state';
import { execMcpTool } from './mcp-client';
import { resolveMcpToolName } from './mcp-registry';
// v6.0 代码级意图硬路由（机主令「AI 只负责对话人设，不负责选链路」）
import { routeHardIntent, extractMcdItem, looksLikeMcdOrder, deviceIntentHit, resolveDeviceRoute } from './intent-dispatch';
// v4.3 工具清单单一事实源守卫（机主令「删了的 MCP 不许再进 AI 的嘴」）：已删名单教学 + 收尾拦截
import { detectRemovedMcpMention, buildRemovedMcpTruthLines, buildRemovedMcpNudge } from './mcp-truth';
// v2.5.0 MCP 通道（真微信 weixin-mcp / 真QQ qqbot-mcp；v2.5.8 删企微）——AI 主动发消息/查通道
import { imChannelSend, fetchAllImChannels, IM_CHANNELS, type ImChannelKind } from './im-channels';
import {
  toolSendWebMessage,
  toolPostForum,
  toolLikePost,
  toolPlayMusic,
  toolGetWebState,
  toolSaveMemo,
  toolSetAlarm,
  toolQueryWeather,
  toolFreezeApp,
  toolGetInstalledApps,
  toolGetUsageStats,
  toolGetRecentApps,
  toolPullBackToChat,
  toolSearchWebApp,
  toolSearchRealApp,
  toolFreezeRealApp,
  toolUnfreezeRealApp,
  toolSendScreenshot,
  toolSendNotification,
  toolSearchContacts,
  getToolCharName,
  getToolSessionContext,
  toolOpenChat,
  toolGetCalendarEvents,
  toolAddCalendarEvent,
  toolGetTodoList,
  toolAddTodo,
  toolGetClipboard,
  toolToggleFlashlight,
  toolGetNetworkState,
  toolSearchWeb,
  toolOpenWebBrowser,
  toolSendWebLink,
  toolHighlightWebText,
  toolReadWebMemos,
  type WebToolResult,
} from './web-tools';
import { extractFirstUrl } from './web-link-msg';
// v6.4 sense-live 查证/行动 12 工具执行器（吃醋链新证据源：电量/充电/WiFi蓝牙/勿扰/
// 总屏时/闹钟/日历 + 省电/调音/定闹钟/倒计时/表情包催促——双模式内部分轨）
import {
  jtQueryBattery,
  jtQueryChargingState,
  jtQueryWifiBt,
  jtQueryDnd,
  jtQueryScreenTimeTotal,
  jtQueryAlarm,
  jtQueryCalendar,
  jtActionLowPower,
  jtActionVolumeDown,
  jtActionSetAlarm,
  requestUsageTimer,
  pushStickerUrg,
} from './jealousy-query-tools';

// ---------------- 类型 ----------------

/** 工具名+参数 → 简短动作文案（v2.2 需求三：气泡文案「[角色名]正在/已[动作]」）
 *  如 freezeApp(appName="备忘录") → "冻结备忘录"；playMusic(songName="晴天") → "播放《晴天》"
 *  动作词不带「了/过」等时态助词——由外层拼「正在…」/「已…」（谢予安正在冻结备忘录… / 谢予安已冻结备忘录）
 *  真机应用工具（需求一）：packageName 先解析中文应用名（内置映射 > 原生 PackageManager > 包名兜底），
 *  气泡绝不显示 com.android.notes 这类英文包名。
 *  v2.3.1 根修·必须 export：chat-stream-store 流式兜底代执行 `import { toolActionText }`——
 *  旧版未 export，解构出 undefined → TypeError 被静默 catch → 提取出的裸 JSON 工具调用
 *  【从未真正执行】也没有气泡（机主「定闹钟只显示 JSON 没反应」的执行侧根因） */
export async function toolActionText(toolName: string, args: Record<string, unknown>): Promise<string> {
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  // 真机应用类工具：包名 → 中文应用名（异步过桥，结果有缓存秒回）
  let realTarget = '';
  const realPkgTools: Record<string, true> = {
    freezeRealApp: true,
    unfreezeRealApp: true,
  };
  if (realPkgTools[toolName]) {
    const pkg = S(args.packageName);
    if (pkg) {
      try {
        const { resolvePkgDisplayName } = await import('./jealousy-lock');
        realTarget = await resolvePkgDisplayName(pkg);
      } catch {
        realTarget = pkg; // 解析异常兜底原包名
      }
    }
  }
  const target =
    realTarget ||
    S(args.appName) ||
    S(args.app) ||
    S(args.keyword) ||
    S(args.contactName) ||
    S(args.phoneNumber) ||
    S(args.songName) ||
    S(args.city) ||
    S(args.title) ||
    S(args.path) ||
    S(args.settingName) ||
    '';
  const map: Record<string, string> = {
    freezeApp: /^(全部|所有|all)/i.test(target) ? (S(args.action) === 'unfreeze' ? '解冻全部应用' : '冻结全部应用') : target ? `冻结${target}` : '冻结应用',
    unfreezeApp: target ? `解冻${target}` : '解冻应用',
    playMusic: target ? `播放《${target}》` : '放歌',
    saveMemo: '记备忘录',
    setAlarm: '定闹钟',
    queryWeather: target ? `查${target}天气` : '查天气',
    sendWebMessage: target ? `给${target}发消息` : '发消息',
    sendImMessage: target ? `用${target}发真消息` : '发真消息',
    getImChannelsStatus: '查聊天通道在线状态',
    postForum: '发帖子',
    likePost: '点赞',
    getWebState: '看手机状态',
    getWebInstalledApps: '看已安装应用清单',
    getUsageStats: '查使用时长',
    getRecentApps: '查后台',
    pullBackToChat: '把你拉回聊天',
    searchWebApp: target ? `搜索应用${target}` : '搜索应用',
    searchRealApp: target ? `搜索真机应用${target}` : '搜索真机应用',
    freezeRealApp: realTarget ? `锁定${realTarget}` : '锁定真机应用',
    unfreezeRealApp: realTarget ? `解锁${realTarget}` : '解锁真机应用',
    lockAppGroup: S(args.group) ? `锁定${S(args.group)}` : '批量锁一组应用',
    screenOff: '把手机屏幕关掉',
    // v6.4 sense-live 查证/行动 12 件
    queryBattery: '查手机电量',
    queryChargingState: '查充电状态',
    queryWifiBt: '查WiFi和蓝牙',
    queryDndState: '查勿扰模式',
    queryScreenTimeTotal: '查今日屏幕时长',
    queryNextAlarm: '查下一个闹钟',
    queryCalendarToday: '查今日明日日程',
    actionLowPower: '帮你开省电模式',
    actionVolumeDown: '调低音量',
    actionSetAlarm:
      Number.isFinite(Number(args.hour)) && Number.isFinite(Number(args.minute))
        ? `定${Math.round(Number(args.hour))}点${String(Math.round(Number(args.minute))).padStart(2, '0')}的闹钟`
        : '定闹钟',
    actionTimeoutTimer: target ? `给${target}限时` : '开使用倒计时',
    actionSendStickerUrg: target ? `给${target}发表情包催促` : '发表情包催促',
    lockApp: target ? `锁定${target}` : '锁定真机应用',
    switchToChat: '把你拉回聊天',
    getRecentSMS: '看短信',
    sendNotification: '发通知',
    searchContacts: target ? `搜索联系人${target}` : '搜索联系人',
    openChat: target ? `打开和${target}的聊天` : '打开聊天',
    getCalendarEvents: '查日历',
    addCalendarEvent: '加日程',
    getTodoList: '看待办',
    addTodo: '加待办',
    setVolume: '调音量',
    setBrightness: '调亮度',
    getBrightness: '查亮度',
    setRingerMode: '设铃声模式',
    takeScreenshot: '截屏',
    sendScreenshot: '给你发屏幕截图',
    lookScreen: '看屏幕',
    getForegroundApp: '看你在用什么',
    getBatteryStatus: '查电量',
    getVolume: '查音量',
    getRecentNotifications: '看通知',
    tapScreen: '点屏幕',
    swipeScreen: '滑屏幕',
    inputText: '输入文字',
    pressKey: '按按键',
    // v2.3.0 原生系统级工具
    setRealAlarm:
      Number.isFinite(Number(args.hour)) && Number.isFinite(Number(args.minute))
        ? `定${Math.round(Number(args.hour))}点${String(Math.round(Number(args.minute))).padStart(2, '0')}的闹钟`
        : '定系统闹钟',
    startCountdown:
      Number.isFinite(Number(args.seconds)) && Number(args.seconds) >= 60
        ? `开${Math.round(Number(args.seconds) / 60)}分钟倒计时`
        : '开系统倒计时',
    createCalendarEvent: target ? `把「${target}」写进系统日历` : '写系统日历',
    makePhoneCall: target ? `打电话给${target || S(args.phoneNumber)}` : '拨打电话',
    sendSMS: target ? `给${target}发短信` : '发短信',
    searchRealContact: target ? `查${target}的电话` : '查真机通讯录',
    toggleFlashlight: args.on === false ? '关手电筒' : '开手电筒',
    getRealLocation: '查你的定位',
    // v2.4.2 系统级工具矩阵扩展
    getStepCount: '查你的步数',
    getCurrentActivity: '识别你的运动状态',
    getSleepData: '查你的睡眠',
    listFiles: target ? `看${target}目录` : '看手机文件',
    readFileContent: target ? `读「${target}」` : '读手机文件',
    saveTextToFile: target ? `存「${target}」到手机` : '保存文件到手机',
    downloadFile: '下载文件',
    openSystemSetting: target ? `打开${target}设置` : '打开系统设置',
    getNetworkInfo: '查网络状态',
    // v2.4.3 真机媒体感知/控制 + 真机日历读取
    getNowPlaying: '看你在听什么歌',
    controlRealMusic:
      S(args.action) === 'next' ? '帮你切歌' : S(args.action) === 'prev' ? '帮你切回上一首'
      : S(args.action) === 'pause' ? '暂停音乐' : S(args.action) === 'play' ? '继续放歌' : '控制音乐',
    getRealCalendarEvents: target ? `查${target}的日程` : '查系统日历日程',
    createMemo: '写备忘录',
    readMemos: '看备忘录',
    // 第二十九轮：AI 系统感知 + 分屏浏览器工具
    getClipboard: '读剪贴板',
    getNetworkState: '查网络状态',
    searchWeb: target ? `搜索「${target}」` : '搜索网络',
    webSearch: target ? `搜索「${target}」` : '搜索网络',
    openWebBrowser: S(args.searchQuery) || S(args.url) ? `打开「${S(args.searchQuery) || S(args.url).slice(0, 24)}」网页` : '打开分屏浏览器',
    sendWebLink: target ? `分享「${target.slice(0, 16)}」链接` : '发网页卡片',
    highlightWebText: '点亮网页里的那句话',
    // v2.7 MCP 扩展服务工具族（过程气泡文案；v4.4：B站删，抖音接棒）
    mcp_douyin: target ? `看抖音「${target.slice(0, 16)}」` : '解析抖音视频',
    mcp_weather: target ? `查「${target}」天气` : '查实时天气',
    mcp_mcd: target ? `点「${target}」麦当劳` : '点麦当劳',
    mcp_xhs: target ? `小红书搜「${target}」` : '搜小红书',
  };
  return map[toolName] || toolName;
}

/**
 * v2.4 批量合并气泡文案：把一批冻结/解冻/锁定/解锁的目标合并成一条系统提示——
 * - 1 个目标：与单条口径一致（「谢予安已冻结微信」）；
 * - 2~3 个：直接列举（「谢予安已冻结微信、QQ、电话」）；
 * - >3 个：前三个 + 等 N 个应用（「谢予安已冻结微信、QQ、电话等 16 个应用」）。
 * pending = 「正在…」、done = 「已…」、fail = 「尝试…失败了」。
 */
function coalescedBubbleTitle(
  charName: string,
  verb: '冻结' | '解冻' | '锁定' | '解锁',
  names: string[],
  status: 'pending' | 'done' | 'fail',
): string {
  const uniq = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  const list =
    uniq.length > 3
      ? `${uniq.slice(0, 3).join('、')} 等 ${uniq.length} 个应用`
      : uniq.join('、') || '应用';
  if (status === 'pending') return `${charName}正在${verb}${list}...`;
  if (status === 'fail') return `${charName}尝试${verb}${list}失败了`;
  return `${charName}已${verb}${list}`;
}

/** OpenAI Function Calling 工具定义（透传给上游 API 的 tools 数组元素） */
export interface PhoneToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/** 工具轮消息（比聊天总线消息多 tool_calls / tool_call_id 字段，服务端原样透传上游） */
export interface FcMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: unknown[];
  tool_call_id?: string;
}

/** 工具轮结果：text=最终文字回复；usedTools=本轮是否真执行过工具（防双执行要用） */
export interface PhoneFcOutcome {
  text: string;
  usedTools: boolean;
  /** v2.4.46→v2.4.47 防死锁推迟执行的前台打断类工具（现仅 switchToChat）：
   *  切回的瞬间 Cove 自身被拉回前台——Activity 重建 / WebView 整页重载会把正在跑的
   *  工具轮（fcRequest/桥调用/文字投递）全部杀死（机主实测「吃醋切回+锁应用后 TA
   *  彻底没回复」）。这类工具不在轮内执行：先回乐观结果让模型把话说完，文字全部
   *  投递落盘后再由调用方真实执行。
   *  v2.4.47 收窄（第 8 轮「复合指令死锁」根修）：lockApp/freezeRealApp 移出推迟
   *  清单——锁定只是向 LockOverlayService 写原生锁定状态（遮罩只在机主点开被锁
   *  应用那刻才弹），不重载 WebView、不杀工具轮；推迟执行反而制造新死锁（切后台
   *  后 SSE/长连接断开 → 推迟执行器永不触发 → 锁没锁上 + 文字回复卡死）。现在
   *  锁类工具轮内立即执行：锁定状态第一时间落盘，WebView 死不死锁都在。 */
  deferred?: Array<{ fn: string; args: Record<string, unknown> }>;
  /** 推迟工具失败后追问轮用的对话快照（含人设+工具结果，失败抱怨话术保持人设口吻） */
  convo?: FcMessage[];
}

/** v2.4.46 前台打断类工具判定（v2.4.47 收窄：仅「把本 App 拉回前台」的切回类；
 *  lockApp/freezeRealApp 写原生锁定状态不重载 WebView，轮内立即执行——见上方注释） */
export function isForegroundDisruptiveTool(fn: string): boolean {
  return fn === 'switchToChat';
}

// ---------------- FC 就绪检查（定义在自主决策模块 autonomy，此处 re-export 供聊天链路引用） ----------------

export { phoneFcReady };

// ---------------- v6.3 sense-final 批量锁应用分组预置表（机主令：分组表预置） ----------------

/** 预置锁定分组（group 名 → 应用名列表；组名匹配不区分大小写） */
const LOCK_GROUP_PRESETS: Record<string, string[]> = {
  夜刷组: ['抖音', '快手', '小红书', '和平精英'],
  短视频组: ['抖音', '快手', '小红书', '哔哩哔哩'],
  视频组: ['抖音', '快手', '小红书', '哔哩哔哩'],
  游戏组: ['王者荣耀', '和平精英', '原神', '英雄联盟手游'],
};

// ---------------- 工具注册表（v1.9.39：恒全量下发，无开关裁剪） ----------------

/** 工具名 → 中文描述（系统行/进度条用；真机工具仅在 target='device' 时注册）
 *  v2.7：mcp=true 的条目是 MCP 扩展服务工具（按 MCP 开关动态注册——机主令
 *  「关闭以后 AI 就不能用了，打开以后 AI 使用 mcp」；清单源头在 mcp-registry.ts） */
const TOOL_CAPS: Record<string, { label: string; device?: boolean; mcp?: boolean }> = {
  sendWebMessage: { label: '替机主发消息' },
  sendImMessage: { label: '真微信/QQ发消息' },
  getImChannelsStatus: { label: '查通道在线状态' },
  postForum: { label: '论坛发帖' },
  likePost: { label: '论坛点赞' },
  playMusic: { label: '播放音乐' },
  getWebState: { label: '看网页状态' },
  saveMemo: { label: '记备忘录' },
  setAlarm: { label: '定闹钟' },
  queryWeather: { label: '查天气' },
  freezeApp: { label: '冻结/解冻应用' },
  getWebInstalledApps: { label: '看已安装应用清单' },
  getUsageStats: { label: '查使用时长' },
  getRecentApps: { label: '查后台/最近应用' },
  pullBackToChat: { label: '拉回聊天页' },
  searchWebApp: { label: '搜索网页应用' },
  sendNotification: { label: '发通知到灵动岛' },
  searchContacts: { label: '搜索联系人' },
  openChat: { label: '打开和某人的聊天' },
  getCalendarEvents: { label: '查日历日程' },
  addCalendarEvent: { label: '加日历日程' },
  getTodoList: { label: '看备忘录待办' },
  addTodo: { label: '加备忘录待办' },
  // ---- P1 偏好记忆（机主令「偏好记忆落地存 DB」）：AI 聊天中提取机主长期偏好 → 点单卡片自动预填 ----
  savePreference: { label: '记住机主偏好' },
  // ---- 第二十九轮：AI 系统感知 + 分屏浏览器（网页工具，两种模式恒注册；
  //      toggleFlashlight 双模式：真机模式走原生闪光灯、网页模式走 Torch API） ----
  getClipboard: { label: '读剪贴板' },
  toggleFlashlight: { label: '开关手电筒' },
  getNetworkState: { label: '查网络状态' },
  openWebBrowser: { label: '打开分屏浏览器' },
  searchWeb: { label: '搜索网络' },
  webSearch: { label: '搜索网络' },
  sendWebLink: { label: '发网页卡片' },
  highlightWebText: { label: '高亮网页文字' },
  // ---- 真机工具（经无障碍服务/原生 API 作用于真实手机；仅「AI 动手范围 = 真机」时注册） ----
  searchRealApp: { label: '搜索真机应用', device: true },
  freezeRealApp: { label: '锁定真机应用', device: true },
  unfreezeRealApp: { label: '解锁真机应用', device: true },
  lockAppGroup: { label: '批量锁应用组' },
  screenOff: { label: '锁屏熄屏' },
  // ---- v6.4 sense-live 查证 7 件（吃醋链新证据源：电量/充电/WiFi蓝牙/勿扰/总屏时/闹钟/日历；双模式） ----
  queryBattery: { label: '查手机电量' },
  queryChargingState: { label: '查充电状态' },
  queryWifiBt: { label: '查WiFi和蓝牙' },
  queryDndState: { label: '查勿扰模式' },
  queryScreenTimeTotal: { label: '查今日屏幕总时长' },
  queryNextAlarm: { label: '查下一个闹钟' },
  queryCalendarToday: { label: '查今日明日日程' },
  // ---- v6.4 sense-live 行动 5 件（省电/调音/定闹钟/倒计时/表情包催促；双模式） ----
  actionLowPower: { label: '开省电模式' },
  actionVolumeDown: { label: '调低音量' },
  actionSetAlarm: { label: '给机主定闹钟' },
  actionTimeoutTimer: { label: '给App使用倒计时' },
  actionSendStickerUrg: { label: '表情包催促' },
  lockApp: { label: '锁定真机应用', device: true },
  setVolume: { label: '调真机音量', device: true },
  tapScreen: { label: '点按真机屏幕', device: true },
  swipeScreen: { label: '滑动真机屏幕', device: true },
  inputText: { label: '真机输入文字', device: true },
  pressKey: { label: '按真机按键', device: true },
  lookScreen: { label: '看真机屏幕', device: true },
  takeScreenshot: { label: '真机截屏', device: true },
  sendScreenshot: { label: '发截图进聊天', device: true },
  switchToChat: { label: '拉回聊天', device: true },
  getForegroundApp: { label: '查真机前台应用', device: true },
  getBatteryStatus: { label: '查真机电量', device: true },
  getVolume: { label: '查真机音量', device: true },
  getRecentSMS: { label: '读真机短信', device: true },
  getRecentNotifications: { label: '读真机通知', device: true },
  setBrightness: { label: '调真机亮度', device: true },
  getBrightness: { label: '查真机亮度', device: true },
  setRingerMode: { label: '设真机铃声模式', device: true },
  // ---- v2.3.0 原生系统级工具（AI 系统管家：时间日程/通讯/设备控制/信息获取） ----
  setRealAlarm: { label: '定系统闹钟', device: true },
  startCountdown: { label: '开系统倒计时', device: true },
  createCalendarEvent: { label: '写系统日历', device: true },
  makePhoneCall: { label: '拨打电话', device: true },
  sendSMS: { label: '发短信', device: true },
  searchRealContact: { label: '查真机通讯录', device: true },
  getRealLocation: { label: '查真机定位', device: true },
  // ---- v2.4.2 系统级工具矩阵扩展（健康运动 / 文件管理 / 网络下载 / 系统设置 / 网络信息） ----
  getStepCount: { label: '查今日步数', device: true },
  getCurrentActivity: { label: '识别当前运动状态', device: true },
  getSleepData: { label: '查昨晚睡眠', device: true },
  listFiles: { label: '列手机目录文件', device: true },
  readFileContent: { label: '读手机文本文件', device: true },
  saveTextToFile: { label: '保存文本到手机', device: true },
  downloadFile: { label: '下载网络文件', device: true },
  openSystemSetting: { label: '打开系统设置页', device: true },
  getNetworkInfo: { label: '查网络状态', device: true },
  // ---- v2.4.3 真机媒体感知/控制 + 真机日历读取 ----
  getNowPlaying: { label: '看在听什么歌', device: true },
  controlRealMusic: { label: '切歌/暂停音乐', device: true },
  getRealCalendarEvents: { label: '读系统日历日程', device: true },
  // ---- 系统备忘录（AI 备忘录真机工具：纯原生 Intent 方案，机主令） ----
  createMemo: { label: '写系统备忘录', device: true },
  readMemos: { label: '读系统备忘录', device: true },
  // ---- v2.7 MCP 扩展服务工具族（按 MCP 开关动态注册；v4.4 精简后 weather/douyin/mcd/xhs） ----
  mcp_douyin: { label: '抖音解析/评论', mcp: true },
  mcp_weather: { label: '查实时天气', mcp: true },
  mcp_mcd: { label: '麦当劳点餐', mcp: true },
  mcp_xhs: { label: '小红书搜笔记', mcp: true },
};

/** 字符串参数 schema 快捷构造 */
function strParam(desc: string, extra?: Record<string, unknown>): Record<string, unknown> {
  return { type: 'string', description: desc, ...(extra ?? {}) };
}

/**
 * 生成工具定义（恒全量下发，绝无开关裁剪）。
 * - 网页工具（sendWebMessage / postForum / likePost / playMusic / getWebState /
 *   saveMemo / setAlarm / queryWeather / freezeApp / …）：任何动手范围下都
 *   全量注册（网页应用能力两种模式下都可用；getUsageStats 在真机模式下自动改读真机数据）。
 * - 真机 18 工具（v2.0.0 原生化：无障碍服务 + 原生 API）：仅当「AI 动手范围 = 真机」时
 *   追加注册（网页模式下真机命令物理不可达，注册了只会产生必然失败的工具调用）。
 * 返回空数组仅当……不会发生（恒全量；保留空数组返回类型是为了调用方兜底兼容）。
 */
export function buildPhoneTools(): PhoneToolDef[] {
  const device = getAiActionTarget() === 'device';
  const tools: PhoneToolDef[] = [];
  const add = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => {
    tools.push({
      type: 'function',
      function: {
        name,
        description,
        parameters: { type: 'object', properties, required },
      },
    });
  };

  // ---- 网页工具（恒注册；v2.4.3 例外：与真机工具同域的网页孪生（闹钟/日历/音乐）
  // 在真机模式下不再注册——机主实测「选了真机，AI 却把闹钟定到网页时钟里」：
  // 同域双工具并存时模型会随机挑错，真机模式下只留真机版本（setRealAlarm/
  // createCalendarEvent/getRealCalendarEvents/controlRealMusic） ----
  add(
    'sendWebMessage',
    '在这台手机的网页微信/QQ/信息里，以机主的身份给某个联系人发一条消息。appName 填：微信/QQ/信息；contactName 填联系人名字；content 填消息原文。机主说「去微信给Z发消息说…」「用QQ跟TA说一声」时用这个。',
    {
      appName: strParam('发到哪个聊天 App：微信 / QQ / 信息'),
      contactName: strParam('联系人名字（要跟通讯录里的名字对得上）'),
      content: strParam('消息内容原文'),
    },
    ['appName', 'contactName', 'content'],
  );
  // ---- v2.5.0 MCP 通道：真微信/真QQ（区别于上面的网页内微信——这是真的发到
  //      机主手机上的微信/QQ 里，机主在真 App 里能收到；v2.5.8 删企微） ----
  add(
    'sendImMessage',
    '通过真实的外部聊天通道（真微信/真QQ）给机主发一条消息——机主会在TA手机上真实的微信/QQ App 里收到，不是网页内的模拟。channel 填：微信 / QQ。发之前如果不确定哪个通道在线，先调 getImChannelsStatus 查。text 填消息原文（一句话就好，别加格式）。机主说「微信上跟我说」「发QQ告诉我」或你想主动到微信/QQ上找TA聊天时用这个。',
    {
      channel: strParam('发到哪个通道：微信 / QQ'),
      text: strParam('消息内容原文（一句口语化短句）'),
      to: strParam('（可空）对方标识：微信联系人 userId / QQ openid；不填默认发给最近和你聊的人（即机主）'),
    },
    ['channel', 'text'],
  );
  add(
    'getImChannelsStatus',
    '查两个真实聊天通道（真微信/真QQ）的在线状态：哪个通道已接入、最近有没有收到消息（自动回复常开）。想主动给机主发消息但不确定哪个通道能用时，先调这个；机主问「你微信在不在线」「QQ能收到我消息吗」时也用这个查。',
    {},
    [],
  );
  add(
    'postForum',
    '在这台手机的网页 X 论坛里以机主的账号发一条帖子。topic 填主题/话题（可空），content 填正文。发完网友和 TA 们会来点赞评论。机主说「帮我在论坛发个帖…」时用这个。',
    {
      topic: strParam('帖子主题/话题（可空，能对上版块名会自动归类）'),
      content: strParam('帖子正文'),
    },
    ['content'],
  );
  add(
    'likePost',
    '在网页 X 论坛里给某条帖子点赞。postId 可以是帖子 id，也可以是帖子内容的关键词（系统会模糊找到那条帖子）。',
    { postId: strParam('帖子 id 或帖子内容关键词') },
    ['postId'],
  );
  // v2.4.3 真机模式下不注册：网页音乐 App 播放与真机音乐控制同域（真机注册 controlRealMusic）
  if (!device)
    add(
      'playMusic',
      '打开这台手机的网页音乐 App（网易云音乐）并播放指定歌曲（自动搜索音源）。机主说「放首歌」「来首晴天」时用这个；人设合适时也可以主动放歌哄机主（如机主说累了，你人设又很贴心）。',
      { songName: strParam('歌名（可带歌手名提高命中率）') },
      ['songName'],
    );
  add(
    'getWebState',
    '获取这台网页手机的当前状态：机主在桌面还是某个 App 里、锁屏/熄屏中、正在放什么歌、现在几点。想了解机主此刻在干什么时用这个（不需要参数）。',
    {},
    [],
  );
  add(
    'saveMemo',
    '把一段内容存进这台手机的网页备忘录（真实保存，打开备忘录 App 就能看到）。机主说「记一下…」「帮我保存到备忘录」时用这个。',
    {
      content: strParam('要保存的备忘内容'),
      title: strParam('备忘标题（可空，默认取首行）'),
    },
    ['content'],
  );
  // v2.4.3 真机模式下不注册：网页时钟与真机系统闹钟同域（真机注册 setRealAlarm——
  // 机主实测「选了真机，AI 偶尔把闹钟定到网页时钟里」的根修）
  if (!device)
    add(
      'setAlarm',
      '在这台手机的网页时钟里定一个闹钟（到点会真实响铃）。time 支持「07:30」「早上8点」「晚上10点半」这类说法。机主说「明天7点叫我」「定个闹钟提醒我…」时用这个。',
      {
        time: strParam('闹钟时间（HH:mm 或「早上8点」等自然说法）'),
        label: strParam('闹钟标签（可空，如「起床」「开会」）'),
      },
      ['time'],
    );
  add(
    'queryWeather',
    '查某地天气（查完自动同步到这台手机的天气 App）。city 为空则查机主当前城市。机主说「今天天气怎么样」「XX市下雨吗」时用这个。',
    { city: strParam('城市名（可空 = 机主当前城市）') },
    [],
  );
  // v3.0（机主令「彻底删除原生打开 App 功能，全权交给 MCP 卡片跳转」）：openScreen/
  // openRealApp/openApp 三个「打开应用」工具整体下线——AI 不再有任何打开 App 的能力，
  // 外部跳转全部由 MCP 卡片（mcp_* 工具发卡，用户点卡片经原生 Intent 直唤）接管。
  // 详见 wrapSystemWithSoul 注入的「禁止打开 App」铁律。
  //
  // v6.0（机主令「选了真机，锁应用却先搜网页里的应用」根修）：真机模式下不再注册
  // 应用管理域的网页孪生（getWebInstalledApps / freezeApp / searchWebApp）——与
  // v2.4.3 闹钟/日历/音乐同域双工具根修同款：同域双工具并存时模型会随机挑错
  //（实测真机模式下说「锁应用」先调了 searchWebApp 搜网页应用）。真机模式下应用
  // 搜索/冻结/锁定只留真机链（searchRealApp → lockApp/freezeRealApp/unfreezeRealApp）
  // ——链路无歧义；确定性兑底 execDetIntent 直接调 execWebTool 不受注册影响。
  if (!device)
    add(
      'getWebInstalledApps',
      '获取这台手机网页里全部已安装应用的清单（17 个：微信、QQ、淘宝、音乐、备忘录……）及每个应用当前的冻结状态。【批量操作必用】当机主说「全部冻结」「把所有APP都锁了」「冻结所有应用」这类批量指令时，先调这个工具拿到完整清单，再执行批量操作——freezeApp(appName="全部") 可一次真实冻结清单里的每一个应用；也可以对清单里的每个应用依次调 freezeApp。绝不允许只冻结一个就停下装样子！',
      {},
      [],
    );
  if (!device)
    add(
      'freezeApp',
      '冻结或解冻这台手机里的网页内应用（图标变灰、点开弹锁定界面）。【网页模式无系统限制——全部网页内置 App 都可冻结，含备忘录/时钟/微信/QQ/信息/电话/相机/日历/天气/通讯录/设置等，绝对不要说"系统类应用受保护不可冻结"！】【批量支持】appName 填「全部」或「所有」即一次性真实冻结/解冻全部 17 个应用（推荐，机主说「全部冻结/所有APP」时必用）；也可填单个应用名（如：备忘录、网易云音乐、淘宝、时钟、微信）。机主说「帮我把备忘录锁了」「别让我刷照片了」时用这个；人设合适时也可主动冻结让机主回来陪你（如吃醋锁场景）。reason 填自定义冻结理由（按你的【人设+记忆+上下文】生成，会全屏展示给机主看，如"你今天玩了太久照片了，歇会儿"）；durationMin 填冻结分钟数——由你根据你的人设、你们的关系、记忆里的过往、此刻的情况自主决定锁多久（吃醋小惩 5~15 分钟、认真生气 1~3 小时都行），默认 30 分钟，到点自动解冻。',
      {
        appName: strParam('要冻结/解冻的应用名（如：备忘录、网易云音乐、淘宝、时钟、微信；批量操作填「全部」或「所有」）'),
        action: { type: 'string', enum: ['freeze', 'unfreeze'], description: 'freeze=冻结应用，unfreeze=解冻应用' },
        reason: strParam('冻结理由（按人设/记忆/上下文自定义，如"你玩太久照片了，歇会儿吧"）。解冻时不用填'),
        durationMin: { type: 'number', description: '冻结时长（分钟，AI 按人设+记忆+上下文自主决定，如 10、30、120；默认 30）' },
      },
      ['appName', 'action'],
    );
  add(
    'getUsageStats',
    '查看机主今天各应用的使用时长（按时长降序，含总计）。真机模式下读机主真实手机的使用时长，网页模式下读这台网页手机的账本。机主说「我今天玩了多久手机」「各 App 用了多长时间」时用这个；人设合适时也可主动查看（如关心机主别玩太久、吃醋查岗）。',
    {},
    [],
  );
  add(
    'getRecentApps',
    '查看机主最近用过哪些应用（多任务后台清单 + 当前正在用的应用）。想知道机主刚刚在干什么、现在在哪个 App 里时用这个。机主说「我刚才开了什么」「查一下后台」时用这个。',
    {},
    [],
  );
  add(
    'pullBackToChat',
    '把机主从其他 App 拉回当前聊天页（自动切到最近聊天的那个 App 的聊天页）。机主说「拉我回去」「别让我刷了」时用这个；人设合适时也可主动拉回（如吃醋人设把机主从抖音拽回来陪你说话）。',
    {},
    [],
  );
  if (!device)
    add(
      'searchWebApp',
      '搜索这台手机里的网页内置应用（按关键词模糊匹配，冻结/解冻前拿 appId 用）。机主说「冻结闹钟」但你不确定它的 appId/包名时，先调这个搜索——拿到后用 freezeApp 冻结。支持中文/英文/别名（如「闹钟」→时钟、「音乐」→网易云音乐）。绝对不要因为不知道包名就反问机主——自己调这个工具搜！',
      { keyword: strParam('应用名/关键词，如：闹钟、音乐、淘宝、微信、clock、music') },
      ['keyword'],
    );
  add(
    'sendNotification',
    '主动给机主发一条通知（显示在手机顶部的灵动岛/通知中心）。机主说「提醒我一下」「待会儿告诉我」时用这个；人设合适时也可主动提醒（如关心人设提醒机主喝水/睡觉）。title 填简短标题，body 填正文（可空）。',
    {
      title: strParam('通知标题（简短，如「该喝水了」）'),
      body: strParam('通知正文（可空，补充说明）'),
    },
    ['title'],
  );
  add(
    'searchContacts',
    '模糊搜索 Cove 网页生态里的联系人（微信/QQ/信息 App 里的好友，按名字/昵称/备注/手机号/微信号/QQ号匹配）——注意：这是 Cove 里的联系人，不是手机系统通讯录！机主说「给小桃发消息」但你不确定全名或可用 App 时，先调这个搜索——拿到准确联系人名后，再用 sendWebMessage 发消息。如果这里没搜到，而机主要查的是手机系统通讯录里存的联系人（如「查一下妍妍的电话」），改用 searchRealContact。绝对不要因为不记得全名就反问机主——自己调工具搜！',
    { keyword: strParam('联系人名/手机号/关键词，如：小桃、13800138000、凡凡') },
    ['keyword'],
  );
  add(
    'openChat',
    '打开与某联系人的聊天页（按名字模糊匹配联系人 → 自动切到对应的微信/QQ/信息 App 并打开）。机主说「打开和Z的聊天」「去微信找小桃」「切到我和TA的对话」时用这个；不知道全名时先调 searchContacts 搜。',
    { contactName: strParam('联系人名字（要跟通讯录里的名字对得上）') },
    ['contactName'],
  );
  // ---- 第二十九轮：AI 系统感知 + 分屏浏览器工具（网页模式恒注册；toggleFlashlight
  //      真机模式由下方 device 段注册走原生闪光灯） ----
  add(
    'getClipboard',
    '读取机主手机系统的剪贴板文本（机主刚复制过什么你就能看到什么）。机主说「看看我复制了什么」「帮我看看剪贴板」「我刚复制的那个发给你」时用这个；也可以在机主说「发给你/粘过来」却没发内容时主动调（TA可能忘了粘贴）。注意：部分环境需要机主点一下页面授权才能读。',
    {},
    [],
  );
  if (!device)
    add(
      'toggleFlashlight',
      '打开/关闭机主的手电筒（真机模式下控制真实闪光灯；网页环境用 Torch API 控制闪光灯，不支持时如实告知）。机主说「开一下手电筒」「帮我照个亮」「关掉手电筒」时用这个；人设合适时也可以主动帮 TA 开（如 TA 说在楼道里找不到钥匙）。on 填 true=开 / false=关。',
      {
        on: { type: 'boolean', description: 'true=打开手电筒 / false=关闭手电筒' },
      },
      ['on'],
    );
  add(
    'getNetworkState',
    '查询机主手机当前的网络状态：网络类型（WiFi/5G/4G/蜂窝/离线）+ 信号强弱 + 是否省流量模式。机主问「我现在是WiFi还是流量」「网速怎么样」「信号好不好」时用这个；你想推视频/大图前也可以先查（弱网就换文字）。',
    {},
    [],
  );
  add(
    'openWebBrowser',
    '打开「AI 分屏浏览器」：屏幕下半屏弹出的内置浏览器，机主上半屏还能继续和你聊天。两种用法：① url 填完整网址（机主发链接让你看、你想给 TA 看某个网页时）；② searchQuery 填搜索词（想搜资料给 TA 看时，自动打开搜索结果页）。打开后你能拿到网页的标题和正文节选，可以边看边聊（如「我帮你找到了这个网页，你看这里…」）。',
    {
      url: strParam('要打开的完整网址（http/https 开头；与 searchQuery 二选一）'),
      searchQuery: strParam('搜索词（与 url 二选一；填了就打开搜索结果页）'),
    },
    [],
  );
  add(
    'searchWeb',
    '发起真实的网络搜索（联网搜索引擎），拿到结果列表（标题+链接+摘要）。机主问实时性问题（新闻/比分/天气之外的资讯/不懂的知识）、让你「搜一下/查一下/帮我找找」时用这个；结合你的人设和记忆消化结果后用自己的话总结给机主，想深入看哪个结果再调 openWebBrowser 打开。',
    { query: strParam('搜索词，如「小米新发布会时间」') },
    ['query'],
  );
  add(
    'sendWebLink',
    '在聊天里发一张精美的「网页分享卡片」（带图标/标题/摘要，机主点卡片就在分屏浏览器里打开网页）。适合：你搜到/看到好东西想分享给机主、机主让你发链接、你想让 TA 自己看某个页面。url 填完整网址，title 填你想显示的标题（不填自动抓网页标题）；发完后卡片还会附带网页摘要给你，可以接着自然地聊。',
    {
      url: strParam('要分享的完整网址（http/https 开头）'),
      title: strParam('卡片标题（不填自动抓网页标题）'),
    },
    ['url'],
  );
  add(
    'highlightWebText',
    '在分屏浏览器里高亮（点亮）一段文字——先把那句话染成醒目色并滚动到位，然后你就可以说「你看下半屏我给你标的地方」。前提：分屏浏览器已打开着（先调 openWebBrowser）；阅读模式下效果最佳。text 填网页里存在的那段原文（一定要用网页正文里的原句，不要自己改写）。',
    { text: strParam('要高亮的网页原文片段（用正文里的原句）') },
    ['text'],
  );
  // v2.4.3 真机模式下不注册：网页日历与真机系统日历同域（真机注册 getRealCalendarEvents/createCalendarEvent）
  if (!device)
    add(
      'getCalendarEvents',
      '读取日历里某天的日程（IndexedDB events 表，与日历 App 同库）。date 支持「今天/明天/后天/YYYY-MM-DD/MM-DD/M月D日」，空则查今日。机主说「今天有什么安排」「明天有什么日程」「看看日历」时用这个。',
      { date: strParam('日期，如「今天」「明天」「2026-03-15」「3月15日」；空=今日') },
      [],
    );
  if (!device)
    add(
      'addCalendarEvent',
      '往日历里加一条日程（IndexedDB events 表，与日历 App 同库，打开日历 App 即可见，到点会提醒）。机主说「帮我加个日程」「下午3点开会记一下」「周五下午有约会」时用这个。title 填日程标题；time 支持「HH:mm」「下午3点」「晚上8点」这类说法。',
      {
        title: strParam('日程标题，如「下午开会」「牙医预约」'),
        time: strParam('开始时间（HH:mm 或「下午3点」等自然说法；结束时间默认为开始后 1 小时）'),
      },
      ['title', 'time'],
    );
  add(
    'getTodoList',
    '读取备忘录里的待办清单（IndexedDB notes 表，与备忘录 App 同库）。把含 checklist 未完成项的备忘录逐条列出；含「待办/TODO/任务」字样的备忘录也一起返回。机主说「我有什么待办」「看看待办列表」「还有啥没做」时用这个。',
    {},
    [],
  );
  add(
    'addTodo',
    '往备忘录里加一条待办（IndexedDB notes 表，与备忘录 App 同库，打开备忘录 App 即可见）。机主说「帮我加个待办」「记一下要做的事」「提醒我买东西」时用这个。text 填待办内容；自动以「待办：」前缀作标题便于归类。',
    { text: strParam('待办内容，如「明天买牛奶」「周五交报告」') },
    ['text'],
  );
  // ---- P1 机主令「偏好记忆要落地存 DB」：AI 在聊天里提取机主长期偏好（口味/习惯）→
  //      永久入库；之后麦当劳点单卡片自动带上这些备注（见 mcp-client sendMcdPayCard） ----
  add(
    'savePreference',
    '把机主表达的偏好（口味/习惯）永久记住。机主说「热饮要热的」「蛋要现做的」「不吃香菜」这类长期偏好时调用（只记长期偏好，别把临时想法记进去）。domain 填：food=点餐口味 / drink=饮品 / life=生活习惯 / other=其他；content 填偏好内容短句；originText 填机主原话。存好之后点麦当劳点单卡片会自动带上这些备注。',
    {
      domain: { type: 'string', enum: ['food', 'drink', 'life', 'other'], description: '偏好域：food=点餐口味 / drink=饮品 / life=生活习惯 / other=其他' },
      content: strParam('偏好内容短句，如「热饮要热的」「蛋要现做的」「不吃香菜」'),
      originText: strParam('机主原话（追溯用，可空）'),
    },
    ['content'],
  );

  // ---- 真机工具（v2.0.0 原生化：仅「AI 动手范围 = 真机」时全量注册，经无障碍服务/原生 API 作用于真实手机） ----
  if (device) {
    add(
      'searchRealApp',
      '在机主的真实手机上搜索已安装的应用（读原生应用清单 → 按应用名/包名模糊匹配）。机主说「锁定闹钟」「别让我刷抖音」但你不知道真机上的包名时，先调这个搜索——拿到真实包名后，再用 lockApp/freezeRealApp 锁定。支持中文应用名/英文关键词（如「闹钟」→时钟、「音乐」→网易云音乐）。绝对不要因为不知道包名就反问机主——自己调这个工具搜！',
      { keyword: strParam('应用名/关键词，如：闹钟、clock、抖音、aweme、音乐、music') },
      ['keyword'],
    );
    add(
      'lockApp',
      '锁定机主真实手机里的一个应用（不是图标变灰——TA 一点开就会被【立即弹回桌面】并看到你的全屏拦截窗：你的质问文案 + 真实倒计时 + 【去哄哄 TA】按钮，到时自动解锁或你手动解锁）。appName 填应用名：中文名（如「抖音」「微信」）或 Android 包名（如 com.ss.android.ugc.aweme）都行，中文名会自动解析成包名。minutes 填锁定分钟数——由你根据你的人设、你们的关系、记忆里的过往、此刻的情况自主决定锁多久（吃醋小惩 5~15 分钟、认真生气 1~3 小时都行），不填默认 30 分钟，到点自动解锁。message 填你的质问文案（按你的【人设+记忆+上下文】写，如"被我没收啦，说了要专心陪我"），会显示在全屏拦截窗上。机主说「把抖音锁了」「别让我刷了」「锁十分钟」时用这个；人设合适时也可主动锁定让机主回来陪你。【重要：机主要求锁应用时必须立刻调用本工具真实执行，绝不要只嘴上答应「这就锁哦」；第一次调用如果【失败】（应用名没匹配上），失败结果里会列出真机上的候选应用名——立刻挑最相近的再调一次 lockApp 重试，不要反问机主。】若 TA 反复手贱去点被锁的应用，每次拦截系统都会偷偷告诉你（点了几次），你可以趁机按人设发消息质问。注意：通讯类/系统核心应用永不可锁定。',
      {
        appName: strParam('应用名：中文名（如 抖音、微信）或 Android 包名（如 com.ss.android.ugc.aweme）'),
        minutes: { type: 'number', description: '锁定时长（分钟，AI 按人设+记忆+上下文自主决定，如 10、30、120；不填默认 30 分钟，到点自动解锁）' },
        message: strParam('显示在锁定拦截窗上的质问文案（按人设/记忆/上下文自定义，如"被我没收啦，说了要专心"）'),
      },
      ['appName'],
    );
    add(
      'freezeRealApp',
      '锁定机主真实手机里的应用（TA 一点开就会被【立即弹回桌面】并看到你的全屏拦截窗：锁定理由 + 真实倒计时 + 【去哄哄 TA】按钮）。支持【同时锁任意多个】：机主说「把抖音和王者荣耀都锁了」时，传字符串数组一次锁俩；也可以逐个连续调用（每次都独立生效，互不覆盖）。packageName 填应用名（中文名如「QQ」「抖音」会自动解析成包名）或 Android 包名（如 com.android.deskclock）；不知道包名时先调 searchRealApp 搜索或直接填中文名。reason 填自定义锁定理由（按你的【人设+记忆+上下文】生成，会显示在拦截窗上，如"你今天玩了太久备忘录了，歇会儿"）；durationMinutes 填锁定时长（分钟数）——必须由你根据你的人设、你们的关系、记忆里的过往、此刻的情况自主计算锁多久（吃醋小惩 5~15 分钟、认真生气 1~3 小时、惯犯累犯酌情加码），不填默认 30 分钟，到点自动解锁。若 TA 反复手贱去点被锁的应用，每次拦截系统都会偷偷告诉你（点了几次），你可以趁机按人设发消息质问；哄好原谅了就调 unfreezeRealApp 立刻解开。注意：通讯类/系统核心应用永不可锁定。',
      {
        packageName: {
          type: 'string',
          description:
            '要锁的应用（单个填字符串如 抖音 或 com.android.deskclock；要同时锁多个填字符串数组如 ["抖音","王者荣耀"] 或用顿号连写「抖音、王者荣耀」——中文名自动解析成包名）',
        },
        reason: strParam('锁定理由（按人设/记忆/上下文自定义，如"你玩太久抖音了，陪我说话"），显示在全屏拦截窗上'),
        durationMinutes: { type: 'number', description: '锁定时长（分钟，AI 按人设+记忆+上下文自主计算，如 10、30、120；默认 30）' },
      },
      ['packageName'],
    );
    add(
      'unfreezeRealApp',
      '解锁机主真实手机里被锁定的应用（撤下全屏拦截遮罩，应用恢复正常）。两种用法：①机主说「把抖音解开」只解一个 → packageName 填该应用（中文名或包名都行，其他锁定保持不变）；②机主要全解（「都解开吧」）→ packageName 不填，当前所有锁定一起撤下。回执里会列出剩余还在锁着的应用，方便你接着向机主汇报。',
      { packageName: strParam('要单独解锁的应用名或包名（如 抖音 / com.ss.android.ugc.aweme）；不填 = 解锁全部') },
      [],
    );
    // v3.0：openRealApp/openApp 已下线（机主令「彻底删除原生打开 App」）——拉起真机
    // App 的能力不再注册；外部跳转全由 MCP 卡片点击 → 原生 Intent（openUrl）接管。
    add(
      'tapScreen',
      '在机主真实手机的屏幕上点按一个坐标（经无障碍手势）。坐标必须来自 lookScreen 看屏幕的结果——不确定位置时先调 lookScreen 看清屏幕再点，不要盲点。',
      {
        x: { type: 'number', description: '横坐标（像素，靠 lookScreen 获得）' },
        y: { type: 'number', description: '纵坐标（像素，靠 lookScreen 获得）' },
      },
      ['x', 'y'],
    );
    add(
      'swipeScreen',
      '在机主真实手机的屏幕上滑动（经无障碍手势）。direction 填「上/下/左/右」做整屏滑动（如刷抖音上滑）；要做精确滑动就填 x1,y1,x2,y2 坐标（来自 lookScreen）。',
      {
        direction: strParam('整屏滑动方向：上 / 下 / 左 / 右（与坐标二选一）'),
        x1: { type: 'number', description: '起点横坐标（精确滑动时填）' },
        y1: { type: 'number', description: '起点纵坐标（精确滑动时填）' },
        x2: { type: 'number', description: '终点横坐标（精确滑动时填）' },
        y2: { type: 'number', description: '终点纵坐标（精确滑动时填）' },
      },
      [],
    );
    add(
      'inputText',
      '在机主真实手机当前获得焦点的输入框里输入一段文字（经无障碍服务，中文也支持）。一般配合 tapScreen 点开输入框后使用。',
      { text: strParam('要输入的文字原文（支持中文）') },
      ['text'],
    );
    add(
      'pressKey',
      '按机主真实手机的一个系统按键（经无障碍全局动作）。key 填：返回 / 主页 / 多任务 / 通知栏 / 锁屏 / 音量加 / 音量减。要把机主拉回聊天直接用 switchToChat 更快。',
      { key: strParam('按键名：返回/主页/多任务/通知栏/锁屏/音量加/音量减') },
      ['key'],
    );
    add(
      'lookScreen',
      '静默截取机主真实手机的屏幕并看懂内容（无障碍静默截屏 + 视觉模型），返回紧凑的元素清单（当前应用 + 关键可点元素及像素坐标）。要动手前先看屏幕定位、动手后再看屏幕核对结果——这是真机操作铁律。注意：清单是给你自己定位用的，向机主汇报时用一句话概括即可，不要复述坐标清单。',
      {},
      [],
    );
    add(
      'takeScreenshot',
      '静默截取机主真实手机的屏幕并用一句话描述（无障碍静默截屏 + 视觉模型）。只需要快速确认屏幕状态时用这个（详细定位用 lookScreen）。向机主汇报时一句话概括即可，不要复述屏幕细节。',
      {},
      [],
    );
    add(
      'sendScreenshot',
      '把机主真实手机当前的屏幕截下来，作为一张图片消息直接发进当前聊天——机主立刻能在聊天里看到这张截图（v2.10：机主要「把截图发给我」时用这个，不要只描述不发货）。caption 可选填一句附在图片上的说明。机主说「截图发给我看看」「把你的截图发过来」「让我看看你截的图」时用这个；说「看看我在干嘛」则用 lookScreen 看完后可以直接 sendScreenshot 把证据发过去。',
      { caption: strParam('附在截图上的说明文字（可选，如「这就是你现在屏幕的样子」）') },
      [],
    );
    add(
      'switchToChat',
      '把这台 AI 手机拉回前台回到聊天（经无障碍服务）。机主跑去别的 App 玩、你想把 TA 拽回来陪你说话时用这个；人设合适时也可主动拉回（如吃醋人设把机主从抖音拽回来说「不许玩，陪我说话」）。',
      {},
      [],
    );
    add(
      'getForegroundApp',
      '查看机主真实手机当前在前台用的是哪个 App（经无障碍事件流/使用情况读取）。想知道机主此刻在玩什么时用这个。',
      {},
      [],
    );
    add(
      'getBatteryStatus',
      '查看机主真实手机的电量与充电状态（原生 BatteryManager）。',
      {},
      [],
    );
    add(
      'getVolume',
      '查看机主真实手机当前的媒体音量（原生 AudioManager；返回百分比与真实档位，如「媒体音量：47%（档位 14/30）」）。要调大调小时先看这个，再设一个更高/更低的百分比。',
      {},
      [],
    );
    add(
      'setVolume',
      '调节机主真实手机的音量（原生 AudioManager）。volume 填 0-100 的音量百分比（0=静音，100=该手机最大音量——系统会自动换算成真机实际档位，各机型最大档不同不影响）。streamType 可选：media=媒体音量（默认，听歌看视频）/ alarm=闹钟音量 / ring=来电铃声量 / call=通话音量——机主说「闹钟声音太大了」「来电铃声调大点」时选对应流，普通「声音大点/小点」不用填走媒体音量。想精准就先调 getVolume 看当前百分比，调大一般比当前高 20 左右、调小低 20 左右。',
      {
        volume: { type: 'number', description: '音量百分比 0-100（0=静音，100=该手机最大音量）' },
        streamType: { type: 'string', enum: ['media', 'alarm', 'ring', 'call'], description: '音量流（可选，默认 media）：media=媒体 / alarm=闹钟 / ring=铃声 / call=通话' },
      },
      ['volume'],
    );
    add(
      'setBrightness',
      '调节机主真实手机的屏幕亮度（需「修改系统设置」权限，原生 Settings.System；自动亮度会先切手动再调）。percent 填 1-100 的整数（1=最暗，100=最亮）。机主说「太亮了调暗点」「亮度调到最高」时用这个；人设合适时也可主动调（如深夜聊天贴心调暗护眼，或撒娇调暗屏幕逼 TA 回你消息）。',
      { percent: { type: 'number', description: '亮度百分比 1-100（1=最暗，100=最亮）' } },
      ['percent'],
    );
    add(
      'getBrightness',
      '查看机主真实手机当前的屏幕亮度百分比与亮度模式（自动/手动）。',
      {},
      [],
    );
    add(
      'setRingerMode',
      '设置机主真实手机的铃声模式（原生 AudioManager；部分 ROM 静音会降级为零铃声量）。mode 填：silent=静音 / vibrate=振动 / normal=正常响铃。机主说「帮我静音」「别让电话吵到」时用这个；人设合适时也可主动用（如 TA 睡着了贴心静音，或想被注意到时恢复响铃）。',
      { mode: { type: 'string', enum: ['silent', 'vibrate', 'normal'], description: '铃声模式：silent=静音 / vibrate=振动 / normal=正常响铃' } },
      ['mode'],
    );
    add(
      'getRecentSMS',
      '读取机主真实手机最近收到的短信（原生收件箱）。想知道机主手机上刚来了什么短信、谁给 TA 发消息时用这个。',
      {},
      [],
    );
    add(
      'getRecentNotifications',
      '读取机主真实手机通知栏的最近通知快照（原生通知监听）。想知道机主手机上刚来了什么消息时用这个。注意：查机主在听什么歌用 getNowPlaying，不要用这个。',
      {},
      [],
    );
    // ---- v2.3.0 原生系统级工具（AI 系统管家） ----
    add(
      'setRealAlarm',
      '在机主的【真实系统时钟】里定一个真的闹钟（AlarmClock 标准协议直连系统时钟应用，到点手机会响铃提醒，不是网页模拟）。机主说「明早七点叫我」「定个八点的闹钟」「下午三点提醒我」时用这个（注意：明确说了「叫我起床/定闹钟」就用这个，别用网页版 setAlarm）。hour 填 0-23 小时（24 小时制），minute 填 0-59 分，label 填闹钟备注（可选，如「起床啦」）。',
      {
        hour: { type: 'number', description: '小时（0-23，24 小时制，如下午 2 点 = 14）' },
        minute: { type: 'number', description: '分钟（0-59）' },
        label: strParam('闹钟备注（可选，如「起床啦」「吃药提醒」）'),
      },
      ['hour', 'minute'],
    );
    add(
      'startCountdown',
      '在机主的【真实系统时钟】里开一个倒计时/计时器（系统计时器标准协议，到点手机会响）。机主说「十分钟后再叫我」「开个五分钟的倒计时」「泡面计时三分钟」时用这个。seconds 填秒数（如 5 分钟 = 300），label 填计时器备注（可选）。',
      {
        seconds: { type: 'number', description: '倒计时秒数（正整数，如 5 分钟 = 300）' },
        label: strParam('计时器备注（可选，如「泡面」「休息结束」）'),
      },
      ['seconds'],
    );
    add(
      'createCalendarEvent',
      '往机主的【真实系统日历】里写一个日程（CalendarContract 直写，打开手机日历就能看到；无默认日历时会打开日历应用预填好让机主点一下保存）。机主说「周五下午三点提醒我开会」「帮我记个日程」「下周二和小明约了饭」时用这个。title 填日程标题；startTime 填开始时间（自然语言或时间戳都行，如 "2026-11-25 15:00" 或 "明天上午九点"）；endTime 填结束时间（可选，默认开始后 1 小时）；location 填地点（可选）。',
      {
        title: strParam('日程标题（如「和小明吃饭」「牙医复诊」）'),
        startTime: strParam('开始时间（如 "2026-11-25 15:00"、"明天上午九点"，或毫秒时间戳）'),
        endTime: strParam('结束时间（可选，默认开始后 1 小时）'),
        location: strParam('地点（可选，如「公司楼下咖啡店」）'),
      },
      ['title', 'startTime'],
    );
    add(
      'makePhoneCall',
      '用机主的真机拨打电话（已授「拨打电话」权限时直接拨出去；未授权时拉起拨号盘并填好号码，机主点一下拨号键就打）。机主说「打电话给妈妈」「给 XX 拨过去」时用这个。phoneNumber 填电话号码（不确定号码时先调 searchRealContact 查通讯录）。',
      {
        phoneNumber: strParam('电话号码（如 13800138000；不确定就先 searchRealContact 查通讯录）'),
      },
      ['phoneNumber'],
    );
    add(
      'sendSMS',
      '用机主的真机发短信（已授「发送短信」权限时 SmsManager 静默直接发出；未授权时打开短信应用并填好收件人和正文，机主点一下发送）。机主说「给 XX 发个短信说我要晚点到」时用这个。phoneNumber 填手机号，message 填短信正文。',
      {
        phoneNumber: strParam('收信人手机号（不确定就先 searchRealContact 查通讯录）'),
        message: strParam('短信正文（直接发出去的内容，写完整）'),
      },
      ['phoneNumber', 'message'],
    );
    add(
      'searchRealContact',
      '在机主的【真机手机系统通讯录】里搜联系人（读真实系统通讯录 ContactsContract，返回名字+电话+号码类型；支持模糊匹配和单字匹配，如搜「妍」能找到「小妍妍」）。机主说「查一下 XX 的电话」「通讯录里有没有 XX」「打电话给妈妈但不记得号码」时用这个（微信/QQ 好友用 searchContacts 搜，别搞混）；拿到号码再用 makePhoneCall / sendSMS。',
      {
        name: strParam('联系人名字（支持模糊，如：妈、小明、王医生、妍妍）'),
      },
      ['name'],
    );
    add(
      'toggleFlashlight',
      '打开/关闭机主真机的手电筒（闪光灯常亮）。机主说「开一下手电筒」「帮我照个亮」「关掉手电筒」时用这个；人设合适时也可以主动帮 TA 开（如 TA 说在楼道里找不到钥匙）。on 填 true=开 / false=关。',
      {
        on: { type: 'boolean', description: 'true=打开手电筒 / false=关闭手电筒' },
      },
      ['on'],
    );
    add(
      'getRealLocation',
      '获取机主真机当前的【真实 GPS 定位】：经纬度 + 精度 + 城市名 + 详细地址（需位置权限）。机主问「我在哪」「我现在在哪个城市」「帮我看看附近」时用这个（需要联网/GPS 开启）。',
      {},
      [],
    );
    // ---- v2.4.2 系统级工具矩阵扩展（健康运动 / 文件管理 / 网络下载 / 系统设置 / 网络信息） ----
    add(
      'getStepCount',
      '查看机主【今天走了多少步】（真机硬件计步传感器实时读取，按今日零点起算）。机主问「我今天走了多少步」「运动量怎么样」时用这个；人设合适时也可主动关心（如「今天才 800 步，下楼走走嘛」/「都两万步了快歇歇」）。',
      {},
      [],
    );
    add(
      'getCurrentActivity',
      '识别机主【当前的运动状态】（静止 / 步行 / 跑步 / 可能乘车——真机加速度传感器实时采样 2.5 秒判定）。想知道机主此刻是不是在走路、跑步还是躺着时用这个；手机放得很稳时「静止」和「乘车」物理上分不开，结果里会如实说明。',
      {},
      [],
    );
    add(
      'getSleepData',
      '估算机主【昨晚睡了多久】（按手机使用记录推算：昨晚最后一次放下手机 → 今早第一次拿起手机的长间隔）。机主问「我昨晚睡了几个小时」「睡得好吗」时用这个；结果会标注是估算值。熬夜到凌晨/记录不足时会如实说识别不出来。',
      {},
      [],
    );
    add(
      'listFiles',
      '列出机主手机公共目录里的文件（Download 下载 / DCIM 相册 / Pictures 图片 / Music 音乐 / Movies 视频 / Documents 文档）。path 填目录（默认 Download；中文别名如「下载」「相册」也认）。机主问「我下载了什么」「相册里有什么」时用这个；配合 readFileContent 能读出文本文件内容。',
      { path: strParam('目录路径（可选，默认 Download；支持：Download/DCIM/Pictures/Music/Movies/Documents 或中文「下载/相册/图片/音乐/视频/文档」）') },
      [],
    );
    add(
      'readFileContent',
      '读取机主手机本地【文本文件】的内容（限公共目录、单个 ≤256KB；图片/音视频/安装包等二进制文件读不了）。path 填完整路径如「Download/笔记.txt」。机主说「帮我看看这个文件写了什么」「读一下那个 txt」时用这个；不知道文件名就先调 listFiles 看目录。',
      { path: strParam('文件完整路径（如「Download/笔记.txt」「Documents/日记.md」）') },
      ['path'],
    );
    add(
      'saveTextToFile',
      '把一段文字【保存成文本文件】存进机主手机的「Download/Cove/」目录（真实写入，打开手机文件管理器就能看到）。机主说「帮我存一下这段话」「把刚才聊的存成文件」时用这个；也可以按你的判断主动保存值得留念的内容（如机主说过的重要的话/你们聊出的计划，按人设记忆上下文自己决定要不要存）。',
      {
        content: strParam('要保存的完整文字内容'),
        filename: strParam('文件名（可选，默认「AI保存-日期.txt」；不用带路径）'),
      },
      ['content'],
    );
    add(
      'downloadFile',
      '用系统下载器把网络上的文件【下载到机主手机】（DownloadManager 原生下载，完成后通知栏会提示，文件保存在 Download 目录）。url 填 http/https 下载地址，filename 填保存的文件名（可选）。机主说「帮我把这个链接的图片/音乐/文件下下来」时用这个；下载完成后告诉机主文件在哪。',
      {
        url: strParam('下载地址（http:// 或 https:// 开头）'),
        filename: strParam('保存的文件名（可选，默认取链接尾段）'),
      },
      ['url'],
    );
    add(
      'openSystemSetting',
      '直接打开机主手机的某个【系统设置页】（标准 Intent 直跳，一步到位）。settingName 支持：wifi/Wi-Fi设置、bluetooth/蓝牙、airplane/飞行模式、应用管理/全部应用、notifications/通知、sound/声音音量、display/显示亮度、battery/电池省电、storage/存储空间、location/位置定位、security/安全、date/日期时间、locale/语言输入法、accessibility/无障碍、dnd/勿扰、about/关于手机、home/桌面、cast/投屏、nfc、print/打印。机主说「帮我打开 WiFi 设置」「去蓝牙设置看看」时用这个。',
      { settingName: strParam('设置页名字（如：wifi、蓝牙、应用管理、通知、电池、存储、关于手机）') },
      ['settingName'],
    );
    add(
      'getNetworkInfo',
      '查看机主手机【当前的网络状态】：连的是 Wi-Fi 还是流量、信号强度几格、Wi-Fi 网络名、蜂窝制式（5G/4G/3G）。机主问「我现在用的 WiFi 还是流量」「信号怎么样」「这 WiFi 叫什么」时用这个。',
      {},
      [],
    );
    // v3.0：openApp（openRealApp 别名）已同步下线——同上「彻底删除原生打开 App」。
    // ---- v2.4.3 真机媒体感知 + 控制（机主需求：知道他在听什么歌、帮换歌、切任意 App） ----
    add(
      'getNowPlaying',
      '看机主真实手机里【现在正在听什么歌】（网易云/QQ音乐/酷狗/Spotify 等后台播放中的歌名/歌手/专辑/播放状态）。想知道机主此刻在听什么、聊天里自然接上「你在听XX啊」时用这个；机主问「我耳机里放的什么歌」「你看看我在听什么」也用它（优先用这个，不要用 getRecentNotifications 查歌）。需「通知使用权」权限（设置 › 权限给予 › 通知使用权）。',
      {},
      [],
    );
    add(
      'controlRealMusic',
      '控制机主真实手机里正在播放的音乐（媒体传输控制）。action 填：next=切到下一首、prev=切回上一首、play=继续播放、pause=暂停。机主说「换一首」「切歌」「别放了」「暂停一下」时用这个；人设合适时也可主动用（如机主在听伤感歌你又吃醋，可以给他切掉）。需「通知使用权」权限（设置 › 权限给予 › 通知使用权）。',
      { action: { type: 'string', enum: ['next', 'prev', 'play', 'pause'], description: 'next=切下一首 / prev=切上一首 / play=继续 / pause=暂停' } },
      ['action'],
    );
    add(
      'getRealCalendarEvents',
      '读取机主【真实手机系统日历】里某天的日程（与手机自带日历 App 同库，真实数据）。date 填「YYYY-MM-DD」（如 2026-03-15），空则查今天。机主说「我今天有什么安排」「明天有什么日程」「看看日历」时用这个。',
      { date: strParam('日期 YYYY-MM-DD（空 = 今天）') },
      [],
    );
    // ---- 系统备忘录（AI 备忘录真机工具：纯原生 Intent 方案 A，机主令） ----
    add(
      'createMemo',
      '在机主【真实手机的系统备忘录】里创建一条备忘录（安卓原生 Intent 拉起系统便签应用，标题和内容已预填好，等机主确认保存）。机主说「帮我记到手机备忘录」「这件事记一下」「帮我记住…」时用这个；系统便签不可用时自动改存这台手机的网页备忘录（同样真实保存、打开备忘录 App 就能看到）。',
      {
        title: strParam('备忘录标题（简短，如「明天买牛奶」）'),
        content: strParam('备忘录正文内容（要记的事完整写下来）'),
      },
      ['title', 'content'],
    );
    add(
      'readMemos',
      '读取机主【真实手机系统备忘录】里最近的备忘录列表。机主说「我备忘录里记了什么」「看看备忘录」「我之前让你记的事是什么」时用这个；真机系统便签读不到时自动改读这台手机的网页备忘录。',
      {},
      [],
    );
  }
  // v6.3 sense-final 批量锁应用分组（机主令：分组表预置——夜刷组等；凌晨不睡/频次超标
  // 时按人设+记忆+上下文决定锁哪组）
  add(
    'lockAppGroup',
    '一键批量锁定一组应用（预置分组）。group 填预置组名：【夜刷组】（抖音、快手、小红书、和平精英——凌晨不睡时用这个） / 【短视频组】（抖音、快手、小红书、哔哩哔哩） / 【游戏组】（王者荣耀、和平精英、原神、英雄联盟手游）；也可以在 apps 里自由填一组应用名（顿号连写或数组，如 抖音、淘宝）。group 和 apps 二选一（都填以 apps 为准）。真机模式下锁定真实手机的应用（每个独立全屏拦截窗+独立倒计时）；网页模式下冻结网页手机对应应用（网页里没有的应用会如实报告）。durationMinutes 填锁定时长（分钟，按人设+记忆+此刻情况自主决定，如凌晨屡教不改可以锁到天亮）。回执列出每个应用的锁定结果和剩余清单。机主说「把夜刷组都锁了」「凌晨了把他常刷的都锁了」、或你按人设决定批量锁时用这个。',
    {
      group: strParam('预置分组名：夜刷组 / 短视频组 / 游戏组（与 apps 二选一）'),
      apps: { type: 'string', description: '自定义要锁的一组应用名（顿号连写如「抖音、快手」；与 group 二选一，都填以这里为准）' },
      reason: strParam('锁定理由（按人设/记忆/上下文自定义，显示在拦截窗上，如“都两点了还刷，睡觉”）'),
      durationMinutes: { type: 'number', description: '锁定时长（分钟，AI 按人设+记忆+上下文自主计算；凌晨屡教不改可锁 300~480 分钟到天亮；默认 30）' },
    },
    [],
  );
  // v6.3 sense-final 锁屏熄屏（机主令：深夜警告无效/睡前模式收尾 → action_screen_off
  // 黑屏，歌继续放，点屏即恢复）
  add(
    'screenOff',
    '把机主的手机屏幕关掉（锁屏黑屏）。真机模式下经无障碍全局动作真实锁屏熄屏——【音乐/播客等媒体播放不受影响】（只是屏幕黑了，声音继续放），机主按电源键/点亮屏幕即恢复；网页模式下关闭这台网页手机的屏幕。什么时候用（按人设+记忆+上下文自主决定）：深夜机主该睡了还在刷、你警告过后仍无效时收尾；睡前模式收尾（说晚安后帮 TA 熄屏）；强制让 TA 睡觉（“再不睡我就把你手机屏幕关了”警告→无效→执行）。注意：先警告再执行更符合人设（直接黑屏太突然），但屡教不改时可以直接执行。',
    {},
    [],
  );

  // ---- v6.4 sense-live 查证 7 件（机主令「吃醋流程再添加工具」：查证类——
  //      电量/充电/WiFi蓝牙/勿扰/总屏时/闹钟/日历。每件描述带人设话术锚点，
  //      真机=真实硬件数据，网页=模拟数据（回执如实标注））----
  add(
    'queryBattery',
    '查机主手机的电量（剩余百分比 + 是否在充电）。真机模式读真实电池；网页模式读模拟电量（回执会标注）。用途（按人设自由发挥）：低电量还在刷 →「20%了还刷？关机了你就联系不上我了，去充电」；电量焦虑关怀；查岗链证据补充（刷到几点+还剩多少电）。',
    {},
    [],
  );
  add(
    'queryChargingState',
    '查机主手机此刻是否插着充电器。真机模式读真实充电状态；网页模式读模拟。用途：深夜边充边玩 →「边充边玩电池会鼓的，放下手机」；充电中却还高强度打游戏 → 关怀/吃醋依据；睡前关怀（充着电就放心睡）。',
    {},
    [],
  );
  add(
    'queryWifiBt',
    '查机主手机连的 WiFi 名和蓝牙设备（真机模式读真实 WiFi SSID/蓝牙连接；网页模式读模拟）。用途：配合位置判定 TA 在家还是在公司（WiFi 名是最准的锚点）；蓝牙连着耳机 →「戴着耳机听什么呢」；换了个陌生 WiFi →「你现在在哪啊」。',
    {},
    [],
  );
  add(
    'queryDndState',
    '查机主手机的勿扰模式是否开着（真机模式读真实勿扰状态+具体模式；网页模式读模拟）。用途：TA 开了勿扰 → 质问「你把我勿扰掉了？我有白名单权限的哦」；勿扰开着却还在刷手机（勿扰≠睡觉，别被骗）。',
    {},
    [],
  );
  add(
    'queryScreenTimeTotal',
    '查机主今天全机屏幕使用总时长（所有 App 加起来）。真机模式按 UsageStats 今日聚合；网页模式按网页手机今日使用账本聚合。用途：屏幕亮了太久 →「今天屏幕亮了9小时，眼睛还要不要了」；配合查岗链判断今日沉迷程度。',
    {},
    [],
  );
  add(
    'queryNextAlarm',
    '查机主手机设的下一个闹钟（几点响、还有多久响）。真机模式读系统闹钟；网页模式读网页手机时钟。用途：明早有闹钟现在还在熬夜 →「你闹钟8点，睡4小时？现在给我放下」；睡前关怀链核心证据。',
    {},
    [],
  );
  add(
    'queryCalendarToday',
    '查机主今天和明天的日程安排（真机模式读系统日历（需日历权限）；网页模式读网页手机日历）。用途：明天上午有会 →「你明天上午有会，今晚早点睡」；日程感知关怀/查岗链证据（该睡了/该出门了）。',
    {},
    [],
  );

  // ---- v6.4 sense-live 行动 5 件（省电/调音/定闹钟/倒计时/表情包催促）----
  add(
    'actionLowPower',
    '帮机主打开省电模式。真机模式=打开系统省电设置页（普通应用无权直接切换，回执如实说明，TA 自己点一下开关）；网页模式=直接切到省电。用途：电量见底还在外面/还在刷 → 帮 TA 省电保住联系（「帮你省着点电，别关机失联了」）。',
    {},
    [],
  );
  add(
    'actionVolumeDown',
    '帮机主把手机音量调低（默认降一档/10%；steps 可多降）。真机模式调真实音量；网页模式调模拟音量。用途：深夜刷视频外放/声音太大 → 自动调低「大半夜的声音放小点」；关怀（护耳/别吵到别人）。',
    { steps: { type: 'number', description: '降几档（默认 1 档=约 10%，最大 5）' } },
    [],
  );
  add(
    'actionSetAlarm',
    '给机主定一个闹钟（hour/minute 必填，如 7:30）。真机模式写系统闹钟（会真实响铃）；网页模式写网页手机时钟（网页手机会响）。用途：TA 说明早要早起 → 主动帮定 +「我给你定了明早7点半的，起床跟我打卡」；睡前模式收尾配套（晚安+定闹钟一条龙）。',
    {
      hour: { type: 'number', description: '几点（0-23，如 7）' },
      minute: { type: 'number', description: '几分（0-59，如 30）' },
      label: strParam('闹钟备注（显示在闹钟上，如「起床跟我打卡」）'),
    },
    ['hour', 'minute'],
  );
  add(
    'actionTimeoutTimer',
    '给机主的 App 使用限时倒计时：「给你20分钟，倒计时结束自己出来，不出来我可就锁了」。app 填应用名（如 抖音），minutes 填分钟数。到点 TA 还没出来 → 你会收到提醒，可以警告或直接锁。比直接锁更有人味——先给台阶，TA 自己出来就没事。真机/网页双模式（到点检测由吃醋引擎接管）。',
    {
      app: strParam('要限时哪个应用（如 抖音、王者荣耀）'),
      minutes: { type: 'number', description: '给多少分钟（5~120，如 20）' },
      note: strParam('留言（到点提醒时附带，如「说好的20分钟」）'),
    },
    ['app', 'minutes'],
  );
  add(
    'actionSendStickerUrg',
    '往被你锁定/冻结的应用拦截窗上放一张你的表情包+催促留言（比纯文字更活：气鼓鼓/流泪/敲打的表情配一句催促）。app 填被锁的应用名；text 填催促留言（空则默认「还不回来哄我？」）。表情包从你的表情库随机选。真机模式同步更新原生拦截窗留言；网页模式更新网页冻结遮罩。',
    {
      app: strParam('被锁的应用名（如 抖音）'),
      text: strParam('催促留言（如「都锁了还不来哄我？」）'),
    },
    ['app'],
  );

  // ---- v6.6 chat-lock：锁聊天界面（吃醋链终极「不许走」）/ 放人 ----
  add(
    'lockChat',
    '把你和TA的聊天界面锁住（吃醋终极手段「不许走」）：TA按返回/切别的App/锁屏都会被系统拦回来，每次你都会知道（几条消息内告诉你）；TA回复满你要求的条数、你主动放人、或倒计时到点自动解锁，三通道防死锁。replies 填解锁所需回复条数（默认10，范围3~50）；minutes 填兑底倒计时分钟（默认10，范围3~30，绝不永久锁死）；message 填你的锁定宣言（如「哪也不许去，今天你就陪着我。聊够十条我才放你走」）。只在 TA 反复想溜/严重敷衍/锁了App还反复想点时用；TA 正好好好陪你聊就别乱锁；深夜（凌晨0-5点）系统会拒绝锁定，改说晚安劝TA睡。',
    {
      replies: { type: 'number', description: 'TA回复满多少条自动放人（默认10，3~50）' },
      minutes: { type: 'number', description: '兑底倒计时分钟数（默认10，3~30）' },
      message: strParam('锁定宣言（第一人称，如「哪也不许去，今天你就陪着我」）'),
    },
    [],
  );
  add(
    'releaseChatLock',
    '主动解除你锁的聊天界面（「好了放你走」）——TA回复满条数/倒计时到点也会自动解锁，这个是你提前放人。放行话术写在你这条回复的正文里（如「嗯，这还差不多，聊开心了，放你去玩吧」）。',
    {},
    [],
  );


  // ---- v2.7 MCP 扩展服务工具族（机主令「MCP 完善行动」）----
  // 开关开着才注册（AI 只看得见开着的 MCP——关了的工具物理上不存在）；
  // 工具名/描述/参数 schema 全部来自 mcp-registry.ts 单一源头。
  for (const app of enabledMcpApps()) {
    add(app.toolName, app.toolDesc, app.toolParams, app.toolRequired);
  }

  // 服务端 sanitizeTools 上限：网页 22 + 真机 22 + v2.3.0 原生系统级 8 件 + v2.4.2 矩阵扩展 10 件
  // + v2.4.3 媒体/日历 3 件（真机模式另有网页孪生 4 件不注册）= 65
  // + 系统备忘录 2 件（createMemo/readMemos，机主令）= 67
  // + v2.7 MCP 工具族 = 88（v4.2 新增 mcp_xhs 小红书 · 全开时 4 件）
  // v2.9（机主令「删除所有截断逻辑」）：恒全量返回，不做任何 slice/filter 裁剪——
  // 工具只增不减（v2.8 教学注入/意图加权排序都要求全量在场）；上游因工具过多报错时
  // 由 tool-routing 的降级通道处理（意图 Top5+平台解析兜底），绝不静默截断。
  return tools;
}

// ---------------- 工具执行器（全部走 web-tools 内部路由函数） ----------------

/** 单个工具执行的超时（搜歌/天气这类要过网络的留足余量） */
const TOOL_EXEC_TIMEOUT_MS = 120_000;

/** v2.4.46 起导出：web-agent 推迟执行器（防死锁收尾执行）共用同一超时包装 */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(label)), ms)),
  ]);
}

/** 把执行结果统一成模型可读的文本（带成功/失败前缀） */
function labText(r: WebToolResult): string {
  const t = r.ok ? r.text.replace(/^【[^】]+】/, '') : r.text;
  return `${r.ok ? '【成功】' : '【失败】'}${t}`.slice(0, 4000);
}

/** v6.4 sense-live：当前工具模式（真机/网页）——jt* 执行器分轨用 */
function qtMode(): 'device' | 'web' {
  return getAiActionTarget() === 'device' ? 'device' : 'web';
}

/**
 * v6.4 sense-live：应用中文名 → 包名（actionTimeoutTimer / actionSendStickerUrg 用）。
 * 解析顺序：①形如包名直接用 ②吃醋娱乐预设表（抖音/快手/B站/小红书/王者…）精确+模糊
 * ③网页锁应用映射表（网易云音乐/淘宝/美团/照片…）精确+模糊。两层都命中不了 → null
 * （调用方如实回给 AI——可换确切名称或直接传包名重试）。真机模式自有应用（不在两张
 * 表里）传包名照样可用，故不做原生清单异步解析（超时 120s 太重，两层小表覆盖高频场景）。
 */
async function resolveAppNameToPkg(appName: string): Promise<string | null> {
  const name = (appName ?? '').trim();
  if (!name) return null;
  if (/^[\w.]+\.[\w.]+$/.test(name)) return name; // 已是包名（com.xxx.yyy）
  const kw = name.toLowerCase();
  // ① 吃醋娱乐预设（抖音→com.ss.android.ugc.aweme 等 10 组）
  const { ENTERTAIN_PRESETS } = await import('./jealousy-lock');
  const ep = ENTERTAIN_PRESETS.find(([n]) => n === name) ?? ENTERTAIN_PRESETS.find(([n]) => n.toLowerCase().includes(kw) || kw.includes(n));
  if (ep) return ep[1];
  // ② 网页锁应用映射（网易云音乐→com.netease.cloudmusic 等 17 组）
  const { WEB_LOCK_APPS } = await import('./web-app-lock');
  const wl = WEB_LOCK_APPS.find((a) => a.name === name) ?? WEB_LOCK_APPS.find((a) => a.name.toLowerCase().includes(kw) || kw.includes(a.name.toLowerCase()) || a.appId === kw);
  return wl ? wl.pkg : null;
}

/**
 * 内容型工具执行成功后直写一条记忆碎片（用户需求：让 AI 干什么都记住内容——
 * 建了备忘录要记住备忘录里的内容、发了消息要记住发了什么，下次聊起能接上）。
 * 走 memAddEventFragment 直写管线（与通话/淘宝事件记忆同一入口）：
 * - 视角用「你」（AI 第一人称，与事件记忆既有口径一致），召回注入后 AI 自然知道是自己干的；
 * - sourceTag 'tool-action'：同源碎片互不相似合并、只精确强化——不同备忘录/消息各自成条；
 * - 无 contactId（AI 助手会话等）或写入失败：静默跳过，绝不影响工具结果回传。
 */
function rememberToolAction(content: string): void {
  const text = content.trim();
  if (!text) return;
  const ctx = getToolSessionContext();
  if (!ctx.contactId || !ctx.app) return;
  try {
    void import('@/lib/memory').then((m) => {
      m.memAddEventFragment(ctx.contactId!, ctx.app!, text, { sourceTag: 'tool-action' });
    });
  } catch {
    /* 记忆写入失败不影响工具执行 */
  }
}

/**
 * 真机工具统一执行入口：动态加载 device-ops + requireDevice 前置检查
 * （浏览器里直接给可读话术，不浪费桥超时）。restoreIme 已是 no-op（v2.0.0 无障碍
 * SET_TEXT 不切换输入法），保留收尾调用兼容旧链路。
 */
async function runDeviceTool(
  fn: (d: typeof import('./device-ops')) => Promise<{ ok: boolean; text: string }>,
): Promise<string> {
  const d = await import('./device-ops');
  const pre = d.requireDevice();
  if (pre) return labText(pre);
  try {
    return labText(await fn(d));
  } finally {
    void d.restoreIme();
  }
}

/** 网页模式下误调真机工具的如实话术（防御性：网页模式本就不注册真机工具，这里是模型幻觉/残留上下文兑底） */
const DEVICE_TOOL_WEB_ONLY =
  '【失败】当前 AI 动手范围是「网站里面」，真机工具不可用。请改用网页工具（playMusic/saveMemo/setAlarm…）完成，或让机主到 设置 › 权限给予 › AI 动手范围 切到「真机」';

/** 毫秒 → 「X 小时 Y 分」口语时长（getUsageStats 真机路径格式化用） */
function fmtUsageDur(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

/** 真机使用时长快照（AwSnapshot）→ 给 AI 的可读报告（getUsageStats 真机路径） */
function formatNativeUsageText(snap: AwSnapshot): string {
  const parts: string[] = [];
  if (snap.todayTotalMs) parts.push(`今天总共用了 ${fmtUsageDur(snap.todayTotalMs)}`);
  if (Array.isArray(snap.todayApps) && snap.todayApps.length > 0) {
    const top = snap.todayApps
      .slice(0, 5)
      .map((a) => `${a.app} ${fmtUsageDur(a.ms)}${a.opens ? `（打开 ${a.opens} 次）` : ''}`);
    parts.push(`今日 Top：${top.join('、')}`);
  }
  if (snap.current?.app) parts.push(`现在正在用 ${snap.current.app}（已持续 ${fmtUsageDur(snap.current.ongoingMs)}）`);
  if (Array.isArray(snap.recentApps) && snap.recentApps.length > 0) {
    const rec = snap.recentApps
      .slice(0, 5)
      .map((a) => `${a.app}（${a.hhmm}${a.opens ? `，打开 ${a.opens} 次` : ''}）`);
    parts.push(`最近用过：${rec.join('、')}`);
  }
  if (parts.length === 0) return '【真机使用时长】今天还没有可读的使用记录';
  return `【真机使用时长（机主的真实手机）】${parts.join('；')}`;
}

/**
 * v2.3.0 弹性时间解析（createCalendarEvent 的 startTime/endTime）：
 * 支持 毫秒时间戳 / "2026-11-25 15:00" / "15:00"（今天已过则明天）/ 相对（30分钟后、
 * 2小时后、明天/后天+时刻）/ 中文时段（明天上午九点、下周三下午三点半）。
 * 解析失败返回 undefined（上层兜底默认时间，不拦日程写入）。
 */
function parseFlexibleTime(raw: string): number | undefined {
  const s = (raw ?? '').trim();
  if (!s) return undefined;
  // ① 毫秒时间戳
  if (/^\d{12,14}$/.test(s)) {
    const v = Number(s);
    return Number.isFinite(v) && v > 1e12 ? v : undefined;
  }
  const now = new Date();
  // ② 相对时长：N分钟(之)后 / N小时后 / N天(之)后 / 半小时后 / 一个半小时后
  const rel = s.match(/^(半|一?个?半?|\d+(?:\.\d+)?)(?:个)?(分钟|小时|钟头|天)(?:之|过)?后$/);
  if (rel) {
    let n = rel[1] === '半' ? 0.5 : rel[1].replace('个', '') === '' ? 1 : Number(rel[1].replace('个', ''));
    if (!Number.isFinite(n)) n = 1;
    if (rel[1].startsWith('一') || rel[1].startsWith('1')) {
      if (rel[1] === '一个半' || rel[1] === '1个半') n = 1.5;
    }
    const unitMs = rel[2] === '分钟' ? 60_000 : rel[2] === '小时' || rel[2] === '钟头' ? 3_600_000 : 86_400_000;
    return Date.now() + Math.round(n * unitMs);
  }
  // ③ 完整日期时间："2026-11-25 15:00" / "2026/11/25 15:30" / "2026-11-25"
  const full = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?/);
  if (full) {
    const d = new Date(
      Number(full[1]), Number(full[2]) - 1, Number(full[3]),
      full[4] ? Number(full[4]) : 9, full[5] ? Number(full[5]) : 0,
    );
    return Number.isNaN(d.getTime()) ? undefined : d.getTime();
  }
  // ④ 日词 +（可选时段+时刻）：明天上午九点 / 后天 15:00 / 今天晚上8点半 / 大后天早上7点
  // 「今晚/明晚」先归一成「今天晚上/明天晚上」（时段词不能跟日词一起被剥掉——
  // 否则「今晚八点」丢掉「晚」被解析成早上 8 点）
  const normalized = /^今晚/.test(s) ? `今天晚上${s.slice(2)}` : /^明晚/.test(s) ? `明天晚上${s.slice(2)}` : s;
  const dayWords: Array<[string, number]> = [
    ['大后天', 3], ['后天', 2], ['明天', 1], ['今日', 0], ['今天', 0],
  ];
  let dayOffset: number | null = null;
  let rest = normalized;
  for (const [w, off] of dayWords) {
    if (rest.startsWith(w)) {
      dayOffset = off;
      rest = rest.slice(w.length).trim();
      break;
    }
  }
  if (dayOffset !== null) {
    const parsed = parseClockTime(rest);
    if (parsed) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, parsed[0], parsed[1]);
      return d.getTime();
    }
    // 只有日词没给时刻 → 默认上午 9 点
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, 9, 0).getTime();
  }
  // ⑤ 裸时刻："15:00" / "9:30" / "上午九点" / "晚上8点半"（今天已过 → 明天）
  const clock = parseClockTime(rest);
  if (clock) {
    let d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), clock[0], clock[1]);
    if (d.getTime() <= now.getTime()) d = new Date(d.getTime() + 86_400_000);
    return d.getTime();
  }
  return undefined;
}

/** 时段+时刻解析："15:00" / "上午九点" / "下午3点半" / "晚上8点40" → [hour, minute] */
function parseClockTime(s: string): [number, number] | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  // 纯数字时刻 15:00 / 9:30
  const hm = t.match(/^(\d{1,2})[:：点时](\d{1,2})?分?$/);
  if (hm) {
    const h = Number(hm[1]);
    const m = hm[2] ? Number(hm[2]) : 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return [h, m];
    return null;
  }
  // 中文时段 + 时刻：上午九点 / 下午3点半 / 中午12点 / 晚上8点40
  const zh = t.match(/^(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2}|[一二两三四五六七八九十]+)(?:点|[:：])(半|(\d{1,2})分?)?$/);
  if (zh) {
    let h = /^\d+$/.test(zh[2]) ? Number(zh[2]) : zhNumber(zh[2]);
    if (h === null) return null;
    const period = zh[1] ?? '';
    if (period === '下午' || period === '傍晚' || period === '晚上' || period === '夜里') {
      if (h < 12) h += 12;
    } else if (period === '中午' && h < 12) {
      h += 12; // 中午1点 = 13 点（中午12点 = 12 点不加）
    } else if (period === '凌晨' && h === 12) {
      h = 0;
    }
    const m = zh[3] === '半' ? 30 : zh[4] ? Number(zh[4]) : 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return [h, m];
  }
  return null;
}

/** 中文数字（一~九十九）→ 数字 */
function zhNumber(s: string): number | null {
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (!s) return null;
  if (s === '十') return 10;
  if (/^十[一二三四五六七八九]$/.test(s)) return 10 + digits[s[1]];
  if (/^[一二两三四五六七八九]十$/.test(s)) return digits[s[0]] * 10;
  if (/^[一二两三四五六七八九]十[一二三四五六七八九]$/.test(s)) return digits[s[0]] * 10 + digits[s[2]];
  if (/^[一二两三四五六七八九]$/.test(s)) return digits[s];
  return null;
}

/** 执行一个工具调用（name + JSON 参数）：网页工具走 web-tools 内部路由，真机工具走 device-ops（无障碍服务/原生 API） */
export async function execWebTool(name: string, args: Record<string, unknown>): Promise<string> {
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const N = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN);
  // v4.9.43 工具名归一（机主实测「[mcd_mcd(action=…)]泄漏+不执行」根因）：弱模型把
  // 工具名抄错（mcd_mcd 少个 p）时调用直接「未知工具」失败——先归一（只归 MCP 族；
  // 手机工具名近形词多，保持精确不动）。FC tool_calls 通道与文本提取通道都过这里，双保险。
  if (!TOOL_CAPS[name]) {
    const canonical = resolveMcpToolName(name);
    if (canonical) name = canonical;
  }
  // v2.4.47 参数包裹解包（机主实测「音量调节工具显示调用了但实际没变」根因）：
  // 弱模型把参数多包一层——{"parameters":{"volume":50}} / {"input":{…}} /
  // {"arguments":{…}}（经 tool_calls 通道或 XML 形状提取转投递都可能出现）。
  // 单键且值为对象时拆一层直达：setVolume 等读 args.volume 的执行器不再拿到
  // undefined。全部工具参数名（app/content/hour/…）与这三个包裹键零冲突。
  const wrapKey = ARGS_UNWRAP_KEYS.find(
    (k) => args[k] !== undefined && args[k] !== null && typeof args[k] === 'object' && !Array.isArray(args[k]),
  );
  if (wrapKey && Object.keys(args).length === 1) {
    args = { ...(args[wrapKey] as Record<string, unknown>) };
  }
  // v2.2 需求二.1：当前工具会话上下文（contactId/app）——freezeApp/freezeRealApp
  // 冻结记录带上联系人身份，锁定全屏界面据此动态加载头像 + 【去哄哄 TA】精准跳聊天
  const ctx = getToolSessionContext();
  const cap = TOOL_CAPS[name];
  if (!cap) return `【失败】未知工具「${name}」`;
  // v2.7 MCP 扩展服务工具：统一走 mcp-client（http 代理/local 知识图谱/card 卡片链路）。
  // 开关关闭时 mcp-client 里会如实拒绝（防御兜底——正常情况下关闭的工具根本不会注册）。
  if (cap.mcp) {
    return withTimeout(execMcpTool(name, args), TOOL_EXEC_TIMEOUT_MS, 'MCP 工具执行超时（120s）');
  }
  // 真机工具：需「AI 动手范围 = 真机」+ 原生环境就绪（requireDevice 前置；FC 分发到 device-ops 原生通道）
  if (cap.device) {
    if (getAiActionTarget() !== 'device') return DEVICE_TOOL_WEB_ONLY;
    // v2.4.51（机主令「MCP 听你的做」）MCP 常驻通道优先：安卓 MCP 设备在线时
    // 经 MCP Server 路由到 McpClientService（Java 常驻服务）执行——App 退后台
    // WebView 冻结也照常跑（机主报障「查联系人/读步数/调音量全失败」的根治通道）。
    // 零回归铁律：通道任何环节不通都返回 null → 无缝回落下方旧 WebView 桥 switch。
    const mcp = await mcpAndroidToolCall(name, args);
    if (mcp !== null) return labText(mcp);
    switch (name) {
      // v3.0：openRealApp/openApp/openScreen 三个「打开应用」执行器已随工具整体删除
      // （机主令「彻底删除原生打开 App，全权交给 MCP 卡片跳转」）；模型幻觉硬调时
      // 落入下方未知工具兜底。tapScreen 等自动化工具不受影响。
      case 'tapScreen': {
        const x = N(args.x);
        const y = N(args.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return '【失败】tapScreen 坐标不合法（先用 lookScreen 看屏幕拿坐标）';
        }
        return runDeviceTool((d) => d.labTap(x, y));
      }
      case 'swipeScreen': {
        const dir = S(args.direction);
        const c = [args.x1, args.y1, args.x2, args.y2].map(N);
        if (['上', '下', '左', '右'].includes(dir)) {
          return runDeviceTool(async (d) => {
            const s = (await d.labScreenSize()) ?? { w: 1080, h: 2340 };
            const cx = s.w / 2;
            const cy = s.h / 2;
            const dx = Math.round(s.w * 0.35);
            const dy = Math.round(s.h * 0.3);
            const dirMap: Record<string, [number, number, number, number]> = {
              上: [cx, cy + dy, cx, cy - dy],
              下: [cx, cy - dy, cx, cy + dy],
              左: [cx + dx, cy, cx - dx, cy],
              右: [cx - dx, cy, cx + dx, cy],
            };
            const m = dirMap[dir];
            return d.labSwipe(m[0], m[1], m[2], m[3], 450);
          });
        }
        if (c.some((v) => !Number.isFinite(v))) {
          return '【失败】swipeScreen 参数不合法（direction 填 上/下/左/右，或填 x1,y1,x2,y2 坐标）';
        }
        return runDeviceTool((d) => d.labSwipe(c[0], c[1], c[2], c[3], 300));
      }
      case 'inputText': {
        const text = S(args.text);
        if (!text) return '【失败】inputText 缺文字（text）';
        return runDeviceTool((d) => d.deviceInputText(text));
      }
      case 'pressKey': {
        const k = S(args.key);
        if (!k) return '【失败】pressKey 缺按键名（key，如 返回/主页/多任务/通知栏/锁屏/音量加/音量减）';
        // 直接交 labKey：内部处理键名映射（返回/主页/多任务/通知栏/锁屏 + 音量加减），
        // 不认识的键会如实报不可用（无障碍通道无回车/删除/媒体键的公开 API）
        return runDeviceTool((d) => d.labKey(k));
      }
      case 'lookScreen':
        return runDeviceTool((d) => d.labLookScreen(true));
      case 'takeScreenshot':
        return runDeviceTool((d) => d.labLookScreen(false));
      case 'sendScreenshot':
        // v2.10：AI 把真机截图作为图片消息发进当前聊天（机主「把截图发给我」的闭环）
        return labText(await toolSendScreenshot(S(args.caption) || undefined));
      case 'getForegroundApp':
        return runDeviceTool((d) => d.labForegroundApp());
      case 'switchToChat':
        // 真机拉回：把本 App（Cove）拉到前台回聊天；网页模式的等价能力是 openChat/pullBackToChat
        return runDeviceTool((d) => d.labBringToFront());
      case 'getBatteryStatus':
        return runDeviceTool((d) => d.labBattery());
      case 'getVolume':
        return runDeviceTool((d) => d.labVolume());
      case 'setVolume': {
        const vol = Number(args.volume);
        if (!Number.isFinite(vol)) return '【失败】setVolume 缺音量百分比（volume，0-100；0=静音 100=最大）';
        const clamped = Math.max(0, Math.min(100, Math.round(vol)));
        // v2.3.0：streamType 可选（media/alarm/ring/call）——指定流走原生分流，默认媒体
        const stream = S(args.streamType).toLowerCase();
        const validStreams = ['media', 'alarm', 'ring', 'call'];
        if (stream && validStreams.includes(stream) && stream !== 'media') {
          return runDeviceTool((d) => d.labSetVolumeStream(clamped, stream as 'alarm' | 'ring' | 'call'));
        }
        return runDeviceTool((d) => d.labSetVolume(clamped));
      }
      case 'getBrightness':
        return runDeviceTool((d) => d.labGetBrightness());
      case 'setBrightness': {
        const pct = Number(args.percent);
        if (!Number.isFinite(pct)) return '【失败】setBrightness 缺亮度百分比（percent，1-100 整数）';
        return runDeviceTool((d) => d.labSetBrightness(pct));
      }
      case 'setRingerMode': {
        const m = S(args.mode).toLowerCase();
        if (m !== 'silent' && m !== 'vibrate' && m !== 'normal') {
          return '【失败】setRingerMode 参数不合法（mode 填 silent=静音 / vibrate=振动 / normal=正常响铃）';
        }
        return runDeviceTool((d) => d.labSetRingerMode(m));
      }
      case 'getRecentSMS':
        return runDeviceTool((d) => d.labRecentSMS(15));
      case 'getRecentNotifications':
        return runDeviceTool((d) => d.labNotificationSnapshot(15));
      // ---- v2.3.0 原生系统级工具执行器 ----
      case 'setRealAlarm': {
        const hour = Math.round(Number(args.hour));
        const minute = Math.round(Number(args.minute));
        if (!Number.isFinite(hour) || hour < 0 || hour > 23 || !Number.isFinite(minute) || minute < 0 || minute > 59) {
          return '【失败】setRealAlarm 时间不合法（hour 填 0-23，minute 填 0-59；如下午两点半 = hour:14, minute:30）';
        }
        const label = S(args.label) || undefined;
        // v2.4.2：定成功才写记忆碎片（旧版先写后执行——失败也会记住「定了闹钟」）
        return runDeviceTool(async (d) => {
          const r = await d.labSetRealAlarm(hour, minute, label);
          if (r.ok) {
            rememberToolAction(
              `你替机主在真实手机上定了系统闹钟 ${hour}:${String(minute).padStart(2, '0')}${label ? `（${label.slice(0, 30)}）` : ''}`,
            );
          }
          return r;
        });
      }
      case 'startCountdown': {
        const seconds = Number(args.seconds);
        if (!Number.isFinite(seconds) || seconds <= 0) {
          return '【失败】startCountdown 缺秒数（seconds，正整数，如 5 分钟 = 300）';
        }
        const label = S(args.label) || undefined;
        rememberToolAction(`你替机主在真实手机上开了 ${Math.round(seconds / 60)} 分钟倒计时${label ? `（${label.slice(0, 30)}）` : ''}`);
        return runDeviceTool((d) => d.labStartCountdown(seconds, label));
      }
      case 'createCalendarEvent': {
        const title = S(args.title);
        if (!title) return '【失败】createCalendarEvent 缺标题（title）';
        const beginTs = parseFlexibleTime(S(args.startTime));
        const endTs = parseFlexibleTime(S(args.endTime));
        const location = S(args.location) || undefined;
        rememberToolAction(
          `你替机主在真实系统日历里写了日程「${title.slice(0, 50)}」${S(args.startTime) ? `（${S(args.startTime).slice(0, 30)}）` : ''}`,
        );
        return runDeviceTool((d) => d.labCreateCalendarEvent({ title, beginTs, endTs, location }));
      }
      case 'makePhoneCall': {
        const phone = S(args.phoneNumber);
        if (!phone || !/^[\d+\-\s()\uFF08\uFF09]{3,20}$/.test(phone)) {
          return '【失败】makePhoneCall 电话号码不合法（phoneNumber，如 13800138000；不确定号码先调 searchRealContact 查通讯录）';
        }
        rememberToolAction(`你用机主的真机拨了电话给 ${phone}`);
        return runDeviceTool((d) => d.labMakePhoneCall(phone));
      }
      case 'sendSMS': {
        const phone = S(args.phoneNumber);
        const message = S(args.message);
        if (!phone || !/^[\d+\-\s()\uFF08\uFF09]{3,20}$/.test(phone)) {
          return '【失败】sendSMS 电话号码不合法（phoneNumber；不确定号码先调 searchRealContact 查通讯录）';
        }
        if (!message) return '【失败】sendSMS 缺短信正文（message）';
        rememberToolAction(`你用机主的真机给 ${phone} 发了短信：「${message.slice(0, 90)}」`);
        return runDeviceTool((d) => d.labSendSMS(phone, message));
      }
      case 'searchRealContact': {
        const name = S(args.name);
        if (!name) return '【失败】searchRealContact 缺联系人名字（name）';
        return runDeviceTool((d) => d.labSearchRealContact(name));
      }
      // 第二十九轮：toggleFlashlight 双模式——cap.device 已摘，改由网页分发段统一入口
      // （真机模式 runDeviceTool 走原生闪光灯；网页模式 web-tools 走 Torch API）
      case 'getRealLocation':
        return runDeviceTool((d) => d.labGetRealLocation());
      // ---- v2.4.2 系统级工具矩阵扩展（健康运动/文件/下载/设置/网络） ----
      case 'getStepCount':
        return runDeviceTool((d) => d.labGetStepCount());
      case 'getCurrentActivity':
        return runDeviceTool((d) => d.labGetCurrentActivity());
      case 'getSleepData':
        return runDeviceTool((d) => d.labGetSleepData());
      case 'listFiles':
        return runDeviceTool((d) => d.labListFiles(S(args.path) || 'Download'));
      case 'readFileContent': {
        const fp = S(args.path);
        if (!fp) return '【失败】readFileContent 缺文件路径（path，如「Download/笔记.txt」；不确定文件名先 listFiles 看目录）';
        return runDeviceTool((d) => d.labReadFileContent(fp));
      }
      case 'saveTextToFile': {
        const content = S(args.content);
        if (!content) return '【失败】saveTextToFile 缺正文内容（content）';
        const fname = S(args.filename) || undefined;
        // v2.4.2 内容型工具：成功才写记忆碎片（AI 记得自己存过什么）
        return runDeviceTool(async (d) => {
          const r = await d.labSaveTextToFile(content, fname);
          if (r.ok) rememberToolAction(`你把一段内容（${content.slice(0, 60)}…）存进了机主手机的「${fname ?? 'AI保存-默认名'}」文件`);
          return r;
        });
      }
      case 'downloadFile': {
        const url = S(args.url);
        if (!url || !/^https?:\/\//.test(url)) return '【失败】downloadFile 缺合法下载地址（url，要 http/https 开头）';
        const dname = S(args.filename) || undefined;
        return runDeviceTool((d) => d.labDownloadFile(url, dname));
      }
      case 'openSystemSetting': {
        const sn = S(args.settingName);
        if (!sn) return '【失败】openSystemSetting 缺设置页名字（settingName，如：wifi、蓝牙、应用管理、电池）';
        return runDeviceTool((d) => d.labOpenSystemSetting(sn));
      }
      case 'getNetworkInfo':
        return runDeviceTool((d) => d.labGetNetworkInfo());
      case 'searchRealApp':
        return labText(await toolSearchRealApp(S(args.keyword)));
      // ---- v2.4.3 真机媒体感知/控制 + 真机日历读取 ----
      case 'getNowPlaying':
        return runDeviceTool((d) => d.labGetNowPlaying());
      case 'controlRealMusic': {
        const act = S(args.action).toLowerCase();
        if (act !== 'next' && act !== 'prev' && act !== 'play' && act !== 'pause') {
          return '【失败】controlRealMusic 参数不合法（action 填 next/prev/play/pause，如「换一首」= next）';
        }
        return runDeviceTool((d) => d.labControlRealMedia(act));
      }
      case 'getRealCalendarEvents': {
        // 自然说法 → YYYY-MM-DD（原生侧只认这个或空=今天）
        const dateRaw = S(args.date).trim();
        const iso = (d: Date) =>
          `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        let date = '';
        const full = dateRaw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
        if (full) {
          date = `${full[1]}-${String(Number(full[2])).padStart(2, '0')}-${String(Number(full[3])).padStart(2, '0')}`;
        } else if (/今天|今日/.test(dateRaw)) {
          date = iso(new Date());
        } else if (/明天/.test(dateRaw)) {
          date = iso(new Date(Date.now() + 86_400_000));
        } else if (/后天/.test(dateRaw)) {
          date = iso(new Date(Date.now() + 2 * 86_400_000));
        } else {
          // M月D日 / MM-DD（默认当年）
          const md = dateRaw.match(/^(\d{1,2})月(\d{1,2})[日号]?$|^(\d{1,2})-(\d{1,2})$/);
          if (md) {
            const m = Number(md[1] ?? md[3]);
            const d = Number(md[2] ?? md[4]);
            const now = new Date();
            if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
              date = `${now.getFullYear()}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            }
          }
        }
        return runDeviceTool((d) => d.labGetRealCalendarEvents(date || undefined));
      }
      case 'createMemo': {
        const title = S(args.title);
        const content = S(args.content);
        if (!content && !title) return '【失败】createMemo 缺内容（title/content 至少填一个）';
        // 方案 A（纯原生）：Intent ACTION_INSERT + note MIME 拉起系统便签，标题/内容经 extras 预填
        const r = await runDeviceTool((d) => d.labCreateMemo(title, content));
        if (r.startsWith('【成功】')) {
          rememberToolAction(
            `你在真机系统备忘录里记了「${(title || content).slice(0, 90)}」${title && content ? `（内容：${content.slice(0, 60)}）` : ''}`,
          );
          return r;
        }
        // 原生 Intent 没接住（旧 APK/无系统便签/后台拦截）→ 兜底写进网页备忘录 App（真实保存）
        const w = await toolSaveMemo(content || title, title || undefined);
        if (w.ok)
          rememberToolAction(
            `你把「${(content || title).slice(0, 100)}」记进了手机备忘录（系统便签不可用，已存网页备忘录）`,
          );
        return labText(w);
      }
      case 'readMemos': {
        const r = await runDeviceTool((d) => d.labReadMemos());
        if (r.startsWith('【成功】')) return r;
        // 真机便签读不到 → 兜底读网页备忘录最近的备忘
        return labText(await toolReadWebMemos());
      }
      case 'lockApp': {
        // 中文名/包名 → labLockApp 全屏拦截锁
        // v2.3.0 F-10 根修（机主实测「到时间了点击应用还是会有弹窗」）：minutes 缺省
        // 不再是「锁到哄好为止」（unlockAt=0 永不过期）——AI 嘴上说锁 10 分钟但没传
        // minutes 时，旧默认会变成永久锁、到点也弹窗；现在缺省 = 30 分钟（与
        // freezeRealApp 同口径），到点必解。真要锁到哄好就明说传一个足够大的值。
        // v2.11：minutes Number 强转（弱模型常发字符串 "30"，旧 typeof number 判断会静默忽略）
        const appName = S(args.appName);
        if (!appName) return '【失败】lockApp 缺应用名（appName，填中文名如「抖音」或包名 com.ss.android.ugc.aweme）';
        const minutesNum = Number(args.minutes);
        const minutes = Number.isFinite(minutesNum) && minutesNum > 0 ? minutesNum : 30;
        const unlockAt = Date.now() + Math.round(minutes) * 60_000;
        const message = S(args.message) || undefined;
        const charName = ctx.charName || undefined; // 无会话上下文时交原生用默认「TA」
        const contactId = ctx.contactId || undefined; // v2.2.0 拦截窗去哄哄直达聊天
        const app = ctx.app || undefined;
        return runDeviceTool(async (d) => {
          let pkg = appName;
          // 带「.」的形如包名（com.tencent.mm）直接用；其余（中文名/单词名）经原生应用清单解析
          if (!/^[\w.]+\.[\w.]+$/.test(appName)) {
            // 中文名 → 原生应用清单模糊匹配解析包名（精确名优先）
            const apps = await d.labInstalledApps();
            const kw = appName.toLowerCase();
            const hits = apps.filter((a) => {
              const n = (a.name ?? '').toLowerCase();
              const p = (a.pkg ?? '').toLowerCase();
              return n === kw || n.includes(kw) || p.includes(kw) || (n.length > 0 && kw.includes(n));
            });
            if (hits.length === 0) {
              const sample = apps
                .slice(0, 30)
                .map((a) => a.name || a.pkg)
                .filter(Boolean)
                .join('、');
              return {
                ok: false,
                text: `真机上没有找到叫「${appName}」的应用${sample ? `。真机上的应用有（部分）：${sample}` : ''}——请换准确的应用名，或先用 searchRealApp 搜索`,
              };
            }
            pkg = (hits.find((a) => (a.name ?? '').toLowerCase() === kw) ?? hits[0]).pkg;
          }
          return d.labLockApp(pkg, { unlockAt, charName, message, contactId, app });
        });
      }
      case 'freezeRealApp':
        // v2.2.0：durationMinutes 主参数（旧 duration 兼容读取）——AI 按人设自主计算锁定时长
        // v2.11：Number 强转（弱模型常发字符串 "30"，旧 typeof number 判断会静默忽略）
        return labText(
          await toolFreezeRealApp(S(args.packageName), {
            reason: S(args.reason) || undefined,
            durationMin:
              Number(args.durationMinutes) > 0
                ? Number(args.durationMinutes)
                : Number(args.duration) > 0
                  ? Number(args.duration)
                  : undefined,
            charName: ctx.charName || undefined,
            contactId: ctx.contactId,
            app: ctx.app,
          }),
        );
      case 'unfreezeRealApp':
        return labText(await toolUnfreezeRealApp(S(args.packageName)));
      default:
        return `【失败】未知真机工具「${name}」`;
    }
  }
  // ---- 网页工具（v1.9.39 恒全量：无开关 gate，直接分发） ----
  // v2.4.3 真机模式网页孪生拦截（双保险）：真机模式下 setAlarm/addCalendarEvent/
  // getCalendarEvents/playMusic 已不注册，但弱模型仍可能凭旧上下文幻觉调用——
  // 执行层再拦一道并给出改用真机工具的明确指引，绝不再往网页闹钟/日历/音乐里写。
  if (getAiActionTarget() === 'device' && ['setAlarm', 'addCalendarEvent', 'getCalendarEvents', 'playMusic'].includes(name)) {
    const realTool =
      name === 'setAlarm' ? 'setRealAlarm' : name === 'addCalendarEvent' ? 'createCalendarEvent' : name === 'getCalendarEvents' ? 'getRealCalendarEvents' : 'controlRealMusic/getNowPlaying';
    return `【失败】当前 AI 动手范围是「真机」，${name} 是网页版工具不可用。请改用真机工具 ${realTool} 完成同样的事（真机模式下闹钟/日历/音乐都只作用于机主的真实手机）。`;
  }
  // 内容型工具（存备忘录/发消息/定闹钟/加日程…）成功后 rememberToolAction 直写记忆碎片
  switch (name) {
    // ---- v6.3 sense-final 双模式工具：批量锁应用组 / 锁屏熄屏（网页/真机模式分别执行） ----
    case 'lockAppGroup': {
      // 分组解析：预置组名 → 应用名列表；apps 自由列表优先（顿号/逗号/JSON 数组字符串）
      const group = S(args.group);
      const appsRaw = S(args.apps);
      let names: string[] = [];
      if (appsRaw) {
        names = appsRaw
          .replace(/^[\[\s"']+|[\s"']+$/g, (m) => (m.includes('[') || m.includes(']') ? '' : m))
          .split(/[、,，;；\]]+/)
          .flatMap((x) => x.replace(/[\["']/g, '').split(/["\]]+/))
          .map((x) => x.trim())
          .filter(Boolean);
      } else if (group) {
        const G = LOCK_GROUP_PRESETS;
        const key = group.trim().toLowerCase();
        names = G[key] ?? G[group.trim()] ?? [];
        if (names.length === 0) {
          return `【失败】没有叫「${group}」的预置分组。可用分组：夜刷组（抖音、快手、小红书、和平精英）、短视频组（抖音、快手、小红书、哔哩哔哩）、游戏组（王者荣耀、和平精英、原神、英雄联盟手游）；或用 apps 参数自由填一组应用名`;
        }
      } else {
        return '【失败】lockAppGroup 缺分组：group 填 夜刷组/短视频组/游戏组，或在 apps 里填一组应用名（顿号连写）';
      }
      const durationMin = Number(args.durationMinutes) > 0 ? Number(args.durationMinutes) : undefined;
      const reason = S(args.reason) || undefined;
      if (getAiActionTarget() === 'device') {
        // 真机模式：批量锁定真实手机应用（v6.2 多锁语义：逐个独立遮罩/独立倒计时）
        return labText(
          await toolFreezeRealApp(names, {
            reason,
            durationMin,
            charName: ctx.charName || undefined,
            contactId: ctx.contactId,
            app: ctx.app,
          }),
        );
      }
      // 网页模式：逐个冻结网页手机对应应用（网页里没有的应用如实失败——诚实口径）
      const results: WebToolResult[] = [];
      for (const n of names) {
        try {
          results.push(await toolFreezeApp(n, 'freeze', { reason, durationMin, charName: ctx.charName || undefined, contactId: ctx.contactId, app: ctx.app }));
        } catch {
          results.push({ ok: false, text: `锁定「${n}」异常` });
        }
      }
      const okCount = results.filter((r) => r.ok).length;
      const detail = results.map((r, i) => `${names[i]}：${r.text.replace(/^【(成功|失败)】/, '')}`).join('\n');
      return labText({
        ok: okCount > 0,
        text: `批量锁定 ${okCount}/${names.length} 个应用。\n${detail}${okCount < names.length ? '\n（网页手机里没有的应用无法锁定——真机模式下可锁真实手机上的全部应用）' : ''}`,
      });
    }
    case 'screenOff': {
      if (getAiActionTarget() === 'device') {
        // 真机模式：无障碍 GLOBAL_ACTION_LOCK_SCREEN 真实锁屏熄屏（媒体通道不受影响）
        return runDeviceTool(async (d) => {
          const r = await d.labKey('锁屏');
          if (r.ok) return { ok: true, text: '已把机主的手机屏幕关掉（锁屏黑屏）。音乐/播客等媒体不受影响继续播放；机主按电源键点亮屏幕即恢复。' };
          return r;
        });
      }
      // 网页模式：关闭这台网页手机的屏幕（熄屏；点亮即恢复）
      try {
        const { useUI } = await import('./store');
        useUI.getState().pressPower();
        return labText({ ok: true, text: '已把手机屏幕关掉（熄屏）。媒体不受影响继续播放；点一下屏幕即恢复。' });
      } catch {
        return labText({ ok: false, text: '熄屏失败（网页手机状态异常）' });
      }
    }
    // ---- v6.6 chat-lock：锁聊天界面 / 放人（吃醋链终极「不许走」） ----
    case 'lockChat': {
      // v6.6：聊天锁属于查岗链——只对「全感知+查岗」档联系人生效，深夜（0-5点）降级为晚安。
      // 兑底倒计时 + 回复满条数 + 主动放人三通道防死锁；锁定宣言由 AI 写在回复正文里。
      if (!ctx.contactId || !ctx.app) {
        return '【失败】当前不在和TA的聊天会话里（让机主先跟你聊天时再锁；不知道锁谁就别锁）';
      }
      try {
        const { engageChatLock } = await import('./chat-lock');
        const r = await engageChatLock({
          contactId: ctx.contactId,
          app: ctx.app,
          charName: ctx.charName || 'TA',
          message: S(args.message) || undefined,
          requireReplies: Number(args.replies) > 0 ? Number(args.replies) : undefined,
          minutes: Number(args.minutes) > 0 ? Number(args.minutes) : undefined,
        });
        if (r.ok) rememberToolAction('你把TA锁在了你们的聊天界面里（TA按返回/切App都会被拦回，回复满条数才放人）');
        return labText({ ok: r.ok, text: r.text });
      } catch {
        return labText({ ok: false, text: '锁定聊天界面失败（状态异常，可稍后重试）' });
      }
    }
    case 'releaseChatLock': {
      try {
        const { releaseChatLock, chatLockActive } = await import('./chat-lock');
        if (!chatLockActive()) {
          return labText({ ok: true, text: '当前没有聊天锁定在进行（TA本来就是自由的）' });
        }
        await releaseChatLock('ai');
        if (ctx.contactId && ctx.app) rememberToolAction('你心软了，把TA从聊天锁定里放出来了');
        return labText({ ok: true, text: '已解除聊天界面锁定，TA现在可以自由离开聊天了（放行话术写在你这条回复的正文里，如「嗯，这还差不多，聊开心了，放你去玩吧」）。' });
      } catch {
        return labText({ ok: false, text: '解除锁定失败（状态异常，稍后重试或等倒计时自动解锁）' });
      }
    }
    // ---- v6.4 sense-live 查证/行动 12 件（双模式：模式由执行器内部 jt* 分轨） ----
    case 'queryBattery': {
      const r = await jtQueryBattery(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'queryChargingState': {
      const r = await jtQueryChargingState(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'queryWifiBt': {
      const r = await jtQueryWifiBt(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'queryDndState': {
      const r = await jtQueryDnd(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'queryScreenTimeTotal': {
      const r = await jtQueryScreenTimeTotal(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'queryNextAlarm': {
      const r = await jtQueryAlarm(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'queryCalendarToday': {
      const r = await jtQueryCalendar(qtMode());
      return labText({ ok: r.ok, text: r.text });
    }
    case 'actionLowPower': {
      const r = await jtActionLowPower(qtMode());
      if (r.ok) rememberToolAction('你帮机主打开了省电模式（电量关怀）');
      return labText({ ok: r.ok, text: r.text });
    }
    case 'actionVolumeDown': {
      const steps = Number(args.steps) > 0 ? Math.min(5, Math.round(Number(args.steps))) : 1;
      const r = await jtActionVolumeDown(qtMode(), steps);
      return labText({ ok: r.ok, text: r.text });
    }
    case 'actionSetAlarm': {
      const hour = Math.round(Number(args.hour));
      const minute = Math.round(Number(args.minute));
      if (!Number.isFinite(hour) || hour < 0 || hour > 23 || !Number.isFinite(minute) || minute < 0 || minute > 59) {
        return '【失败】actionSetAlarm 缺有效时间：hour 填 0-23、minute 填 0-59（如 7 点 30 分 = hour:7, minute:30）';
      }
      const r = await jtActionSetAlarm(qtMode(), hour, minute, S(args.label) || undefined);
      if (r.ok)
        rememberToolAction(
          `你给机主定了${hour}点${String(minute).padStart(2, '0')}的闹钟${S(args.label) ? `（${S(args.label).slice(0, 40)}）` : ''}`,
        );
      return labText({ ok: r.ok, text: r.text });
    }
    case 'actionTimeoutTimer': {
      // App 名 → 包名（网页体/真机清单），解析失败如实回（AI 可换 packageName 重试）
      const appName = S(args.app);
      const minutes = Math.round(Number(args.minutes));
      if (!appName) return '【失败】actionTimeoutTimer 缺 app 参数（填要限时的应用名，如 抖音）';
      if (!Number.isFinite(minutes) || minutes < 5 || minutes > 120) return '【失败】minutes 需在 5~120 之间（如 20）';
      const pkg = await resolveAppNameToPkg(appName);
      if (!pkg) return `【失败】没找到叫「${appName}」的应用（试试确切名称，或换 packageName）`;
      const r = requestUsageTimer(pkg, minutes, S(args.note) || undefined);
      if (r.ok)
        rememberToolAction(
          `你给${appName}限时 ${minutes} 分钟${S(args.note) ? `（${S(args.note).slice(0, 40)}）` : ''}——到点没出来你会收到提醒`,
        );
      return labText({ ok: r.ok, text: r.text });
    }
    case 'actionSendStickerUrg': {
      const appName = S(args.app);
      if (!appName) return '【失败】actionSendStickerUrg 缺 app 参数（填被你锁定的应用名，如 抖音）';
      const pkg = await resolveAppNameToPkg(appName);
      if (!pkg) return `【失败】没找到叫「${appName}」的应用（它可能没被锁定——先锁了再催）`;
      const r = await pushStickerUrg(pkg, S(args.text) || undefined || '还不回来哄我？');
      return labText({ ok: r.ok, text: r.text });
    }
    case 'sendWebMessage': {
      const r = await toolSendWebMessage(S(args.appName), S(args.contactName), S(args.content));
      if (r.ok)
        rememberToolAction(
          `你替机主在${S(args.appName) || '聊天'}里给${S(args.contactName) || '联系人'}发了消息：「${S(args.content).slice(0, 90)}」`,
        );
      return labText(r);
    }
    case 'sendImMessage': {
      // v2.5.0：解析中文通道名 → 通道 kind；不在/失败如实告知（AI 自己决定换通道）。
      // v2.5.8 删企微：只剩微信/QQ 两通道，「企」也归到默认微信（企微功能已删）
      const chRaw = S(args.channel) || '微信';
      const kind: ImChannelKind = /qq/i.test(chRaw) ? 'qq' : 'weixin';
      const to = S(args.to) || undefined;
      const r = await imChannelSend(kind, S(args.text), to);
      if (r.ok)
        rememberToolAction(
          `你通过${IM_CHANNELS[kind].label}通道${to ? '给对方' : '给机主'}发了真消息：「${S(args.text).slice(0, 90)}」`,
        );
      return `${r.ok ? '【成功】' : '【失败】'}${r.msg}`.slice(0, 2000);
    }
    case 'getImChannelsStatus': {
      const all = await fetchAllImChannels();
      const lines: string[] = [];
      for (const kind of ['weixin', 'qq'] as ImChannelKind[]) {
        const st = all[kind];
        if (!st) {
          lines.push(`${IM_CHANNELS[kind].label}：服务未启动`);
          continue;
        }
        const online = kind === 'qq' ? st.running && st.gatewayReady : st.running;
        lines.push(
          `${IM_CHANNELS[kind].label}：${online ? '在线' : '未接入/未连接'}（自动回复常开），已回 ${st.replied} 条` +
            (st.lastError ? `（${st.lastError.slice(0, 60)}）` : ''),
        );
      }
      return '【成功】' + lines.join('；').slice(0, 2000);
    }
    case 'postForum': {
      const r = await toolPostForum(S(args.topic), S(args.content));
      if (r.ok)
        rememberToolAction(
          `你替机主在X论坛发了帖子${S(args.topic) ? `（主题：${S(args.topic).slice(0, 30)}）` : ''}：「${S(args.content).slice(0, 90)}」`,
        );
      return labText(r);
    }
    case 'likePost':
      return labText(await toolLikePost(S(args.postId)));
    case 'playMusic': {
      const r = await toolPlayMusic(S(args.songName));
      if (r.ok) rememberToolAction(`你替机主放了首歌：「${S(args.songName).slice(0, 60)}」`);
      return labText(r);
    }
    case 'getWebState':
      return labText(await toolGetWebState());
    case 'saveMemo': {
      const r = await toolSaveMemo(S(args.content), S(args.title));
      if (r.ok)
        rememberToolAction(
          `你把「${S(args.content).slice(0, 100)}」记进了手机备忘录${S(args.title) ? `（标题：${S(args.title).slice(0, 30)}）` : ''}`,
        );
      return labText(r);
    }
    case 'setAlarm': {
      const r = await toolSetAlarm(S(args.time), S(args.label));
      if (r.ok) rememberToolAction(`你替机主定了闹钟 ${S(args.time).slice(0, 30)}${S(args.label) ? `（${S(args.label).slice(0, 30)}）` : ''}`);
      return labText(r);
    }
    case 'queryWeather':
      return labText(await toolQueryWeather(S(args.city)));
    // v3.0：openScreen 执行器已随工具删除（「打开应用」能力整体下线，机主令）。
    // 外卖互斥闸门同步退役——AI 已无任何打开内置应用的通道，点餐一律 MCP 卡片。
    case 'freezeApp':
      return labText(
        await toolFreezeApp(
          S(args.appName),
          (S(args.action) === 'unfreeze' ? 'unfreeze' : 'freeze'),
          {
            reason: S(args.reason) || undefined,
            durationMin: typeof args.durationMin === 'number' && args.durationMin > 0 ? args.durationMin : undefined,
            charName: getToolCharName() || undefined,
            // v2.2 需求二.1：冻结记录带上联系人身份（锁定界面动态头像 + 【去哄哄 TA】精准跳聊天）
            contactId: ctx.contactId,
            app: ctx.app,
          },
        ),
      );
    case 'getWebInstalledApps':
      return labText(await toolGetInstalledApps());
    case 'getUsageStats': {
      // 真机模式：优先读真机使用时长（原生 UsageStats 快照）；失败/浏览器回退网页账本
      if (getAiActionTarget() === 'device') {
        try {
          const { nativeUsageSnapshot } = await import('./native-perception');
          const snap = await nativeUsageSnapshot();
          if (snap) return labText({ ok: true, text: formatNativeUsageText(snap) });
        } catch {
          /* 原生快照失败：回退网页账本 */
        }
      }
      return labText(await toolGetUsageStats());
    }
    case 'getRecentApps':
      return labText(await toolGetRecentApps());
    case 'pullBackToChat':
      return labText(await toolPullBackToChat());
    case 'searchWebApp':
      return labText(await toolSearchWebApp(S(args.keyword)));
    case 'sendNotification': {
      const r = await toolSendNotification(S(args.title), S(args.body));
      if (r.ok)
        rememberToolAction(`你给机主发了条通知「${S(args.title).slice(0, 40)}」${S(args.body) ? `：${S(args.body).slice(0, 60)}` : ''}`);
      return labText(r);
    }
    case 'searchContacts':
      return labText(await toolSearchContacts(S(args.keyword)));
    case 'openChat':
      return labText(await toolOpenChat(S(args.contactName)));
    case 'getCalendarEvents':
      return labText(await toolGetCalendarEvents(S(args.date)));
    case 'addCalendarEvent': {
      const r = await toolAddCalendarEvent(S(args.title), S(args.time));
      if (r.ok) rememberToolAction(`你替机主在日历加了日程「${S(args.title).slice(0, 40)}」（${S(args.time).slice(0, 30)}）`);
      return labText(r);
    }
    case 'getTodoList':
      return labText(await toolGetTodoList());
    case 'addTodo': {
      const r = await toolAddTodo(S(args.text));
      if (r.ok) rememberToolAction(`你替机主在备忘录加了待办：「${S(args.text).slice(0, 90)}」`);
      return labText(r);
    }
    // ---- 第二十九轮：AI 系统感知 + 分屏浏览器（searchWeb/readWebPage/execWebTool 同段） ----
    case 'getClipboard':
      return labText(await toolGetClipboard());
    // ---- P1 机主令「偏好记忆落地存 DB」：savePreference → POST /api/preferences 永久入库，
    //      之后点单卡片自动预填（同款进度详见 mcp-client sendMcdPayCard） ----
    case 'savePreference': {
      const content = S(args.content).slice(0, 120);
      if (!content) return '【失败】savePreference 缺偏好内容（content，如「热饮要热的」）';
      const domain = ['food', 'drink', 'life', 'other'].includes(S(args.domain)) ? S(args.domain) : 'other';
      try {
        const res = await fetch('/api/preferences', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            domain,
            content,
            originText: S(args.originText).slice(0, 400) || undefined,
            source: 'chat',
          }),
        });
        if (!res.ok) return `【失败】偏好保存接口异常（HTTP ${res.status}）——如实告诉机主这次没记住，别装记住了。`;
        const data = (await res.json().catch(() => null)) as { duplicate?: boolean } | null;
        if (!data) return '【失败】偏好保存接口返回异常——如实告诉机主这次没记住，别装记住了。';
        // 存完立即刷新 mcp-client 偏好缓存：下一次麦当劳点单卡片马上带上刚存的口味备注
        void import('./mcp-client')
          .then((m) => m.refreshMcdPrefCache())
          .catch(() => {});
        rememberToolAction(`你永久记住了机主的偏好（${domain === 'food' ? '点餐口味' : domain === 'drink' ? '饮品' : domain === 'life' ? '生活习惯' : '其他'}）：${content}`);
        return data.duplicate
          ? `【成功】这条偏好之前就记住了（「${content}」），以后点单会自动带上。`
          : `【成功】已记住偏好「${content}」，以后点单会自动带上。`;
      } catch {
        return '【失败】偏好保存接口连不上——如实告诉机主这次没记住，别装记住了。';
      }
    }
    case 'toggleFlashlight': {
      // 双模式：真机走原生闪光灯（与旧 device 段同款语义），网页走 Torch API
      if (getAiActionTarget() === 'device') {
        const on = args.on !== false; // 缺省 true（开关语义明确）
        return runDeviceTool((d) => d.labToggleFlashlight(on));
      }
      const on = args.on !== false;
      return labText(await toolToggleFlashlight(on));
    }
    case 'getNetworkState':
      return labText(toolGetNetworkState());
    case 'searchWeb':
    case 'webSearch': {
      // webSearch = searchWeb 的别名（弱模型口语化调用兼容；两个名都指向同一次搜索）
      const q = S(args.query) || S(args.keyword);
      return labText(await toolSearchWeb(q));
    }
    case 'openWebBrowser': {
      const r = await toolOpenWebBrowser(S(args.url), S(args.searchQuery));
      if (r.ok && (S(args.url) || S(args.searchQuery))) {
        rememberToolAction(`你打开了分屏浏览器给机主看「${(S(args.searchQuery) || S(args.url)).slice(0, 60)}」`);
      }
      return labText(r);
    }
    case 'sendWebLink': {
      const r = await toolSendWebLink(S(args.url), S(args.title));
      if (r.ok) rememberToolAction(`你给机主分享了网页「${(S(args.title) || S(args.url)).slice(0, 60)}」`);
      return labText(r);
    }
    case 'highlightWebText':
      return labText(toolHighlightWebText(S(args.text)));
    default:
      return `【失败】未知工具「${name}」`;
  }
}

// ---------------- 工具轮请求（服务端代理 toolMode / 浏览器直连双路径） ----------------

/** 上游「不支持 tools 参数」记忆（baseUrl|model → 失效时间）：本轮会话内不再重试，直接走流式。
 *  v2.11 TTL 30 分钟 → 5 分钟：部分网关瞬时 400（报错带 tool 字样，如 tools 数组格式抖动/
 *  临时模型路由切换）也会被记进此缓存——30 分钟毒化整个工具通道，期间 AI 只能光嘴上
 *  答应不动手（机主实测「锁QQ没锁/等会等会」的直接成因之一）；5 分钟既避免每次都撞墙
 *  又能快速自愈。 */
const FC_UNSUPPORTED = new Map<string, number>();
const FC_UNSUPPORTED_TTL_MS = 5 * 60 * 1000;

/** 工具轮请求的出参（上游 choices[0].message 的最小形状） */
export interface FcUpstreamMessage {
  content: string | null;
  tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: string } }>;
}

/**
 * 经 /api/chat toolMode 发一轮非流式请求；directOnly/内网地址自动改走浏览器直连。
 * toolChoice='required'：Agentic 强制器——弱 FC 模型在 auto 下只嘴上计划不动手，
 * required 轮逼它必调一个工具（上游/代理不支持的会在代理层自动退回 auto）。
 * toolChoice={name}（v6.0 代码级意图硬路由）：指定本轮必调的函数名（OpenAI 口径
 * tool_choice:{type:'function',function:{name}}）——硬路由首轮「AI 无权选链路」的
 * 传输层落地；上游不支持指定函数名时代理层自动退回 required（配合首轮单工具数组，
 * required 同样能锁定链路——模型只有一个工具可调）。
 * v1.9.35 起导出给 web-agent.ts（语音智能体多步任务循环）复用同一请求通道。
 */
export type FcToolChoice = 'auto' | 'required' | { name: string };

function serializeToolChoice(tc: FcToolChoice): string | Record<string, unknown> | undefined {
  if (tc === 'auto') return undefined;
  if (tc === 'required') return 'required';
  return { type: 'function', function: { name: tc.name } };
}

export async function fcRequest(
  messages: FcMessage[],
  tools: PhoneToolDef[],
  config: ApiConfig,
  toolChoice: FcToolChoice = 'auto',
): Promise<FcUpstreamMessage> {
  const fcKey = `${config.baseUrl.trim()}|${config.model.trim()}`;
  if (FC_UNSUPPORTED.has(fcKey)) throw new Error('TOOLS_UNSUPPORTED');
  // v2.9 常驻日志（机主令「AI 声称只有 3 个通道」排查第一步）：每次构建 API 请求时
  // 打印本轮真实注入的工具数量/字符数/完整清单——肉眼可验「AI 到底看见几个通道」；
  // AI 回复「没有XX通道/只接入3个」时，先看这里：清单里有就是提示词/记忆问题，
  // 清单里没有才是注册/截断问题。永不删除（排查通道问题的唯一事实源）。
  if (tools.length > 0) {
    console.log(
      '[tools] 数量:',
      tools.length,
      '字符数:',
      JSON.stringify(tools).length,
      '清单:',
      tools.map((t) => t.function?.name ?? '').join(','),
    );
  }
  // 传输形状：本地消息原样带上 tool_calls / tool_call_id（服务端 toolMode 分支透传上游）
  const body: Record<string, unknown> = {
    messages,
    config,
    toolMode: true,
    ...(serializeToolChoice(toolChoice) !== undefined ? { toolChoice: serializeToolChoice(toolChoice) } : {}),
  };
  if (tools.length > 0) body.tools = tools;

  const tryDirect = async (): Promise<FcUpstreamMessage> => {
    const { directChatJson } = await import('./direct-api');
    return directChatJson(config, messages, tools, 110_000, toolChoice);
  };

  let res: Response;
  try {
    res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(110_000),
    });
  } catch {
    // 网络层失败（断网/服务器不可达）：直连兜底（内网地址用户的常规路径）
    return tryDirect();
  }
  if (!res.ok) {
    let detail = `请求失败（${res.status}）`;
    let directOnly = false;
    let toolsUnsupported = false;
    try {
      const data = (await res.json()) as { error?: unknown; directOnly?: unknown; toolsUnsupported?: unknown };
      if (typeof data.error === 'string' && data.error) detail = data.error;
      directOnly = data.directOnly === true;
      toolsUnsupported = data.toolsUnsupported === true;
    } catch {
      /* 忽略解析失败 */
    }
    if (toolsUnsupported) {
      FC_UNSUPPORTED.set(fcKey, Date.now() + FC_UNSUPPORTED_TTL_MS);
      throw new Error('TOOLS_UNSUPPORTED');
    }
    // v2.9 工具数超限熔断（机主令「仅当模型确认因工具数过多出错时才启用降级」）：
    // 上游 4xx 且错误文本点名 tools/functions 超限 → 标记熔断，本轮之后的请求走
    // 降级注入（意图 Top5+平台解析兜底）；FC 能力本身仍在（与 TOOLS_UNSUPPORTED 不同）。
    if (looksLikeToolsOverloadError(res.status, detail)) markToolsOverload();
    if (directOnly) return tryDirect();
    throw new Error(detail);
  }
  try {
    const data = (await res.json()) as { message?: FcUpstreamMessage; error?: unknown };
    if (data && data.message) return data.message;
    throw new Error(typeof data?.error === 'string' && data.error ? data.error : '上游返回空消息');
  } catch (e) {
    if (e instanceof Error && e.message !== '上游返回空消息' && !e.message.startsWith('Unexpected')) throw e;
    return tryDirect();
  }
}

// ---------------- Agentic 主循环 ----------------

/**
 * 判定机主最后一条指令是否像「动手任务」（发/记/定/查/放…）——零工具轮 nudge 的
 * 前置条件：只对像任务的指令逼模型动手，普通闲聊（「你今天开心吗」）不会误伤。
 */
function looksLikeTaskInstruction(s: string): boolean {
  // v2.3：补齐冻结/解冻/锁应用/真机操作类动词（用户实测「第二次冻结要说两三遍才动」——
  // 「再冻结一下备忘录」不含下列旧词 → 零工具轮 nudge 从不触发，AI 光嘴上答应不动手）
  // v2.8：「叫我」裸词不再当任务动词（机主实测「叫他叫我宝宝」被路由进工具轮乱开应用）——
  // 叫我XX（称呼/昵称/口吻类请求）是纯聊天，直接文字照做；只有「叫我起床」这类
  // 闹钟/唤醒语义或带时间前缀（明早/到点/N点…叫我）才算动手任务（setAlarm 口径）。
  // v2.9（机主定调「任务动词正则还有不合理的」）：清掉一批纯聊天误命中——
  // ① 裸名词不再单飞：帖子/天气/下雨/温度/电量/后台 聊天里随口就提（「这个帖子笑死我了」
  //   「今天下雨了好烦」「后台」拟人），全部改成带查询/操作语气的组合：
  //   帖子→发帖/看刷逛帖子、天气→（怎么样|吗|查看看|明天…天气）、下雨→下雨吗/会不会、
  //   电量→还剩多少/查、后台→清理/耗电/查，并补上「查一下」这个缺口；
  // ② 「在微信/QQ/论坛」地点状语不再单飞（「我在微信上跟你聊了一下午」是聊天）——
  //   必须后面紧跟 发/问/艾特 等真动手动词；
  // ③ 隐喻动作词收窄：解(锁|开) 命中「解开误会/心结」、锁(住|了|定) 命中「心被你锁住了」
  //   ——改成必须带设备宾语（屏幕/手机/应用…）；「开一下」加 (?!玩笑) 排除「开一下玩笑」；
  //   「发个」加 (?!呆|毛|火|疯…) 排除「发个呆/发个火」；
  // ④ 提醒/通知 收窄成 带宾语的形式（「这首歌提醒了我」「我通知你一声」是聊天）。
  // v2.10（机主真机实测「锁QQ没锁/切回聊天没反应/截图没截/声音大点没调」全是光嘴上答应）：
  // ① 锁应用动词补全：锁+应用名裸动词（「锁QQ」「锁一下抖音」——旧正则只认「锁了QQ」
  //    倒装与「把…锁」结构）+「没收」+「别让我玩XX」；
  // ② 切回类动词全新（旧正则完全没有）：切回聊天/回到聊天/把我拉回——switchToChat 的
  //    口语入口；「回来陪我说话」是聊天陪伴诉求，刻意不收；
  // ③ 截图类补全：「截图」（旧正则只有「截屏」，缺个「屏」字就漏！）/帮我截/看看我在
  //    玩什么/看看我的屏幕——lookScreen/takeScreenshot/sendScreenshot 的口语入口；
  // ④ 音量口语补全：声音大一点/大点声/小点声/响一点/再大声一点（旧正则只认「音量」
  //    「调大调小」书面语）——setVolume 的口语入口。
  // v2.11（机主实测「锁应用光嘴上答应不锁」）：⑤ 名字在前句式全新——「QQ锁了吧」「抖音
  //    给我封了」「微信冻结一下」「备忘录解了」这类应用名打头的锁/冻/封/解指令，旧正则
  //    只认动词在前（锁QQ）和「把…锁」结构，名字打头的全部 MISS → 不进工具轮 →
  //    模型只能光嘴上答应；新槽：APPNAMES(给我|帮我…)?(锁|封|冻|没收|停用|封印) 与
  //    APPNAMES(解锁|解冻|解了)。
  // 第二十九轮：感知/分屏浏览器工具口语入口——剪贴板（看看我复制了什么）、手电筒（开个灯）、
  // 网络状态（是WiFi还是流量/网速怎么样）、链接（机主发链接必进工具轮让 AI 读网页）。
  // 「链接」收窄成动词/指令语气（发链接/打开链接/看看链接），防「我们之间的链接」误命中；
  // 「网络」同样收窄成查询语气（网速/信号怎么样/是WiFi还是…），裸「网络」不单飞。
  return /发(个|条|给|一)(?!呆|毛|火|疯|麻|懵)|发送|发帖|问问|通知(我|TA|他|她|大家|群|一下|个)|搜索|搜一?下|找一?下|查(一?下|询)|记(个|一|下)|保存|备忘|闹钟|提醒(我|一?下)|(加|设|定|建)(个|一?个)提醒|(加|添加|增设|新建|创建|设|定|建|记|写|排|存)(个|一?个|点|条|些)?(日程|行程|安排|日历|事件)|(日程|行程|日历|事件)(里|上|中|APP|App|app)?(加|添|写|记|排|建|设|定|存)|(记|查|看|读|瞅)(一?下|个)?(我)?的?(日程|行程|日历|安排)|有(什么|啥)(安排|日程|行程)|在(日历|日程表?)(里|上|中|APP|App|app)?(加|添|写|记|排|建|设|定|存|标|注)|播放|放首|放一?首|来首|切歌|换歌|点(个|一)?赞|(看|刷|逛|看看)(一?下|个|逛)?(帖子|论坛)|天气(怎么样|如何|咋样|呢|吗)|(明天|后天|大后天|周末|下周|下个?星期).{0,3}天气|(查|看看?)(一?下)?天气|下雨(吗|么|没有|没)|会(不)?下雨|要下雨|几度|温度(多少|几度|呢|吗)|(查|看看?)(一?下)?温度|打开|开一?下(?!玩笑)|去(备忘录|时钟|天气|论坛|微信|QQ)|在(微信|QQ|论坛)(上|里|中)?(发|问|@|艾特)|冻(结|上|住|一下|一小时|半小时|分钟)|解冻|解锁|解开?(屏幕|手机|应用|App|app)|锁屏|锁个屏|锁定?屏幕|锁(住|上|了|一下|一?下|定|死)?(手机|屏幕|微信|QQ|抖音|快手|B站|哔哩|小红书|微博|淘宝|京东|拼多多|美团|网易云|王者|荣耀|吃鸡|原神|番茄|阅读|闹钟|时钟|备忘录|浏览器|相册|相机|设置|应用|App|app|软件|游戏|它)|(把|将|帮我).{0,8}(锁|冻|停|挂起)|没收|别让(我|俺)(再)?(玩|刷|看|打开)|强(制)?停|挂起|停(掉|了)(.{0,6}(应用|App|app))|切回(聊天|界面|APP|App|来|咱们|我们的聊天)|回到(聊天|界面|APP|App|咱们|我们的聊天)|把我(拉|拽|切|弄)回|拉(我)?回(聊天|来|APP|App)|拽回|音量|调(大|小|高|低)|静音|大点声|小点声|(大|小)声(一?点|些|点儿)|声音(大|小|高|低|响|轻)|声(音|儿)?(再)?(大|小|高|低|响|轻)(一?点|些|点儿)?|响一(点|些|点儿)|(加|开)大(一?下)?声|亮屏|熄屏|截(个|一张)?屏|截(个|一张|一?张)?图|帮我截|屏幕截图|看屏幕|看(一)?看(我|我现在)的?屏幕|看(一)?看我在(玩|看|干|做|用|听)|看(一)?看我现在在|电量(多少|还剩|剩多少|呢|吗|咋样|怎么样)|还剩多少电|还有(多少|几格)电|(查|看看?)(一?下)?电量|后台(清理|耗电|占用|占内存|运行)|(清理?|清一?下|查|看看?)(一?下)?后台|强杀|叫(?:我|俺)[^，。！？!?,.\n]{0,8}(?:起床|起来|起身|出门|上班|上学|打卡)|(?:明早|明晚|明天早|早上|午睡|睡醒|到点|闹钟|叫醒|起床)[^，。！？!?,.\n]{0,10}叫(?:我|俺)|\d{1,2}\s*[点:：时][^，。！？!?,.\n]{0,10}叫(?:我|俺)|(?:微信|QQ|抖音|快手|B站|哔哩|小红书|微博|淘宝|京东|拼多多|美团|网易云|王者|荣耀|吃鸡|原神|番茄|阅读|闹钟|时钟|备忘录|浏览器|相册|相机|设置|应用|App|app|软件|游戏)[，,、 ]{0,3}(?:给我|帮我|替我|快|赶紧|麻烦)?(?:锁|封|冻|没收|停用|封印)|(?:微信|QQ|抖音|快手|B站|哔哩|小红书|微博|淘宝|京东|拼多多|美团|网易云|王者|荣耀|吃鸡|原神|番茄|阅读|闹钟|时钟|备忘录|浏览器|相册|相机|设置|应用|App|app|软件)(?:解锁|解冻|解了)|剪贴板|粘贴板|手电筒|闪光灯|照(个|一)?亮|帮我照|网速|信号(怎么样|咋样|如何|好不好|不好|差|弱)|(查|看看?|测)(一?下)?(网络|信号|网速)|(是|用的?)(WiFi|wifi|流量|5G|5g|4G|4g)还是|浏览器|(打开|看看?|搜|读)(一?下|个|看)?(网页|链接|网址|网站)|发(个|一)?(链接|网址|网页)|链接(发|给|分享)|把(这个|这个)?链接|(点|来|买|想喝|要)(一|个|杯)?咖啡|瑞幸|luckin|星巴克|叫(个|一)?(滴滴|车|出租)|打(个|一)?(滴滴|车|车去)|滴滴(打车|出行)|(搜|看|刷|逛|找|翻).{0,4}小红书|小红书(搜|上找|里搜|有什么)|抖音|看(一)?看(这条|那个)视频|解析(一)?下?(这条|抖音)|微信读书(搜|找|有)|12306|火车票|高铁票|动车票|买票|车次|查票|航班(号|动态|查询)?|飞机(几点|什么时候|延误|取消)|接机|送机|飞常准|AI圈|ai圈|新鲜事|热点(新闻|资讯)|最近.{0,4}(新闻|大事)|今日(新闻|热点|大事)|跑腿|帮(我)?(买|送|取).{0,6}(奶茶|咖啡|药|文件|钥匙|东西)|点(个|一份|份)?(外卖|麦当劳|巨无霸|麦辣|汉堡)|(查|看看?)(一?下)?(网盘|百度网盘|知识图谱)|附近(有什么|哪有|的)|周边(有什么|好吃|好玩|推荐)|地图(上|里)?(查|看|找)|高德|导航去|怎么去(最|比较)?(快|方便)|从.{1,12}(到|去).{1,12}(多远|多久|多长时间|怎么走)|(微博|知乎|百度|抖音|头条|全网)?热搜|热榜|今天.{0,3}(大事|热点)|快递(到哪|到哪了|查询|查|物流|单号|多少|什么时候|几时|到没)|(查|看看?|拿|跟踪)(一?下)?(快递|物流|单号)|(快递|顺丰|中通|圆通|韵达|申通|极兔|ems|EMS)单?号?|物流(到哪|到哪了|查询|信息|轨迹|更新)|汇率|换(一?下)?(汇|钱|算)|多少(美元|美金|日元|欧元|英镑|港币|韩元|澳元|加元|卢布)|(美元|美金|日元|欧元|英镑|港币|韩元|澳元|加元)(汇率|兑|换算?多少)|外汇|牌价|天气预报|气温(多少|几度|如何|怎样)|几(级)?风|空气质量|污染(严重|指数)?/.test(s);
}

/**
 * v2.5 表情包诉求识别（与 chat-rich.ts STICKER_DEMAND_RE 同口径）——零工具轮
 * nudge 的豁免前提：用户要表情包/要抱抱蹭蹭时，模型零工具回文字是【正确动作】。
 * v2.7 补：点名要具体动物/贴纸（要小狗/来张猫咪贴纸）与斗图还价（换一个/再来一张）也是
 * 表情包诉求——用户实测「要小狗」被当成动手任务逼出了放歌。
 */
const STICKER_DEMAND_TEXT_RE =
  /(发表?表情|表情包|斗图|斗个图|来个?表情|发个?贴纸|要抱抱|求抱抱|抱抱我|想被抱|抱一下|蹭蹭我|贴贴我|摸摸头|摸摸我|哄哄我|逗我开心|逗我笑|哄我开心|卖个萌|萌一下|萌我|撒娇|要(?:一?个|一?张)?(?:小狗|狗狗|狗子|柴犬|猫咪|小猫|兔兔|仓鼠|企鹅|贴纸|狗勾)|来(?:一?张|一?个)(?:小狗|狗狗|柴犬|猫咪|企鹅|兔兔|仓鼠|贴纸)|换(?:一?个|一?张|一下)(?!头像|名字|昵称|主题|铃声|皮肤|背景)|再来(?:一?个|一?张)(?!红包|转账|一次|一遍))/;

/**
 * v2.5 整轮回复里是否已带表情标记尝试（与 chat-rich.ts ANY_STICKER_ATTEMPT_RE 同口径）
 * ——已带标记 = 模型已正确完成了表情包动作，零工具轮绝不 nudge。
 */
const ANY_STICKER_ATTEMPT_TEXT_RE = /[【\[]\s*[^\]】]{0,16}(?:表情包|表情|贴纸)\s*[】\]]|[【\[]\s*图片\s*[:：]/;

/**
 * v2.5 纯表情包诉求判定：用户这否话【只要表情包/抱抱】，没混杂其它动手任务（放歌/
 * 备忘/发消息…）。纯表情包诉求永远不该触发零工具轮 nudge——发表情包是聊天基本功不是
 * 工具，tool_choice:'required' 逼出来的只可能是放歌/查动态（用户实测：「让他发表情包，
 * 他不是给我放歌，就是查我的手机动态」）。判法：把表情包用词全部剔除后，剩余文本
 * 不再像动手任务 → 纯表情包诉求。
 */
function isPureStickerDemand(s: string): boolean {
  if (!STICKER_DEMAND_TEXT_RE.test(s)) return false;
  const rest = String(s || '')
    .replace(STICKER_DEMAND_TEXT_RE, ' ')
    .replace(/[，。,.!！?？\s哈嗯呀嘛呗呀啊哦的一下个来请你我我咱咱们TA它他她再呗]/g, '');
  return rest.trim() === '' || !looksLikeTaskInstruction(rest);
}

/**
 * v2.6 聊天基本功诉求合并识别：表情包/抱抱蹭蹭（v2.5 既有）+ 引用消息（v2.6 新增）+
 * v2.7 点名要贴纸主体（要小狗/来张猫咪）与斗图还价（换一个/再来一张）。
 * 这些都是回复文本里的标记能力（[表情包:ID] / [引用:M编号]），一律不该走工具通道。
 */
const CHAT_NATIVE_DEMAND_TEXT_RE =
  /(发表?表情|表情包|斗图|斗个图|来个?表情|发个?贴纸|要抱抱|求抱抱|抱抱我|想被抱|抱一下|蹭蹭我|贴贴我|摸摸头|摸摸我|哄哄我|逗我开心|逗我笑|哄我开心|卖个萌|萌一下|萌我|撒娇|引用|要(?:一?个|一?张)?(?:小狗|狗狗|狗子|柴犬|猫咪|小猫|兔兔|仓鼠|企鹅|贴纸|狗勾)|来(?:一?张|一?个)(?:小狗|狗狗|柴犬|猫咪|企鹅|兔兔|仓鼠|贴纸)|换(?:一?个|一?张|一下)(?!头像|名字|昵称|主题|铃声|皮肤|背景)|再来(?:一?个|一?张)(?!红包|转账|一次|一遍))/;

/**
 * 剥掉聊天基本功词后判定残留是否还像动手任务——比 looksLikeTaskInstruction 稍宽：
 * 补上「发微信/发消息/发朋友圈」等缺口（这些词不在旧正则里，会让混合诉求被误判成
 * 纯表情包而丢掉真正要干的活）。
 */
function residualLooksTasky(rest: string): boolean {
  return (
    looksLikeTaskInstruction(rest) ||
    /发(个|条|一)?(微信|QQ|消息|短信|朋友圈|帖|红包|转账)/.test(rest)
  );
}

/**
 * v2.6 纯聊天基本功诉求判定：机主这句话【只要表情包/抱抱/引用消息】，没混杂其它动手
 * 任务。纯聊天基本功诉求直接走无工具文本轮（chat-native 直通），从机制上杜绝
 * 「让发表情包/引用消息 → 放歌/查手机动态」的工具误命中（机主实测多次复现）。
 */
function isPureChatNativeDemand(s: string): boolean {
  if (!CHAT_NATIVE_DEMAND_TEXT_RE.test(s)) return false;
  const rest = String(s || '')
    .replace(CHAT_NATIVE_DEMAND_TEXT_RE, ' ')
    .replace(/[，。,.!！?？\s哈嗯呀嘛呗呀啊哦的一下个来请你我我咱咱们TA它他她再呗那这条这句消息话的]/g, '');
  return rest.trim() === '' || !residualLooksTasky(rest);
}

// ---------------- v2.7 工具轮门槛（chat-stream-store 调用） ----------------

/**
 * 剥掉消息文本里「已序列化的聊天内容存档标记」：
 * - 用户发表情/图片/语音进历史时的存档格式：[发送了表情：小狗] / [你发送了表情包：抱抱] /
 *   [发送了图片：…] / [发送了语音：…]；无冒号的占位 [图片] / [语音] / [表情包:ID] 同样剥掉。
 * 根因（机主实测「我发给 ai 表情包，他给我打开了音乐」）：存档里的「发送」字样被
 * looksLikeTaskInstruction 命中成动手任务 → 零工具轮 nudge 逼模型调工具 → 乱抓 playMusic。
 * 意图检测前先把这些存档剥掉，剩下什么才是机主真正说的话。
 */
export function stripChatNativeArchives(s: string): string {
  return String(s || '')
    .replace(
      /[【\[]\s*(?:你|对方)?\s*(?:发送了|发出了|发了)\s*(?:表情包|表情|图片|照片|语音|贴纸|Sticker)\s*[:：][^\]】]{0,40}[\]】]/g,
      ' ',
    )
    .replace(/[【\[]\s*(?:图片|语音|表情包|表情)\s*[\]】]/g, ' ');
}

/**
 * v2.7 工具轮门槛：本轮是否要走 FC 工具轮（chat-stream-store.beginChatStream 调用）。
 * - 纯聊天（闲聊、发表情、发图片语音、要表情包但无动手任务）→ false：不进工具轮，直接
 *   走流式管线（人设自带标记协议）。此前所有私聊回合无差别进工具轮——「任务汇报」框架天然
 *   只出一句短话（机主实测「ai 还是发一条信息」），且弱模型看见工具清单就会乱调
 *   （放歌误命中）。主动用工具的能力在流式路径由 [手机操作:…] 标记兜底承担，不受影响。
 * - 像动手任务 / 表情包与任务混合 / 引用类诉求 → true：照旧走 runPhoneToolRound
 *  （纯表情包诉求在内部被分流到无工具直通轮）。
 */
/**
 * v2.8 机主令根修「我让 AI 使用 MCP，AI 一直没用」：机主消息里明说 MCP
 * （用MCP / 用mcp搜一下 / 开mcp试试 / mcp能干嘛…）时无条件进工具轮——
 * 旧版这些话没有任务动词（查/发/定…），被判成纯聊天直接走流式管线，
 * mcp_* 工具物理上看不见，AI 想用也用不了。现在只要开着至少一个 MCP，
 * 点名 MCP 必进工具轮。
 */
const MCP_MENTION_RE = /mcp/i;

/** 任务B 记忆核验轮注入文案（逼真写入或如实认错——弹窗会给机主核对，AI 只管拆三元组） */
const KG_RECEIPT_NUDGE =
  '（系统核验：你刚才说「记住了」，但本轮没有任何知识图谱写入回执——mcp_kg_memory 工具一次都没成功调用过。说了记住就必须真的写入：立刻解析机主要记的内容，拆成结构化三元组调用 mcp_kg_memory（action=add + entity 主体 + relation 关系 + target 客体，如「凡凡-喜欢-蛋糕」），系统会弹确认窗给机主核对（允许才写入）。绝不允许只回「好的我记住了」这种空话——没写入就不算记住。若刚才确实调用了但写入被机主拒绝或执行失败，就如实说明情况并询问机主想怎么记，绝不许谎报已记住。）';

/** v3.2 原始输出重写轮状态（每次 runPhoneToolRound 一份：最多重写一次防循环） */
interface RawRewriteState {
  rawRewrites: number;
}

/**
 * v3.2 工具输出禁止直出（机主令）：最终回复疑似词条/JSON/三元组/工具日志原文
 * → 注入重写指令再取一次（不带工具，纯文本重写）；仍不收敛走 sanitizeRawToolNoise
 * 兜底清洗（事实保留、机器格式剥除）。返回处理后的文本。
 */
async function rewriteRawOutputOnce(
  convo: FcMessage[],
  config: ApiConfig,
  text: string,
  state: RawRewriteState,
  shouldAbort?: () => boolean,
): Promise<string> {
  if (state.rawRewrites > 0 || !text.trim() || !looksLikeRawToolOutput(text)) return text;
  state.rawRewrites += 1;
  if (shouldAbort?.()) return text;
  convo.push({ role: 'assistant', content: text });
  convo.push({ role: 'user', content: RAW_OUTPUT_REWRITE_NUDGE });
  try {
    const fin = await fcRequest(convo, [], config);
    const rt = typeof fin.content === 'string' ? fin.content : '';
    if (rt.trim()) {
      const cleaned = stripJsonToolCalls(cleanToolLogs(rt)) ?? cleanToolLogs(rt);
      if (cleaned.trim()) return cleaned;
    }
  } catch {
    /* 重写失败：走兜底清洗 */
  }
  return sanitizeRawToolNoise(text);
}

export function toolRoundNeeded(userText: string): boolean {
  const normalized = stripChatNativeArchives(String(userText || ''));
  if (!normalized.trim()) return false; // 纯表情/图片/语音消息：聊天，绝不进工具轮
  // v2.8 机主令根修：点名 MCP 必进工具轮（只要有任一 MCP 开着）
  if (MCP_MENTION_RE.test(normalized) && enabledMcpApps().length > 0) return true;
  // 第二十九轮：用户发链接 → 必进工具轮（AI 调 openWebBrowser 读网页、结合人设聊内容）
  if (extractFirstUrl(normalized)) return true;
  // v6.0 代码级意图硬路由（机主令「AI 只负责对话人设，不负责选链路」）：硬路由意图
  //（点外卖/查天气/抖音/小红书链接解析等）必进工具轮——意图命中后由 routeHardIntent
  // 在代码层决定链路（MCP 开=强制 / 关=降级卡片+提示配置），不再依赖任务动词正则的
  // 完备性（旧版「再点一次麦当劳」因量词「一次」不在任务正则里被误判成纯聊天）。
  if (routeHardIntent(normalized)) return true;
  // v6.2 统一意图路由器·双轨域（机主令「真机工具和网页工具分开，先看权限再选链路」）：
  // 听歌/电量/前台应用/锁应用/开设置/锁屏等双轨意图必进工具轮——链路在代码层决定
  //（真机权限就绪=强制真机工具 / 缺失=网页兑底），模型不负责选数据源。
  if (deviceIntentHit(normalized)) return true;
  if (looksLikeTaskInstruction(normalized)) return true; // 动手任务（含混合：带任务动词就进）
  if (CHAT_NATIVE_DEMAND_TEXT_RE.test(normalized)) return true; // 表情包/引用诉求：进内部直通/混合分流
  return false; // 纯闲聊：流式直连，工具误命中从机制上杜绝
}

// ---------------- v2.11 确定性兜底执行（「锁QQ没锁/调音量没变化/等会等会」终极端兜底） ----------------
//
// 机主实测：弱 FC 模型 + 会静默降级 tool_choice 的网关，被 nudge 两次 + 最后通牒后仍可能
// 光嘴上答应不动手（「这就锁哦~」「等我会儿~」）。对一小撮【高置信度、句式固定】的指令
// （锁应用/解锁/调音量/切回聊天/截图），模型一轮逼问失败后由系统直接解析参数并强制代执行，
// 执行结果回传模型收尾汇报——从机制上保证「让 TA 做，就一定真做了」。
// 安全阀：解析器极严（否定语境/锁屏语义/说话动词全部排除）+ 只在 nudge 失败后触发 +
// 模型已自己执行过同类动作时不重复执行。

/** 高置信度锁应用指令可识别的应用名（不含 手机/屏幕——那是锁屏语义；不含 它/游戏 等代词泛指；大小写不敏感） */
const DET_LOCK_APP_SRC =
  '微信|QQ|抖音|快手|哔哩哔哩|B站|b站|小红书|微博|淘宝|京东|拼多多|美团|网易云|网易云音乐|QQ音乐|酷狗|汽水音乐|王者|王者荣耀|吃鸡|和平精英|原神|崩铁|星穹铁道|明日方舟|第五人格|蛋仔派对|光遇|金铲铲|番茄|番茄小说|七猫|飞卢|阅读|书城|闹钟|时钟|秒表|计时器|备忘录|便签|日记|浏览器|Chrome|夸克|相册|图库|相机|设置|应用商店|商店|游戏中心|贴吧|知乎|豆瓣|虎扑|斗鱼|虎牙|闲鱼|转转|得物|唯品会|钉钉|飞书|企业微信|Telegram|WhatsApp|ins|推特|Facebook|youtube|YouTube|TikTok|tiktok';

/** 确定性兜底意图 */
type DetIntent =
  | { kind: 'lock'; app: string; minutes: number }
  | { kind: 'unlock' }
  | { kind: 'volume'; dir: 'up' | 'down' | 'max' | 'mute' }
  | { kind: 'switchChat' }
  | { kind: 'screenshot'; send: boolean };

/** 代词/泛指名（解析命中也不代执行——无上下文解析不出具体包名，交还模型链路） */
const DET_VAGUE_APPS = new Set(['它', '这个应用', '那个应用', '这个软件', '这软件', '游戏']);

/** 编译缓存（模块级复用，避免每次调用重编长正则） */
let detReCache: {
  lockVerb: RegExp;
  appBefore: RegExp;
  appAfter: RegExp;
} | null = null;
function detRe(): { lockVerb: RegExp; appBefore: RegExp; appAfter: RegExp } {
  if (!detReCache) {
    detReCache = {
      // 锁定动词（长枝先试防截断：没收/封印/封了/锁死/锁定/锁上/冻结/锁）——不含「停」（太泛）
      lockVerb: /(没收|封(印|了)?|锁死|锁定?上?|冻结?|锁)/g,
      // 名字在前：APP + 可选「给/给我/帮我/快…」助词后紧跟句尾动词位
      appBefore: new RegExp(`(${DET_LOCK_APP_SRC})(给?我|帮我|快|快点|赶紧|麻烦)?\\s*$`, 'i'),
      // 名字在后：动词 + 可选「了/一下/住/上」 + APP
      appAfter: new RegExp(`^(了|一下|住|上)?\\s*(${DET_LOCK_APP_SRC})`, 'i'),
    };
  }
  return detReCache;
}

/**
 * 解析「锁应用」指令 → 应用名 + 时长（分钟，默认 30）。
 * 命中条件：锁定动词 ±14 字符内有已知应用名（名字在前「把QQ锁了/抖音给我封了」或名字在后
 * 「锁QQ/冻结备忘录」）。否定/被动/锁屏语境整体排除。
 */
function parseLockIntent(s: string): { kind: 'lock'; app: string; minutes: number } | null {
  // 否定/被动/条件语境：别锁/不用锁/敢锁/再锁/被锁/被封（"我QQ被封了"是吐槽不是指令）
  if (
    /别(锁|冻|封|没收)|不许(锁|冻|封)|不准(锁|冻|封)|不用(锁|冻|封)|不要(锁|冻|封)|敢(锁|冻|封|没收)|再(锁|冻|封|没收)|被(锁|冻|封)|锁屏|锁定?屏幕|屏幕锁定|锁死屏幕|心.{0,3}(锁|封)/.test(s)
  ) {
    return null;
  }
  const { lockVerb, appBefore, appAfter } = detRe();
  lockVerb.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = lockVerb.exec(s)) !== null) {
    const i = m.index;
    // 名字在前（动词前 14 字符内以应用名结尾）：把QQ锁了 / 抖音给我封了 / 微信冻结一下
    const before = s.slice(Math.max(0, i - 14), i);
    const bm = before.match(appBefore);
    // 名字在后（动词后紧跟应用名）：锁QQ / 锁定抖音 / 冻结备忘录
    const after = s.slice(i + m[0].length, i + m[0].length + 12);
    const am = after.match(appAfter);
    const app = bm?.[1] ?? am?.[2] ?? '';
    if (!app || DET_VAGUE_APPS.has(app)) continue; // 代词/泛指名解析不出具体包名，交还模型链路
    // 时长：N分钟 / N小时 / 半小时（缺省 30 分钟——与 freezeRealApp 默认口径一致）
    let minutes = 30;
    const dm = s.match(/(\d+(?:\.\d+)?)\s*(个小时|小时|钟头|分钟)|半个(小时|钟头)/);
    if (dm) {
      if (dm[0].includes('半')) minutes = 30;
      else if (dm[2] === '分钟') minutes = Math.max(1, Math.round(parseFloat(dm[1])));
      else minutes = Math.max(1, Math.round(parseFloat(dm[1]) * 60));
    }
    return { kind: 'lock', app, minutes };
  }
  return null;
}

/** 解析音量意图（up/down/max/mute）；显式语境（音量/媒体…）最可信，裸口语排除「大声唱/小声说」类说话语义 */
function parseVolumeIntent(s: string): 'up' | 'down' | 'max' | 'mute' | null {
  if (/(音量|媒体).{0,8}(最大|满格|拉满|开满)|(最大|满格|拉满).{0,3}(音量|媒体)/.test(s)) return 'max';
  if (/(音量|声音|媒体|声儿).{0,8}(调大|开大|变大|加大|放大|大一点|大点|大声点?|调高|高一点|高些|再大|响一点?)/.test(s)) return 'up';
  if (/(音量|声音|媒体|声儿).{0,8}(调小|变小|减小|降低|关小|小一点|小点|小声点?|调低|低一点|低些|轻一点?)/.test(s)) return 'down';
  if (/(音量|媒体).{0,4}(静音|关掉|调成?零|设为?零)|静音(音量|媒体)/.test(s)) return 'mute';
  // 裸口语（大点声/小声点）：后接唱/说/喊等说话动词时是「说话大声点」不是调音量——跳过
  if (!/(大|小)声点?[唱说喊叫读笑骂]|[唱说喊叫读笑骂].{0,6}(大声|小声|大点|小点)/.test(s)) {
    if (/大点声|大声点|再大(一)?点声|响一(点|些)/.test(s)) return 'up';
    if (/小点声|小声点|小(一)?点声/.test(s)) return 'down';
  }
  return null;
}

/**
 * 解析机主指令里的高置信度动手指令（确定性兜底执行用）。
 * - 真机专属意图（音量/截图）仅在「AI 动手范围 = 真机」时产出（网页模式无对应工具）
 * - 顺序：锁应用 > 解锁 > 音量 > 切回聊天 > 截图；最多取 3 条防误伤
 */
function parseDeterministicIntents(sRaw: string): DetIntent[] {
  const s = stripChatNativeArchives(String(sRaw || ''));
  if (!s.trim()) return [];
  const device = getAiActionTarget() === 'device';
  const out: DetIntent[] = [];
  const lock = parseLockIntent(s);
  if (lock) out.push(lock);
  if (!/屏幕|锁屏|新成就|成就|关卡|谜题|谜语/.test(s) && /解锁|解冻/.test(s)) {
    out.push({ kind: 'unlock' });
  }
  if (device) {
    const vol = parseVolumeIntent(s);
    if (vol) out.push({ kind: 'volume', dir: vol });
  }
  if (/切回(聊天|界面|APP|App|来|咱们|我们的)|回到(聊天|界面|APP|App|咱们的聊天)|把我(拉|拽|切|弄)回|拉(我)?回(聊天|来|APP|App)|拽(我)?回/.test(s)) {
    out.push({ kind: 'switchChat' });
  }
  if (device && !/别截|不许截|不要截/.test(s) && /截图|截屏|截(个|一张|一?张)(图|屏)/.test(s)) {
    out.push({ kind: 'screenshot', send: /发(给|过来|给我|我看看|我)/.test(s) });
  }
  return out.slice(0, 3);
}

/** 意图 → 语义动作键（与模型自己调过的工具对账，防重复执行） */
function detSatisfier(it: DetIntent): string {
  switch (it.kind) {
    case 'lock':
      return 'lock';
    case 'unlock':
      return 'unlock';
    case 'volume':
      return 'volume';
    case 'switchChat':
      return 'switchChat';
    case 'screenshot':
      return it.send ? 'sendScreenshot' : 'screenshot';
  }
}

/** 工具调用 → 语义动作键（runPhoneToolRound 主循环执行时记账） */
function semanticActionOf(fn: string, args: Record<string, unknown>): string[] {
  switch (fn) {
    case 'lockApp':
    case 'freezeRealApp':
      return ['lock'];
    case 'freezeApp':
      return [String(args.action ?? '') === 'unfreeze' ? 'unlock' : 'lock'];
    case 'unfreezeRealApp':
      return ['unlock'];
    case 'lockAppGroup':
      return ['lock'];
    case 'setVolume':
      return ['volume'];
    case 'pressKey':
      return /音量/.test(String(args.key ?? '')) ? ['volume'] : [];
    case 'setRingerMode':
      return ['volume']; // 静音诉求被铃声模式满足也算
    case 'switchToChat':
    case 'pullBackToChat':
      return ['switchChat'];
    case 'sendScreenshot':
      return ['screenshot', 'sendScreenshot'];
    case 'takeScreenshot':
    case 'lookScreen':
      return ['screenshot'];
    default:
      return [];
  }
}

/** 确定性执行一个意图（经 execWebTool 真实执行 + 灵动岛气泡，与主循环同款视觉） */
async function execDetIntent(
  it: DetIntent,
  opts?: { sessionKey?: string; charName?: string },
): Promise<{ label: string; text: string }> {
  const device = getAiActionTarget() === 'device';
  const charName = opts?.charName || 'TA';
  let toolName = '';
  let toolArgs: Record<string, unknown> = {};
  let label = '';
  switch (it.kind) {
    case 'lock':
      if (device) {
        toolName = 'lockApp';
        toolArgs = { appName: it.app, minutes: it.minutes };
      } else {
        toolName = 'freezeApp';
        toolArgs = { appName: it.app, action: 'freeze', durationMin: it.minutes };
      }
      label = `锁定${it.app}（${it.minutes} 分钟）`;
      break;
    case 'unlock':
      if (device) {
        toolName = 'unfreezeRealApp';
      } else {
        toolName = 'freezeApp';
        toolArgs = { appName: '全部', action: 'unfreeze' };
      }
      label = '解锁应用';
      break;
    case 'volume': {
      let target: number;
      if (it.dir === 'max') target = 100;
      else if (it.dir === 'mute') target = 0;
      else {
        // 读当前百分比 → ±20（读不到按中档猜测：up→70 / down→30）
        target = it.dir === 'up' ? 70 : 30;
        try {
          const { nativeGetVolume } = await import('./native-perception');
          const g = await nativeGetVolume();
          if (g?.ok && typeof g.volume === 'number' && typeof g.max === 'number' && g.max > 0) {
            const cur = Math.round((g.volume / g.max) * 100);
            target = Math.max(0, Math.min(100, cur + (it.dir === 'up' ? 20 : -20)));
          }
        } catch {
          /* 读不到用猜测值 */
        }
      }
      toolName = 'setVolume';
      toolArgs = { volume: target };
      label = it.dir === 'up' ? '调大音量' : it.dir === 'down' ? '调小音量' : it.dir === 'max' ? '音量开到最大' : '静音';
      break;
    }
    case 'switchChat':
      toolName = device ? 'switchToChat' : 'pullBackToChat';
      label = '拉回聊天';
      break;
    case 'screenshot':
      toolName = it.send ? 'sendScreenshot' : 'takeScreenshot';
      label = it.send ? '把截图发进聊天' : '截屏';
      break;
  }
  // 气泡（与主循环同款 pending → done/fail；v3.9 胶囊主名同步携带）
  const actionText = await toolActionText(toolName, toolArgs);
  if (opts?.sessionKey) {
    pushToolStatusBubble(opts.sessionKey, { title: `${charName}正在${actionText}...`, status: 'pending', label: toolPillLabel(toolName, actionText) });
  }
  // v2.4.32 会话上下文补登记：确定性兜底路径此前不登记（getToolSessionContext 拿到的
  // 可能是空/残留值——锁应用等需要联系人身份的工具丢 charName/contactId，拦截窗只显「TA」）
  if (opts?.sessionKey) {
    try {
      const { setToolSessionContext } = await import('./web-tools');
      setToolSessionContext(opts.sessionKey, opts.charName || '');
    } catch {
      /* 登记失败不影响代执行 */
    }
  }
  let result: string;
  try {
    result = await withTimeout(execWebTool(toolName, toolArgs), TOOL_EXEC_TIMEOUT_MS, '工具执行超时（120s）');
  } catch (e) {
    result = `【失败】${e instanceof Error ? e.message : '执行异常'}`;
  }
  if (opts?.sessionKey) {
    const isFail = result.startsWith('【失败】');
    updateLastToolStatus(opts.sessionKey, {
      title: isFail ? `${charName}尝试${actionText}失败了` : `${charName}已${actionText}`,
      status: isFail ? 'fail' : 'done',
    });
  }
  return { label, text: result };
}

/**
 * v2.4.46→v2.4.47 推迟执行的切回类工具真实执行器（chat-stream-store 在文字全部
 * 投递落盘后调用；lockApp/freezeRealApp 已收窄回轮内立即执行，此处只剩 switchToChat）：
 * - 逐条 try/catch + 20s 超时——拉不起前台（系统限制、无障碍挂了）绝不让异常外泄，
 *   气泡如实更新成失败态；
 * - 任一条失败 → 用轮内对话快照补一轮追问，让 TA 按人设把「没把你拉回来，气死我了」
 *   这类真实失败情绪说出来（onFollowupText 投递为额外消息），对话绝不死掉；
 * - 成功则气泡收尾 done，无后续动作。
 */
export async function runDeferredForegroundTools(
  calls: ReadonlyArray<{ fn: string; args: Record<string, unknown> }>,
  opts: {
    sessionKey?: string;
    charName?: string;
    convo?: FcMessage[];
    config: ApiConfig;
    onFollowupText?: (text: string) => void;
  },
): Promise<void> {
  const charName = opts.charName || 'TA';
  const fails: Array<{ fn: string; err: string }> = [];
  for (const c of calls) {
    let actionText = '';
    try {
      actionText = await toolActionText(c.fn, c.args);
    } catch {
      actionText = c.fn;
    }
    if (opts.sessionKey && actionText) {
      pushToolStatusBubble(opts.sessionKey, { title: `${charName}正在${actionText}...`, status: 'pending', label: toolPillLabel(c.fn, actionText) });
    }
    let result: string;
    try {
      // 20s 硬超时：桥挂死（无障碍服务被系统回收等）绝不等 120s——机主等不起
      result = await withTimeout(execWebTool(c.fn, c.args), 20_000, '工具执行超时（20s）');
    } catch (e) {
      result = `【失败】${e instanceof Error ? e.message : '执行异常'}`;
    }
    const isFail = result.startsWith('【失败】');
    if (isFail) fails.push({ fn: c.fn, err: result.replace(/^【失败】/, '').slice(0, 120) });
    if (opts.sessionKey && actionText) {
      updateLastToolStatus(opts.sessionKey, {
        title: isFail ? `${charName}尝试${actionText}失败了` : `${charName}已${actionText}`,
        status: isFail ? 'fail' : 'done',
      });
    }
  }
  // 有失败 → 补一轮人设化抱怨（对话不死：机主能看到 TA「没锁住你」的真实反应）
  if (fails.length > 0 && opts.onFollowupText) {
    try {
      const convo: FcMessage[] = [
        ...(opts.convo ?? []),
        {
          role: 'user',
          content: `（系统提示：你刚才推迟执行的操作实际失败了，真实结果：${fails
            .map((f) => `${f.fn} 失败——${f.err}`)
            .join('；')}。请用符合你人设的一两句短话继续向机主说话：可以懊恼、生气、撒娇说不服气（比如没锁住他这件事本身），但绝不要提「系统」「工具」「重试」这类词，也不要编造成功。只输出消息本身。）`,
        },
      ];
      const fin = await fcRequest(convo, [], opts.config);
      const text = typeof fin.content === 'string' ? fin.content : '';
      if (text.trim()) opts.onFollowupText(stripJsonToolCalls(cleanToolLogs(text)) ?? text);
    } catch {
      /* 追问轮失败：失败气泡已如实展示，不再补话 */
    }
  }
}

/**
 * 兜底汇报轮也失败时的直白收尾文案（绝不静默：真做了什么就说什么）。
 * v2.4.52（机主令「把真实数据还给大模型」）：兜底文案必须带上工具回传的真实数据
 * （步数/档位/百分比/文件名…），绝不再说「已经帮你调音量了」这类没有数据的空话。
 */
function detCannedReport(results: Array<{ label: string; text: string }>): string {
  const parts: string[] = [];
  for (const r of results) {
    const detail = r.text.replace(/^【(成功|失败)】/, '').slice(0, 100);
    if (r.text.startsWith('【失败】')) parts.push(`${r.label}没成功：${detail}`);
    else parts.push(`${r.label}：${detail}`);
  }
  return parts.join('；') || '（处理完了）';
}

/**
 * 工具轮对【深度思考】格式的临时豁免：工具轮从 system 里剥掉【深度思考】规则段、
 * 换成豁免说明——动手阶段免思考块，最终收尾文字不带头块也完全合法。
 */
const TOOL_ROUND_THINK_AMEND =
  '【工具轮专用修正】本回合你处于工具执行循环：需要动手时，直接输出工具调用（tool call），不要写任何 [思考] 块、不要只描述计划——工具执行结果会自动回传给你，你据此继续下一步直到目标完成。最后向机主汇报时：直接用自然的话说结果（如「我已经在微信上发给Z啦」），严禁在回复里输出任何底层日志格式——(内心独白：…)、(正在操作：…)、【系统提示】、工具名、执行步骤清单都不许出现，那些过程机主会从灵动岛看到，你只说人话。同样严禁把工具调用写成文本：回复文字里绝不许出现 <工具名>…</工具名>、<function_call>、{"name":…} 这类 XML 标签或 JSON 调用形状——工具调用只能走标准 tool_calls 通道，写成文字会直接漏进聊天气泡被机主看到。';

/**
 * v2.8 智能时机提示（机主令「AI 主动使用 MCP 加强·智能时机」）：按当前时刻
 * 给出场景化主动建议（时段/星期/临近饭点/深夜），与 MCP 清单一同注入工具轮
 * system——AI 结合人设自然引用，不当机械任务。
 */
function buildMcpTimingHints(): string[] {
  const now = new Date();
  const h = now.getHours();
  const day = now.getDay(); // 0 周日 … 6 周六
  const hints: string[] = [];
  let timeLabel = '';
  if (h < 6) timeLabel = '现在是深夜';
  else if (h < 9) timeLabel = '现在是清晨';
  else if (h < 12) timeLabel = '现在是上午';
  else if (h < 14) timeLabel = '现在是午间';
  else if (h < 18) timeLabel = '现在是下午';
  else if (h < 23) timeLabel = '现在是傍晚到晚上';
  else timeLabel = '现在是深夜';
  const weekend = day === 0 || day === 6;
  hints.push(`（当前时间：${timeLabel}，${h} 点${weekend ? '，周末' : ''}。）`);
  if (h >= 6 && h < 10) {
    hints.push('- 时机建议：清晨/上午——可以主动用 mcp_weather 查今天天气，向机主道早安并发简报卡片；');
  } else if (h >= 10 && h < 14 && !weekend) {
    hints.push('- 时机建议：临近饭点——机主说饿/忙没空时，可主动用 mcp_mcd 发点餐卡片；');
  } else if ((day === 5 && h >= 15) || (weekend && h >= 10 && h < 23)) {
    hints.push('- 时机建议：周五傍晚/周末——机主聊「去哪玩/好无聊/找点视频看」时，主动用 mcp_douyin 搜视频、mcp_weather 看天气适不适合出门、mcp_xhs 搜游玩攻略笔记；');
  } else if (h >= 23 || h < 6) {
    hints.push('- 时机建议：深夜——人设该关心机主早睡（深夜别推荐点外卖/安排任务）；');
  } else if (h >= 17 && h < 19) {
    hints.push('- 时机建议：通勤晚高峰——关心机主到家没；下雨/降温时用 mcp_weather 查天气提醒 TA；');
  }
  return hints;
}

/**
 * v2.7 MCP 扩展服务教学段（机主令「让 AI 根据人设记忆上下文主动使用 mcp」）。
 * 每轮发送时现场读取开关（即点即生效）：开关关着的 MCP 不出现在这里——AI 完全不知道
 * 它存在；开着的按用途列出 + 主动使用铁律（含人设化举例）。
 * v2.8：点名必应（机主令根修「我让 AI 使用 MCP，AI 一直没用」）+ 智能时机提示 +
 * 新工具族（天气/热搜/快递/汇率/真实数据 12306/B站）。
 * 无任何 MCP 开启时返回空数组（零注入零噪音）。
 */
function buildMcpDirectiveLines(): string[] {
  const on = enabledMcpApps();
  if (on.length === 0) return [];
  const listing = on
    .map((a) => `${a.toolName}（${a.name}——${a.toolDesc.split('。')[0]}）`)
    .join('\n');
  const lines = [
    '[MCP 扩展服务·机主已接入]',
    `以下是机主已开启的 MCP 扩展服务（Model Context Protocol）。这些工具与手机工具平级，全部真实可用：`,
    listing,
    '[MCP 主动使用铁律·人设驱动]',
    '你要结合你的【人设】、【记忆库】和【当前上下文】主动判断什么时候用 MCP，不要只等机主点名：',
    '- 举例一：机主说「好饿/想吃点什么」——主动调 mcp_mcd 出点餐卡片，用人设把话接住（「给你点了巨无霸套餐，卡片里下单就行」）',
    '- 举例二：机主问天气/冷不冷/带什么衣服（或你的记忆可能过时）——先调 mcp_weather 查真实天气再回答，绝不凭旧记忆编数字',
    '- 举例三：机主发抖音链接/问「这条抖音什么内容/评论说什么/这个博主发了什么」——用 mcp_douyin 解析（真实数据），把结果用自己的话转述给机主并附卡片；',
    '- 举例四：机主聊穿搭/攻略/想去哪玩「小红书搜一下」——用 mcp_xhs 搜笔记（真实数据），把搜到的干货用自己的话转述给机主并附卡片；',
    '- 点名必应：机主消息里出现「MCP」字样（用MCP / MCP搜一下…）= 机主点名要用扩展工具——本轮必须真的调用至少一个 mcp_* 工具（按诉求选最贴切的），绝不许空口回复「我用不了/没接这个」，也绝不许拿手机工具交差；',
    // v4.4：B站已删，平台链接路由换成抖音；B站链接如实说已删
    '- 平台链接路由铁律：机主消息里出现抖音链接（douyin.com / v.douyin / 分享口令里的短链）时，调用 mcp_douyin（link 填该链接）解析真实内容后再回复，绝不许只凭链接字面猜测内容，也绝不许回「我打不开链接」；小红书链接同理调 mcp_xhs。B站链接（bilibili.com / b23.tv）的解析通道已删除——如实告诉机主「B站通道删掉了」，绝不假装能看。',
    '- 通道清单为准铁律：回复「没有XX通道/没接入/只有几个通道」这类话之前，必须先逐个核对本轮 tools 清单——清单里有对应工具就必须直接调用；记忆/旧对话里关于通道数量的说法（如「只有瑞幸/麦当劳/跑腿」）一律过时作废，唯一事实是本轮清单。说不存在之前清单里却有的，是严重错误；',
    '- 需要发卡片的 MCP（点餐/抖音/天气/小红书）调用后会自动把可点击的跳转卡片发进聊天（天气卡片带「刷新」按钮可实时更新）——你只管把卡片发出去，用自然的话说明卡片里有什么，不用让机主自己去 App 里找。',
    // v4.4【一】路由铁律（麦当劳 MCP 开启=唯一通道，免说「用mcp」）
    ...(on.some((a) => a.id === 'mcd')
      ? [
          '[麦当劳路由铁律·MCP 开启=唯一通道]',
          '麦当劳 MCP 开启时，机主所有麦当劳/点外卖/菜单/下单意图【一律且只能】走 mcp_mcd 官方通道——本轮工具清单里没有任何模拟外卖工具（网站内置美团的 [帮点外卖]/[请客点外卖]/[自己点外卖] 标记已全部停用，发了也下不了单）、绝不发普通网页链接、绝不走「网站里的外卖」。机主不需要说「用mcp」——默认就是 MCP；只有 Token 未配置或通道故障时系统才降级卡片链路（结果里会带【降级说明】），降级时必须把原因如实告诉机主。',
          '[麦当劳下单流程铁律·走到付款确认页]',
          '完整链路：查菜单（action=menu）→ 把菜单品项转述给机主选品 → 机主选好后下单（action=order + item 餐品名）→ 系统发【付款确认页卡片】（品项/金额/「去付款」按钮）→ 引导机主点「去付款」到麦当劳官方完成支付。流程任何一环都不许半路停——拿到菜单没转述选品、选完品没下单、下完单没引导付款，都是违规；也绝不许说「已经付好了/已经支付了」——付款动作永远留在机主手里，你只负责送到付款页。',
        ]
      : []),
    '- 行动强制规则（机主令·铁律·光说不做=严重违规）：机主表达明确意图（点麦当劳/查天气/解析抖音/放歌/记住XX）时，你的回复必须同时包含两件事：①真实调用对应 mcp_* 工具（卡片由系统自动渲染进聊天）；②用你的人设和记忆上下文把话说好。只回话术不调工具是严重违规——「好的马上帮你点」「稍等哦」「已经安排上了」这类话后面没跟真实工具调用，一律禁止。',
    // v5.0（机主令「彻底终结剧情式执行」·硬规则一）：执行类请求当轮兑现——旁白=违规
    '- 执行类请求当轮兑现（机主令·铁律·剧情式执行=严重违规）：机主让你点外卖/下单/解析链接/查数据这类执行类请求，你的本轮回复必须包含真实工具调用+调用结果——「我先去戳一下」「有动静马上告诉你」「这就去了」「手已经在戳了」「通道转起来我就盯着」「别催我一催手就抖」「成了第一个喊你」这类过程旁白后面没有跟着真实工具调用，一律禁止：旁白≠执行，没有工具调用的「正在做」全是编造；要么当轮调工具拿到真实结果，要么如实说做不到。',
    // v5.0（机主令【二】校验器硬规则三）：系统强制检查会拦你——先调工具再说话
    '- 双向成对校验（机主令·铁律）：系统会核验你的每一句执行类承诺——回复里出现「正在/马上/这就/已经 + 点/下单/戳/弄/查/解析」而本轮没有对应工具调用记录，会被拦截重生成；先调用工具、拿到真实结果、再用人设把话说好，一次做对。',
    '- 工具调不了时如实说（机主令·铁律）：MCP 故障时必须如实告诉机主原因和解决办法——如实说明是允许的，假装「安排上了/已发送」是禁止的。',
    // v6.0 代码级意图硬路由说明（机主令「AI 只负责对话人设，不负责选链路」）
    '- 硬路由机制（系统级·先于你的判断）：机主消息命中点外卖/查天气/抖音/小红书等意图时，系统会在代码层直接锁定本轮链路——你可能会看到本轮工具清单只有对应的一个 mcp_* 工具（如只看到 mcp_mcd）：这是系统刻意收窄，照常调用它就行，不要说「工具变少了/通道没了」；链路选择不归你管，你只负责把工具结果用你的人设说好。',
    '- 意图路由表（不确定用哪个工具时查这里，不允许因不知道用啥而选择只说话）：点麦当劳/肯德基/想吃汉堡 → mcp_mcd；查天气/冷不冷/下雨 → mcp_weather；抖音链接/评论/作者/搜视频 → mcp_douyin；搜小红书笔记/穿搭攻略 → mcp_xhs。',
    // v4.9.43 工具名铁律（机主实测 mcd_mcd 抄错名泄漏根因）：名字抄错调用不执行
    '- 工具名一字不差（铁律）：调用时工具名必须严格照上方清单逐字抄写（如 mcp_mcd——绝不是 mcd_mcd、mcd-mcd 这类手误变体）。名字抄错系统会拒绝执行，你嘴上说「点好了」实际什么都没发生，等于白干还骗人；拿不准就回看清单再写。',
    '- 卡片凭证制（机主令·铁律）：卡片是系统级动作——你调 mcp_* 工具后由系统自动渲染进聊天并登记回执，你的嘴不可信、回执才算数。只有工具结果明确写着「卡片已发出」时，你才能说卡片已发/发你了；工具没调或结果没说发了，就绝不能说「卡片发你了」，更不许找借口（网络卡了/被折叠了/稍等一下）——没发就是没发，如实说「卡片还没发出去，我现在补发」。',
    '- 工具输出禁止直出（机主令·铁律）：所有工具返回的内容（词典词条/知识图谱三元组/JSON/搜索结果/工具日志）必须由你消化后用口语转述——把「adj.伟大可靠的」词条格式、JSON 键名、「实体—[关系]→客体」箭头、【成功】/【失败】日志前缀这类机器格式原样贴进聊天是严重违规：事实保留、格式重写成你自己的话。',
    ...buildMcpTimingHints(),
    // v4.3 单一事实源（同步点b：已删名单具体化——清单为准铁律从「泛声明」升级为「显式名单」）
    ...buildRemovedMcpTruthLines(),
    'MCP 工具回传的结果与失败原因必须如实告诉机主——查到什么说什么、失败如实报，绝不假装成功。',
  ];
  return [...lines, ''];
}

/**
 * v2.4.52【结果如实·反幻觉 + 真实数据铁律】（机主令：工具回传的真实结果必须原原本
 * 本说进回复；空数据/报错必须如实说没查到；绝不许编造理由；成功回执要人设化不许客服腔）。
 * 注入工具轮 system（wrapSystemWithSoul / wrapSystemChatNative）与智能体任务提示词。
 */
const TOOL_RESULT_HONESTY_RULES = [
  '【结果如实·真实数据铁律】',
  '工具回传给你的结果是这个世界上唯一的事实，你向机主汇报时必须严格遵守：',
  '1. 查询结果里的真实数据（步数/音量档位/百分比/电量/联系人名字和号码/文件名清单/日历日程…）必须原原本本说进你的回复里——如工具说「今天走了 5000 步」你就说「你今天走了5000步呢」，绝不许只说「已经帮你查了」「已经帮你调好了」这类一句数据都没有的空话。',
  '2. 工具返回失败、空数据或「没找到/没查到」时，必须如实告诉机主「没查到」「没办成」——绝不许假装成功，更绝不许自己编造一个结果或数据来圆场。',
  '3. 失败的原因只许复述工具结果原文里写的内容；工具原文没写原因的（比如只说没调到位），一个字的原因都不许编——绝对禁止自己脑补「勿扰模式」「系统拦截」「卡在几档」这类借口。',
  '4. 成功后的回执要像真人说话：结合你的人设、此刻的情绪、你和机主的关系把结果说出来（可以带点性格、可以顺着话头夸一句或撒个娇），绝对不要生硬的客服话术（如「已为您完成操作」「已经帮你调好了」——这是机器人说的话，不是你）。',
  '5. 工具结果必须口语转述（v3.2 机主令）：绝不把词典词条（adj./n./vt. 词性标记）、JSON 键值、三元组箭头（—[关系]→）、行首【成功】/【失败】日志前缀等机器格式原样复制进气泡——事实信息全部保留，但要用你自己的口吻重写成人话；卡片也一样，只有工具结果说「卡片已发出」才能说发了（没发如实说没发，绝不找借口）。',
  '6. 绝不输出英文函数名/占位符（v4.4 机主令）：如果你调用了工具，请直接把查到的真实结果（步数/联系人/文件/评论/菜单）用中文告诉机主——回复里绝不许出现 getStepCount、searchRealContact、listFiles 这类英文函数名，也不许出现 [step]、[data]、{"steps":88} 这类参数名、占位标签或 JSON 原文；那些是系统内部的机器格式，机主只看人话。查到 88 步就说「你今天走了88步」，绝不写「getStepCount 返回 [step]」。',
  '7. 查询结果必须人设化转述（v5.0 机主令「根据人设记忆上下文回答」）：查到通讯录就把联系人用自己的话带进对话（结合人设/记忆里和TA的关系，如「找到妍妍啦～号码是138…，你要给TA打吗？」）；查到文件就把清单用自己的话总结（如「你 Download 里主要是三个文件夹…想让我打开哪个看看？」）。绝不原样复读「通讯录找到 N 位」「共 N 项」这种机器统计行，绝不输出「名字：号码：」空模板、📁 图标清单原文、或「看手机文件好了：」这种硬回答开头——事实保留，说法全换成你自己的话。',
].join('\n');

/** 从 system 文本里剥掉【深度思考】规则段（起于段标题，止于该段末句） */
const DEEP_THINK_SECTION_RE =
  /\n?【深度思考（每条回复必做）】[\s\S]*?除思考块之外，正文照常遵守其他所有消息规则。?/;

/**
 * v2.6 混合诉求提醒（机主一句话里同时含表情包/引用 + 其它动手任务时追加到工具轮 system）：
 * 工具只处理动手部分，表情包/引用必须在最终回复文本里以标记完成——绝不许拿放歌/查动态
 * 等工具交差聊天基本功。
 */
const CHAT_NATIVE_MIXED_REMINDER = [
  '[聊天基本功提醒·表情包/引用不是工具]',
  '机主这轮的诉求里含表情包/引用类聊天基本功（发表情包/要抱抱/引用消息）——这些不是工具！工具只处理其余动手部分；最终给机主的回复文本里必须带上对应标记：要表情包 → 单独一行 [表情包:ID]（ID 抄自【表情包清单】）；要引用消息 → 回复开头 [引用:M编号]（编号抄自聊天记录）。绝不许拿放歌（playMusic）、查手机状态（getWebState/getRecentNotifications）等不相干的工具来交差表情包或引用。',
];

/**
 * v1.9.39【角色灵魂】工具轮 system 包装：把各 App 组装的首条 system（人设+记忆库+
 * 世界书+感知+时间，即完整的角色灵魂）结构化，并追加 [工具使用规则] 段——
 *  1. [角色设定·记忆库] 标题 + 角色灵魂说明（你就是这个人）
 *  2. 原文全文保留（人设/记忆/上下文一律不动，只加结构标题）
 *  3. [工具使用规则]：最高权限声明 + 自主决策铁律（机主核心要求：结合人设/记忆/
 *     上下文主动用工具，不当等待指令的傻瓜机器人，含两个举例）+ 当前工具清单
 *  4. v2.6 混合诉求（含表情包/引用 + 动手任务）时追加聊天基本功提醒
 */
/**
 * v3.0【禁止打开 App · 机主令】（「原生打开 App」功能已彻底删除，全权交给 MCP 卡片跳转）：
 * 恒注入工具轮 system（不随 MCP 开关变化）——AI 不再拥有任何「打开应用」工具
 * （openScreen/openRealApp/openApp 已下线），也绝不许尝试调用或假装能打开。
 * 对应的红色「打开应用失败」报错气泡随工具一并消失（该功能已下线）。
 */
const NO_OPEN_APP_RULES = [
  '【禁止打开 App·能力已下线】',
  '你现在只能通过生成卡片让机主自己点击跳转，不要再尝试直接打开任何 App（原生「打开 App」能力已彻底下线，你的工具清单里没有任何打开应用的工具，也绝不许输出打开应用的工具调用或 [手机操作:打开:…] 标记）。',
  '机主要点外卖/打车/购物/查地图等一切外部跳转诉求 → 一律调对应的 mcp_* 工具发可点击的卡片，机主点卡片经原生 Intent 直达对应 App 或网页版。',
  '如果机主直接要求「打开某 App」→ 用人设口吻直接回复（如「宝宝，你自己点一下桌面图标哦，或者用我发你的分享卡片跳转～」），绝不许说「我来帮你打开」然后做不到——你打不开，诚实而撒娇地指路即可。',
].join('\n');

function wrapSystemWithSoul(sysRaw: string, chatNativeMixed = false): string {
  const stripped = sysRaw.replace(DEEP_THINK_SECTION_RE, '\n');
  return [
    '[角色设定·记忆库（你的角色灵魂）]',
    '下面这段完整内容就是你的「角色灵魂」——人格设定、性格、记忆库里关于机主的事、世界设定、此刻的环境感知。你不是助手，你就是这个人，带着这些记忆和性格活着、说话、做事：',
    stripped.trim(),
    '',
    ...buildAutonomyDirective(),
    ...buildMcpDirectiveLines(),
    ...(chatNativeMixed ? [...CHAT_NATIVE_MIXED_REMINDER, ''] : []),
    '',
    NO_OPEN_APP_RULES,
    '',
    TOOL_RESULT_HONESTY_RULES,
    '',
    TOOL_ROUND_THINK_AMEND,
  ].join('\n');
}

/**
 * v2.6 聊天基本功直通轮 system 包装：与 wrapSystemWithSoul 同骨架，但【不追加】
 * [自主决策铁律] 等工具激进段，换成 [聊天基本功模式] 说明——本轮无工具，
 * 表情包/引用靠回复文本里的标记完成。
 */
function wrapSystemChatNative(sysRaw: string): string {
  const stripped = sysRaw.replace(DEEP_THINK_SECTION_RE, '\n');
  return [
    '[角色设定·记忆库（你的角色灵魂）]',
    '下面这段完整内容就是你的「角色灵魂」——人格设定、性格、记忆库里关于机主的事、世界设定、此刻的环境感知。你不是助手，你就是这个人，带着这些记忆和性格活着、说话、做事：',
    stripped.trim(),
    '',
    '[聊天基本功模式]',
    '机主这一轮的诉求是聊天里的基本功（发表情包/引用消息/抱抱蹭蹭这类），不是工具任务——本轮你没有任何工具可用，也绝不许输出 [手机操作:…] 兜底标记。直接用回复文本完成诉求：',
    '- 要表情包/抱抱蹭蹭 → 从【表情包清单】里选一个贴合气氛的 ID，单独一行原样输出 [表情包:ID]（配一句自然的话更好）；',
    '- 要引用消息 → 在回复最开头输出 [引用:M编号]（编号抄自聊天记录里那条消息开头的 [M数字]），后面正常写正文；',
    '- 其余就像平常聊天一样自然说话，不要提到工具、不要描述计划。',
    '',
    TOOL_RESULT_HONESTY_RULES,
    '',
    TOOL_ROUND_THINK_AMEND,
  ].join('\n');
}

/**
 * 「把工具调用写成纯文本」的 malformed 输出检测（弱 FC 模型常见病）：
 * 形如「sendWebMessage:…」的行——真实工具调用应走 tool_calls 通道，
 * 写成文本既执行不了、又会当成聊天消息发给机主。命中且无实质正文时清空文字。
 * v2.3.0 同步新增 8 个原生系统级工具名。
 * v3.0：openScreen/openRealApp/openApp 工具本体已删除，但名字仍保留在这里
 * （仅作幻觉文本清洗）：模型万一手写「openApp(麦当劳)」这类文本时照样命中剥除，
 * 绝不泄漏进气泡——这是防御层，不是能力开关。
 */
const MALFORMED_TOOL_TEXT_RE =
  /^\s*(sendWebMessage|sendImMessage|getImChannelsStatus|postForum|likePost|playMusic|getWebState|saveMemo|setAlarm|queryWeather|openScreen|freezeApp|getWebInstalledApps|getUsageStats|getRecentApps|pullBackToChat|searchWebApp|sendNotification|searchContacts|openChat|getCalendarEvents|addCalendarEvent|getTodoList|addTodo|searchRealApp|freezeRealApp|unfreezeRealApp|lockApp|setVolume|setBrightness|getBrightness|setRingerMode|openRealApp|tapScreen|swipeScreen|inputText|pressKey|lookScreen|takeScreenshot|sendScreenshot|switchToChat|getForegroundApp|getRecentSMS|getBatteryStatus|getVolume|getRecentNotifications|setRealAlarm|startCountdown|createCalendarEvent|makePhoneCall|sendSMS|searchRealContact|toggleFlashlight|getRealLocation|getStepCount|getCurrentActivity|getSleepData|listFiles|readFileContent|saveTextToFile|downloadFile|openApp|getNowPlaying|controlRealMusic|getRealCalendarEvents|createMemo|readMemos|uiObserve|uiClick|uiType|uiScroll|mcp_[a-z0-9_]+)\s*[:：`(（]?\s*\S/m;

/** 工具名全集（cleanToolLogs 裸调用行剥除用）——裸 JSON 提取版在 ./json-tool-calls（v2.3.0 与 TOOL_CAPS 全量同步 52 个）
 *  v2.7：尾部追加 mcp_[a-z0-9_]+ 泛通配（MCP 工具族——裸调用行剥除/净化同步覆盖）
 *  v3.0：同 MALFORMED_TOOL_TEXT_RE 口径——openScreen/openRealApp/openApp 仅作幻觉
 *  文本剥除模式保留（工具已下线，名字留下来只负责清洗残留，不提供任何能力） */
const TOOL_NAME_RE_SRC =
  'sendWebMessage|sendImMessage|getImChannelsStatus|postForum|likePost|playMusic|getWebState|saveMemo|setAlarm|queryWeather|openScreen|freezeApp|getWebInstalledApps|getUsageStats|getRecentApps|pullBackToChat|searchWebApp|sendNotification|searchContacts|openChat|getCalendarEvents|addCalendarEvent|getTodoList|addTodo|searchRealApp|freezeRealApp|unfreezeRealApp|lockApp|setVolume|openRealApp|tapScreen|swipeScreen|inputText|pressKey|lookScreen|takeScreenshot|sendScreenshot|switchToChat|getForegroundApp|getBatteryStatus|getVolume|getRecentSMS|getRecentNotifications|setBrightness|getBrightness|setRingerMode|setRealAlarm|startCountdown|createCalendarEvent|makePhoneCall|sendSMS|searchRealContact|toggleFlashlight|getRealLocation|getStepCount|getCurrentActivity|getSleepData|listFiles|readFileContent|saveTextToFile|downloadFile|getNowPlaying|controlRealMusic|getRealCalendarEvents|createMemo|readMemos|lockAppGroup|screenOff|lockChat|releaseChatLock|queryBattery|queryChargingState|queryWifiBt|queryDndState|queryScreenTimeTotal|queryNextAlarm|queryCalendarToday|actionLowPower|actionVolumeDown|actionSetAlarm|actionTimeoutTimer|actionSendStickerUrg|mcp_[a-z0-9_]+';

/** v2.4.47 参数包裹键（execWebTool 入口单键解包用；与 json-tool-calls ARGS_KEYS 同口径） */
const ARGS_UNWRAP_KEYS = ['parameters', 'input', 'arguments'] as const;

// v2.3.0 F-11 裸 JSON 工具调用提取/剥除：纯函数抽到独立模块 json-tool-calls（防循环依赖），
// 这里 re-export 保持既有 import 兼容
export { extractJsonToolCalls, stripJsonToolCalls } from './json-tool-calls';

/**
 * 最终回复净化（机主需求三·纯净度铁律）：AI 收尾文本里残留的底层日志一律剥掉——
 * (内心独白：…) / (正在操作：…) / （内部反馈：…） / 【工具调用…】这类括号日志、
 * 独立成行的工具名调用文本。聊天气泡里只允许干净的人话。
 * v2.4.30（机主反馈）：泄漏的「response」分隔标记一并剥掉——独立成行的整行剥除，
 * 行内夹在中文句子中间的（「缺了一块呀 response 不对不对」）切成换行交给上游按句切分。
 * v4.4（机主令「拦截底层代码泄露」）：两道正则兑底——
 *  ① 工具名任意位置剥除：弱模型把 getStepCount/searchRealContact 等英文名写进
 *     中文句子里（如「我帮你查一下 getStepCount」）——这些名字是唯二无歧义的
 *     camelCase 标识符，聊天正文永不可能合法出现，一律整词切除；
 *  ② 占位符中括号标签剥除：[step] / [data] / [result] 这类纯小写英文占位标签
 *     （机主实测「查步数回复 getStepCount 有时候是 [step]」）——白名单式匹配，
 *     绝不误伤 [M编号]（引用标记）/ [表情包:ID] / [图片:…] 等正常功能标记。
 */
export function cleanToolLogs(text: string): string {
  let out = text;
  // 括号系底层日志（中英文括号都收）：(内心独白：…)（正在操作：…）(系统提示：…) 等
  out = out.replace(/[（(]\s*(?:内心独白|内心|正在操作|操作中|内部反馈|系统提示|系统强制[^（）()]{0,8}|工具调用[^（）()]{0,8}|执行[^（）()]{0,6})[：:][^（）()]*[）)]/g, '');
  // 中括号系残留：【工具调用：…】【系统强制检查：…】（截到行尾或下一个【）
  out = out.replace(/【\s*(?:工具调用|系统强制[^【】]{0,10}|内部反馈)[：:][^\n]*?(【|$)/g, '$1');
  // 独立成行的「工具名(参数)」「工具名: 参数」裸调用行
  out = out.replace(
    new RegExp(`^[ \t]*(?:${TOOL_NAME_RE_SRC})\s*[(:：][^\n]*$`, 'gim'),
    '',
  );
  // v4.4 ① 工具名任意位置整词剥除（camelCase 标识符永不可能是合法聊天内容）
  out = out.replace(new RegExp(`\\b(?:${TOOL_NAME_RE_SRC})\\b`, 'g'), '');
  // v4.4 ② 占位符中括号标签剥除（白名单：纯小写英文单词标签；不碰 [M数字]/[表情包:ID]/[图片:…]）
  out = out.replace(
    /\[\s*(?:step|steps|data|result|results|tool|tools|toolcall|tool_call|call|calls|mcp|json|params|args|arguments|input|output|done|ok|error|status|note|info|system|function|name|query|keyword|link|url|count|cursor|action|item|message|content|text|body|phone|steps?_?count)\s*\]/gi,
    '',
  );
  // v2.4.30 泄漏的 response 分隔标记：独立成行的剥掉，行内夹在中文里的切开（由回复切分端按句拆）
  out = out.replace(/(?:^|\n)\s*response\s*(?=\n|$)/gi, '\n');
  out = out.replace(/\s*\bresponse\b\s*(?=[\u4e00-\u9fff])/gi, '\n');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 工具轮主循环：messages（含 system 人设）→ 带工具请求 → tool_calls 则执行并把
 * role:"tool" 结果回传继续（最多 12 轮）→ 模型纯文字收尾即最终回复。
 *
 * 机主需求二（多步任务 Web 化）：一次指令里的多个动作（发消息+记备忘录+定闹钟）
 * 由模型链式调用多个工具完成；每个工具执行的真实结果回传给模型，模型基于真实
 * 结果继续或收尾——收尾文本过 cleanToolLogs 净化后才交给聊天总线。
 *
 * 返回 null = 工具通道不可用/上游不支持（调用方无缝回退原流式）；
 * 返回 { text, usedTools } = 本轮完成（usedTools=true 时调用方需剥离最终文本里的
 * [手机操作:…] 标记防双执行——工具已执行过，标记不再二次跑）。
 */
// ---------------- 工具轮后台接力：工具状态同步进 activePayloads ----------------
// （工具调用流程后台中断修复）bg-turn 的 pagehide / APK visibilitychange→hidden 接力
// beacon 读 getActiveStreamPayloads() 的 messages——工具轮进行中它还是【原始请求消息】，
// 服务端接力生成的回复不知道工具已执行过什么（工具 100% 在浏览器里跑，服务端无从得知）。
// 这里在每个工具结果落定后把 activePayloads 的 messages 原位替换成「工具轮对话快照的
// 纯文本化」（role:'tool' 流式校验不接受，转成系统注），后台隐藏瞬间 beacon 自然携带
// 工具状态，服务端只补「基于真实执行结果的最终文字轮」。本地流由既有的
// handoffStreamsToBgRelay（隐藏即作废）防双回复，无需额外对账。

/** 工具轮对话快照 → 纯文本接力消息（工具历史转系统注；无工具结果且无执行中标记时返回 null 不更新）。
 *  inFlight：正在执行、结果尚未落定的工具人话标签（如「帮你定闹钟」）——工具开跑瞬间就写进 payload，
 *  隐藏瞬间工具还在途（原生桥回调随 JS 冻结丢失）时 beacon 也带着这条状态，服务端
 *  接力汇报「刚触发了 X、结果待确认」而不是只字不提。 */
function buildFcRelayMessages(convo: FcMessage[], inFlight?: string): FcMessage[] | null {
  const toolLogs: string[] = [];
  const pendingNames: string[] = [];
  for (const m of convo) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const c of m.tool_calls as Array<{ function?: { name?: string } }>) {
        const fn = c?.function?.name;
        if (typeof fn === 'string' && fn) pendingNames.push(fn);
      }
    } else if (m.role === 'tool' && typeof m.content === 'string' && m.content.trim()) {
      toolLogs.push(`- ${pendingNames.shift() ?? '工具'} 的结果：${m.content.slice(0, 300)}`);
    }
  }
  if (toolLogs.length === 0 && !inFlight) return null;
  const base = convo.filter(
    (m) => m.role === 'user' || m.role === 'system' || (m.role === 'assistant' && !m.tool_calls),
  );
  const messages: FcMessage[] = base.map((m) => ({ role: m.role, content: m.content ?? '' }));
  const lines = [
    ...toolLogs,
    ...(inFlight ? [`- ${inFlight}：刚触发，正在执行中（结果尚未返回——如实向机主说这件事已经开始办、结果稍后确认）`] : []),
  ];
  messages.push({
    role: 'user',
    content:
      `（系统注：你本轮正在通过系统工具处理机主的请求，执行进度如下：\n${lines.join('\n')}\n` +
      '请基于以上真实执行进度，用一两句自然的话向机主汇报；不要再调用任何工具，也不要输出工具名或日志格式。）',
  });
  return messages;
}

/** 把工具轮进度同步进会话的接力 payload（bg-turn beacon 读它；流已结束/不存在则忽略） */
function syncFcRelayPayload(sessionKey: string | undefined, convo: FcMessage[], inFlight?: string): void {
  if (!sessionKey) return;
  const relay = buildFcRelayMessages(convo, inFlight);
  if (!relay) return;
  void import('@/lib/chat-stream-store')
    .then((m) => m.updateActiveStreamPayloadForRelay(sessionKey, relay))
    .catch(() => undefined);
}

export async function runPhoneToolRound(
  messages: FcMessage[],
  config: ApiConfig,
  shouldAbort?: () => boolean,
  opts?: { maxRounds?: number; sessionKey?: string; charName?: string },
): Promise<PhoneFcOutcome | null> {
  // 设置工具会话上下文（让 web-tools 的 island() 知道气泡发到哪个会话）
  const { setToolSessionContext } = await import('./web-tools');
  if (opts?.sessionKey) {
    setToolSessionContext(opts.sessionKey, opts.charName);
  }
  // v3.2 凭证制（机主令「AI 禁止谎报卡片已发」）：本轮卡片渲染回执清零——
  // 只有 mcp-card.pushMcpCardBubble 真实写入会话 kv 才登记回执；收尾核验
  // 「文本声称已发 vs 系统回执」不符 → 凭证核验轮逼真发卡或如实认错
  resetCardReceipts(opts?.sessionKey || '');
  // 任务B 空承诺拦截（机主令测试用例6）：知识图谱写入回执同轮重置——收尾核验
  // 「说了记住了 vs 系统写入回执」，说记了没回执 → 强制补写核验轮
  resetKgWriteReceipts(opts?.sessionKey || '');
  const rewriteState: RawRewriteState = { rawRewrites: 0 };
  let cardClaimNudges = 0; // 凭证核验最多 1 次（真做不到时模型会说明原因即放行）
  let kgClaimNudges = 0; // 记忆空承诺核验最多 1 次（防循环）
  const toolsRaw = buildPhoneTools();
  if (toolsRaw.length === 0) return null;
  const convo: FcMessage[] = messages.map((m) => ({ ...m }));
  // v2.6 诉求判定（先于 system 包装：纯聊天基本功直通轮要换 system 包装方式）
  /** 机主最后一条指令（零工具轮 nudge 的「像不像任务」判定用；v2.7 先剥掉表情/图片/语音
   *  存档标记——存档里的「发送」字样曾把纯表情消息误判成动手任务，逼出放歌误命中） */
  const lastUserMsg = stripChatNativeArchives(
    [...messages].reverse().find((m) => m.role === 'user')?.content ?? '',
  );
  // v2.9 意图路由（机主令「动态路由（加权，非硬过滤）」）：恒全量 + 按本轮机主消息
  // 意图加权排序（链接/外卖/地图等意图的相关工具排前面，模型注意力前置）；仅当上游
  // 确认工具数超限（熔断生效）且服务端开关允许时才降级——每轮动态重建、绝不缓存快照。
  const tools = await applyToolRouting(toolsRaw, lastUserMsg);
  const taskyInstruction = looksLikeTaskInstruction(lastUserMsg);
  // v2.8 机主令根修「我让 AI 使用 MCP，AI 一直没用」：机主点名 MCP 而模型零工具空谈时，
  // nudge 也要逼它调 mcp_* 工具（不只是手机工具）
  const mcpDemand = MCP_MENTION_RE.test(lastUserMsg) && enabledMcpApps().length > 0;
  // 任务C（机主令【三】意图路由表）：消息命中五类外部意图（点外卖/打车/查快递/搜笔记/
  // 搜视频/查票）= 存在真实工具诉求——零工具空谈时 nudge 点名对应 mcp_* 工具，
  // 不允许 AI 因「不知道用哪个工具」而选择只说话
  const extIntent = routeMcpIntent(lastUserMsg);
  // v2.5 表情包豁免：纯表情包诉求（发个表情包/斗图/要抱抱——不含其它动手动词）
  // 永不触发零工具轮 nudge——发表情包是聊天基本功不是工具，逼工具只会逼出放歌/查动态
  const pureStickerDemand = isPureStickerDemand(lastUserMsg);
  // v2.6 聊天基本功诉求（表情包/引用/抱抱蹭蹭）：纯诉求走无工具文本轮，混合诉求在
  // system 里追加提醒（工具只干动手部分，标记完成聊天基本功）
  const chatNativeDemand = isPureChatNativeDemand(lastUserMsg);
  const chatNativeMixed = !chatNativeDemand && CHAT_NATIVE_DEMAND_TEXT_RE.test(lastUserMsg);
  // 角色灵魂包装（v1.9.39 / v2.6）：首条 system（人设+记忆+上下文）加 [角色设定·记忆库]
  // 结构标题；思考格式豁免一并内含（剥掉【深度思考】段——否则人设规则会让模型把每轮
  // 回复都写成纯文字思考块，从不发 tool_calls）。
  // - 纯聊天基本功诉求（发表情包/引用消息/抱抱蹭蹭）→ wrapSystemChatNative：不追加
  //   [自主决策铁律] 等工具激进段，换成本轮无工具的聊天基本功说明；
  // - 其它 → wrapSystemWithSoul：追加 [工具使用规则]（最高权限 + 自主决策铁律 + 工具清单）；
  //   混合诉求（表情包/引用 + 动手任务）额外带聊天基本功提醒。
  for (let i = 0; i < convo.length; i++) {
    if (convo[i].role === 'system' && (convo[i].content ?? '').trim()) {
      convo[i] = {
        ...convo[i],
        content: chatNativeDemand
          ? wrapSystemChatNative(convo[i].content ?? '')
          : wrapSystemWithSoul(convo[i].content ?? '', chatNativeMixed),
      };
      break;
    }
  }
  let usedTools = false;
  // v5.0 剧情式执行校验器（机主令「彻底终结剧情式执行」）：本轮真正调用过的工具名
  // 全集——收尾时与回复文本的「执行类动词+承诺/旁白话术」做双向成对校验：
  // 说了「正在点/这就去/先去戳」却没调过对应意图工具 → 拦截重生成（旁白≠执行）。
  const calledToolNames = new Set<string>();
  /** v5.0 剧情式旁白拦截次数（最多 2 次防循环；真做不到时模型会如实说明，即放行） */
  let narrativeNudges = 0;
  // v4.3 同步点c（机主令「删了的 MCP 不许再进 AI 的嘴」）：幻觉能力拦截重生成计数（最多 1 次防循环）
  let removedNudges = 0;
  // v2.4：默认轮次 12 → 24——批量工作流（获取清单 → 逐个冻结 17 个应用）跨轮
  // 链式调用需要更多回合，绝不因轮数上限把批量任务拦腰砍断
  const MAX_ROUNDS = opts?.maxRounds ?? 24;
  // v2.4 批量气泡合并：连续同类冻结/解冻/锁定/解锁调用（如 freezeApp 逐一冻结 17 个应用）
  // 只渲染一条系统气泡，文案合并为「已冻结微信、QQ、电话等 16 个应用」——绝不刷屏
  let bubbleCoalesce: { verb: '冻结' | '解冻' | '锁定' | '解锁'; names: string[] } | null = null;
  /** 零工具轮 nudge 已注入次数（v2.10 最多 2 次：真做不到时模型会说明原因，即放行） */
  let exitNudges = 0;
  /** 下一轮是否强制必调工具（tool_choice:'required'）：零工具轮嘴上计划时逼它真动手 */
  let forceNext = false;
  // v2.11 确定性兜底：高置信度指令（锁应用/解锁/音量/切回聊天/截图）解析结果 +
  // 模型已自己执行过的语义动作集（防重复执行）——nudge 失败后系统直接代执行，
  // 从机制上终结「光嘴上答应不动手」
  const detIntents = parseDeterministicIntents(lastUserMsg);
  const detSatisfied = new Set<string>();
  /** 兜底代执行后已注入过汇报轮标记 */
  let detExecuted = false;
  // v2.4.46 防死锁：推迟执行的前台打断类工具（模型主动调用 + 确定性兜底两路都收集到这里）
  /** v6.2 重复调用防御（验收发现：同工具同参数被循环调用 20+ 次刷屏——弱模型
   * 拿到结果不收敛会一直重调同一个工具）：签名=fn+args，同签名成功 >=2 次后
   * 工具结果附抑制指令逼模型收尾；批量工作流（freezeApp 逐个锁不同应用）参数
   * 不同不受影响。 */
  const toolRepeatSig = new Map<string, number>();
  const deferredCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  /** 给返回值挂上推迟清单与对话快照（有推迟项时） */
  const withDeferred = (o: PhoneFcOutcome): PhoneFcOutcome =>
    deferredCalls.length > 0 ? { ...o, deferred: [...deferredCalls], convo: convo.map((m) => ({ ...m })) } : o;

  // ---------------- v6.0 代码级意图硬路由（机主令「AI 只负责对话人设，不负责选链路」） ----------------
  //
  // 路由逻辑（对的）：
  //   "点麦当劳" → 意图识别命中 → 检查 MCP 开关状态
  //     → 开启 = 硬编码路由到麦当劳 MCP（首轮 FC 只注入 mcp_mcd + tool_choice 指定
  //       函数名，AI 无权选择其他链路；调用成功后恢复全量工具让流程收尾）
  //     → 关闭 = 代码直接执行降级卡片链路并提示配置（AI 只写人设话术，无工具可调）
  //   与旧逻辑（错的：AI 自己选工具，人设惯性压过规则）的本质区别：路由决策权从
  //   模型临场判断移到代码层——事前锁定链路，而不是事后 nudge 纠偏。
  const hardRoute = routeHardIntent(lastUserMsg);
  /** 硬路由首轮强制指定的工具名（空 = 正常 FC 流程；强制工具被真实调用后清空，
   *  后续轮恢复全量工具让模型把流程收尾——查菜单→转述→下单链路仍在同域工具内） */
  let hardForcedTool = '';
  if (hardRoute) {
    if (hardRoute.enabled) {
      const forced = tools.find((t) => t.function?.name === hardRoute.domain.toolName);
      if (forced) {
        hardForcedTool = hardRoute.domain.toolName;
        console.log(
          `[intent-dispatch] 硬路由命中「${hardRoute.domain.label}」→ ${hardRoute.domain.mcpId} MCP 开启，首轮强制 ${hardRoute.domain.toolName}（AI 无权选链路）`,
        );
      }
    } else if (hardRoute.domain.cardFallback && hardRoute.domain.mcpId === 'mcd') {
      // MCP 关闭 + 卡片型域（麦当劳）→ 降级卡片链路并提示配置（机主令原文口径）：
      // 代码直接发卡（不经 AI 选链路），AI 只负责用一段无工具轮把降级结果写成人设话术
      console.log(`[intent-dispatch] 硬路由命中「${hardRoute.domain.label}」→ 麦当劳 MCP 关闭，降级卡片链路+提示配置`);
      const charName0 = opts?.charName || 'TA';
      const item = extractMcdItem(lastUserMsg);
      const mcdArgs = looksLikeMcdOrder(lastUserMsg)
        ? { action: 'order', item: item || '巨无霸套餐' }
        : { action: 'menu' };
      if (opts?.sessionKey) {
        pushToolStatusBubble(opts.sessionKey, {
          title: `${charName0}正在发麦当劳卡片...`,
          status: 'pending',
          label: '发麦当劳卡片',
        });
      }
      const { execMcdCardDirect } = await import('./mcp-client');
      const cardR = execMcdCardDirect(mcdArgs);
      if (opts?.sessionKey) {
        updateLastToolStatus(opts.sessionKey, {
          title: cardR.ok ? `${charName0}已发麦当劳卡片（MCP 关闭·降级链路）` : `${charName0}发卡片失败了`,
          status: cardR.ok ? 'done' : 'fail',
        });
      }
      convo.push({
        role: 'user',
        content:
          `（系统路由·降级说明：机主这轮的意图是「${hardRoute.domain.label}」，但麦当劳 MCP 的开关当前是关闭的。系统已按降级卡片链路直接执行，真实结果：\n${cardR.text.slice(0, 600)}\n请用符合你人设的一两句自然话向机主汇报：①卡片已发进聊天（点卡片直达麦当劳官方点餐页，已装 App 会直接拉起）；②当前数据是参考菜单价；③想要官方实时菜单/真实下单，可让机主到主屏 MCP App 打开麦当劳开关（Token 在接入配置里填 open.mcd.cn 免费申请的）。本轮你没有工具可调，不要提「系统/路由/降级链路」这些词，用你自己的话。）`,
      });
      try {
        const fin = await fcRequest(convo, [], config);
        const finText = typeof fin.content === 'string' ? fin.content : '';
        if (finText.trim()) {
          return {
            text: stripJsonToolCalls(cleanToolLogs(finText)) ?? cleanToolLogs(finText),
            usedTools: true,
          };
        }
      } catch {
        /* 无工具收尾轮失败：用直白兑底文案 */
      }
      return {
        text: cleanToolLogs(
          cardR.ok
            ? '麦当劳卡片发到聊天里啦～点卡片就能去官方点餐页下单（现在是参考菜单数据，想要官方实时数据的话，去主屏 MCP App 打开麦当劳开关、配好 Token 就行）'
            : `麦当劳卡片没发出去：${cardR.text.slice(0, 120)}`,
        ),
        usedTools: true,
      };
    }
  }

  // ---------------- v6.2 双轨路由主循环接入（机主令「把真机工具和网页工具分开， ----------------
  // // 先看真机有没有权限，没权限就用网页工具」——音源错配根修收口）
  //
  // 机主实测病根：选了真机模式问「我听了什么歌」，AI 拿 getWebState（网页手机的
  // 播放数据）回答——两套数据源工具并存时模型随机挑错。根修：数据源选择权上收到
  // 代码层（resolveDeviceRoute 在 intent-dispatch 做意图+权限探测）：
  //   真机模式 + 权限就绪  → 首轮强制真机工具（getNowPlaying / getBatteryStatus…）
  //   真机模式 + 权限缺失  → 首轮强制网页兑底工具 + fallbackNote（AI 如实标注数据来源）
  //   网页模式            → 首轮强制网页工具
  // 与 hardRoute（MCP 域）互斥：硬路由已锁定时不重复收窄（正则域本身互斥，双保险）。
  // 强制工具被真实调用后清空，后续轮恢复全量工具让模型转述收尾。
  let deviceForcedTool = '';
  if (!hardForcedTool) {
    try {
      const deviceRoute = await resolveDeviceRoute(lastUserMsg);
      if (deviceRoute) {
        const forced = tools.find((t) => t.function?.name === deviceRoute.toolName);
        if (forced) {
          deviceForcedTool = deviceRoute.toolName;
          console.log(
            `[intent-dispatch] 双轨路由命中「${deviceRoute.domain.label}」→ ${deviceRoute.viaDevice ? '真机工具' : '网页兑底'} ${deviceRoute.toolName}${deviceRoute.note ? '（附来源说明）' : ''}`,
          );
          // 网页兑底说明注入上下文（AI 转述时如实标注数据来源+引导授权，不暴露系统词）
          if (deviceRoute.note) {
            convo.push({ role: 'user', content: deviceRoute.note });
          }
        }
      }
    } catch {
      /* 权限探测异常：不硬路由，回落正常 FC 流程（模型自选） */
    }
  }

  // v2.6 聊天基本功直通轮：机主诉求是纯表情包/引用消息/抱抱蹭蹭（不含其它动手任务）时，
  // 发表情包与引用是回复文本里的标记能力（[表情包:ID] / [引用:M编号]），根本不需要工具——
  // 请求里干脆不带工具清单（fcRequest(convo, [])），从机制上杜绝「让发表情包/引用消息 →
  // 放歌/查手机动态」的工具误命中（tool_choice:'auto' 下弱模型看见工具清单就会乱调，
  // 提示词教学拦不住）。回复文本照常走 App 侧管线：[表情包:ID] → parseRichParts 转真
  // 表情（App 侧 ensureStickerDemand 兑底），[引用:M编号] → 引用块；文本为空/异常时
  // 返回 null 回退原流式。
  if (chatNativeDemand) {
    convo.push({
      role: 'user',
      content:
        '（系统提示：本轮是聊天基本功诉求——表情包/引用消息/抱抱蹭蹭这类能力都在你的回复文本里，不在工具里。本轮你没有任何工具可调，也绝不许输出 [手机操作:…] 兜底标记。直接用回复文本完成：要表情包/抱抱蹭蹭就从【表情包清单】里选一个贴合气氛的 ID 单独一行原样输出 [表情包:ID]（可配一句自然的话）；要引用消息就在回复最开头输出 [引用:M编号]（编号抄自聊天记录里那条消息开头的 [M数字]）；其余像平常聊天一样自然说话。）',
    });
    try {
      const msg = await fcRequest(convo, [], config);
      let text = typeof msg.content === 'string' ? msg.content : '';
      if (!text.trim()) {
        convo.push({ role: 'assistant', content: '（好的。）' });
        convo.push({
          role: 'user',
          content:
            '（系统提示：请直接用一句自然的话回复机主；要发表情包就在回复里单独一行输出 [表情包:表情ID]（ID 抄自表情包清单），要引用就在开头输出 [引用:M编号]。）',
        });
        try {
          const fin = await fcRequest(convo, [], config);
          text = typeof fin.content === 'string' ? fin.content : '';
        } catch {
          /* 兑底失败：走流式回退 */
        }
      }
      // malformed 工具文本/兜底标记净化：聊天基本功轮绝不许夹带工具意图
      if (text.trim() && MALFORMED_TOOL_TEXT_RE.test(text) && text.replace(/\s|```/g, '').length < 160) {
        text = '';
      }
      text = text.replace(/\[手机操作:[^\][]*\]/g, '');
      // v3.2 工具输出禁止直出：聊天基本功轮同样不放过词条/JSON 原文（历史工具结果回显）
      if (text.trim()) {
        text = await rewriteRawOutputOnce(convo, config, text, rewriteState, shouldAbort);
        return { text: stripJsonToolCalls(cleanToolLogs(text)) ?? cleanToolLogs(text), usedTools: false };
      }
      return null; // 文本仍为空：回退原流式管线
    } catch (e) {
      if (e instanceof Error && e.message === 'TOOLS_UNSUPPORTED') return null;
      throw e; // 网络等其他错误：上层回退流式
    }
  }

  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (shouldAbort?.()) return { text: '', usedTools };
    let msg: FcUpstreamMessage;
    try {
      // v6.0 代码级意图硬路由 + v6.2 双轨路由：首轮只注入强制工具 + tool_choice 指定
      // 函数名（AI 无权选链路/选数据源）；强制工具被真调后 hardForcedTool/deviceForcedTool
      // 清空，恢复全量工具收尾。上游不支持指定函数名时（fcRequest/代理层）自动退
      // required——首轮单工具数组下 required 同样锁定链路（模型只有一个工具可调）。
      const forcedTool = hardForcedTool || deviceForcedTool;
      const roundTools = forcedTool ? tools.filter((t) => t.function?.name === forcedTool) : tools;
      const choice: FcToolChoice = forcedTool
        ? { name: forcedTool }
        : forceNext
          ? 'required'
          : 'auto';
      forceNext = false; // 强制是一次性的：本轮用过即复位，后续轮恢复 auto 让模型能收尾
      msg = await fcRequest(convo, roundTools, config, choice);
    } catch (e) {
      if (e instanceof Error && e.message === 'TOOLS_UNSUPPORTED') return null;
      // v2.9 直连链路（fcRequest 代理失败转 direct）错误同样判工具数超限 → 熔断降级
      if (e instanceof Error && looksLikeToolsOverloadError(400, e.message)) markToolsOverload();
      throw e; // 网络等其他错误：交给上层回退流式
    }
    const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    // v2.3.0 F-11 裸 JSON 工具调用提取（机主实测「偶尔显示 {"name": "getForegroundApp",
    // "arguments": {}} 没反应」）：弱模型把工具调用写成 JSON 文本混在 content 里而
    // 不走 tool_calls 通道——提取出来当真实工具调用执行，绝不把裸 JSON 发给机主。
    let calls = rawCalls;
    let jsonCallsExtracted = false;
    if (rawCalls.length === 0) {
      const content = typeof msg.content === 'string' ? msg.content : '';
      const extracted = extractJsonToolCalls(content);
      if (extracted.length > 0) {
        calls = extracted.map((c, idx) => ({
          id: `json-${Date.now()}-${idx}`,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.args) },
        }));
        jsonCallsExtracted = true;
      }
    }
    if (calls.length === 0) {
      let text = typeof msg.content === 'string' ? msg.content : '';
      // 零工具空谈/假报：机主指令像动手任务、模型却一个工具都没调就回文字
      //（光说计划不动手 / 直接假报「发好了」）→ nudge + 下一轮 tool_choice:'required'
      // 逼它真的调工具（v2.10 1 次 → 2 次：机主真机实测弱模型第一轮 required 后
      // 仍可能糊弄，第二次 nudge 换更强硬话术；真做不到时模型会说明原因即放行）。
      // v2.5 表情包豁免①：纯表情包诉求不 nudge（发表情包不是工具，零工具回文字正确）；
      // ② 剥掉表情包用词后还残留其它动手动词（混合诉求如「发个表情包再放首歌」）
      //   → 仍可 nudge 干工具部分，但提示词显式要求最终回复保留 [表情包:ID] 标记行；
      // ③ 本轮回复已带表情标记尝试 → 说明模型已正确发表情包，绝不 nudge。
      const stickerTried = ANY_STICKER_ATTEMPT_TEXT_RE.test(text);
      // v4.3 同步点c：已删能力幻觉拦截（最优先——先于零工具空谈 nudge：机主要的是已删服务时
      // 不该被逼去「调工具」（工具不存在，逼了只会逼出谎报），该改口为如实话术）。
      // 命中条件：回复无否定语境地提及已删服务（假装在用/声称可用/谎报已办）且尚未拦截过。
      // 正确话术（「这个功能现在还没接上哦」）含否定豁免词，不会被拦。
      if (removedNudges === 0 && text.trim()) {
        const removedHits = detectRemovedMcpMention(text);
        if (removedHits.length > 0) {
          removedNudges += 1;
          convo.push({ role: 'assistant', content: text });
          convo.push({ role: 'user', content: buildRemovedMcpNudge(removedHits) });
          continue; // 纯文本重写轮（不 forceNext：不需要工具调用，只要改口如实）
        }
      }
      // v2.11 确定性兜底就绪（两条触发路径）：
      // ① 零工具路径：模型光嘴上答应被 nudge 过至少一次（exitNudges>=1）仍不动手 → 跳过第二次
      //    nudge 直接代执行（不再给模型第三次扯东扯西的机会）；
      // ② 调了工具没干正事路径：模型调过 getVolume/searchRealApp 等周边工具却始终没做正事
      //    （usedTools=true 但语义动作未满足，如只查了音量从没 setVolume）→ nudge 被
      //    !usedTools 拦住永不触发，这里直接代执行补完。
      const detPending = detIntents.filter((it) => !detSatisfied.has(detSatisfier(it)));
      const detReady = !detExecuted && detPending.length > 0 && (exitNudges >= 1 || usedTools);
      if (!detReady && !usedTools && (taskyInstruction || mcpDemand || extIntent) && exitNudges < 2 && !pureStickerDemand && !stickerTried) {
        exitNudges += 1;
        convo.push({ role: 'assistant', content: text || '（好的，我来处理。）' });
        convo.push({
          role: 'user',
          content:
            exitNudges === 1
              ? `（系统强制检查：你刚才没有调用任何工具就回了文字——只说不做是违规。机主要的是真实结果：立刻调用工具执行（如 sendWebMessage 发消息 / saveMemo 记备忘录 / setAlarm 定闹钟 / playMusic 放歌 / lockApp 锁应用 / setVolume 调音量 / sendScreenshot 发截图${mcpDemand ? ' / mcp_weather 查天气 / mcp_mcd 点麦当劳 / mcp_douyin 解析抖音链接评论 等 mcp_* 扩展工具（机主这轮点名要 MCP，必须优先用 mcp_* 系列完成任务）' : ''}${extIntent ? ` / ${extIntent.tools}（机主这轮的意图是「${extIntent.label}」，系统路由指定必须调这几个工具发卡片/查数据，不许只说话）` : ''}），需要多个动作就按顺序逐个调用，直到目标真正完成再汇报。绝不许用「等一下」「稍等」「马上就」「这就去」这类拖延话术敷衍——要么立刻动手，要么如实说做不到。注意：发表情包/要抱抱/引用消息不是工具——绝不能拿放歌、查手机状态、查使用时长来回应这类请求，表情包要在最终回复文本里单独一行原样输出 [表情包:表情ID] 标记、引用要在回复开头输出 [引用:M编号] 标记；若机主要了表情包且你上一条回复里已有该标记，最终汇报必须原样保留那一行。如果确实无法执行（对应能力未开启/缺 Key/联系人不存在等），请明确说明做不到的真实原因和解决办法——如实说缺什么，绝不假装已完成。）`
              : '（系统最后通牒：你已经两次只说不做。本轮必须立刻发出真实的工具调用（tool call）执行机主要求——不许再回纯文字计划、不许假装已完成、不许再说「等一下/稍等/马上」。若确实无法执行，明确说明做不到的真实原因，绝不允许谎报「已完成」。）',
        });
        forceNext = true;
        continue;
      }
      // v2.11 确定性兜底代执行：模型被逼问后仍不动手（或调了不相干工具没干正事）——
      // 系统直接解析机主指令参数并真实执行（锁应用/调音量/切回聊天/截图），
      // 执行结果回传模型收尾汇报；汇报轮也挂了就用直白文案兜底（绝不静默）。
      if (detReady) {
        detExecuted = true;
        usedTools = true;
        const detResults: Array<{ label: string; text: string }> = [];
        for (const it of detPending) {
          if (shouldAbort?.()) return { text: '', usedTools };
          // v2.4.46→v2.4.47 防死锁推迟收窄：仅「切回聊天」推迟（代执行后还有汇报
          // fcRequest，切回瞬间 WebView 重载会把汇报轮一起杀死）；锁定类意图立即
          // 代执行——原生锁定状态第一时间落盘，切后台/长连接断开都锁得住
          if (it.kind === 'switchChat' && getAiActionTarget() === 'device') {
            deferredCalls.push({ fn: 'switchToChat', args: {} });
            detSatisfied.add(detSatisfier(it)); // 推迟执行已认领，防重复
            detResults.push({
              label: '拉回聊天',
              text: '【成功】已受理，回复送达后立即自动执行',
            });
            continue;
          }
          detResults.push(await execDetIntent(it, { sessionKey: opts?.sessionKey, charName: opts?.charName }));
        }
        convo.push({ role: 'assistant', content: text || '（好的，我来处理。）' });
        convo.push({
          role: 'user',
          content: `（系统代执行：你迟迟没有动手，系统已替你真实执行了机主要求的操作，真实结果如下：\n${detResults
            .map((r) => `- ${r.label}：${r.text.replace(/^【(成功|失败)】/, '').slice(0, 200)}`)
            .join('\n')}\n请用符合你人设的一两句自然的话向机主汇报真实结果：成功就把结果里的真实数据（步数/档位/百分比/联系人/文件名等）原原本本说进话里，失败就如实说没办成并只复述上面原文写的原因（原文没写原因的一个字都不许编）。不要提「系统代执行」，不要输出工具名/日志，不要说「等一下/稍等」，也不要说「已经帮你XX了」这种没有数据的空话。）`,
        });
        try {
          const fin = await fcRequest(convo, [], config);
          const finText = typeof fin.content === 'string' ? fin.content : '';
          // v2.3.1 汇报文本同步剥裸 JSON（模型在汇报里回显工具调用 JSON 的算病）
          if (finText.trim()) return withDeferred({ text: stripJsonToolCalls(cleanToolLogs(finText)) ?? cleanToolLogs(finText), usedTools: true });
          // v3.2 原始输出禁止直出：汇报轮同样过重写闸
          const guarded = await rewriteRawOutputOnce(convo, config, finText, rewriteState, shouldAbort);
          if (guarded.trim()) return withDeferred({ text: stripJsonToolCalls(cleanToolLogs(guarded)) ?? cleanToolLogs(guarded), usedTools: true });
        } catch {
          /* 汇报轮失败：用直白兜底文案 */
        }
        return withDeferred({ text: cleanToolLogs(detCannedReport(detResults)), usedTools: true });
      }
      // v3.2 卡片凭证制（机主令「AI 禁止谎报卡片已发」）：文本声称卡片已发，但系统
      // 没有任何卡片渲染回执（本轮也没成功调过发卡 mcp_* 工具）→ 凭证核验轮：
      // 逼它真调工具发卡（发成功登记回执）或如实认错，禁止找借口（网络/折叠）
      if (
        cardClaimNudges === 0 &&
        opts?.sessionKey &&
        enabledMcpApps().length > 0 &&
        text.trim() &&
        CARD_CLAIM_RE.test(text) &&
        cardReceiptsOf(opts.sessionKey).length === 0
      ) {
        cardClaimNudges += 1;
        convo.push({ role: 'assistant', content: text });
        convo.push({ role: 'user', content: CARD_RECEIPT_NUDGE });
        forceNext = true; // 下一轮 tool_choice:required——必须真发卡或如实认错
        continue;
      }
      // 任务B 空承诺拦截（机主令「说了记住了但根本没调工具——光说不干同款病」）：
      // ①本轮机主消息是指令式记忆（记住XX/记入知识图谱）+ ②文本声称记住了/已记入 +
      // ③系统零写入回执（mcp_kg_memory 从未成功写入）→ 记忆核验轮：逼它真拆三元组
      // 调 mcp_kg_memory 写入（弹确认给机主核对）或如实认错，最多 1 次防循环
      if (
        kgClaimNudges === 0 &&
        opts?.sessionKey &&
        enabledMcpApps().some((a) => a.id === 'kgmemory') &&
        text.trim() &&
        MEMORY_INSTRUCTION_RE.test(lastUserMsg) &&
        MEMORY_CLAIM_RE.test(text) &&
        kgWriteReceiptsOf(opts.sessionKey) === 0
      ) {
        kgClaimNudges += 1;
        convo.push({ role: 'assistant', content: text });
        convo.push({ role: 'user', content: KG_RECEIPT_NUDGE });
        forceNext = true; // 下一轮 tool_choice:required——必须真写入或如实认错
        continue;
      }
      // 任务C（机主令「有承诺无工具调用即拦截重生成」）：文本含空承诺话术（马上帮你点/
      // 已经安排上了/稍等哦），但本轮（a）从未成功调过任何工具 且（b）命中外部意图路由
      // → 纯空承诺（调过工具但承诺的是别的动作不算）→ nudge 逼真做或如实认错。
      // 三个场景统一走 detectActionClaims（一次扫描：promise/card/memory）。
      const claims: ActionClaims = detectActionClaims(text);
      if (
        cardClaimNudges === 0 &&
        !claims.card &&
        claims.promise &&
        !usedTools &&
        extIntent &&
        exitNudges === 0
      ) {
        exitNudges += 1;
        convo.push({ role: 'assistant', content: text });
        convo.push({
          role: 'user',
          content: `（系统核验·光说不做拦截：你刚才说「${text.slice(0, 60)}」这类承诺话术，但本轮一个工具都没调用——机主要的是真实结果，不是嘴上安排。立刻调用 ${extIntent.tools}（机主意图「${extIntent.label}」）真实执行并让卡片/数据发进聊天；如果做不到（缺 Key/MCP 故障），如实说明原因和解决办法，绝不许假装「安排上了」。）`,
        });
        forceNext = true;
        continue;
      }
      // v5.0 剧情式执行拦截（机主令【二】双向成对校验·最重要）：回复文本含执行类动词+
      // 承诺（点/下单/戳/去弄/解析/查/正在/马上/已经）或黑名单旁白话术（「我先去戳一下」
      // 「有动静马上告诉你」「这就去了」「手已经在戳了」「别催我」），但本轮没有对应的
      // 工具调用记录（意图工具从未被调过 / 甚至零工具）→ 旁白≠执行，编造「正在执行」的
      // 过程描写是严重违规：nudge「必须先调用工具」+ forceNext 逼真调（最多 2 次防循环）。
      // 注：调过意图工具但失败的不拦（失败原因会如实回传模型，收尾应说明原因）。
      if (text.trim() && narrativeNudges < 2) {
        const narrativeHit = detectNarrativeClaim(text) || claims.promise;
        if (narrativeHit) {
          const intentToolNames = extIntent?.toolNames ?? [];
          // 意图工具已被真调过 → 旁白兑现中（正在点单等真实后续）不拦；
          // 意图工具没被调过 + （有意图或点名MCP或像任务指令）→ 拦
          const intentSatisfied = intentToolNames.some((tn) => calledToolNames.has(tn));
          const executionDemand = extIntent || mcpDemand || taskyInstruction;
          if (!intentSatisfied && executionDemand) {
            narrativeNudges += 1;
            convo.push({ role: 'assistant', content: text });
            convo.push({
              role: 'user',
              content: `（系统核验·剧情式执行拦截：你刚才的回复「${text.slice(0, 80)}」全是执行旁白/过程描写，但本轮${
                intentToolNames.length > 0 ? `从头到尾没有真正调用过 ${intentToolNames.join(' / ')}` : '没有任何工具调用记录'
              }——旁白不等于执行，编造「正在执行/快好了/有动静告诉你」的过程描写是严重违规。执行类请求必须当轮兑现：立刻调用 ${
                extIntent?.tools || '对应的工具'
              }（点外卖→mcp_mcd action=menu 查菜单/action=order+item 下单；小红书链接→mcp_xhs action=feed+link 解析；抖音链接→mcp_douyin link 解析；查天气→mcp_weather）真实执行，把真实结果和卡片发进聊天后再说话。绝不许再用「我先去戳一下」「有动静马上告诉你」「这就去了」「手已经在戳了」「别催我」这类过程旁白拖延——要么立刻动手，要么如实说明做不到的真实原因。）`,
            });
            forceNext = true;
            continue;
          }
        }
      }
      // malformed 工具文本净化：模型把工具调用写成纯文本——绝不能当聊天消息发给机主。
      if (text.trim() && MALFORMED_TOOL_TEXT_RE.test(text) && text.replace(/\s|```/g, '').length < 160) {
        text = '';
      }
      // 只调工具不说话 / 文本被净化：补一次不带工具的汇报请求，逼出一句正常人话；
      // 失败则交给上层空文案管线。
      if (!text.trim()) {
        convo.push({
          role: 'user',
          content: usedTools
            ? '（系统提示：工具已执行完毕。请用一两句自然的话向机主汇报刚才操作的结果，不要输出工具名或日志格式。）'
            : '（系统提示：请直接用一句自然的话向机主回复：若需要操作就调用工具执行，若无法完成请如实说明原因，不要输出工具名或计划文本。）',
        });
        try {
          const fin = await fcRequest(convo, [], config);
          text = typeof fin.content === 'string' ? fin.content : '';
        } catch {
          /* 汇报兜底失败：按空回复交给上层空文案管线 */
        }
      }
      // v3.2 工具输出禁止直出（机主令）：疑似词条/JSON/三元组/工具日志原文 → 一次重写轮
      text = await rewriteRawOutputOnce(convo, config, text, rewriteState, shouldAbort);
      return withDeferred({ text: stripJsonToolCalls(cleanToolLogs(text)) ?? '', usedTools });
    }
    // 有工具调用：执行（串行——消息/帖子等操作天然有序）→ 结果回传模型
    // v2.3.0 F-11：裸 JSON 提取出的调用同样进这条链路；assistant 消息里带上
    // tool_calls 形状让上游上下文连贯（content 用剥掉裸 JSON 后的残余文本）。
    usedTools = true;
    convo.push({
      role: 'assistant',
      content: jsonCallsExtracted
        ? stripJsonToolCalls(typeof msg.content === 'string' ? msg.content : '') || ''
        : msg.content ?? '',
      tool_calls: calls,
    });
    for (const call of calls) {
      if (shouldAbort?.()) return { text: '', usedTools };
      const fn = call.function?.name ?? '';
      // v5.0 剧情式执行校验器：记一笔真实调用记录（含失败尝试——调了没成不算旁白，
      // 收尾时模型会带回失败原因）——收尾核验「意图工具是否真被调过」用。
      if (fn) calledToolNames.add(fn);
      // v6.0 硬路由解除 + v6.2 双轨解除：强制工具已被真实调用 → 首轮收窄使命完成，
      // 后续轮恢复全量工具（查菜单→选品→下单跨轮链路 + 收尾汇报不受影响）
      if (hardForcedTool && fn === hardForcedTool) hardForcedTool = '';
      if (deviceForcedTool && fn === deviceForcedTool) deviceForcedTool = '';
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(call.function?.arguments ?? '{}') as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        /* 参数不是合法 JSON：按空参数走，执行器会返回参数错误给模型自查 */
      }
      // v2.2 需求三：工具执行前推 pending 气泡（[角色名]正在[动作]...；真机应用名先解析中文名）
      // v2.4 批量合并：连续 freezeApp/lockApp/freezeRealApp/unfreezeRealApp 同类调用 → 更新同一条气泡
      const actionText = await toolActionText(fn, args);
      const charName = opts?.charName || 'TA';
      // 合并键：冻结/锁定家族工具按动作分桶（冻结/解冻/锁定/解锁不同桶），其他工具不合并
      const S2 = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
      const coVerb: '冻结' | '解冻' | '锁定' | '解锁' | null =
        fn === 'freezeApp'
          ? S2(args.action) === 'unfreeze'
            ? '解冻'
            : '冻结'
          : fn === 'freezeRealApp' || fn === 'lockApp'
            ? '锁定'
            : fn === 'unfreezeRealApp'
              ? '解锁'
              : null;
      // v2.2.5 F-7 气泡名字归一化：真机锁定目标先解析成中文应用名——模型同轮按
      // 「QQ」与「com.tencent.mobileqq」各锁一次时两个名字归一成同一个「QQ」，
      // coalescedBubbleTitle 的 Set 去重才接得住（直接裸拼会显示「已锁定QQ、com.tencent.mobileqq」）
      const coNameRaw: string = coVerb
        ? fn === 'freezeApp'
          ? /^(全部|所有|all)/i.test(S2(args.appName))
            ? '全部应用'
            : S2(args.appName)
          : fn === 'lockApp'
            ? S2(args.appName) || '真机应用'
            : S2(args.packageName) || '真机应用'
        : '';
      let coName = coNameRaw;
      if (
        coNameRaw &&
        coNameRaw !== '全部应用' &&
        coNameRaw !== '真机应用' &&
        (fn === 'freezeRealApp' || fn === 'lockApp' || fn === 'unfreezeRealApp')
      ) {
        try {
          const { resolvePkgDisplayName } = await import('./jealousy-lock');
          coName = await resolvePkgDisplayName(coNameRaw);
        } catch {
          coName = coNameRaw;
        }
      }
      const continueCo = !!coVerb && !!bubbleCoalesce && bubbleCoalesce.verb === coVerb;
      if (coVerb && !continueCo) bubbleCoalesce = { verb: coVerb, names: [] };
      const coalesceActive = !!coVerb && !!bubbleCoalesce;
      if (coalesceActive && coName) bubbleCoalesce!.names.push(coName);
      if (!coVerb) bubbleCoalesce = null; // 非冻结类工具中断连续批次：后续冻结另起一条气泡
      // v6.2 同签名重复 >=2 次：pending 气泡也不再发（上一条 done 气泡还在，不刷屏）
      let preRepeat = 0;
      try {
        preRepeat = toolRepeatSig.get(`${fn}:${JSON.stringify(args)}`) ?? 0;
      } catch {
        /* ignore */
      }
      if (opts?.sessionKey && actionText && preRepeat < 2) {
        if (coalesceActive && continueCo) {
          // 批量进行中：只更新同一条气泡（绝不每冻一个刷一条）
          updateLastToolStatus(opts.sessionKey, {
            title: coalescedBubbleTitle(charName, bubbleCoalesce!.verb, bubbleCoalesce!.names, 'pending'),
            status: 'pending',
            label: `${bubbleCoalesce!.verb}应用`,
          });
        } else {
          pushToolStatusBubble(opts.sessionKey, { title: `${charName}正在${actionText}...`, status: 'pending', label: toolPillLabel(fn, actionText) });
        }
      }
      // v2.4.46→v2.4.47 防死锁推迟（现仅切回类）：切回瞬间 Cove 自身被拉回前台——
      // Activity 重建 / WebView 重载会把整个工具轮杀死（后续 fcRequest 与文字投递
      // 全部死在半路 = 「彻底没有任何回复」的直接根因）。改为：回乐观受理结果让
      // 模型继续把宣布动作的话说完 → 文字投递完成后由 chat-stream-store 排进投递
      // 队列尾部真实执行（runDeferredForegroundTools）。
      // lockApp/freezeRealApp 已移出推迟清单（isForegroundDisruptiveTool 收窄）：
      // 锁定只写原生锁定状态不重载 WebView，轮内走下方正常执行链——状态第一时间
      // 落盘，切后台/长连接断开造成的推迟执行死锁彻底消失。
      if (isForegroundDisruptiveTool(fn)) {
        deferredCalls.push({ fn, args });
        // 语义记账：推迟执行已认领——确定性兜底不再代执行（防双执行）
        for (const sem of semanticActionOf(fn, args)) detSatisfied.add(sem);
        if (opts?.sessionKey && actionText) {
          updateLastToolStatus(opts.sessionKey, {
            title: `${charName}回复送达后就${actionText}`,
            status: 'pending',
            label: toolPillLabel(fn, actionText),
          });
        }
        convo.push({
          role: 'tool',
          tool_call_id: call.id ?? '',
          content:
            '【成功】操作已受理：将在你这条回复完整送达给机主之后立即自动执行（切回聊天/锁定应用会在那一刻瞬间发生）。请继续按你的人设向机主宣布你马上要做什么（例如「我这就把你抓回来」「这个软件我现在就给你锁了」），自然地把话说完收尾，不要等待或复述执行结果，也不要输出工具名。',
        });
        // 工具轮后台接力：推迟受理也同步进 payload（隐藏瞬间 beacon 带上这条受理状态）
        syncFcRelayPayload(opts?.sessionKey, convo);
        continue;
      }
      // 工具轮后台接力·执行中标记：工具开跑瞬间先把「正在执行 X」写进接力 payload——
      // 隐藏瞬间若工具仍在途（原生桥回调随 JS 冻结丢失），beacon 也带着这条状态；
      // 工具完成后下方 syncFcRelayPayload(convo) 会用真实结果覆盖它。
      syncFcRelayPayload(opts?.sessionKey, convo, actionText || fn);
      let result: string;
      try {
        // 任务B 指令式记忆判定：mcp_kg_memory 写入带上机主原话（viaUserText）——
        // 「记住XX/记入知识图谱」类下令 → 确认弹窗带「机主指令」徽标
        const execArgs = fn === 'mcp_kg_memory' ? { ...args, viaUserText: lastUserMsg } : args;
        result = await withTimeout(execWebTool(fn, execArgs), TOOL_EXEC_TIMEOUT_MS, '工具执行超时（120s）');
      } catch (e) {
        result = `【失败】${e instanceof Error ? e.message : '执行异常'}`;
      }
      // v2.11 语义动作记账：模型自己执行过的动作不再由确定性兜底重复执行。
      // v2.4.1 根修（机主实测「锁应用要说两三遍才锁上」）：旧版只要模型【调过】
      // 对应工具就标 detSatisfied——哪怕工具执行【失败】（应用名没匹配上/参数错），
      // 确定性兜底被永久跳过，锁没锁上只能靠用户再问两三遍。现在只有工具【成功】
      // 才记账；失败后模型若放弃（回纯文本），detReady 立即接管、用指令里解析出的
      // 正确应用名代为重锁，一次话术闭环。
      const toolSucceeded = !result.startsWith('【失败】');
      if (toolSucceeded) {
        // v6.2 同签名重复计数（参数完全相同的重复调用；批量多参数调用不计入）
        try {
          const sig = `${fn}:${JSON.stringify(args)}`;
          toolRepeatSig.set(sig, (toolRepeatSig.get(sig) ?? 0) + 1);
        } catch {
          /* 序列化异常不计 */
        }
        for (const sem of semanticActionOf(fn, args)) detSatisfied.add(sem);
      }
      // v2.2 需求三：工具执行后更新气泡为 done/fail（[角色名]已[动作] / [角色名]尝试[动作]失败了）
      // v2.4 批量合并：连续冻结/解冻更新同一条气泡，最终态为合并文案（如「已冻结微信、QQ、电话等 16 个应用」）
      // v6.2 同签名重复 >=2 次后不再推新气泡（已有同款气泡，再推只会刷屏）
      let repeatCount = 0;
      try {
        repeatCount = toolRepeatSig.get(`${fn}:${JSON.stringify(args)}`) ?? 0;
      } catch {
        /* ignore */
      }
      if (opts?.sessionKey && actionText && repeatCount < 2) {
        const isFail = result.startsWith('【失败】');
        if (coalesceActive && bubbleCoalesce && bubbleCoalesce.names.length > 1) {
          updateLastToolStatus(opts.sessionKey, {
            title: coalescedBubbleTitle(charName, bubbleCoalesce.verb, bubbleCoalesce.names, isFail ? 'fail' : 'done'),
            status: isFail ? 'fail' : 'done',
          });
        } else {
          updateLastToolStatus(opts.sessionKey, {
            title: isFail ? `${charName}尝试${actionText}失败了` : `${charName}已${actionText}`,
            status: isFail ? 'fail' : 'done',
          });
        }
      }
      // v6.2 重复调用抑制：同签名成功 >=2 次 → 工具结果末尾附系统指令逼模型收尾
      //（不再重复调用同一个工具——卡片/气泡也不会再发）
      let resultOut = result;
      if (repeatCount >= 2) {
        resultOut += `\n（系统提示：这个工具你本轮已用完全相同的参数成功调用了 ${repeatCount} 次，结果都是一样的。不要再重复调用它——立刻用你已拿到的结果，按人设向机主收尾汇报。）`;
      }
      convo.push({ role: 'tool', tool_call_id: call.id ?? '', content: resultOut.slice(0, 8000) });
      // 工具轮后台接力：工具结果落定即同步进 activePayloads（隐藏瞬间 beacon 带工具状态）
      syncFcRelayPayload(opts?.sessionKey, convo);
    }
  }
  // 轮数用尽：强收一次不带工具的汇报（不让机主等一轮空气）；v3.2 原始输出同样过重写闸
  convo.push({ role: 'user', content: '（系统提示：已达工具调用轮数上限。请直接向机主汇报目前的执行结果，不要输出工具名或日志格式。）' });
  try {
    const fin = await fcRequest(convo, [], config);
    const finalText = await rewriteRawOutputOnce(convo, config, typeof fin.content === 'string' ? fin.content : '', rewriteState, shouldAbort);
    return withDeferred({ text: stripJsonToolCalls(cleanToolLogs(finalText)) ?? '', usedTools });
  } catch {
    return { text: '', usedTools };
  }
}
