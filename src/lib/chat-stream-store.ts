'use client';

/**
 * 全局聊天流式请求总线（微信 / QQ / 信息 App 共用）。
 *
 * 把「发送消息 → 请求 AI 回复 → 接收流式数据 → 落盘聊天记录」的完整生命周期
 * 从聊天页组件中解耦出来，由本模块（页面之外的全局单例）管理：
 *
 * 1. 用户发送消息后，请求由 beginChatStream 在全局发起并接收流式数据；
 * 2. 退出聊天页 / 退出 App 不会中断请求（流与 React 组件生命周期完全解耦，
 *    读流循环跑在本模块的异步函数里，不依赖任何组件存活）；
 * 3. 重新进入聊天页时，useChatStream 读到该会话的流状态继续渲染（流式期间只显示「正在输入」，
 *    已收到的分段消息由各 App 经 onSegment 解析成真实消息逐条投递落盘，与页面是否存活无关）；
 * 4. 回复条数 >1 时按「边接收边逐条显示」分段：分段器每凑齐一条完整句子立刻回调 onSegment
 *    投递上屏（不设硬上限，一句一条绝不挤压），收尾剩余的一段经 finalize 的 result.tail 交付；
 * 5. 请求完成或失败后，由发起方注册的 finalize 回调把剩余消息写入
 *    对应角色的聊天记录（各 App 自己的 loadMsgs/saveMsgs，消息类型与错误文案按 App 区分），
 *    并广播 chat-stream-finalized 事件供会话列表刷新预览；
 * 6. 角色隔离：以 sessionKey（如 wx:<contactId> / qq:<contactId> / sms:<storageKey>）为键，
 *    每个会话同一时刻最多一条流（isChatStreaming 防重入），不同角色 / 不同 App 的流互不影响；
 *    人设 system 消息仍由各 App 在发送时组装后随 messages 传入（本模块原样透传，不感知人设）。
 *    唯一例外（40-B 多账号 AI 认知隔离）：主账号下发起请求前，把「用户的小号」聊天摘录 digest
 *    以附加段落追加进首条 system 消息末尾（computeAltAccountsDigest → mergeAltDigestIntoMessages），
 *    覆盖经本总线发起的全部会话（wx/qq 私聊与群聊、信息联系人会话、信息小助手会话、社交/退圈后台流）；
 *    小号/匿名号侧与电话通话（服务端 persona 直调）不注入。
 * 7. 回复条数（v74：删除条数不足自动补发循环）：条数指令（min~N 弹性区间：选 3 发 2~3、
 *    选 5 发 3~5，下限 replyMinTarget = max(2, ceil(N×0.6))）由各 App 注入人设 system
 *    消息，发几条完全交给生成端自然掌握（有话多发、没话少说）。v73 曾在本模块加过
 *    「首轮流结束后数分段数、不足下限就注入『继续说完』指令补轮流」的客户端兑底——机主
 *    实测补发内容与已上屏消息容易重复、前后接不上（v2.1 删补发时也是同样的复读问题），
 *    v74 按机主要求再次删除。保留：①首轮零产出抢救（一条都没上屏时补一轮，不存在重复）；
 *    ②收尾放出 scanner 剩余段（held 里扣住的碎句/尾段，不 finish 会丢最后一句）。
 *    单条模式、换号中止不补。
 *
 * 响应格式：/api/chat 返回 text/plain 纯文本增量流（服务端已把上游 SSE 解析为纯文本），
 * 客户端按「字节累积 = 已收内容」处理；上游不可达 / directOnly 时回退浏览器直连
 * （directChatStream，SSE 解析），失败文案与各 App 原有错误处理保持一致。
 * 未配置 API（无 Key 且默认官方地址）时客户端直接走内置模型，不发无效请求。
 */

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ApiConfig } from '@/lib/ios/store';
import { useSettings } from '@/lib/ios/store';
import { apiChainOf } from '@/lib/api-fallback';
import { safeLlmFetch } from '@/lib/ios/api-circuit-breaker';
import { directChatStream, isPrivateApiUrl } from '@/lib/ios/direct-api';
import { createReplySegmentScanner, replyMinTarget } from '@/lib/reply-count';
// v2.3.0 F-11：裸 JSON 工具调用提取/剥除（segSink 投递关口拦截 + finalize 代执行）
import { extractJsonToolCalls, stripJsonToolCalls, looksLikePartialToolJson, stripTrailingPartialToolJson } from '@/lib/ios/json-tool-calls';
// 深度思考：流式统一剥离 [思考]…[/思考] 块（正文/分段器只见纯正文，思考内容单独收集交 finalize）
import { createThinkFilter } from '@/lib/deep-think';
import { describeImagesAuto } from '@/lib/vision-client';
import { clearDeliverBoundary, isAiDelivering, scheduleAiDelivery } from '@/lib/ios/ai-delivery';
import type { FcMessage } from '@/lib/ios/phone-tools';
import { charReqDecisionOnlyOf, charRequestOnlyOf, loadBlock, type BlockApp } from '@/lib/ios/block-state';
// 40-B 多账号 AI 认知隔离：主账号（该 App 当前账号为大号）下计算「用户的小号」聊天摘录并合并进人设 system 消息
import {
  getAccountById,
  getAccounts,
  getActiveAccountIdFor,
  MAIN_ACCOUNT_ID,
  parseScopedKey,
  type AccountApp,
} from '@/lib/ios/accounts';
// 大号侧「小号是我」披露检测（用户规则一/二：账号关联记忆）与主号侧事件记忆碎片
// v70 开机提速：记忆库改为用时动态 import（本模块被 PhoneShell 开机链路引用，
// 静态 import 会把 3300+ 行的 lib/memory 拖进首屏关键路径；下列用法均在异步流式回调里，懒加载无感知）
// X论坛匿名小号「揭秘时刻」：私聊里说破「那是我小号」→ 关联记忆 + 持久披露标记
// v70 开机提速：论坛模块同为用时动态 import（forum/core 2100+ 行，不该进开机关键路径）
import { localDB } from '@/lib/ios/db';
import { buildAltAccountsSection } from '@/lib/ios/persona';
import { cachedOwnerName } from '@/lib/ios/contacts-store';
// 第十六轮：AI 情绪系统（用户消息打点→情绪变化）+ 作息记忆（活跃时间直方图）
import { noteUserMsgMood } from '@/lib/ios/ai-mood';
import { noteUserEmotion } from '@/lib/ios/user-mood';
import { noteUserReply, noteUserActivityHeat } from '@/lib/ios/anxiety';
import { noteJealousyEngagement } from '@/lib/ios/jealousy-lock';
import { noteActive } from '@/lib/ios/routine';
import { noteGlobalEngagement } from '@/lib/ios/session-active';

/** 会话键 → 账号所属 App（v2 per-app 账号）：wx:* → 微信、qq:* → QQ、其余（sms 开头与 assistant 等历史键）→ 信息 */
function streamAppOf(sessionKey: string): AccountApp {
  if (sessionKey.startsWith('wx:')) return 'wx';
  if (sessionKey.startsWith('qq:')) return 'qq';
  return 'sms';
}

/** 会话键 → 私聊联系人 id（wx:<cid> / qq:<cid> / sms:c:<cid>）；群聊（wx:group:* / qq:group:*）、
 *  小助手（sms:assistant）及其他非联系人会话返回 null——披露检测/记忆只针对与 AI 角色的私聊 */
function streamContactIdOf(sessionKey: string): string | null {
  if (sessionKey.startsWith('sms:c:')) return sessionKey.slice('sms:c:'.length);
  const m = /^(wx|qq):(.+)$/.exec(sessionKey);
  if (!m) return null;
  return m[2].startsWith('group:') ? null : m[2];
}

// ---------------- 公开类型 ----------------

export type ChatStreamStatus = 'streaming' | 'done' | 'error';

/** 单条流的状态（不可变对象：每次更新都替换引用，可安全用作 useSyncExternalStore 快照） */
export interface ChatStreamState {
  /** 会话键：wx:<contactId> / qq:<contactId> / sms:<storageKey> */
  sessionKey: string;
  /** AI 回复消息 id（最终落盘沿用，页面渲染 key 用） */
  aiMsgId: string;
  /** 已接收的完整内容（流进行中不更新、结束时一次性写入；不再用于流式气泡展示） */
  content: string;
  status: ChatStreamStatus;
  /** status==='error' 时的友好错误文案（各 App 落盘时按自己的格式包裹） */
  error?: string;
  /** 流开始时间（= 用户消息发出时刻，落盘时作为消息时间） */
  startedAt: number;
  /** 本次流请求的回复条数（>1 时按「边接收边逐条显示」分段投递，N 为上限） */
  replyCount?: number;
  /**
   * 识图失败提示（本轮图片交给识图模型失败时展示；只作系统提示，
   * 不进对话上下文、不当角色台词、不影响本轮之后的聊天）
   */
  visionNotice?: string;
  /**
   * 深度思考实况（B2）：流式接收期间已收集的 [思考] 块内容（undefined = 本轮未输出思考块）。
   * 首个思考增量立刻上屏、后续 150ms 节流合并推送；配合 thinkDone 驱动三端
   * 「正在深度思考…」脉动动效 → 「已深度思考（点击展开）」两阶段展示；
   * 流结束后随状态保留到投递完成，与落盘消息的 thinking 字段无缝衔接。
   */
  liveThink?: string;
  /** 思考阶段是否已结束（true = 正文已开始流出或流已收尾，实况卡切「已深度思考」态） */
  thinkDone?: boolean;
}

export interface ChatPayloadMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  /** v75：源消息 ID（真实落库消息携带；系统事件注入的合成 user 消息无 id）。
 *  noteEngagement 靠它区分「用户真实新回复」与「旧消息重放/系统事件伪装」——
 *  焦虑引擎的 lastUserAt 绝不能被合成消息或重放历史污染（否则 AI 幻觉「你终于回我了」） */
  id?: string;
}

/** 本轮识图输入：用户随消息发送的图片（data URL）+ 随图文字（可为空） */
export interface ChatVisionInput {
  images: string[];
  text: string;
  /** fix3-8 发送者称呼（可选）：群聊传发出图片的成员名（机主行传机主名）——
   *  识图描述上下文行标注「谁发的图片」，防群聊里把机主发的图说成 AI 自己发的；
   *  缺省沿用「我」（单聊=机主本人，行为不变） */
  speakerLabel?: string;
  /** v2.4.5 回看旧图标记：用户让 AI「再看看之前发的那张图」时，图片是历史的旧图
   *  而非刚刚新发——注入文案改为「翻看旧图」口径，防 AI 误当新图回应
   *  （机主实测：隔天 AI 突然说「你发过来的这三张图我也看到了」，把旧图当新收到的图） */
  revisit?: boolean;
}

/** finalize 结果：流结束（成功/失败）后的最终数据 */
export interface ChatStreamResult {
  aiMsgId: string;
  /** 流式接收的完整内容（可能为空串：由各 App 决定空回复兜底文案） */
  content: string;
  /**
   * 深度思考：本轮 [思考]…[/思考] 块收集到的思考过程（未开启/未输出时为 undefined）；
   * 各端挂到本轮第一条 AI 文本消息的 thinking 字段（渲染为气泡上方可折叠的思维链卡片）
   */
  thinking?: string;
  /**
   * 未随 onSegment 放出的最后一段：回复条数 >1 时 = 第 N 条（分段器已按上限留出，
   * 可能包含溢出合并的后续句子；空串 = 流中分段已全部投递）；单条模式 = 完整 content。
   * 各 App 的 finalize 只处理 tail（多条模式）/ content（单条模式），与流中已投递分段不重不漏。
   */
  tail: string;
  /** 失败原因（status==='error' 时存在） */
  error?: string;
  /** 流开始时间（消息 time 字段用） */
  startedAt: number;
}

export interface BeginChatStreamOptions {
  sessionKey: string;
  aiMsgId: string;
  /** 完整请求消息（system 人设在最前 + 上下文），本模块原样透传给 /api/chat 与浏览器直连 */
  messages: ChatPayloadMessage[];
  apiConfig: ApiConfig;
  /**
   * 回复条数（>1 时启用）：本次要求 AI 连发多条消息（N 是上限不是任务），
   * 本模块按「边接收边逐条显示」处理——每凑齐一条完整消息立刻回调 onSegment，
   * 并抬高 max_tokens 下限防止多条被截断；最后一条经 finalize 的 result.tail 交付。
   */
  replyCount?: number;
  /**
   * 流中分段回调（回复条数 >1 时启用）：分段器每凑齐一条完整消息（边界出现、标记闭合）
   * 立刻回调一次，各 App 在此把该段解析成真实消息排队逐条投递上屏（边接收边逐条显示，
   * 不存在先全文后消失的流式气泡）；退出页面后本回调照常触发（模块层运行）。
   */
  onSegment?: (segment: string) => void;
  /**
   * 本轮识图输入（可选）：用户在聊天里发送的图片。提供时先用「设置 › 识图模型」
   * 把图片转成文字描述，再作为上下文交给聊天模型；识图模型只负责看图，
   * 最终回复由聊天模型生成；未配置识图模型 / 识图失败不影响文字聊天。
   */
  vision?: ChatVisionInput;
  /**
   * 识图成功回调（可选）：desc = 本轮全部图片的完整描述文本（多张时为按「图N：」分行的逐张描述）。
   * 各 App 在此把描述拆分写进对应图片消息持久化（img.desc，多图用 vision-client 的
   * splitVisionDesc(desc, images.length) 对应各图），之后的聊天历史 AI 都能读到图片内容，
   * 不再只剩「[图片]」占位；与页面是否存活无关（模块层调用）。
   */
  onVision?: (desc: string) => void;
  /**
   * 流结束（成功或失败，恰好一次）后把最终 AI 消息写入该角色的聊天记录。
   * 由各 App 在发起时提供：内部使用该 App 的 loadMsgs/saveMsgs 与消息类型，
   * 不依赖任何组件存活（页面已退出也能正确落盘）。
   */
  finalize: (result: ChatStreamResult) => void;
  /** 角色名（工具状态气泡文案用，如"谢予安打开了网易云音乐"）；缺省=AI */
  charName?: string;
}

// ---------------- 40-a 拉黑第二层兜底 ----------------

/**
 * 从 sessionKey 解析参与拉黑的会话（wx:<contactId> / qq:<contactId> / sms:c:<contactId>）；
 * 群聊（wx:group: / qq:group:）、小助手（sms:assistant）及其他非联系人会话返回 null（不参与拉黑）。
 * 拉黑状态按 App × 联系人 ID 隔离，这里的解析与各 App 的会话键同源同义。
 */
function blockSessionOf(sessionKey: string): { app: BlockApp; contactId: string } | null {
  // 群聊会话无拉黑关系天然放行（拉黑按 App × 单联系人 ID 隔离，群成员不参与拉黑）；
  // AI 助手会话同理（sms:assistant / assistant）：助手是系统侧角色，不进入「角色 ↔ 用户」拉黑图谱
  if (sessionKey.startsWith('wx:group:') || sessionKey.startsWith('qq:group:')) return null;
  if (sessionKey === 'sms:assistant' || sessionKey === 'assistant') return null;
  if (sessionKey.startsWith('sms:c:')) return { app: 'sms', contactId: sessionKey.slice('sms:c:'.length) };
  if (sessionKey.startsWith('sms:')) return null; // 其余 sms 键（历史助手兼容等）不参与拉黑
  const m = /^(wx|qq):(.+)$/.exec(sessionKey);
  return m ? { app: m[1] as BlockApp, contactId: m[2] } : null;
}

/**
 * 每会话已打点的最后一条真实用户消息 ID（v75）：同一 ID 只打点一次——
 * 系统事件回合/重新生成等重放历史的路径，末尾 user 消息是旧消息，不得再刷新
 * 「用户刚回复」状态（防焦虑引擎 lastUserAt 被虚假刷新、追发倒计时被误取消）。
 */
const notedUserMsgIds = new Map<string, string>();

/**
 * 第十六轮：用户发言打点（每轮聊天一次）——
 * - 作息记忆：noteActive()（全局活跃直方图，群聊/助手也计——机主在用手机）；
 * - AI 情绪：仅 1:1 会话（blockSessionOf 解析出联系人）→ noteUserMsgMood(cid, 本轮最后一条用户消息文本)；
 * - v49 功能四：用户情绪感知 → noteUserEmotion(cid, 同一条文本)——检测用户低落/兴奋/生气，
 *   注入【对方此刻的状态】块让 AI 自动切换安抚/共庆/哄模式（与 AI 自己的情绪互补）；
 * - v51 焦虑值：noteUserReply(cid, app, 文本)——用户回复即安抚（-45 再叠加上下文增减），
 *   并重置未回复计时（焦虑消息按最近聊天所在 App 投递）。
 *
 * v75 修复「赛博幻觉」（严重错误判定：用户没回任何消息，AI 却说「你终于回我了」）：
 * - 只认**带 id 且从未打点过**的真实落库用户消息：
 *   ① 系统触发回合（拍一拍/排队补跑/重新生成等）把 sysEvent 以 role:'user' 注入上下文，
 *      旧实现会把它（或重放的旧历史消息）当成「用户刚回复」→ 焦虑 lastUserAt 被虚假刷新、
 *      追发倒计时被误取消——现在无 id 的合成消息直接跳过，同 id 的旧消息不重复打点；
 *   ② AI 自己的消息（role peer/assistant）永远不会被当成用户输入；
 *   ③ 流式中排队的真实新回复（新 id）照常打点，行为不变。
 */
function noteEngagement(sessionKey: string, messages: ChatPayloadMessage[]): void {
  try {
    noteActive();
    // v1.9.29 焦虑v2③：用户真实消息按「星期×小时」落桶——热力图驱动 workbusy/active 相位
    // （「TA 平时这个点在上班很少回」/「平时很活跃突然安静才可疑」）
    noteUserActivityHeat();
    const bs = blockSessionOf(sessionKey);
    if (!bs) return;
    // v6.3 sense-final 会话活跃心跳：网页三端聊天发消息 = 机主与 TA 真实互动（吃醋 tick
    // 触发前的会话活跃门 + 联系人隔离判定共用；50 分钟误触发根修的网页侧点位）
    noteGlobalEngagement(bs.app, bs.contactId);
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg?.role === 'user' && typeof msg.content === 'string' && msg.content.trim()) {
        // v75：无 id = 系统事件等合成注入（不是用户真实发送的话）→ 跳过继续向前找真实消息
        if (typeof msg.id !== 'string' || !msg.id) continue;
        // v75：同 id 已打点过（旧消息重放：系统触发回合/重新生成等）→ 绝不再次当作「刚回复」
        if (notedUserMsgIds.get(sessionKey) === msg.id) return;
        notedUserMsgIds.set(sessionKey, msg.id);
        noteUserMsgMood(bs.contactId, msg.content);
        noteUserEmotion(bs.contactId, msg.content);
        noteUserReply(bs.contactId, bs.app, msg.content);
        // v1.9.19 吃醋锁：记录最近私聊会话 + 检测「去看剧/刷视频后消失」意图（触发 B）
        noteJealousyEngagement(bs.contactId, bs.app, msg.content);
        // v6.6 chat-lock：机主真实回复计数（被锁聊天时回满 N 条自动放人；动态 import 防环）
        try { void import('./ios/chat-lock').then((m) => m.noteChatLockReply(bs.app, bs.contactId)).catch(() => null); } catch { /* 静默 */ }
        // v2.7 承诺违约追踪：聊天流打点（「就刷十分钟/最后一把」类口头承诺入账本；
        // 动态 import 防依赖环，解析失败/SSR 一律静默，绝不影响聊天主流程）
        try { void import('./ios/promise-ledger').then((m) => m.notePromiseFromChat(bs.contactId, bs.app, msg.content)).catch(() => null); } catch { /* 静默 */ }
        // v6.4 安全词检测（机主令优先级第一：安全词>睡前>查岗>闲聊）：命中 →
        // decision-gate noteSafewordHit（解锁全部+清决策队列+90s 抑制窗+TA 的回应）。
        try { void import('./ios/decision-gate').then((m) => m.noteSafewordHit(msg.content)).catch(() => null); } catch { /* 静默 */ }
        return;
      }
    }
  } catch {
    /* 打点失败绝不影响聊天 */
  }
}

// ---------------- 40-B 小号认知摘录（多账号 AI 认知隔离） ----------------

/**
 * 需求「二/三/四」（AI 认知隔离）的注入实现（v2：单库 + 键作用域 + per-app 账号）：
 * - 某 App 当前账号为大号（main）时发起聊天，把用户各小号/匿名号与 AI 的聊天记录摘录算成 digest，
 *   追加进本轮人设 system 消息（persona.buildAltAccountsSection 的固定规则文案 + 摘录），
 *   AI 因此能回答大号用户问起小号的事（信息来源=小号与 AI 的聊天记录）；
 * - 小号/匿名号侧聊天不注入（getActiveAccountIdFor(app) 非 main → null）：AI 对小号是陌生人，
 *   也绝不反向泄露大号记忆——digest 只从小号作用域键单向读出；
 * - 数据源（v2）：主库 localDB 的 kv store 一次 getAll 拿全部原始行（各账号键带 `--{id}` 后缀），
 *   按 accounts.parseScopedKey 解析 {base, accId} 归属账号；联系人名字映射用共享库 contacts store；
 * - 每轮最多计算一次（runStream 内、构建请求前），IndexedDB 读很快；失败→null 零注入，
 *   不影响本轮聊天。电话通话走服务端 persona 直调（不传 ctx.altAccountsDigest）→ 不注入，行为零变化。
 */

/** 小号/匿名号作用域键内聊天记录的 kv 裸键前缀（与 idb-kv 迁移清单同源；sms- 为更早版本遗留键） */
const ALT_CHAT_KEY_PREFIXES = ['wx-chat-msgs:', 'qq-chat-msgs:', 'ios-chat-msgs:', 'sms-chat-msgs:'] as const;
/** 信息 App 内置 AI 小助手会话（精确键） */
const ALT_ASSISTANT_KEY = 'ios-chat-assistant-msgs';
/** 每账号摘录的最大消息条数（跨会话合并取最新） */
const ALT_DIGEST_MAX_MSGS = 24;
/** 单条摘录文本最大长度（超出截断，防长图描述/长句撑爆 prompt） */
const ALT_DIGEST_MSG_MAX_CHARS = 80;
/** digest 总字符上限（多小号兜底，超出截断） */
const ALT_DIGEST_MAX_CHARS = 2400;

/** 摘录条目（mine=true=小号侧发出；peer=该会话对方角色名；time=消息时间戳；app=来源平台标注） */
interface AltDigestEntry {
  time: number;
  mine: boolean;
  peer: string;
  text: string;
  app: string;
}

/** 单条消息 → 摘录条目；不参与 AI 上下文的消息（撤回/错误/系统行/通知/拉黑卡等）与空消息返回 null。
 *  消息形状三端兼容：role me|user|self=小号侧，其余（peer/assistant/…）=对方；文本取 text|content。
 *  appLabel：会话所在平台（微信/QQ/信息，用户规则四：添加来源要说对，不能猜） */
function altDigestEntryOf(raw: unknown, peer: string, appLabel: string): AltDigestEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.recalled === true || m.error === true) return null;
  const kind = typeof m.kind === 'string' ? m.kind : '';
  // 与各 App 历史上下文同口径：系统提示/通知行/拉黑卡/群邀请卡/通话卡不进上下文，摘录同样排除
  if (kind === 'sys' || kind === 'notice' || kind === 'blockreq' || kind === 'groupcard' || kind === 'call') return null;
  const mine = m.role === 'me' || m.role === 'user' || m.role === 'self';
  const time = typeof m.time === 'number' && m.time > 0 ? m.time : 0;
  let text = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
  text = text.trim();
  // 好友验证消息/打招呼不是聊天内容（用户规则五）：加好友过程消息区分标注——加进摘录但绝不当作
  // 「小号说过的话」（添加成功提示纯系统行直接丢弃）；AI 只能说「TA 加我时验证消息写的是…」
  const fr = typeof m.fr === 'string' ? m.fr : '';
  if (fr === 'added') return null;
  if (fr === 'apply') text = `[好友验证消息] ${text}`;
  else if (fr === 'greet') text = `[打招呼] ${text}`;
  if (text.startsWith('data:')) text = ''; // QQ 图片消息 content=dataURL：不出原始图，按 kind 出占位
  if (kind === 'image') {
    // 图片消息：有识图描述时带出内容（wx 端 content 恒为「[图片]」占位，desc 才是有效信息）
    const desc = (m.img as { desc?: unknown } | undefined)?.desc;
    if (typeof desc === 'string' && desc.trim()) text = `[图片]（图片内容：${desc.trim()}）`;
  }
  if (!text) {
    // 非文本消息按 kind 出占位/描述（与各 App 历史序列化占位口径一致；图片描述已在上方带出）
    if (kind === 'image') {
      text = '[图片]';
    } else if (kind === 'voice') {
      const v = m.voice as { transcript?: unknown; localText?: unknown } | undefined;
      const t = typeof v?.transcript === 'string' ? v.transcript.trim() : '';
      const l = typeof v?.localText === 'string' ? v.localText.trim() : '';
      text = t || l || '[语音]';
    } else if (kind === 'sticker') {
      const meaning = (m.stk as { meaning?: unknown } | undefined)?.meaning;
      text = typeof meaning === 'string' && meaning.trim() ? `[表情包：${meaning.trim()}]` : '[表情包]';
    } else if (kind === 'textcard') {
      const cardText = (m.card as { text?: unknown } | undefined)?.text;
      text = typeof cardText === 'string' && cardText.trim() ? `[文字图片]（卡片上写着：${cardText.trim()}）` : '[文字图片]';
    } else if (kind === 'redpacket') text = '[红包]';
    else if (kind === 'giftcard') text = '[礼物]';
    else if (kind === 'transfer') text = '[转账]';
    else if (kind === 'location') text = '[位置]';
    else if (kind === 'forward') text = '[转发消息]';
    else if (kind === 'family') text = '[亲属卡]';
    else return null; // 无文本且非已知类型：跳过
  }
  // 压成单行 + 截断（摘录是给 AI 看的上下文，不保留换行排版）
  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length > ALT_DIGEST_MSG_MAX_CHARS) text = `${text.slice(0, ALT_DIGEST_MSG_MAX_CHARS)}…`;
  return { time, mine, peer, text, app: appLabel };
}

/** kv 裸键（base）→ 会话对方角色名；非聊天键返回 null（联系人会话按 contactId 查共享联系人名映射） */
function altSessionPeerName(key: string, nameById: Map<string, string>): string | null {
  if (key === ALT_ASSISTANT_KEY) return '小助手';
  for (const p of ALT_CHAT_KEY_PREFIXES) {
    if (!key.startsWith(p)) continue;
    let id = key.slice(p.length);
    if (id.startsWith('c:')) id = id.slice(2); // 信息端会话键形如 c:<contactId>
    if (nameById.has(id)) return nameById.get(id) as string;
    return p === 'wx-chat-msgs:' ? '微信联系人' : p === 'qq-chat-msgs:' ? 'QQ好友' : '联系人';
  }
  return null;
}

/** kv 裸键（base）→ 来源平台标注（用户规则四：添加来源/在哪聊的要准，AI 不许猜）：
 *  微信键系→微信、QQ 键系→QQ、信息键系（含历史 sms-）→信息；其余返回 '' */
function altSessionAppLabel(key: string): string {
  if (key.startsWith('wx-chat-msgs:')) return '微信';
  if (key.startsWith('qq-chat-msgs:')) return 'QQ';
  if (key.startsWith('ios-chat-msgs:') || key.startsWith('sms-chat-msgs:')) return '信息';
  if (key === ALT_ASSISTANT_KEY) return '信息';
  return '';
}

/** 相对时间（小号摘录标题行用：最近一条消息距今多久） */
function altRelTime(ts: number): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}天前`;
  return `${Math.floor(diff / (30 * 86_400_000))}个月前`;
}

/**
 * 计算「用户的小号」聊天摘录 digest（仅在该 App 当前账号为大号时返回内容；否则/失败/无数据 → null）。
 * v2 单库：一次读主库 kv 全部原始行（各账号键带 `--{id}` 后缀），按 parseScopedKey 解析出的
 * 账号 id 归属；base 匹配聊天键前缀（或小助手精确键）的行即该账号的聊天消息；
 * 联系人名字映射用共享库 contacts（三端共享联系人，id→名字一次建全）。
 * 跨会话合并消息按时间倒序取最新 24 条；每账号一个块（标题行用注册表条目：小号名/匿名账号 + 号码），
 * 块间空行；无聊天记录的账号跳过；主库读取失败返回 null（零注入）。
 */
async function computeAltAccountsDigest(app: AccountApp): Promise<string | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return null;
  // 门控：仅该 App 当前账号为大号时注入（小号/匿名号侧 AI 与用户互为陌生人）
  const currentId = getActiveAccountIdFor(app);
  if (currentId !== MAIN_ACCOUNT_ID) return null;
  const alts = getAccounts().filter((a) => a && a.kind !== 'main' && a.id !== currentId);
  if (alts.length === 0) return null;
  // 主库一次 getAll 拿 kv 全部原始行（含各账号后缀键）+ contacts 全部记录
  let kvRows: { key: string; value: unknown }[];
  let contactRows: { id: string; name: string }[];
  try {
    const [kv, contacts] = await Promise.all([localDB.getAll('kv'), localDB.getAll('contacts')]);
    kvRows = kv as { key: string; value: unknown }[];
    contactRows = contacts as { id: string; name: string }[];
  } catch {
    return null; // 主库读取失败：本轮零注入，不影响聊天
  }
  const nameById = new Map<string, string>();
  for (const c of contactRows) {
    if (c && typeof c.id === 'string' && typeof c.name === 'string' && c.name.trim()) {
      nameById.set(c.id, c.name.trim());
    }
  }
  // 按账号收集摘录条目：键后缀归属小号账号 + base（裸键）匹配聊天键
  const altIds = new Set(alts.map((a) => a.id));
  const entriesByAcc = new Map<string, AltDigestEntry[]>();
  for (const row of kvRows) {
    if (!row || typeof row.key !== 'string' || !Array.isArray(row.value)) continue;
    const scoped = parseScopedKey(row.key);
    if (!scoped || !altIds.has(scoped.accId)) continue; // 大号原键/其他账号数据跳过
    const peer = altSessionPeerName(scoped.base, nameById);
    if (!peer) continue;
    const appLabel = altSessionAppLabel(scoped.base);
    const list = entriesByAcc.get(scoped.accId) ?? [];
    for (const raw of row.value) {
      const e = altDigestEntryOf(raw, peer, appLabel);
      if (e) list.push(e);
    }
    entriesByAcc.set(scoped.accId, list);
  }
  const blocks: string[] = [];
  for (const acc of alts) {
    const entries = entriesByAcc.get(acc.id) ?? [];
    if (entries.length === 0) continue; // 无聊天记录的账号跳过
    // 跨会话按时间倒序取最新 N 条，再按时间正序输出（对话自然阅读顺序）
    entries.sort((a, b) => b.time - a.time);
    const picked = entries.slice(0, ALT_DIGEST_MAX_MSGS);
    picked.sort((a, b) => a.time - b.time);
    // 标题行用注册表条目（小号名/匿名账号 + 手机号），摘录格式与 v1 完全一致；
    // C15：大号档账号（grade='main'，Task 33 引入）此前也被装进【用户的小号】标题下——
    // 标题补「（大号）」让 AI 知道这是用户的大号马甲（语义上不再是「小号」）
    const label =
      acc.kind === 'anon'
        ? '匿名账号'
        : (acc.name.trim() || '小号') + (acc.grade === 'main' ? '（大号）' : '');
    const phone = acc.phone ? `（${acc.phone}）` : '';
    const recent = altRelTime(picked[picked.length - 1].time);
    const lines = [`〔${label}〕${phone}与你的最近聊天${recent ? `（最近消息：${recent}）` : ''}：`];
    for (const e of picked) {
      // 每条带来源平台标注（微信/QQ/信息；用户规则四：AI 说「在哪加的/在哪聊的」必须准）：
      // 「用户（微信）：想你」=小号在微信说的；peer 行=你（AI）在那个平台回复的
      lines.push(`${e.mine ? '用户' : e.peer}${e.app ? `（${e.app}）` : ''}：${e.text}`);
    }
    blocks.push(lines.join('\n'));
  }
  if (blocks.length === 0) return null;
  let digest = blocks.join('\n\n');
  if (digest.length > ALT_DIGEST_MAX_CHARS) digest = `${digest.slice(0, ALT_DIGEST_MAX_CHARS)}…`;
  return digest;
}

/** 把 digest 段合并进请求消息：追加到首条 system 消息（人设 prompt）末尾；
 *  极端情况下请求里没有 system 消息（理论上不发生——人设/时间块恒在首位）时前置一条附加 system。 */
function mergeAltDigestIntoMessages(messages: ChatPayloadMessage[], digest: string): ChatPayloadMessage[] {
  const section = buildAltAccountsSection(digest);
  if (!section) return messages;
  const idx = messages.findIndex((m) => m.role === 'system');
  if (idx === -1) return [{ role: 'system', content: section }, ...messages];
  const out = messages.slice();
  out[idx] = { ...out[idx], content: `${out[idx].content}\n\n${section}` };
  return out;
}

// ---------------- 内部状态 ----------------

interface StreamRuntime {
  state: ChatStreamState;
  /** finalize 是否已执行（防止重复落盘） */
  finalized: boolean;
  /** 换号中止标记（abortStreamsByPrefix 预置）：onDelta 停止喂分段器、收尾跳过落盘与 payload 清理 */
  aborted: boolean;
}

/** 全部流（含已结束未清理的：留给页面重进时同步，超量后按时间淘汰） */
const streams = new Map<string, StreamRuntime>();
/** 进行中流的实际请求 payload（workMessages + effConfig）：pagehide 时上报服务端接力生成用（bg-turn） */
const activePayloads = new Map<string, { messages: ChatPayloadMessage[]; config: ApiConfig }>();
const subs = new Set<() => void>();
const finalizedSubs = new Set<(sessionKey: string) => void>();

/**
 * 新流开始前，若服务端还有关页期间生成中的接力回复，上报 cancel 让其作废：
 * 否则用户回到网页马上发新消息时，会先收到迟到的旧接力回复、再收到新回复（双回复）。
 * 尽力而为：发失败（如刚关页重开时序颠倒）也不影响本轮聊天，接力回复只会多到一条。
 */
function cancelBgRelay(sessionKey: string): void {
  try {
    void fetch('/api/chat/bg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'cancel', sessionKey }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // 同上：尽力而为
  }
}

function emit(): void {
  subs.forEach((fn) => fn());
}

function emitFinalized(sessionKey: string): void {
  finalizedSubs.forEach((fn) => {
    try {
      fn(sessionKey);
    } catch {
      // 监听器异常不影响其他监听器
    }
  });
}

/** 已结束的流最多保留 24 条（重进页面同步用），超出按开始时间淘汰最旧的 */
function evictFinished(): void {
  const finished = [...streams.entries()].filter(([, rt]) => rt.state.status !== 'streaming');
  const overflow = finished.length - 24;
  if (overflow <= 0) return;
  finished
    .sort((a, b) => a[1].state.startedAt - b[1].state.startedAt)
    .slice(0, overflow)
    .forEach(([key]) => streams.delete(key));
}

function patchState(rt: StreamRuntime, patch: Partial<ChatStreamState>): void {
  rt.state = { ...rt.state, ...patch };
  emit();
}

// ---------------- 流式请求执行（与页面生命周期无关） ----------------

/**
 * 用户聊天 API 是否处于「未配置」状态：API Key 为空，且地址为空或仍是内置默认官方地址。
 * 此状态下 /api/chat 代理必然失败（服务端要求填写 API Key）、浏览器直连必然被 CORS 拦截，
 * 白白多等 1~3 秒并制造控制台 403 噪音——v82：直接落「未配置」错误引导（内置模型已移除）。
 * 注意：Key 为空但地址是自定义网关时不算未配置（存在免 Key 的本地网关），仍走正常链路。
 */
function isApiUnconfigured(cfg: ApiConfig): boolean {
  if (cfg.apiKey.trim()) return false;
  const raw = cfg.baseUrl.trim();
  if (!raw) return true;
  try {
    return new URL(raw).hostname.toLowerCase() === 'api.openai.com';
  } catch {
    return false;
  }
}

async function runStream(rt: StreamRuntime, opts: BeginChatStreamOptions): Promise<void> {
  const { apiConfig, messages } = opts;
  // 流式分段器（回复条数 > 1 时启用）：边接收边切分，每凑齐一条完整句子立刻经 onSegment
  // 投递上屏（不设条数上限：回复几条由生成端决定，切分端一句一条、不把溢出句堆进最后一条）；
  // 原文只在本模块累计（raw），不写入展示状态 —— 流式期间页面只显示「正在输入」，
  // 不再有「先全文后消失」的流式气泡；分段与展示状态完全分离（流式和分条不改同一块状态）
  const multi = typeof opts.replyCount === 'number' && opts.replyCount > 1;
  // v2.4.46→v2.4.47 防死锁推迟清单（现仅 switchToChat）：工具轮把切回类工具推迟到
  // 文字全部投递落盘之后执行（lockApp/freezeRealApp 已收窄回轮内立即执行——写原生
  // 锁定状态不重载 WebView）。声明在函数体顶层——主 try 内的 FC 分支写入、主 catch
  // 之后的收尾门（!rt.aborted）读取；（曾两次放错层级——else 内/主 try 内——收尾
  // 读取 ReferenceError，浏览器 E2E 实测抓到）
  let fcDeferred: Array<{ fn: string; args: Record<string, unknown> }> | null = null;
  let fcConvo: unknown = null;
  // v2.3.0 F-11 流式关口拦截：模型把工具调用写成裸 JSON 文本流进来（非 tool_calls 通道）——
  // 分段器会把整段 JSON 当正文放出上屏（机主实测「显示 {"name": "switchToChat", …} 没反应」）。
  // segSink 投递关口先过 extractJsonToolCalls：整段就是 JSON 调用 → 扣下存 pendingJsonCalls
  // （finalize 前统一代执行，工具气泡照常）；混合段（正文里夹 JSON）→ 投递剥净后的正文。
  const pendingJsonCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  // v2.3.1 残缺 JSON 扣留缓冲：模型把工具调用 pretty-print 多行展开时，分段器会按
  // 换行把它撕成多条（`{` 一条 / `"name": "setRealAlarm",` 一条…），单条都不是完整
  // JSON → 提取不到 → 半截 JSON 逐条上屏（机主实测第二种裸 JSON 泄漏形态）。扣留
  // 判定：括号没配平 + 开头是 '{' 或含 "name"/"function" 键 → 先扣住拼下一段；
  // 拼到配平或流结束（finalize 冲刷：是工具调用就吃掉代执行，不是才放行上屏）。
  // v2.4.47 扩展：XML 标签形状同口径扣留（<getStepCount> 没等来闭标签、文尾停在
  // <getStepCoun 半个标签名上）——json-tool-calls 的 looksLikePartialToolJson
  // 已统一判定，机主实测「气泡打印 getStepCount 尖括号标签」的 XML 泄漏根修。
  let jsonHold = '';
  // v2.3.1 流中是否已有分段上屏（finalize 防重复重推的判据：混合回复的正文已上屏，
  // 剩余裸 JSON 代执行后绝不能再把净化全文重进分段器发一遍）
  let deliveredAnyText = false;
  const segSink = opts.onSegment
    ? ((seg: string): void => {
        let piece = seg;
        if (jsonHold) {
          piece = jsonHold + seg;
          jsonHold = '';
        }
        if (looksLikePartialToolJson(piece)) {
          jsonHold = piece; // 半截工具 JSON：扣住不上屏，等下一段拼齐
          return;
        }
        const calls = extractJsonToolCalls(piece);
        if (calls.length > 0) {
          const clean = stripJsonToolCalls(piece);
          if (calls.length > 0 && clean === null) {
            // 整段就是裸 JSON 工具调用：不上屏，转交 finalize 代执行
            for (const c of calls) pendingJsonCalls.push(c);
            return;
          }
          // 混合段：剥净后投递（v2.3.1 span 式剥除：内联拼在正文同行也能剥干净）
          if (clean) {
            deliveredAnyText = true;
            opts.onSegment?.(clean);
          }
          for (const c of calls) pendingJsonCalls.push(c);
          return;
        }
        // v2.4.47 零调用段也过一遍剥除再上屏：尾部抢救先收走调用后到的孤悬闭标签
        //（</getStepCount>）、空包裹壳（<function_call></function_call>）等残骸
        // 绝不上屏（旧版无调用时原文直投——XML 残余标签照样漏进气泡）
        const cleanPiece = stripJsonToolCalls(piece);
        if (cleanPiece === null) return;
        deliveredAnyText = true;
        opts.onSegment?.(cleanPiece);
      })
    : null;
  let scanner = multi && segSink ? createReplySegmentScanner(segSink) : null;
  // 深度思考剥离器：与分段器同源同生命周期（SDK 兜底重建时一并重建）；未输出 [思考] 块的
  // 会话零行为变化（纯透传），输出过则正文/思考两侧永不合流
  let thinkFilter = createThinkFilter();
  let thinkText = '';
  // 深度思考实况（B2）：liveThinkShown = 已向状态推送过思考增量；thinkDonePatched = 正文已开始
  // （思考阶段结束的相位切换只打一次）；推送按 150ms 节流合并，避免每个网络分片都触发全量重渲染
  let liveThinkShown = false;
  let thinkDonePatched = false;
  let lastLivePatchAt = 0;
  const LIVE_THINK_PATCH_MS = 150;
  // 条数多时消息总长更长：抬高 max_tokens 下限，防止多条连发被截断（代理与浏览器直连共用该配置）。
  // v2.2：N×120 → N×220（8 条档从 960 → 1760 tokens）——机主反馈「AI 有时一次只发一条」，
  // 下限系数已抬到 0.75、提示词区间更收紧，token 空间同步放宽让模型有足够余量发够下限条数。
  const effConfig =
    multi && opts.replyCount
      ? { ...apiConfig, maxTokens: Math.max(apiConfig.maxTokens, opts.replyCount * 220) }
      : apiConfig;
  /** 增量统一入口：原文累计 + 多条模式进分段器（立刻放出已凑齐的完整消息） */
  let raw = '';
  const onDelta = (delta: string): void => {
    // 换号中止（abortStreamsByPrefix）：不再喂原文/分段器——流中分段就此截断，
    // 旧账号会话不再产生新的投递（finalize 挡板只拦最后一条，不拦流中分段，这里补齐）
    if (rt.aborted) return;
    // 深度思考：[思考]…[/思考] 块在进正文/分段器之前剥走（思考内容不进气泡、不被切成分段）
    const tk = thinkFilter.push(delta);
    if (tk.thinking) {
      thinkText += tk.thinking;
      // 实况推送（B2）：首个思考增量立刻上屏（脉动「正在深度思考…」出现时机要快），
      // 后续增量按节流窗合并，避免高频分片拖慢气泡列表渲染
      const now = Date.now();
      if (!liveThinkShown || now - lastLivePatchAt >= LIVE_THINK_PATCH_MS) {
        lastLivePatchAt = now;
        liveThinkShown = true;
        patchState(rt, { liveThink: thinkText, thinkDone: false });
      }
    }
    if (!tk.text) return;
    // 思考结束、正文开始：实况卡相位切到「已深度思考（点击展开）」（只切一次）
    if (liveThinkShown && !thinkDonePatched) {
      thinkDonePatched = true;
      patchState(rt, { liveThink: thinkText, thinkDone: true });
    }
    raw += tk.text;
    scanner?.push(tk.text);
  };
  /**
   * 发起一轮流式请求并读完整条流（增量统一交给 onDelta）。
   * 服务器代理失败 / directOnly / 内网地址时回退浏览器直连（SSE 解析）；抛错交给调用方。
   * reqConfig：本轮实际使用的渠道（故障转移时逐个尝试；内网判定与直连都按该渠道自身地址算）。
   */
  const streamOnce = async (roundMessages: ChatPayloadMessage[], reqConfig: ApiConfig): Promise<void> => {
    const res = await safeLlmFetch(
      '/api/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: roundMessages,
          config: reqConfig,
        }),
      },
      { kind: 'chat' },
    );
    if (!res.ok || !res.body) {
      let detail = '';
      let directOnly = false;
      try {
        const data: unknown = await res.json();
        if (data && typeof data === 'object') {
          const rec = data as { error?: unknown; directOnly?: unknown };
          if (typeof rec.error === 'string') detail = rec.error;
          directOnly = rec.directOnly === true;
        }
      } catch {
        // 忽略解析失败
      }
      if (directOnly || isPrivateApiUrl(reqConfig.baseUrl)) {
        // 内网地址 / 服务器建议直连：改用浏览器直连流式请求（SSE 解析）；
        // 空回复不在此处兜底：finalize 由各 App 写入自己的兜底文案
        try {
          await directChatStream(reqConfig, roundMessages, onDelta);
        } catch (directErr) {
          // 公网地址直连也失败：保留服务器侧原因，便于区分地区限制还是 CORS 问题
          const directMsg = directErr instanceof Error && directErr.message ? directErr.message : '';
          if (!isPrivateApiUrl(reqConfig.baseUrl) && detail) {
            throw new Error(`${detail}；浏览器直连也不可用${directMsg ? `：${directMsg}` : ''}`);
          }
          throw directErr;
        }
      } else {
        throw new Error(detail || `请求失败（${res.status}）`);
      }
    } else {
      // 纯文本流（text/plain）：字节增量统一交给 onDelta（多条模式进分段器）
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        onDelta(decoder.decode(value, { stream: true }));
      }
    }
  };

  // ---- 40-B AI 认知隔离：主账号下注入「用户的小号」聊天摘录 ----
  // 每轮最多计算一次（IndexedDB 读很快）；非主账号/无小号数据/读取失败 → null，零注入零破坏。
  // 小号/匿名号侧不注入：AI 对小号是陌生人，摘录也绝不反向泄露大号内容。
  let baseMessages = messages;
  // v2 per-app 账号：由 sessionKey 推导所属 App（wx:/qq:/其余=sms），摘录/披露检测都按该 App 当前账号门控
  const accApp = streamAppOf(opts.sessionKey);
  const accBefore = getActiveAccountIdFor(accApp);
  try {
    const altDigest = await computeAltAccountsDigest(accApp);
    // 摘录读取窗口内该 App 发生换号（v2 切号不刷新页面）：本轮作废，绝不把旧账号上下文
    // 的回复落进新账号的会话。与 abortStreamsByPrefix 同口径清理（finalized 预置跳过落盘、
    // 移除流状态与 payload，防流状态卡在 streaming 阻塞该会话后续新回合；切号事件监听方
    // 通常已先行中止，此处为兜底幂等清理）：
    if (getActiveAccountIdFor(accApp) !== accBefore) {
      rt.finalized = true;
      rt.aborted = true;
      cancelBgRelay(rt.state.sessionKey);
      streams.delete(rt.state.sessionKey);
      activePayloads.delete(rt.state.sessionKey);
      emit();
      // v4.6.0：换号中止——同步撤销原生交接登记（旧账号会话不交接）
      noteStreamDoneNative(rt.state.sessionKey);
      return;
    }
    if (altDigest) baseMessages = mergeAltDigestIntoMessages(messages, altDigest);
  } catch {
    // 摘录失败不影响本轮聊天
  }
  // 摘录读取窗口内发生换号中止：本轮作废（与识图等待后的中止检查同口径）
  if (rt.aborted) return;

  // ---- 大号侧「小号是我」披露检测（用户规则一/二：账号关联记忆） ----
  // 主号私聊里用户发言命中「小号」披露表述 → ① 落账号关联（kv 设备级共享，幂等合并）+
  // 给每个关联小号预写全部四 App 的披露粘性标记（小号/电话侧下次来聊自动「认出」，免再亮明）；
  // ② 给当前联系人的【主号侧】记忆库补一条「用户亲口告知小号」事件碎片（持久化，AI 后续能自然提起）。
  // 仅主号 + 与 AI 角色的私聊；检测/写入任何失败都不影响本轮聊天（增强能力）。
  try {
    const linkCid = streamContactIdOf(opts.sessionKey);
    if (accBefore === MAIN_ACCOUNT_ID && linkCid) {
      const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
      const { memAddEventFragment, memDetectMainAltDisclosure, memLinkAltAccounts } = await import('@/lib/memory');
      const hitAltIds = memDetectMainAltDisclosure(lastUserText);
      if (hitAltIds.length > 0) {
        memLinkAltAccounts(linkCid, hitAltIds, lastUserText);
        // 机主称谓：联系人 App 机主真名优先（编辑自己后按最新），设置 profile 名仅兑底
        const ownerLabel = cachedOwnerName() || useSettings.getState().profile.name?.trim() || '机主';
        const altLabels = hitAltIds
          .map((id) => getAccountById(id)?.name?.trim() || '小号')
          .join('、');
        memAddEventFragment(
          linkCid,
          accApp,
          `${ownerLabel}亲口告知：「${altLabels}」是${ownerLabel}的小号——小号和大号都是${ownerLabel}本人（同一个人）`,
          { sourceTag: 'acc-link' },
        );
      }
      // 【X论坛匿名小号·揭秘时刻】聊天 App 小号系统没认领的「小号/那个帖子是我发的」表述
      // → 归论坛匿名账号（A 级帖子指向明确时优先级更高，不受聊天小号命中影响）：
      // 落持久披露标记 + 写关联记忆碎片——之后 AI 分享/聊到小号帖子的初始认知变成「TA本人」，
      // 态度可以转变（吃醋/调侃钓鱼）；默认（未说破）两号记忆完全隔离。
      try {
        const [{ detectForumAnonDisclosure, markForumAnonDisclosed }, { resolveAuthor, ANON_KEY }] =
          await Promise.all([import('@/lib/ios/forum-anon'), import('@/lib/forum/core')]);
        const anonHit = detectForumAnonDisclosure(lastUserText, hitAltIds.length > 0);
        if (anonHit) {
          const fresh = markForumAnonDisclosed(linkCid, anonHit);
          const ownerLabel2 = cachedOwnerName() || useSettings.getState().profile.name?.trim() || '机主';
          const anonName = resolveAuthor(ANON_KEY).name;
          if (fresh) {
            memAddEventFragment(
              linkCid,
              accApp,
              `${ownerLabel2}亲口向我承认：X论坛网友「${anonName}」其实是${ownerLabel2}本人的小号（匿名账号）——之前我一直以为是个陌生网友`,
              { sourceTag: 'forum-anon-link' },
            );
          }
        }
      } catch {
        // 论坛小号检测失败不影响本轮聊天
      }
    }
  } catch {
    // 检测/落盘失败不影响本轮聊天
  }

  /** 本轮实际发送的消息（识图成功后会被替换为「原图消息 + 图片描述」的组合） */
  let workMessages: ChatPayloadMessage[] = baseMessages;

  try {
    // 识图前置步骤（设置 › 识图模型；未配置 / 本轮无图片时跳过，文字聊天零影响）：
    // 识图模型只负责「看」——把图片转成描述，追加为一条 user 上下文消息；
    // 最终回复仍由聊天模型生成；识图失败展示系统提示（不进上下文、不当角色台词），本轮按无图片继续
    if (opts.vision && opts.vision.images.length > 0) {
      const visionConfig = useSettings.getState().visionConfig;
      // 第二十九轮「让 AI 知道上传的图片长什么样」：识图不再依赖用户配置——
      // describeImagesAuto（v1.9.25）：配置了识图模型走用户模型（失败降级聊天模型直识），
      // 未配置直接用聊天模型看图（渠道链含备用故障转移）；全部失败才回落「图片还在加载中」
      // 临时上下文（本轮按无图继续，不阻断聊天）
      try {
        const desc = await describeImagesAuto(visionConfig, { images: opts.vision.images, text: opts.vision.text });
        if (!desc) throw new Error('识图模型返回空内容');
        const n = opts.vision.images.length;
        // fix3-8 识图描述上下文行带发送者：群聊里是谁发的图片就说谁发了（speakerLabel），
        // 未传时维持「我」（单聊=机主本人），单数/复数两种既有句式均不变
        const speaker = opts.vision.speakerLabel || '我';
        // v2.4.5 回看旧图（revisit）：「翻看旧图」口径，防模型把历史图当成刚收到的新图回应
        const prefix = opts.vision.revisit
          ? `（${speaker}想让你再看看之前发过的图片（是旧图不是新发的），${n > 1 ? `一共 ${n} 张，内容分别是：` : '内容是：'}`
          : n > 1
            ? `（${speaker}发了 ${n} 张图片，图片内容分别是：`
            : `（${speaker}发了一张图片，图片内容是：`;
        workMessages = [...baseMessages, { role: 'user' as const, content: `${prefix}${desc}）` }];
        // 描述回写落盘（onVision 由各 App 提供）：之后的聊天历史 AI 都能读到图片内容；
        // 换号中止后不再回写（旧账号会话的落盘动作全部停止）
        try {
          if (!rt.aborted) opts.onVision?.(desc);
        } catch {
          // 落盘失败不影响本轮回复（描述已进上下文）
        }
      } catch (err) {
        const detail = err instanceof Error && err.message ? err.message : '未知原因';
        // 兜底临时上下文：明确图片已收到但看不到内容，引导自然回应（不发编造细节）；
        // 临时消息不落盘，与识图描述上下文同口径；【100-c】文案剧情化（不提幕后配置）
        const n = opts.vision.images.length;
        const speaker = opts.vision.speakerLabel || '我';
        const note =
          n > 1
            ? `（${speaker}发了 ${n} 张图片，不过图片还在加载中，你暂时看不到内容——不要编造图片里有什么，可以泛泛回应，或自然让我重新发一次。）`
            : `（${speaker}发了一张图片，不过图片还在加载中，你暂时看不到内容——不要编造图片里有什么，可以泛泛回应，或自然让我重新发一次。）`;
        workMessages = [...baseMessages, { role: 'user' as const, content: note }];
        patchState(rt, { visionNotice: `图片识别失败，本次回复未结合图片（${detail}）` });
      }
    }
    // 换号中止（识图等待窗口内发生）：旧账号会话整体作废，不再登记 payload/发起请求
    if (rt.aborted) return;
    // v75 连发条数·末端提醒（一次性注入最后一条 user 消息，非补发循环）：条数指令块在人设
    // system 里位置靠前，弱模型对「多条」遵循率低（机主实测「ai 还是发一条信息」）；在上下文
    // 最末端（recency 效应遵循率最高）再钉一句短指令，一轮请求内直接产出多条——生成完按实际
    // 产出收尾，客户端绝不补发（v74 删补发循环的决策不变）。
    // 措辞注意：指令文本里绝不出现「发个/发条/发送/播放」这类任务动词——工具轮门槛
    // （toolRoundNeeded）与零工具 nudge 都会对末条 user 消息做任务动词正则，提醒文本自带
    // 这些词会把纯聊天/纯表情消息误判成动手任务（E2E 实测：贴纸消息 + 提醒文本里的
    // 「别只发一条」把工具轮和 nudge 都误触发了）。
    const multiCount = Math.max(1, Math.floor(Number(opts.replyCount) || 0));
    let requestMessages: ChatPayloadMessage[] = workMessages;
    if (multiCount > 1) {
      // 群聊末端提醒：与私聊同口径条数（机主令移除群聊每轮 5 条上限）；
      // 群聊下限钉 2（话再少也拆成回应+补充两句），私聊用 replyMinTarget
      const isGroupKey = opts.sessionKey.includes(':group:');
      const range = isGroupKey ? `2~${multiCount}` : `${replyMinTarget(multiCount)}~${multiCount}`;
      const note = isGroupKey
        ? `（系统注：这是群聊——把想说的话拆成 ${range} 条短消息连着输出，一句一条、每条单独占一行，按群聊节奏别刷屏。）`
        : `（系统注：这次像真人抱着手机连着说话——把想说的话拆成 ${range} 条短消息，一句一条、每条单独占一行；先回应对方刚说的话，再补充/追问把话题往前滚，不要一句话就结束。）`;
      requestMessages = workMessages.map((m, i) =>
        i === workMessages.length - 1 && m.role === 'user' ? { ...m, content: `${m.content}\n${note}` } : m,
      );
    }
    // 按各 App 组装的消息发起请求（条数指令已注入人设 system 消息，一轮发完、不做补发）；
    // 记录实际 payload：用户在流结束前关闭网页时，pagehide 上报服务端接力生成（bg-turn）
    activePayloads.set(rt.state.sessionKey, { messages: requestMessages, config: effConfig });
    if (isApiUnconfigured(apiConfig)) {
      // v82：内置模型已移除——未配置直接落错误引导（不再请求 forceSdk）
      patchState(rt, {
        status: 'error',
        error: '还没有配置 AI 接口：请到「设置 › API 配置」填写 API 地址与 Key 后重试',
      });
    } else {
      // v1.9.23 Function Calling 工具轮：私聊（群聊多成员流不接）+ FC 就绪时先走
      // 非流式工具循环——模型返回 tool_calls 则真实执行（Shizuku/网页内应用镜像）并把
      // role:"tool" 结果回传继续，直到给出最终文字；最终文本本地伪流式投喂 onDelta
      // （思考剥离/分段/逐条投递节奏管线全部复用）。通道不可用/上游不支持 tools →
      // 无缝回退原流式（标记协议兜底仍在人设里）；调过工具则剥离最终文本里的
      // [手机操作:…] 标记防双执行。
      // v2.7 工具轮门槛（机主实测两连缺陷）：①「我发给 AI 表情包，TA 给我打开了音乐」——
      // 表情/闲聊消息无差别进工具轮，弱模型看见工具清单就乱调（放歌误命中）；②「AI 还是
      // 只发一条信息」——工具轮的「任务汇报」框架天然只产出一句短话，多条连发管线被旁路。
      // 现在 toolRoundNeeded 先剥掉 [发送了表情：…] 存档再判意图：纯聊天（闲聊/表情/贴纸
      // 诉求）直接走流式管线（人设自带 [手机操作:…] 标记兜底，主动用工具能力不受影响）；
      // 只有像动手任务或表情包混合任务的回合才进工具轮。
      let fcDone = false;
      if (!opts.sessionKey.includes(':group:') && opts.sessionKey !== 'sms:assistant') {
        try {
          const { phoneFcReady, runPhoneToolRound, toolRoundNeeded } = await import('@/lib/ios/phone-tools');
          // v2.7 门槛判据读【注入提醒前的】原始末条 user 消息：连发提醒文本（或其它系统注）
          // 不参与意图判定——否则提醒里的措辞会污染任务动词正则（E2E 实测：贴纸消息 +
          // 提醒文本里的任务动词把纯聊天误判成动手任务，工具轮和零工具 nudge 全被误触发）。
          const turnUserText = [...workMessages].reverse().find((m) => m.role === 'user')?.content ?? '';
          if (phoneFcReady() && toolRoundNeeded(turnUserText)) {
            const fc = await runPhoneToolRound(requestMessages, effConfig, () => rt.aborted, {
              sessionKey: opts.sessionKey,
              charName: opts.charName,
            });
            if (fc) {
              fcDone = true;
              if (fc.deferred && fc.deferred.length > 0) {
                fcDeferred = fc.deferred;
                fcConvo = fc.convo ?? null;
              }
              let text = typeof fc.text === 'string' ? fc.text : '';
              if (fc.usedTools) text = text.replace(/\[手机操作:[^\][]*\]/g, '');
              if (!text.trim() && fc.usedTools) text = '（TA 没说话，只是悄悄帮你把事情办好了）';
              if (text.trim() && !rt.aborted) {
                // 工具轮最终文本是整段一次性到手（非真流式）：多条模式直接走 onSegment
                // 分段投递管线（各 App 的 deliverSegment→splitReplySegments 稳定再切成
                // 多条气泡→scheduleAiDelivery 逐条节奏，已验证可靠）。不喂 onDelta 的
                // 分段扫描器——扫描器为真流式增量设计，整段一次喂入时句尾 held/碎句扣合
                // 状态会把正文滞留到 finalize 兜底，收尾空批链路在该场景实测不稳定。
                // raw 仍按同口径累加（finalize 统计/思考回填一致；多条模式扫描器未喂入
                // → tail 为空串，finalize 只做收尾动作不再落正文）。单条模式无扫描器，
                // onDelta→finalize 旧管线本就可靠，照旧。换号中止（aborted）不投递。
                if (multi && segSink && opts.onSegment) {
                  raw += text;
                  opts.onSegment(text);
                } else {
                  onDelta(text);
                }
              }
            }
          }
        } catch {
          /* 工具轮异常（网络/上游错）：回退原流式，不打断聊天 */
        }
      }
      if (!fcDone) {
        // 多渠道故障转移（v1.9.25）：主渠道失败且本轮还没有任何已产出内容（正文/思考均空）时，
        // 静默按序改用备用渠道重发整轮；已有部分产出（流中断在中途）则 v1.9.41 起新逻辑——
        // 不再直接抛错：保住已上屏分段按原样收尾（旧行为：错误收尾 + App 侧见已投分段静默合窗
        // → 屏上只剩那几条无提示，「正在输入」熄灭——机主看到的就是「想往下发但断掉只剩一条」）。
        // 换号/取消（aborted）立即上抛不转移。
        // 每次重试前按错误收尾同口径重置流层状态（分段器/思考剥离器/实况），防上一渠道的
        // 半截状态污染下一渠道的流。
        //
        // v2.4.48 三次静默自动重试（机主规格）：API 失败/超时/502/断网时不立刻放弃——
        // 同渠道按 2s/4s/6s 间隔静默重发 3 次；重试期间 status 恒为 streaming（「对方正在
        // 输入…」打字动画不中断，界面零报错），3 次全败才换下一渠道；全渠道+全重试都
        // 败才落错误路径（App 侧红 ! 徽标 + 分类文案，绝不落 role:assistant 假气泡）。
        const RESET_DELAYS_MS = [2000, 4000, 6000];
        /** 重试前按错误收尾同口径重置流层状态（v2.3.1 起含扣留缓冲清理） */
        const resetStreamState = () => {
          raw = '';
          thinkFilter = createThinkFilter();
          thinkText = '';
          liveThinkShown = false;
          thinkDonePatched = false;
          jsonHold = '';
          if (rt.state.liveThink !== undefined) patchState(rt, { liveThink: undefined, thinkDone: undefined });
          if (multi && segSink) {
            scanner = createReplySegmentScanner(segSink);
          } else {
            scanner = null;
          }
        };
        /** 单渠道带 3 次静默重试（零产出才重试；有半截产出立即上抛交外层保分段） */
        const streamOnceWithRetry = async (roundMessages: ChatPayloadMessage[], cfg: ApiConfig): Promise<void> => {
          for (let attempt = 0; ; attempt++) {
            try {
              await streamOnce(roundMessages, cfg);
              return;
            } catch (err) {
              // 换号/取消：立即上抛；半截产出：不重试（重发会重复已上屏内容）
              if (rt.aborted || raw !== '' || thinkText !== '') throw err;
              if (attempt >= RESET_DELAYS_MS.length) throw err; // 3 次重试（2s/4s/6s）用完
              await new Promise<void>((r) => setTimeout(r, RESET_DELAYS_MS[attempt]));
              if (rt.aborted) throw err; // 等待窗口内被中止
              resetStreamState(); // 静默重发：清半截状态，status 保持 streaming（打字动画持续）
            }
          }
        };
        const chain = apiChainOf(effConfig, useSettings.getState().apiFallbacks);
        for (let ci = 0; ci < chain.length; ci++) {
          try {
            await streamOnceWithRetry(requestMessages, chain[ci]);
            break;
          } catch (err) {
            if (rt.aborted) throw err;
            const hasPartial = raw !== '' || thinkText !== '';
            // 还有备用渠道且本轮零产出：重置流层状态后换下一个渠道重发
            //（该渠道的 3 次静默重试已在 streamOnceWithRetry 内用尽）
            if (!hasPartial && ci + 1 < chain.length) {
              resetStreamState();
              continue;
            }
            // 半截产出（流中断但已有分段上屏）：不抛错、不重发防重复——保住已上屏分段按原样收尾
            //（v74：补发循环已删，不再注入「继续说完」指令补轮——补发内容容易重复/接不上）
            if (hasPartial) break;
            // 零产出且全渠道（含各自 3 次重试）都试过：附注备用情况后上抛（错误分类文案不受影响）
            if (ci > 0) {
              const msg = err instanceof Error && err.message ? err.message : '请求失败';
              throw new Error(`${msg}（主渠道与 ${ci} 个备用渠道均失败，可到「设置 › API 配置 › 备用渠道」检查）`);
            }
            throw err;
          }
        }
      }
      // ---- v74 条数策略：提示词驱动，客户端不再补发 ----
      // 条数指令（min~N 弹性区间：选 3 发 2~3、选 5 发 3~5）由各 App 注入人设 system 消息，
      // 发几条完全交给生成端自然掌握（有话多发、没话少说）。v73 曾在这里加过「条数不足
      // 自动续发」循环（数分段数、注入「继续说完」指令再补轮流）——机主实测补发内容与
      // 已上屏消息容易重复、前后接不上（v2.1 删补发时也是同样的复读问题），v74 按机主
      // 要求再次删除。本块现在只做两件事：
      //   ① 首轮零产出抢救（模型把全部输出包进未闭合 [思考] 块 / FC 轮空文本）：一条都没
      //      上屏时补一轮「把想说的连发出来」——零产出不存在重复；
      //   ② 收尾放出 scanner 剩余段（held 里扣住的碎句/尾段，不 finish 会丢最后一句）。
      if (multi && opts.replyCount && segSink) {
        const isGroup = opts.sessionKey.includes(':group:');
        const minTarget = isGroup ? Math.min(2, opts.replyCount) : replyMinTarget(opts.replyCount);
        // ③ 首轮零产出抢救（最多一轮）：把「空回复」从落解析失败徽标救回成真实连发
        if (!rt.aborted && !raw.trim()) {
          const rescueMessages: ChatPayloadMessage[] = [
            ...requestMessages,
            {
              role: 'user',
              content:
                `（系统内部提醒，这条只给你自己看、绝不向对方提起：你这次一条消息都还没有发出去。` +
                `现在把你想说的连发出来：先回应${isGroup ? '群里' : '他'}刚才说的最新一句，再展开说你自己想说的，` +
                `一句一条、口语化、每条单独一行，${isGroup ? `发 2~${opts.replyCount} 条` : `发 ${minTarget}~${opts.replyCount} 条`}；` +
                `不要解释这条提醒、不要客套铺垫，直接输出消息本身。）`,
            },
          ];
          // 旧思考剥离器可能卡在未闭合的 [思考] 块里（后续输出会被继续吞进思考不进气泡）：
          // 抢救轮换新实例；已解析出的思考文本仍在 thinkText 里，不丢
          thinkFilter = createThinkFilter();
          thinkDonePatched = false;
          activePayloads.set(rt.state.sessionKey, { messages: rescueMessages, config: effConfig });
          const rescueChain = apiChainOf(effConfig, useSettings.getState().apiFallbacks);
          for (let ci = 0; ci < rescueChain.length; ci++) {
            try {
              await streamOnce(rescueMessages, rescueChain[ci]);
              break;
            } catch {
              // 抢救轮零产出才换下一渠道（有产出即成功）；换号中止立即停
              if (rt.aborted || ci + 1 >= rescueChain.length || raw.trim()) break;
            }
          }
        }
        // v2.4-fix：首轮 scanner 的剩余段（held 里的未放出内容）要在收尾放出。
        // 症状：AI 第二句已显示「正在输入」（三个点），但最后没发出来——因为第二句停在
        // scanner 的 held 里（没带句末标点 / ≤4 字碎句扣住）。
        // v74（机主反馈「补发循环有的会重复、接不上」）：删除 v73 的条数不足自动续发补发
        // 循环——模型只发 1 条时不再注入「继续说完」指令补轮（补发内容与已上屏消息容易
        // 重复/前后接不上，v2.1 删补发时也是同样的复读问题）。条数完全交给提示词
        // （min~N 区间指令）由生成端自然掌握：有话多发、没话少说。
        // 收尾放出 scanner 剩余段（held 里扣住的多句；finish 消费 held，
        // 下方 finalize 前的第二次 finish 拿到空串——见收尾管线注释）
        if (scanner) {
          const tailSeg = scanner.finish();
          if (tailSeg && segSink) segSink(tailSeg);
        }
      }
      patchState(rt, { status: 'done' });
      // v4.6.0：流结束即撤销原生交接登记（与状态同步推进，把 onStop 误接力的窗口压到最小）
      noteStreamDoneNative(rt.state.sessionKey);
    }
  } catch (err) {
    // 换号中止后不再补救：旧账号会话的回复已整体作废（SDK 兜底请求与错误状态一并跳过）
    if (rt.aborted) return;
    // v82：内置模型兜底已移除——代理与浏览器直连都失败时直接落真实错误；
    // 流中已凑齐的分段已经过 onSegment 逐条投递上屏，出错不影响它们（不丢已到手的正文）；
    // raw/分段器/思考状态同口径清零（半截正文不落盘、不混入后续状态）
    raw = '';
    thinkFilter = createThinkFilter();
    thinkText = '';
    liveThinkShown = false;
    thinkDonePatched = false;
    jsonHold = ''; // v2.3.1 错误重置同步清扣留缓冲（防下一段被拼上陈旧半截）
    if (rt.state.liveThink !== undefined) patchState(rt, { liveThink: undefined, thinkDone: undefined });
    if (multi && segSink) {
      scanner = createReplySegmentScanner(segSink);
    } else {
      scanner = null;
    }
    patchState(rt, {
      status: 'error',
      error: err instanceof Error && err.message ? err.message : '消息没有送达，请稍后重试',
    });
    // v4.6.0：错误也是流结束——同步撤销原生交接登记
    noteStreamDoneNative(rt.state.sessionKey);
  }
  // ---- 收尾（status 补丁与 finalize 在同一微任务里，订阅方重渲染时落盘已完成）----
  // 换号中止（abortStreamsByPrefix）：整段收尾跳过——finalize 不再落盘（finalized 已预置）；
  // activePayloads 也不删：此刻同键可能已被换号后的新流重新登记，误删会丢新流的 pagehide 接力 payload
  if (!rt.aborted) {
    // v2.4.52 兜底汇报轮素材：本轮实际请求消息快照（delete 前取出，供下方裸 JSON 代执行
    // 兜底路径回传 LLM 生成人设化汇报用——收尾块在 try/catch 外，requestMessages 不可及）
    const roundPayload = activePayloads.get(rt.state.sessionKey);
    activePayloads.delete(rt.state.sessionKey);
    if (!rt.finalized) {
      rt.finalized = true;
      try {
        // 深度思考收尾：归位剥离器残量（未闭合的思考整段归入思考；正文侧半截标记按原文归还）
        // 后再交 finalize——残量正文也过一遍分段器，不丢最后一句
        const tkEnd = thinkFilter.finish();
        if (tkEnd.text) {
          raw += tkEnd.text;
          scanner?.push(tkEnd.text);
        }
        if (tkEnd.thinking) thinkText += tkEnd.thinking;
        // v2.3.0 F-11 流式兜底（机主实测「在别的 App 让 AI 切回聊天，偶尔显示
        // {"name": "getForegroundApp", "arguments": {}} 没反应」的另一半根因）：
        // 非任务句式不进工具轮 → 流式管线把模型写成文本的裸 JSON 工具调用当正文显示。
        // segSink 关口已拦截整段 JSON（pendingJsonCalls）；这里统一代执行（工具气泡照常）
        // + 正文剥掉残余 JSON + 重置分段器（held 里扣住的 JSON 段作废）。
        try {
          // v2.3.1 文尾残缺工具 JSON 清理：流被掐断在半个 JSON 上（`…定好闹钟哦{"name": "setRe`）
          // —— 先切掉残缺尾巴再提取/剥除，半截乱码绝不进正文/分段器
          raw = stripTrailingPartialToolJson(raw);
          const rawCalls = extractJsonToolCalls(raw);
          const merged = [...pendingJsonCalls];
          const seenKeys = new Set(pendingJsonCalls.map((c) => `${c.name}:${JSON.stringify(c.args)}`));
          for (const c of rawCalls) {
            const k = `${c.name}:${JSON.stringify(c.args)}`;
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              merged.push(c);
            }
          }
          if (merged.length > 0) {
            const clean = stripJsonToolCalls(raw) ?? '';
            const { execWebTool, toolActionText } = await import('@/lib/ios/phone-tools');
            const { setToolSessionContext } = await import('@/lib/ios/web-tools');
            const { pushToolStatusBubble, updateLastToolStatus, toolPillLabel } = await import('@/lib/ios/tool-status-bubble');
            const charName = opts.charName || 'TA';
            // v2.3.1：流式兜底代执行也登记工具会话上下文（记忆碎片/冻结记录带上联系人身份，
            // 与 runPhoneToolRound 主循环同口径——旧版这里漏登记，代执行的动作不进记忆）
            if (opts.sessionKey) setToolSessionContext(opts.sessionKey, charName);
            const detResults: Array<{ label: string; text: string }> = [];
            for (const jc of merged) {
              try {
                const actionText = await toolActionText(jc.name, jc.args);
                if (opts.sessionKey && actionText) {
                  pushToolStatusBubble(opts.sessionKey, { title: `${charName}正在${actionText}...`, status: 'pending', label: toolPillLabel(jc.name, actionText) });
                }
                const result = await execWebTool(jc.name, jc.args);
                detResults.push({ label: actionText || jc.name, text: result });
                const isFail = result.startsWith('【失败】');
                if (opts.sessionKey && actionText) {
                  updateLastToolStatus(opts.sessionKey, {
                    title: isFail ? `${charName}尝试${actionText}失败了` : `${charName}已${actionText}`,
                    status: isFail ? 'fail' : 'done',
                  });
                }
              } catch {
                /* 单个工具失败不影响其余提取 */
              }
            }
            raw = clean;
            // 整条回复就是裸 JSON（已代执行）：绝不让 finalize 拿到空 content 报「空回复」错误。
            // v2.4.52（机主令「把真实数据还给大模型」）：旧版在这里直接写死
            // 「已经帮你XX了」——工具真实执行结果（步数/联系人/文件名/音量档位）
            // 从没回到大模型手里，机主只能听到干瘪客服话术。现在把全部代执行的
            // 真实结果作为汇报素材回传模型，让它按人设、带真实数据自然说话；
            // 模型失败才降级直白数据文案（同样带数据，绝不说没数据的空话）。
            if (!raw) {
              const detailLines = detResults
                .map((r) => `- ${r.label}：${r.text.replace(/^【(成功|失败)】/, '').slice(0, 200)}`)
                .join('\n');
              let reported = '';
              try {
                const { fcRequest, cleanToolLogs } = await import('./ios/phone-tools');
                const rep = await fcRequest(
                  [
                    ...(roundPayload?.messages ?? []),
                    {
                      role: 'user',
                      content:
                        `（系统代执行回执：你刚才发出的动作已经真实执行完毕，以下就是唯一的真实结果（成功失败都必须原样转述，绝不许编造结果或理由）：\n${detailLines}\n` +
                        '请用符合你人设的一两句自然的话向机主汇报：把结果里的真实数据（步数/档位/百分比/电量/联系人/文件名等）原原本本说进话里；失败的如实说没办成，原因只许复述上面原文里写的，原文没写的原因一个字都不许编；绝不说「已经帮你查了/调好了」这类没有数据的客服空话，也不要提「系统」「工具」这些词。）',
                    },
                  ],
                  [],
                  effConfig,
                );
                reported = (typeof rep.content === 'string' ? rep.content : '').trim();
                if (reported) {
                  raw = stripJsonToolCalls(cleanToolLogs(reported)) ?? cleanToolLogs(reported);
                }
              } catch {
                /* 汇报轮失败：降级直白数据文案 */
              }
              if (!raw) {
                const parts: string[] = [];
                for (const r of detResults.filter((x) => !x.text.startsWith('【失败】')).slice(0, 3)) {
                  parts.push(`${r.label}好了：${r.text.replace(/^【成功】/, '').slice(0, 80)}`);
                }
                for (const f of detResults.filter((x) => x.text.startsWith('【失败】')).slice(0, 2)) {
                  parts.push(`${f.label}没成功：${f.text.replace(/^【失败】/, '').slice(0, 80)}`);
                }
                raw = parts.join('；') || '（已经办好了）';
              }
            }
            // v2.3.1 防重复上屏：流中已有分段上屏（deliveredAnyText）时绝不重推——
            // 旧版无条件把净化后的整段 raw 重进分段器，混合回复（正文+裸 JSON）里已上屏
            // 的正文会被再发一遍；只有整条回复全是裸 JSON（流中零上屏）才按兜底/净化文本
            // 重新分段投递
            if (multi && segSink && !deliveredAnyText) {
              scanner = createReplySegmentScanner(segSink);
              if (raw) scanner.push(raw);
            }
          }
          // v2.3.1 残缺 JSON 扣留冲刷：流结束仍扣着的半截（pretty JSON 被分段器撕开且流
          // 中途断）已被上面的文尾清理从 raw 切掉。这里清空扣留缓冲——扣留条件（括号没
          // 配平 + 开头是 '{' 或含 "name"/"function" 键）保证它只可能是残缺工具 JSON 或
          // 截断垃圾，绝不放半截乱码上屏；正常正文从不过扣留路径，不存在误吞
          jsonHold = '';
        } catch (e) {
          /* 兜底层异常不影响正常收尾 */
        }
        // v2.4-fix2：finalize 前先放出 scanner 全部剩余段（held 里扣住的多句）。
        // 症状：第二句「三个点」显示但没发——held 里的段没通过 onSegment 投递，
        // 仅靠 finalize.tail 只能取回最后一段，前面的 held 段丢失。
        // 修复：finalize 前先 scanner.finish() + segSink 投递所有 held，再让 finalize.tail 取空。
        if (scanner && segSink) {
          const tailSeg = scanner.finish();
          if (tailSeg) segSink(tailSeg);
        }
        opts.finalize({
          aiMsgId: rt.state.aiMsgId,
          content: raw,
          thinking: thinkText || undefined,
          // 多条模式：scanner 已在上方 finish 放出 held，这里返回空（segSink 已投递）；
          // 单条模式：scanner 为 null，tail = 完整内容（finalize 按旧管线处理）
          tail: scanner ? scanner.finish() : raw,
          error: rt.state.error,
          startedAt: rt.state.startedAt,
        });
        // 收尾实况（B2）：把完整思考（含 finish 归位的残量）一次性刷进状态并钉死「已深度思考」
        // 相位——流结束到消息投递完成的窗口里，输入指示器上方的实况卡继续展示，无缝衔接
        patchState(rt, { content: raw, ...(liveThinkShown ? { liveThink: thinkText, thinkDone: true } : {}) });
      } catch {
        // 落盘失败不影响状态广播（与各 App 持久化失败静默的既有策略一致）
      }
    }
    // v2.4.46→v2.4.47 防死锁推迟收尾（现仅 switchToChat 切回类）：此刻才真实执行——
    // 排一个空批次进本会话投递队列尾部：它 resolve 时本回合全部消息已逐条落盘（打字
    // 节奏走完），就算切回瞬间 Activity 重建/WebView 整页重载，文字早已安全在库里，
    // 绝不再出现「彻底没回复」。lockApp/freezeRealApp 已收窄回工具轮内立即执行
    // （原生锁定状态不重载 WebView，第一时间落盘——切后台/长连接断开都锁得住）。
    // 并发不阻塞：工具执行不占用投递队列（空批只做时序锚点）；失败有 20s 硬超时 +
    // 失败气泡 + 人设化抱怨补话（对话不死）。
    if (fcDeferred && fcDeferred.length > 0 && !rt.aborted) {
      const deferredCalls = fcDeferred;
      const deferredConvo = fcConvo as FcMessage[] | null;
      const deferredConfig = effConfig;
      const deferredSessionKey = opts.sessionKey;
      const deferredCharName = opts.charName;
      const multiMode = multi;
      const segSinkCb = opts.onSegment;
      void (async () => {
        try {
          // 空批次 = 时序锚点：它 resolve 时本回合全部文字批次已投递落盘
          await scheduleAiDelivery(deferredSessionKey, [], () => {});
        } catch {
          /* 队列锚点失败：直接执行（晚投递场景极少见） */
        }
        try {
          const { runDeferredForegroundTools } = await import('./ios/phone-tools');
          await runDeferredForegroundTools(deferredCalls, {
            sessionKey: deferredSessionKey,
            charName: deferredCharName,
            convo: deferredConvo ?? undefined,
            config: deferredConfig,
            onFollowupText: multiMode && segSinkCb ? (t) => segSinkCb(t) : undefined,
          });
        } catch {
          /* 推迟执行整体失败：工具气泡已如实更新，不影响已投递的正文 */
        }
      })();
    }
    emitFinalized(rt.state.sessionKey);
    emit();
  }
}

// ---------------- 全局 API ----------------

/**
 * 发起一条流式请求（全局发起，与页面生命周期解耦）。
 * 同一会话已有进行中的流时拒绝并返回 false（调用方应回滚刚插入的用户消息）。
 */
export function beginChatStream(opts: BeginChatStreamOptions): boolean {
  // 40-a 第二层兜底：用户拉黑角色（byUser）后，该 App 内 AI 不得发消息——除「申请解除拉黑」放行模式
  //（charRequestOnlyOf，与各 App 回合入口守卫同一条件）外，这里不发起流。静默处理：返回 true 让
  // 调用方按「已开始」收尾（不回滚已上屏的用户消息、不触发 useChatStream 错误显示路径），
  // 实际不发请求、不产生任何流状态——挡住 bg-turn 接力等间接路径，群聊/助手会话天然放行。
  const blkSession = blockSessionOf(opts.sessionKey);
  if (blkSession) {
    const blkEntry = loadBlock(blkSession.app, blkSession.contactId);
    if (blkEntry.byUser && !charRequestOnlyOf(blkEntry)) return true;
    // v2.4 byChar 兜底（微信真实语义）：角色拉黑用户后 AI 普通消息同样发不出——除用户 pending
    // 解除申请的决策回合（charReqDecisionOnlyOf）外同样静默拦截
    if (blkEntry.byChar && !charReqDecisionOnlyOf(blkEntry)) return true;
  }
  // 第十六轮：情绪/作息打点（拉黑会话提前 return 不计；正常会话在流发起前记录）
  noteEngagement(opts.sessionKey, opts.messages);
  const existing = streams.get(opts.sessionKey);
  if (existing && existing.state.status === 'streaming') return false;
  // 新回合接管：清除投递插入边界（#35）——之后投递的消息都是对本回合上下文里最新用户消息的回复，
  // 照旧追加落库（边界只在「上一轮投递未完时用户插话」的窗口内生效）。
  // M6（四轮审计）根因侧修复：群成员间切换/regen 不等投递尾巴就开始下一轮，旧实现无条件清边界
  // 会让「还在按边界插入的旧尾巴」改成追加、倒挂在用户新消息之后落库——改为尾巴仍在时先排空批占位，
  // 排空（旧回合分段全部落库）瞬间在其 onDrained 里同步清边界（先于下一批开始投递），
  // 此后（含本回合经分段/finalize 新排队的批次）投递照旧追加，落库顺序=对话时序
  if (isAiDelivering(opts.sessionKey)) {
    void scheduleAiDelivery(opts.sessionKey, [], () => {}, {
      onDrained: () => clearDeliverBoundary(opts.sessionKey),
    });
  } else {
    clearDeliverBoundary(opts.sessionKey);
  }
  const rt: StreamRuntime = {
    state: {
      sessionKey: opts.sessionKey,
      aiMsgId: opts.aiMsgId,
      content: '',
      status: 'streaming',
      startedAt: Date.now(),
      replyCount: opts.replyCount,
    },
    finalized: false,
    aborted: false,
  };
  streams.set(opts.sessionKey, rt);
  evictFinished();
  emit();
  // 服务端可能还留着上一次关页接力的生成中回复：本轮用户已回页接管，让它作废（防双回复）
  cancelBgRelay(opts.sessionKey);
  // 流一开始就登记初始 payload：pagehide 接力不再漏掉识图前置阶段（发图后立刻关页的窗口）。
  // 识图成功后 runStream 会用 workMessages/effConfig 覆盖为实际 payload。
  activePayloads.set(opts.sessionKey, { messages: opts.messages, config: opts.apiConfig });
  // v4.6.0：流开始即登记原生交接（ChatStreamRelay）——Activity onStop 原生 POST /api/chat/bg
  // {mode:'generate'}，WebView 秒冻结（visibilitychange/pagehide/freeze 三闸都没跑成）也照样交接
  noteStreamActiveNative(opts.sessionKey);
  void runStream(rt, opts);
  return true;
}

/** 读取某会话的流状态（引用稳定；无流返回 null） */
export function getChatStream(sessionKey: string): ChatStreamState | null {
  return streams.get(sessionKey)?.state ?? null;
}

/** 某会话是否正在流式接收中（发送按钮防重入；同步读取，无 stale closure 问题） */
export function isChatStreaming(sessionKey: string): boolean {
  return streams.get(sessionKey)?.state.status === 'streaming';
}

/** 进行中流的实际请求 payload（pagehide 接力上报用，bg-turn 调用） */
export interface ActiveStreamPayload {
  sessionKey: string;
  messages: ChatPayloadMessage[];
  config: ApiConfig;
}

/** v4.6.0 原生交接登记包装（动态 import 防环：bg-turn 静态 import 本模块）——
 *  把接力请求体交给原生 ChatStreamRelay（Activity onStop 原生 POST /api/chat/bg）；
 *  旧 APK / 非壳环境静默失败（bg-turn 内部已防抖）。 */
function noteStreamActiveNative(sessionKey: string): void {
  try {
    void import('./ios/bg-turn')
      .then((m) => m.noteNativeStreamActive(sessionKey))
      .catch(() => null);
  } catch {
    /* 静默（非 APK 环境 / 旧壳） */
  }
}

/** v4.6.0 原生交接撤销包装（流结束/中止/已交接时调用） */
function noteStreamDoneNative(sessionKey: string): void {
  try {
    void import('./ios/bg-turn')
      .then((m) => m.noteNativeStreamDone(sessionKey))
      .catch(() => null);
  } catch {
    /* 静默 */
  }
}

/** 全部进行中流的 payload 快照（仅 status==='streaming'；已结束的不返回） */
export function getActiveStreamPayloads(): ActiveStreamPayload[] {
  const out: ActiveStreamPayload[] = [];
  streams.forEach((rt, key) => {
    if (rt.state.status !== 'streaming') return;
    const p = activePayloads.get(key);
    if (p) out.push({ sessionKey: key, messages: p.messages, config: p.config });
  });
  return out;
}

/**
 * 工具轮后台接力·进度同步（工具调用流程后台中断修复）：runPhoneToolRound 每执行完一个
 * 工具就把「工具轮对话快照的纯文本化」写进该会话的接力 payload（替换原始请求消息）——
 * bg-turn 的 pagehide / APK visibilitychange→hidden beacon 读 getActiveStreamPayloads()
 * 的 messages，后台隐藏瞬间上报的服务端接力自然带上工具执行状态，生成的最终文字轮
 * 基于真实执行结果而不是从零重来（普通消息流不经本函数，行为不变；流已结束/不存在
 * 静默忽略——接力 payload 只在工具轮进行中有意义）。
 */
export function updateActiveStreamPayloadForRelay(sessionKey: string, messages: unknown[]): void {
  const rt = streams.get(sessionKey);
  if (!rt || rt.state.status !== 'streaming') return;
  const p = activePayloads.get(sessionKey);
  if (!p) return;
  activePayloads.set(sessionKey, { ...p, messages: messages as ChatPayloadMessage[] });
  // v4.6.0：工具轮快照已换血——原生交接登记同步刷新（带最新工具执行状态交接，不从零重来）
  noteStreamActiveNative(sessionKey);
}

/** 清除某会话已结束的流状态（页面完成落盘同步后调用；进行中的流不可清除） */
export function clearChatStream(sessionKey: string): void {
  const rt = streams.get(sessionKey);
  if (!rt || rt.state.status === 'streaming') return;
  streams.delete(sessionKey);
  emit();
}

/**
 * 中止全部会话键以 prefix 开头的流并清掉对应流状态（换号 purge 用，审计 #3）：
 * - 进行中的流：预先登记「已收尾」（finalized）并从状态表移除——HTTP 请求本身无法取消，
 *   但收尾时的 finalize 回调不再执行（旧账号会话的回复不会落盘写进对应聊天记录键），
 *   服务端关页接力生成（bg relay）一并上报 cancel 作废（防换号后迟到回复）；
 * - 已结束未清理的流状态（重进页面同步用）：换号后不再需要，一并移除。
 * 只影响前缀匹配的会话（如 'qq:'），其他端（wx: / sms:）的流不受影响。
 * 返回被中止的进行中流数量（0 = 该前缀无在途流）。
 */
export function abortStreamsByPrefix(prefix: string): number {
  let aborted = 0;
  const keys: string[] = [];
  streams.forEach((rt, key) => {
    if (!key.startsWith(prefix)) return;
    keys.push(key);
    if (rt.state.status === 'streaming') {
      rt.finalized = true; // runStream 收尾时跳过 finalize（防旧会话回复落盘）
      // 同时预置中止标记：onDelta 停止喂分段器（流中分段不再产生）、收尾段整段跳过
      //（含 activePayloads 清理——此刻起同键可能被换号后的新流重新登记，旧流不得误删）
      rt.aborted = true;
      cancelBgRelay(key); // 服务端接力生成一并作废
      aborted += 1;
    }
  });
  if (keys.length > 0) {
    for (const key of keys) {
      streams.delete(key);
      activePayloads.delete(key);
    }
    emit();
    // v4.6.0：换号整批中止——同步撤销全部原生交接登记
    for (const key of keys) noteStreamDoneNative(key);
  }
  return aborted;
}

/**
 * v2.4.27（第四十六轮·后台通知根修）：把进行中的流「交接」给服务端接力——
 * 仅在 APK 退后台（visibilitychange→hidden，bg-turn 触发）时调用：
 * 与 pagehide 接力（sendBeacon generate）配套，本地流预先作废（不再喂分段/
 * 不再 finalize 落盘/不再清 activePayloads），回复完全由服务端 bg 生成 →
 * pending 队列 → 原生 BgNotifyPoller 轮询弹通知；用户回前台时聊天页照常
 * pullBgPending 投递。与 abortStreamsByPrefix 的差异：**不上报 cancel**（接力
 * 正是这次要保活的对象），且按精确会话集合作废（不做前缀匹配）。
 * @param only 只作废这些会话键（undefined = 全部进行中的流）。群聊会话不走接力
 *   （beacon 侧已排除）——调用方传非群会话列表，冻结期间群聊流保持原样，
 *   回前台还能续上。
 * 返回被作废的会话键数组（调用方仅用于日志/诊断）。
 */
export function handoffStreamsToBgRelay(only?: string[]): string[] {
  const allow = only ? new Set(only) : null;
  const keys: string[] = [];
  streams.forEach((rt, key) => {
    if (rt.state.status !== 'streaming') return;
    if (allow && !allow.has(key)) return;
    keys.push(key);
    rt.finalized = true; // runStream 收尾时跳过 finalize（本地不再落盘，防双回复）
    rt.aborted = true; // onDelta 停止喂分段器（冻结期间流中分段不再产生）
  });
  if (keys.length > 0) {
    for (const key of keys) {
      streams.delete(key);
      activePayloads.delete(key);
    }
    emit();
    // v4.6.0：JS 侧已交接（beacon 已发）——同步撤销原生登记，Activity onStop 不再原生 POST
    // （服务端 generating 集合虽可去重，但省掉一次无谓生成请求；本地流也已作废，交接已无意义）
    for (const key of keys) noteStreamDoneNative(key);
  }
  return keys;
}

/** 订阅任意流状态变化（useChatStream 用） */
export function subscribeChatStreams(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

/** 订阅流结束（finalize 落盘后广播）：会话列表等非聊天页 UI 监听刷新预览 */
export function subscribeChatStreamFinalized(fn: (sessionKey: string) => void): () => void {
  finalizedSubs.add(fn);
  return () => {
    finalizedSubs.delete(fn);
  };
}

// ---------------- Hooks ----------------

const NO_STREAM: ChatStreamState | null = null;

/** 订阅某会话的实时流状态：页面组件用它渲染流式气泡 /「正在输入…」；
 *  卸载后流继续由本模块接收，重进页面重新订阅即可读到实时内容（SSR 快照为 null） */
export function useChatStream(sessionKey: string): ChatStreamState | null {
  const subscribe = useCallback((onStoreChange: () => void) => subscribeChatStreams(onStoreChange), []);
  const getSnapshot = useCallback(() => getChatStream(sessionKey), [sessionKey]);
  return useSyncExternalStore(subscribe, getSnapshot, () => NO_STREAM);
}

/** 订阅某前缀会话的流结束事件（会话列表刷新预览用，如 'wx:' / 'qq:' / 'sms:assistant'） */
export function useChatStreamFinalized(prefix: string, onFinalized: () => void): void {
  const cbRef = useRef(onFinalized);
  // ref 更新入 effect（react-hooks/refs：不在渲染期写 ref；store 事件为异步触发，回调读到的一定是新值）
  useEffect(() => {
    cbRef.current = onFinalized;
  });
  useEffect(() => {
    if (!prefix) return;
    return subscribeChatStreamFinalized((sessionKey) => {
      if (sessionKey.startsWith(prefix)) cbRef.current();
    });
  }, [prefix]);
}
