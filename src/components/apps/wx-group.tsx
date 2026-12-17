'use client';

/**
 * 微信群聊（宿主：微信 App；会话身份 sessionKey = `wx:group:<groupId>`）。
 *
 * 组成：
 * - WxGroupCreatePage  建群：多选微信好友 + 群名（默认按成员名生成）；
 * - WxGroupListPage    群列表（通讯录 › 群聊入口）；
 * - WxGroupChatPage    群聊页：气泡（发言者名+头像）/ @某成员优先回复 / 长按菜单（复制/引用/撤回/删除）/
 *                      流式气泡（当前发言角色）/ 多角色逐个顺序回复；
 *                      输入功能与单聊完全对齐（共用同一套组件）：文字/表情包/加号菜单/图片/相机/位置/语音消息
 *                      （按住说话录音 + 语音气泡 + 长按转文字 + 文字转语音开关，转写文本进成员上下文）；
 *                      聊天背景按群独立（入口在聊天信息页，与单聊同款 ChatBgPage）；
 * - WxGroupInfoPage    群聊信息：成员管理（邀请/移出）、群名、群公告（独立编辑页）、群头像、聊天背景、
 *                      回复条数、AI 语音频率（按群设置，成员按角色独立计数）、记忆与私聊互通开关（按群独立）、
 *                      时间感知、置顶/免打扰、清空记录、退出群聊。
 *
 * AI 管线（多角色，每个角色独立组装 system，绝不共用）：
 * - 谁来回复按人设自判：用户发言后被 @ 成员必答，其余成员逐个自判（无话可说只回 [SKIP]，整条丢弃不落盘）；
 * - 每个角色的 system = 七要素人设 + 群聊规则（当前是群聊/参与者名单/只代表自己/禁复读）+
 *   该角色自己的记忆召回（memRecallBlock mode='group'：本群记忆 + 互通开启时的自己私聊记忆）+
 *   时间感知（按群开关）+ 世界书；机主与其他成员的历史消息一律映射为「发言者：内容」的 user 消息
 *   （图片→[图片]、位置→[位置] 地点名、表情包→[发送了表情：意思]，与单聊占位一致）；
 * - 配置识图模型后，群里发的图片先经识图模型描述，每个成员再结合图片按人设回复（与单聊同管线）；
 * - finalize：回复落盘（senderId 区分发言人）+ 未读 + memAfterAiTurn（roundScope 按群隔离，
 *   碎片带 source='group'/sourceGroupId/groupMembers 群来源标记）；AI 语音频率（按群设置、按角色独立计数）
 *   命中时把该成员本轮第一条文字消息异步升级为语音气泡（合成失败自动保持文字）。
 * - v4.9.4 群聊语音/图片（机主令「让ai在群聊会发语音图片」）：AI 成员可用 [语音:内容] 发语音气泡、
 *   [图片:描述] 生成真实照片发群（生图配置完整走真生图管线，未配置/失败降级「文字图片」卡片，
 *   详见下方类型区注释与 buildGroupReplyMsgs）；亲属卡仍不支持（群内无此功能）。
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { promptRule } from '@/lib/prompt-entries';
import {
  ArrowLeftRight,
  ArrowUp,
  BellOff,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Forward,
  Crown,
  Gift,
  Image as ImageIcon,
  MapPin,
  Mic,
  MicOff,
  Minus,
  Phone,
  Plus,
  Search,
  Shield,
  Smile,
  Star,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
  AudioLines,
} from 'lucide-react';
import {
  BUBBLE_MENU_ICONS,
  BubbleActionMenu,
  computeBubbleMenuPos,
  useBubbleLongPress,
  type BubbleMenuItem,
} from '@/components/apps/bubble-menu';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { LocalToast, useLocalToast } from './page-toast';
// v139 联机融入：发起群聊选择器纳入真人好友（含真人即建联机群，AI 快照入群）；群聊列表混排联机群
import { useAuth } from '@/lib/auth/store';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { OnlineCharSnapshot } from '@/lib/online/types';
import { AvatarImg } from './online/bubbles';
// Task 40「错误提示优化」：错误分类/连续失败冷却 + 失败灰字提示行 + 草稿箱（详见各模块注释）
import { CHAT_UNKNOWN_FAIL_TEXT, classifyChatError, cooldownRemainText, lastChatErrorDetail, recordChatFail, recordChatSuccess } from '@/lib/chat-errors';
import { CHAT_DRAFT_MAX, clearChatDraft, getChatDraft, saveChatDraft } from '@/lib/ios/chat-drafts';
import { ChatErrorLine } from './chat-error-line';
import { cleanTextForTts, stopSpeaking } from '@/lib/ios/tts-client';
import { VoiceMsgBubble, type VoiceMsgData } from '@/components/apps/voice-bubble';
import { RecordOverlayWx, SttPreviewOverlay, VoiceHoldBar, useSttPreview, useVoiceRecorder, type VoiceRecordResult, type VoiceRecordZone } from '@/components/apps/voice-input';
import { autoTranscribeForAi, transcribeAudioBlob } from '@/lib/ios/stt-client';
import { buildImagePlaceholderRule, buildVoicePlaceholderRule, type MediaRuleMsg } from '@/lib/chat-media-rules';
// E1 轻防御：群聊照片标签剥除/流式分段防截断工具（与单聊 wechat.tsx 同源引擎层）
import { extractPhotoTags, generateCharacterPhoto, imgGenConfigReady, splitUnfinishedPhotoTag, stripUnfinishedPhotoTag } from '@/lib/imggen';
import { synthesizeSelfVoice } from '@/lib/ios/voice-send';
import { blobToDataUrl } from '@/lib/ios/audio-utils';
import { stopVoicePlayback, VOICE_PLAY_ERROR_EVENT } from '@/lib/ios/voice-player';
import { buildTextVoiceClip, decideAiVoiceMessage, upgradeVoiceInBackground } from '@/lib/ios/ai-voice';
import { addressNameOf, displayNameOf, isFriendIn, meTileLabel, nameVariantHit, contactNameVariants, type ContactRecord } from '@/lib/contacts';
import { buildShizukuAutonomyRules, enqueuePhoneOp, phoneOpVerb, shortPhoneOpText } from '@/lib/ios/device-autonomy';
import { buildNpcPromptExtra } from '@/lib/ios/npc-bond';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { genderConflictsWithPersona } from '@/lib/ios/persona-guard';
// 美团×AI 联动（C11 群内帮点外卖）：目录+代点教学注入 + [帮点外卖] 执行 + 草稿卡历史序列化
import { buildMtEngageCtx, mtCreateAiDraft, mtDraftHistoryLine, mtEngageSessionUid, parseMtOrderBody } from '@/lib/ios/mt-ai-engage';
// v5.0 外卖互斥（机主令「彻底切断网页假外卖」）：麦当劳 MCP 开 → 群内代点草稿也停用
import { getMcpEnabled } from '@/lib/ios/mcp-state';
import { MtDraftBubble } from './mt-draft-card';
import {
  contactRealName,
  getChatBgImage,
  ownerRealNameFor,
  removeChatBgImage,
  setChatBgImage,
} from '@/lib/ios/contacts-store';
import { genId } from '@/lib/ios/db';
import {
  addGroupMember,
  collectGroupEventLines,
  createGroup,
  dissolveGroup,
  effectiveInterop,
  GROUP_MEMBER_CAP,
  GROUP_MUTE_PRESETS,
  getGroup,
  groupDisplayName,
  groupMuteLeftText,
  groupPreview,
  groupRoleOf,
  isGroupMuted,
  kickGroupMember,
  kickOwnerFromGroup,
  listGroups,
  loadGroupMsgs as loadGroupMsgsRaw,
  muteGroupMember,
  saveGroupMsgs as saveGroupMsgsRaw,
  setGroupAdmin,
  takeGroupMuteNotice,
  transferGroupOwner,
  unmuteGroupMember,
  updateGroup,
  type ChatGroup,
  type GroupFwdRecord,
  type GroupMemberRole,
  type GroupRpData,
  type GroupTrData,
  type WxGroupMsg as WxGroupMsgBase,
} from '@/lib/ios/groups';
// v147 联机群统一 UI 桥：联机群（真人+AI 成员）以伪造 ChatGroup/联系人进入本页——
// 发送路由服务端、消息镜像回写、AI 回合由服务端派发（机主令「群聊同一套 UI，不要多余界面」）
import {
  sendOnlineGroupMsg,
  memberRowIdOfContact,
  useOnlineGroupChatSession,
  onlineGroupIdOf,
  ON_GROUP_GID,
  ON_AI_MEMBER,
  groupMemberRowIdOf,
  type OnlineGroupRef,
} from '@/lib/online/group-bridge';
import { ON_DIRECT } from '@/lib/online/im-bridge';
import { platformAvatar } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { useGroupCall } from '@/lib/online/gcall';
import { noteMsgDeleted, noteMsgEdited } from '@/lib/online/msg-overrides';
import { loadStickers, type Sticker } from '@/lib/ios/stickers';
import { getStickersOn, STICKER_OFF_RULE } from '@/lib/sticker-toggle';
import { EMOJI_CODE_RULE } from '@/lib/ios/emoji-codes';
import { InlineEmojiText } from './inline-emoji';
import { ChatRichInput, type ChatRichInputHandle } from './chat-rich-input';
import { getActionDescOn, saveActionDescOn, useActionDescOn, ACTION_DESC_RULE, ACTION_DESC_OFF_RULE, actionDescViewOf } from '@/lib/action-desc';
// 深度思考（B1 群聊）：指令注入 + 开关（IndexedDB 按群隔离，渲染订阅版随群设置页切换即时刷新）
import { DEEP_THINK_RULE, getDeepThinkOn, setDeepThinkOn, useDeepThinkOn, useDeepThinkShow } from '@/lib/deep-think';
import { ThinkCard } from './think-card';
import { ActionDescLine } from './action-desc-line';
import { TextCardBubble } from './text-card-bubble';
import { wxChatFlags, type ChatFlags } from '@/lib/chat-flags';
import { addFavorite, isMsgFavorited, unfavoriteMsg, type MsgFavorite } from '@/lib/msg-favorites';
import { buildGroupAdminRules, canEditGroupInfo, canModerateTarget, parseMuteDuration } from '@/lib/ios/group-admin';
import { applyGroupChatSocialAction, buildGroupInviteRules, kickNoticeOf } from '@/lib/ios/group-social';
import { isGroupChatSocialAction } from '@/lib/chat-rich';
import { fwdRecordDate, fwdRecordTime, fwdRecordTitle, type FwdMode, type FwdRecord, type FwdSheetTarget } from './forward-sheet';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import {
  ChatBgPage,
  ChatToggle,
  chatBgLayerStyle,
  WX_CHAT_BG_DEFAULT,
  type ChatSettingsBg,
} from '@/components/apps/chat-settings';
import {
  ImageMsgBubble,
  LocBubble,
  LocViewLayer,
  LocationPickerPage,
  readImageFile,
  RpBubble,
  RpOpenLayer,
  StickerMsgBubble,
  TransferCompose,
  TrBubble,
  WxAvatar,
  WxNoticeRow,
  WxPayMethodSheet,
  WxStickerPanel,
  sanitizeAmount,
  wxCanPay,
  wxExecutePayment,
  wxMethodLabel,
  wxPatchBalance,
} from './wechat';
import { ImagePendingBubble, WxPhotoStack, WxPhotoViewer, findPhotoStackSpans, type PhotoStackItem } from './photo-stack';
import { fmtMoney, wxLoadPayPwd, WxPayPwdGate, loadCards, resetFamilyCardsInMonth, recordFcSpend } from './wechat-wallet';
import { wxUnreads } from '@/lib/unread-store';
import { getMemSettings, memAfterAiTurn, memPurgeMessageSources, memRecallBlock, setMemScopeForApp } from '@/lib/memory';
import { addAlbum } from '@/lib/ios/album-store';
import { getTimeAware, setTimeAware, buildTimeAwareBlock } from '@/lib/time-aware';
import { useEnterSend, setEnterSend, guardEnterToSend } from '@/lib/enter-send';
import { applyWbUserBlocks, collectWbBlocks, wbRulesBlock, wbScanText } from '@/lib/ios/worldbook';
import { buildLocationBlock, locationAiText, locFromRich } from '@/lib/ios/chat-location';
import { useSettings } from '@/lib/ios/store';
// 群设置页顶栏主题（机主令「群聊切主题后设置页顶栏也跟随」）：与私聊聊天设置页同源皮肤上下文
// （由微信 App 根 ChatSkinProvider 下发：液态含 iOS；古早独立）
import { useChatSkin } from '@/lib/ios/chat-skin';
// v2.5.15（机主令「群聊气泡也接入装扮系统（目前只有私聊）」）：文本/语音气泡按
// bubbleVisual 渲染——与私聊同一装扮语言（纯色/七彩/毛玻璃/液态/古早/iOS + 尾巴策略）
import { bubbleVisual, iosChatNew, isIosTheme, isLiquidTheme, isRetroTheme, TAIL_CLIP_LEFT, TAIL_CLIP_RIGHT } from '@/lib/ios/bubble-style';
// v1.9.12 聊天滚动重做（全端共享）：进入即到底/发送必到底/贴底跟随/看历史时「有新消息」轻提示
import { ChatNewMsgPill, useChatAutoScroll } from '@/hooks/use-chat-autoscroll';
import { chatPlaceholder, resolveQuickKeys } from '@/lib/ios/chat-decor';
import { ChatQuickBar, type QuickBarItem } from './chat-quick-bar';
import { pushChatNotification, notifyPreviewText } from '@/lib/ios/island-notify';
import { playNotifySound } from '@/lib/ios/notify-sound';
import { appendWithBoundary, isAiDelivering, markDeliverBoundary, markMonoTime, nextMonoTime, peekPendingMsgs, sortMsgsByTime, scheduleAiDelivery, subscribeAiDelivery, subscribeAiDeliveryActive, typingDelayOf } from '@/lib/ios/ai-delivery';
// v4.6.0 聊天消息行 CSS 淡入（收到即渲染配套；新到/回前台补投的消息行批量轻淡入）
import { msgRowFadeClass } from '@/lib/ios/msg-fade';
import { splitVisionDesc } from '@/lib/vision-client';
import {
  beginChatStream,
  clearChatStream,
  isChatStreaming,
  useChatStream,
  type ChatPayloadMessage,
  type ChatStreamResult,
} from '@/lib/chat-stream-store';
import { Input } from '@/components/ui/input';
import { getReplyCount, buildReplyCountPrompt, splitReplySegments } from '@/lib/reply-count';
import { getSentenceSend, hasPendingBatch, markPendingBatch, saveSentenceSend } from '@/lib/sentence-send';
import {
  actionVerb,
  buildActionRules,
  buildGroupRichRules,
  cleanBubbleText,
  extractRichActionParts,
  extractVoiceTags,
  isGroupAdminAction,
  mergeRichSegments,
  parseRichParts,
  prettifyRichText,
  type PendingCardInfo,
  type RichAction,
} from '@/lib/chat-rich';

// ---------------- 「文字图片」卡片（E1 轻防御）：群聊照片标签降级管线 ----------------

/**
 * 群聊暂不接生图管线（多成员锁脸归属未实现，与 imggen.ts 头注释「群聊暂不触发」同口径）：
 * 群聊 AI 回复里漏出的 [图片:…] / [照片:…] 标签（提示词未教该标签，但角色人设/世界书/上下文泄漏
 * 可能带出）一律剥除并降级为「文字图片」卡片消息（kind='textcard'），不做真图生成——不管生图配置与否都只出卡片。
 * 挂点：buildGroupReplyMsgs（剥标签+生成卡片）/ deliverSegment+finalize（流式分段 carry-over）/
 * msgTextOf（AI 上下文读卡片文字）/ 渲染分支（复用单聊 TextCardBubble，点击不弹生成面板）。
 */

/** 组件级扩展消息类型：lib WxGroupMsg 的 kind 联合加 'textcard' + card 字段（对齐单聊 wechat.tsx WxMsg 命名）。
 *  本文件内所有 WxGroupMsg 引用均指此扩展类型；lib 层函数经下方读写包装编解码适配。 */
type WxGroupMsg = Omit<WxGroupMsgBase, 'kind' | 'img'> & {
  kind?: WxGroupMsgBase['kind'] | 'textcard';
  /** 文字图片卡片数据（kind='textcard'）：印在卡片上的文字（AI 降级输出的画面描述），无生图依赖 */
  card?: { text: string };
  /** 图片消息（kind='image'）：v4.9.4 群聊生图占位（pending=true：生成中，渲染占位卡；完成/失败原地替换） */
  img?: WxGroupMsgBase['img'] & { pending?: boolean };
};

/**
 * textcard 落盘编码前缀：lib 层（groups.ts normalizeMsg）不认识 kind='textcard'——直接落盘会在
 * 下次 load 时被剥成 kind='text' 且 card 字段丢失。约定编码：kind='text' + content=本标记+卡片文字
 * （与会话列表 groupPreview 的「[文字图片] …」摘要口径天然一致）；组件读时由 decodeGroupMsgs 反向还原。
 * 理论碰撞：真实文本消息恰好以「[文字图片]」开头会被误还原成卡片——概率可忽略，后果仅是展示形态变化。
 */
const GROUP_TEXTCARD_MARK = '[文字图片]';

/** 落盘编码：textcard → kind='text' + 标记前缀文本（见 GROUP_TEXTCARD_MARK 注释）；其余消息原样透传 */
function encodeGroupMsgs(msgs: WxGroupMsg[]): WxGroupMsgBase[] {
  return msgs.map(
    (m): WxGroupMsgBase =>
      // 断言安全：此分支运行时已排除 kind='textcard'（TS 属性收窄不覆盖对象整体，需显式收窄）
      m.kind === 'textcard'
        ? { ...m, kind: 'text', content: `${GROUP_TEXTCARD_MARK}${m.card?.text ?? ''}` }
        : (m as WxGroupMsgBase),
  );
}

/** 读取解码：标记前缀文本 → textcard 消息（正文清空、文字进 card.text；空文字也还原，渲染层兜底不显示） */
function decodeGroupMsgs(msgs: WxGroupMsgBase[]): WxGroupMsg[] {
  return msgs.map(
    (m): WxGroupMsg =>
      m.kind === 'text' && m.content.startsWith(GROUP_TEXTCARD_MARK)
        ? { ...m, kind: 'textcard', content: '', card: { text: m.content.slice(GROUP_TEXTCARD_MARK.length) } }
        : m,
  );
}

/** 群消息存取组件级包装：所有读写统一经此编解码（就地替身 lib 导出，既有调用点零改动），
 *  保证 textcard 消息 save/load 往返不丢字段（Task 20-e 第 7 项） */
function loadGroupMsgs(groupId: string): WxGroupMsg[] {
  return decodeGroupMsgs(loadGroupMsgsRaw(groupId));
}
function saveGroupMsgs(groupId: string, msgs: WxGroupMsg[]): void {
  saveGroupMsgsRaw(groupId, encodeGroupMsgs(msgs));
}

// ---------------- 群红包/转账（纯本地模拟；按群 ID 隔离，与单聊互不相通） ----------------

/** 金额四舍五入到分 */
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 机主发的红包/转账短 ID（AI 动作标记里引用；格式如 grp-x7k2） */
function nextGroupCid(prefix: 'rp' | 'tr'): string {
  return `grp-${prefix === 'rp' ? 'r' : 't'}-${Math.random().toString(36).slice(2, 6)}${Date.now().toString(36).slice(-3)}`;
}

/** 群红包领取人名单文本（fix3-e③：「（红红、绿绿）」；最多列 5 个名字，超出加「等」——谁领了对 AI 可见并随占位进记忆） */
function rpClaimsNamesText(rp: GroupRpData): string {
  if (rp.claims.length === 0) return '';
  const names = rp.claims.map((c) => c.name).filter(Boolean);
  if (names.length === 0) return '';
  return `（${names.slice(0, 5).join('、')}${names.length > 5 ? '等' : ''}）`;
}

/** 群红包状态标签（卡片副标题/详情页/AI 上下文/记忆快照共用）：待领取 → 部分领取 → 已抢完 / 已过期；
 *  fix3-e③：已有人领取时附领取人名单（最多 5 个，超出加「等」），不再只给「已领取 1/2」让 AI 猜谁领了 */
function groupRpStateLabel(rp: GroupRpData): string {
  if (rp.expired) return '已过期';
  if (rp.claims.length >= rp.count) return `已抢完${rpClaimsNamesText(rp)}`;
  if (rp.claims.length > 0) return `已领取 ${rp.claims.length}/${rp.count}${rpClaimsNamesText(rp)}`;
  return '待领取';
}

/** 群转账状态标签 */
function groupTrStateLabel(tr: GroupTrData): string {
  if (tr.received) return '已收款';
  if (tr.status === 'returned') return '已退回';
  if (tr.status === 'rejected') return '已拒收';
  return '待收款';
}

/** 拼手气随机拆一份：前 n-1 份在「剩余÷份数×2」内随机（保底 0.01，给后面每份留 0.01），最后一份拿剩余全部 */
function splitLuckyAmount(remaining: number, leftCount: number): number {
  if (leftCount <= 1) return round2(remaining);
  const max = Math.max(0.01, round2(remaining - 0.01 * (leftCount - 1)));
  const amt = round2((remaining * Math.random() * 2) / leftCount);
  return Math.min(max, Math.max(0.01, amt));
}

/** 群会话 id（未读/标志/隐藏/聊天背景等以字符串 id 为键的设施共用） */
export const groupRowId = (groupId: string) => `group:${groupId}`;
const sessionKeyOf = (groupId: string) => `wx:group:${groupId}`;

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** AI 自判跳过标记：整条回复只有这个标记时不落盘（不进消息、不提取记忆、不计未读） */
const SKIP_RE = /^\[?\s*(?:SKIP|跳过)\s*\]?$/i;

/**
 * v4.0 群聊发言顺序主持人（机主令「先是艾特，再是引用，都没有就按上下文的意思
 * 看谁该先讲话、谁不接话」）：无 @ 无引用的回合，先发一次轻量 LLM 调用，按最近
 * 消息 + 成员人设排定本轮「谁接话、按什么顺序」（不想说话的成员直接不进名单）。
 * 任何失败/解析不出来 → 返回 null，调用方回落成员表原顺序（老行为，绝不卡聊天）。
 */
async function moderateGroupOrder(
  apiConfig: { baseUrl?: string; model?: string; apiKey?: string; maxTokens?: number },
  meName: string,
  members: ContactRecord[],
  nameOf: (c: ContactRecord) => string,
  ctxLines: string[],
): Promise<ContactRecord[] | null> {
  if (members.length <= 1) return null; // 单成员无需排序
  const roster = members
    .map((c) => {
      const ps = (c.persona ?? '').trim();
      return `- ${nameOf(c)}${ps ? `：${ps.slice(0, 40)}` : ''}`;
    })
    .join('\n');
  const recent = ctxLines.slice(-12).join('\n');
  const sys =
    '你是群聊导演，安排谁先接话。只输出一行成员名字（用顿号分隔），按「谁最应该先说」排顺序；不该说话的成员不要输出。禁止输出任何解释、标点以外的内容。';
  const usr = `【群成员】\n${roster}\n\n【最近消息】\n${recent}\n\n机主刚发了新消息（最后一条）。按上下文判断哪些成员该接话、按什么顺序——话题跟谁相关、谁被问到、谁性格上会先插嘴就先说；完全无关的不要列。只输出名字（顿号分隔），没有人该说话就输出「无」。`;
  try {
    const ctl = new AbortController();
    const timer = window.setTimeout(() => ctl.abort(), 12_000);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: usr },
          ],
          config: { ...apiConfig, maxTokens: Math.max(apiConfig.maxTokens ?? 0, 120) },
        }),
        signal: ctl.signal,
      });
      if (!res.ok || !res.body) return null;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let full = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        full += dec.decode(value, { stream: true });
      }
      const t = full.trim();
      if (!t || /无/.test(t.slice(0, 4))) return null;
      const names = t.split(/[、,，\s\n]+/).map((x) => x.trim()).filter(Boolean);
      if (names.length === 0) return null;
      const picked: ContactRecord[] = [];
      for (const n of names) {
        const hit = [...members].sort((a, b) => nameOf(b).length - nameOf(a).length).find((c) => nameOf(c) === n || nameOf(c).startsWith(n) || n.includes(nameOf(c)));
        if (hit && !picked.includes(hit)) picked.push(hit);
      }
      return picked.length > 0 ? picked : null;
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/**
 * AI 成员发红包/转账节流（同一角色短时间不连续发多次；内存态，按群会话+角色隔离）：
 * ① 提示词层：冷却期内注入「你刚发过，这轮别再发」规则；② 落盘层：冷却期内/同一轮里多出的
 * 红包/转账卡片直接丢弃（文字部分照常落盘）。与群规则里的「发钱纪律」配套。 */
const AI_MONEY_COOLDOWN_MS = 3 * 60_000;
const aiMoneyAt = new Map<string, number>();
const moneyCooldownKey = (sKey: string, charId: string) => `${sKey}:${charId}`;

function memberNameOf(c: ContactRecord): string {
  return displayNameOf(c);
}

/** 亲属卡扣款通知行前缀：第七十四轮（用户指定）不再往聊天里插「你用X送的亲属卡支付了¥N」提示行——
 *  消费感知照常落库（流水+记忆碎片），只是界面不显示；保留函数以防后续需要恢复 */

/** 正则元字符转义（@ 提及边界匹配用：成员显示名可能含 . * + 等正则特殊字符） */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 语音消息的完整播放视图（VoiceMsgData）：群消息读取时 normalizeMsg（groups.ts）已透传
 * localText/synth/contactId，这里只做旧数据兜底重建（规范化曾丢弃这些字段的时期）：
 * AI 语音消息创建时已把朗读原文冗余进 transcript。synth 按白名单透传（仅历史存量里显式
 * 存过 'builtin' 的消息继续实时朗读）——内置通道的新版 AI 语音消息为静音语音条（synth 留空），
 * 刷新后不得被补写 'builtin' 变成朗读（与 wechat/qq/chat 三端的 normalize 口径一致）；
 * 我方的文字转语音消息同样保持 synth 缺省（点击仍是静音模拟，行为不变）。
 */
function voiceViewOf(m: WxGroupMsg): VoiceMsgData {
  const v = m.voice as VoiceMsgData;
  return {
    ...v,
    localText: v.localText ?? v.transcript ?? '',
    synth: v.synth === 'builtin' || v.synth === 'api' ? v.synth : undefined,
    contactId: v.contactId ?? (m.role === 'peer' ? m.senderId : undefined),
  };
}

/** 剪贴板复制（clipboard API 不可用时回退 execCommand） */
function copyText(text: string, onToast: (m: string) => void): void {
  const done = () => onToast('已复制');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => onToast('复制失败'));
    return;
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    done();
  } catch {
    onToast('复制失败');
  }
}

/** 气泡上方时间分隔（间隔 >5 分钟才显示） */
function fmtGroupTime(ts: number): string {
  const d = new Date(ts);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return hm;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 语音声波图标（聊天输入栏左侧圆钮用，单色细线：一个点 + 三道渐展声波弧；与微信单聊同款样式） */
function VoiceWaveGlyph({ size = 24 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      aria-hidden="true"
    >
      {/* 图形撑满视盒（与单聊 widgets.tsx 同款 v2 设计：高度占位 ~81%，与 Smile 视觉等大） */}
      <circle cx="4.6" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M8.28 8.32A5.2 5.2 0 0 1 8.28 15.68" />
      <path d="M11.32 5.28A9.5 9.5 0 0 1 11.32 18.72" />
      <path d="M14.36 2.24A13.8 13.8 0 0 1 14.36 21.76" />
    </svg>
  );
}

/** 键盘图标（语音模式圆钮用：六枚圆角键 + 空格条，点按切回键盘输入；与微信单聊同款样式） */
function KeyboardGlyph({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      {[0, 1].map((row) =>
        [0, 1, 2].map((col) => (
          <rect key={`${row}-${col}`} x={2.9 + col * 7.1} y={3.9 + row * 6.6} width={4.8} height={4.7} rx={1.3} />
        )),
      )}
      <rect x={2.9} y={17.1} width={19.1} height={2.9} rx={1.45} />
    </svg>
  );
}

// ---------------- 群 → 单聊转发（与微信单聊同一套存储键 / 感知事件键，单聊 loadMsgs 打开即能读回） ----------------

/** 写入微信单聊消息库的最小消息形状（wechat.tsx 的 WxMsg 结构子集；loadMsgs 规范化时按字段兜底） */
export interface WxSingleMsgShape {
  id: string;
  role: 'me' | 'peer';
  content: string;
  time: number;
  kind?: 'text' | 'image' | 'sticker' | 'location' | 'forward';
  img?: { src: string };
  loc?: { name: string; address: string; lat?: number; lng?: number };
  stk?: { url: string; meaning: string };
  quote?: { name: string; content: string };
  fwd?: { from: string; merged?: boolean; title?: string; records?: GroupFwdRecord[] };
}

const wxSingleMsgsKey = (contactId: string) => `wx-chat-msgs:${contactId}`;

/** 读目标单聊消息库（转发落点；结构对齐 wechat.tsx loadMsgs 的宽松过滤） */
function loadWxSingleMsgs(contactId: string): WxSingleMsgShape[] {
  try {
    const raw = kvGet<WxSingleMsgShape[]>(wxSingleMsgsKey(contactId));
    if (!Array.isArray(raw)) return [];
    return raw.filter((m) => Boolean(m) && typeof m.content === 'string' && (m.role === 'me' || m.role === 'peer'));
  } catch {
    return [];
  }
}

/** 写目标单聊消息库（与 wechat.tsx saveMsgs 同键；聊天记录不封顶；顺带恢复被隐藏的会话行） */
function saveWxSingleMsgs(contactId: string, msgs: WxSingleMsgShape[]): void {
  try {
    // 不封顶：与 wechat.tsx saveMsgs 同口径（用户反馈：聊天记录不要有上限）
    kvSet(wxSingleMsgsKey(contactId), msgs);
  } catch {
    // 存储失败不中断
  }
  try {
    const raw = localStorage.getItem('wx-chat-hidden');
    const hid: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(hid) && hid.includes(contactId)) {
      localStorage.setItem('wx-chat-hidden', JSON.stringify(hid.filter((x: unknown) => x !== contactId)));
    }
  } catch {
    // 忽略
  }
}

const wxAiEventsKey = (contactId: string) => `wx-ai-events:${contactId}`;

/** 转发落到目标单聊时给目标 AI 排一条感知事件（打开会话即触发 AI 回应；与 wechat.tsx pushAiEvent 同键格式） */
function pushWxAiEvent(contactId: string, text: string): void {
  try {
    const parsed = kvGet<string[]>(wxAiEventsKey(contactId));
    const arr = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    arr.push(text);
    kvSet(wxAiEventsKey(contactId), arr.slice(-10));
  } catch {
    // 忽略
  }
}

/** 群头像：自定义头像优先；否则前 4 名成员头像拼贴（真微信同款风格） */
export function GroupAvatar({
  group,
  contacts,
  size = 48,
}: {
  group: ChatGroup;
  contacts: ContactRecord[];
  size?: number;
}) {
  const members = group.memberIds
    .map((id) => contacts.find((c) => c.id === id))
    .filter((c): c is ContactRecord => !!c)
    .slice(0, 4);
  if (group.avatar) {
    return (
      <img
        src={group.avatar}
        alt={`${group.name} 群头像`}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[6px] object-cover"
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      className="grid shrink-0 grid-cols-2 grid-rows-2 overflow-hidden rounded-[6px] bg-[#DCDCDC] dark:bg-[#3A3A3A]"
      aria-label={`${group.name} 群头像`}
    >
      {members.length === 0 ? (
        <div className="col-span-2 row-span-2 flex items-center justify-center">
          <Users style={{ width: size * 0.5, height: size * 0.5 }} className="text-white/80" />
        </div>
      ) : (
        <>
          {members.map((m) =>
            m.avatar ? (
              <img key={m.id} src={m.avatar} alt={m.name} className="h-full w-full object-cover" />
            ) : (
              <div key={m.id} className="flex h-full w-full items-center justify-center bg-[#C7C7C7] dark:bg-[#4A4A4A]">
                <DefaultAvatar size={size / 2.4} shape="square" className="rounded-[3px]" />
              </div>
            )
          )}
          {Array.from({ length: 4 - members.length }).map((_, i) => (
            <div key={`pad-${i}`} className="bg-[#E6E6E6] dark:bg-[#333333]" />
          ))}
        </>
      )}
    </div>
  );
}

// ---------------- 通用小件 ----------------

/** 群设置页通用导航条（机主令「群聊切主题后设置页顶栏也跟随」）：
 *  液态/iOS = 玻璃导航条（lg-bar 半透毛玻璃，与私聊聊天设置页同语言）；古早 = rt-bar 银灰拟物导航条；
 *  默认 = 原半透灰毛玻璃（像素级不变）。皮肤上下文与私聊 chat-settings 同源（ChatSkinProvider 下发） */
function GroupNavBar({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  const skin = useChatSkin();
  const barCls = skin.retro
    ? 'sticky top-0 z-20 shrink-0 pt-[54px] text-black rt-bar dark:text-white'
    : skin.liquid
    ? 'lg-bar sticky top-0 z-20 shrink-0 pt-[54px] text-black dark:text-white'
    : 'sticky top-0 z-20 shrink-0 border-b border-black/5 bg-[#EDEDED]/95 pt-[54px] backdrop-blur dark:border-white/10 dark:bg-[#111111]/95';
  return (
    <div className={barCls}>
      <div className="flex h-11 items-center px-3">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          className="-ml-1 flex items-center p-1 text-black/75 active:opacity-50 dark:text-white/75"
        >
          <ChevronLeft className="h-7 w-7" strokeWidth={2} />
        </button>
        <div className="flex-1 truncate text-center text-[17px] font-medium">{title}</div>
        <div className="flex min-w-[32px] items-center justify-end">{right}</div>
      </div>
    </div>
  );
}

function InfoRow({
  label,
  value,
  onClick,
  danger,
  testId,
}: {
  label: string;
  value?: string;
  onClick?: () => void;
  danger?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={`flex w-full items-center gap-3 px-4 py-[11px] text-left ${onClick ? 'active:bg-black/[0.04] dark:active:bg-white/[0.06]' : 'cursor-default'}`}
    >
      <span className={`shrink-0 text-[16px] ${danger ? 'text-[#FA5150]' : ''}`}>{label}</span>
      <span className="ml-auto flex min-w-0 max-w-[60%] items-center gap-1 text-[14px] text-black/40 dark:text-white/40">
        <span className="truncate">{value}</span>
        {onClick && <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} />}
      </span>
    </button>
  );
}

/** 开关行：微信绿大号开关（与私聊设置页同一套 ChatToggle，30×50） */
function SwitchRow({
  label,
  caption,
  checked,
  onChange,
  testId,
}: {
  label: string;
  caption?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  testId?: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-[11px]">
      <div className="min-w-0 flex-1">
        <div className="text-[16px]">{label}</div>
        {caption && <div className="mt-0.5 text-[12px] leading-snug text-black/40 dark:text-white/40">{caption}</div>}
      </div>
      <div className="shrink-0">
        <ChatToggle on={checked} onChange={onChange} accent="#07C160" testId={testId} label={label} />
      </div>
    </div>
  );
}

function CenterDialog({
  title,
  placeholder,
  initial,
  onCancel,
  onSave,
}: {
  title: string;
  placeholder?: string;
  initial?: string;
  onCancel: () => void;
  onSave: (v: string) => void;
}) {
  const [val, setVal] = useState(initial ?? '');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-8" onClick={onCancel}>
      <div className="w-full rounded-[12px] bg-white p-4 dark:bg-[#2C2C2C]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 text-center text-[15px] font-medium">{title}</div>
        <Input
          value={val}
          autoFocus
          onChange={(e) => setVal(e.target.value)}
          placeholder={placeholder}
          className="h-10 rounded-[10px] bg-black/5 text-[14px] dark:bg-white/10"
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSave(val);
          }}
        />
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 flex-1 rounded-[8px] bg-black/5 text-[14px] active:opacity-70 dark:bg-white/10"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onSave(val)}
            className="h-9 flex-1 rounded-[8px] bg-[#07C160] text-[14px] font-medium text-white active:opacity-80"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmDialog({ text, onCancel, onConfirm }: { text: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-10" onClick={onCancel}>
      <div className="w-full rounded-[12px] bg-white dark:bg-[#2C2C2C]" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 pb-5 pt-6 text-center text-[15px] leading-relaxed">{text}</div>
        <div className="flex border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-3 text-[15px] active:bg-black/5 dark:active:bg-white/5"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 border-l border-black/10 py-3 text-[15px] font-medium text-[#FA5150] active:bg-black/5 dark:border-white/10 dark:active:bg-white/5"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 建群页 ----------------

/** 建群：多选微信好友（CHAR/NPC）+ 群名；至少 1 名成员 */
export function WxGroupCreatePage({
  contacts,
  onBack,
  onCreated,
  onToast,
  onCreatedOnline,
}: {
  contacts: ContactRecord[];
  onBack: () => void;
  onCreated: (g: ChatGroup) => void;
  /** 页内提示（建群规则：成员至少一名、人数上限）；未接时静默 */
  onToast?: (m: string) => void;
  /** v139 联机群：选了真人好友时建联机群（AI 快照入群），建好直接进群聊 */
  onCreatedOnline?: (groupId: string) => void;
}) {
  const toast = onToast ?? (() => {});
  const candidates = useMemo(() => contacts.filter((c) => c.kind !== 'user' && isFriendIn(c, 'wx')), [contacts]);
  const [selected, setSelected] = useState<string[]>([]);
  const [nameDirty, setNameDirty] = useState(false);
  const [name, setName] = useState('');
  /* v139 联机好友进选择器（机主令「怎么和AI联系人建群就怎么跟联机好友建群」）：
     同一个选择列表混排；选了至少一位真人 → 建联机群（服务端同步），AI 成员快照入群；
     只选 AI → 原本地群不变 */
  const phase = useAuth((s) => s.phase);
  const onlineFriends = useOnline((s) => s.friends);
  // v149 渠道隔离：微信建群选择器只列微信来源的联机好友（QQ 里加的不出现），与通讯录/会话列表同口径
  const onlineList = phase === 'authed' ? onlineFriends.filter((f) => (f.srcApp ?? 'wx') === 'wx') : [];
  const [creating, setCreating] = useState(false);
  const nameOfKey = useCallback(
    (key: string): string => {
      if (key.startsWith('onl:')) {
        const f = onlineList.find((x) => x.userId === key.slice(4));
        return f ? onlineDisplayName(f, 'wx') : '';
      }
      const c = contacts.find((x) => x.id === key);
      return c ? memberNameOf(c) : '';
    },
    [contacts, onlineList]
  );
  const suggested = useMemo(() => {
    const names = selected.map(nameOfKey).filter(Boolean);
    if (names.length === 0) return '';
    // 默认群名 = 我的名字 + 成员名字（真实微信同款「谁和谁的群聊」语义；人多时截断）
    const meRec = contacts.find((c) => c.kind === 'user' && !c.altOf);
    const all = meRec ? [memberNameOf(meRec), ...names] : names;
    return all.length <= 4 ? all.join('、') : `${all.slice(0, 3).join('、')}等${all.length}人群聊`;
  }, [selected, contacts, nameOfKey]);
  const effName = (nameDirty ? name : suggested).trim();

  const toggle = (id: string) =>
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      // 群人数上限（与邀请浮层同一规则）：超出后不可再勾选
      if (prev.length >= GROUP_MEMBER_CAP) {
        toast(`群成员最多 ${GROUP_MEMBER_CAP} 人`);
        return prev;
      }
      return [...prev, id];
    });

  const create = () => {
    const me = contacts.find((c) => c.kind === 'user' && !c.altOf);
    if (selected.length === 0) {
      toast('至少选择一名成员');
      return;
    }
    const pickedOnlineIds = selected.filter((k) => k.startsWith('onl:')).map((k) => k.slice(4));
    if (pickedOnlineIds.length > 0) {
      // 含真人好友 → 联机群（服务端实时同步；AI 成员带人设快照入群）
      if (creating) return;
      setCreating(true);
      const members: Array<Record<string, unknown>> = pickedOnlineIds.map((uid) => ({ kind: 'user', userId: uid }));
      for (const key of selected) {
        if (key.startsWith('onl:')) continue;
        const c = contacts.find((x) => x.id === key);
        if (!c) continue;
        const snapshot: OnlineCharSnapshot = {
          gender: c.gender, age: c.age, height: c.height, weight: c.weight,
          occupation: c.occupation, company: c.company, region: c.region,
          persona: c.persona, background: c.background, expressStyle: c.expressStyle,
          customRules: c.customRules, relation: c.relation, birthday: c.birthday, nickname: c.nickname,
        };
        members.push({ kind: 'ai', name: c.nickname || c.name, avatar: c.avatar ?? '', snapshot, localCharId: c.id });
      }
      void onlineApi
        .groupCreate(effName || '未命名群聊', members)
        .then((r) => {
          toast('群已创建');
          onCreatedOnline?.(r.group.id);
        })
        .catch((e: Error) => toast(e.message))
        .finally(() => setCreating(false));
      return;
    }
    if (!me) {
      toast('至少选择一名成员');
      return;
    }
    const g = createGroup({ name: effName || '未命名群聊', memberIds: selected, ownerId: me.id, creatorName: memberNameOf(me) });
    onCreated(g);
  };

  return (
    <div className="flex h-full flex-col bg-[#EDEDED] dark:bg-[#111111]">
      <GroupNavBar title="发起群聊" onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="bg-white px-4 py-3 dark:bg-[#1A1A1A]">
          <Input
            value={effName}
            onChange={(e) => {
              setNameDirty(true);
              setName(e.target.value);
            }}
            placeholder="群聊名称（默认为我的名字+成员名字）"
            className="h-10 rounded-[10px] bg-black/5 text-[14px] dark:bg-white/10"
            data-testid="wx-group-name-input"
          />
        </div>
        <div className="mt-2 bg-white dark:bg-[#1A1A1A]">
          <div className="border-b border-black/5 px-4 py-2.5 text-[12px] text-black/45 dark:border-white/10 dark:text-white/45">
            选择群成员（{selected.length} 人）
          </div>
          {candidates.length === 0 && onlineList.length === 0 && (
            <div className="px-4 py-10 text-center text-[13px] text-black/40 dark:text-white/40">
              还没有微信好友，先去「添加朋友」吧
            </div>
          )}
          {candidates.map((c) => {
            const on = selected.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                data-testid={`wx-group-cand-${c.id}`}
                onClick={() => toggle(c.id)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
              >
                <WxAvatar src={c.avatar} alt={c.name} size={40} />
                <span className="min-w-0 flex-1 truncate text-[15px]">{memberNameOf(c)}</span>
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    on ? 'border-[#07C160] bg-[#07C160]' : 'border-black/20 dark:border-white/25'
                  }`}
                >
                  {on && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
                </span>
              </button>
            );
          })}
          {/* v139 真人好友同列表勾选（无标签，仅在线绿点；选了真人即建联机群） */}
          {onlineList.map((f) => {
            const key = `onl:${f.userId}`;
            const on = selected.includes(key);
            return (
              <button
                key={key}
                type="button"
                data-testid={`wx-group-cand-online-${f.userId}`}
                onClick={() => toggle(key)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
              >
                <span className="relative shrink-0">
                  {/* v149 头像跟随：微信槽位优先（兑底其它槽位），名字走展示名（备注>平台昵称） */}
                  <WxAvatar src={platformAvatar(f, 'wx')} alt={onlineDisplayName(f, 'wx')} size={40} />
                  {/* v146 机主令删除在线状态绿点 */}
                </span>
                <span className="min-w-0 flex-1 truncate text-[15px]">{onlineDisplayName(f, 'wx')}</span>
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    on ? 'border-[#07C160] bg-[#07C160]' : 'border-black/20 dark:border-white/25'
                  }`}
                >
                  {on && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="shrink-0 border-t border-black/5 bg-white p-3 dark:border-white/10 dark:bg-[#1A1A1A]">
        <button
          type="button"
          data-testid="wx-group-create-btn"
          disabled={selected.length === 0 || creating}
          onClick={create}
          className="h-11 w-full rounded-[10px] bg-[#07C160] text-[15px] font-medium text-white active:opacity-80 disabled:opacity-40"
        >
          {creating ? '创建中…' : '创建群聊'}
        </button>
      </div>
    </div>
  );
}

// ---------------- 群列表页（通讯录 › 群聊） ----------------

export function WxGroupListPage({
  contacts,
  onBack,
  onOpen,
  onCreate,
  onOpenOnlineGroup,
}: {
  contacts: ContactRecord[];
  onBack: () => void;
  onOpen: (g: ChatGroup) => void;
  onCreate: () => void;
  /** v139 联机群：点行进联机群聊天 */
  onOpenOnlineGroup?: (groupId: string) => void;
}) {
  // 每次挂载（从建群/解散返回时父组件会 remount 本页）现场读取，天然最新
  const groups = useMemo(() => listGroups('wx'), []);
  /* v139 联机群混排：与本地群同列表（无「联机」标签；成员数含真人与 AI） */
  const phase = useAuth((s) => s.phase);
  const onlineGroups = useOnline((s) => s.groups);
  const onlineList = phase === 'authed' ? onlineGroups : [];
  const empty = groups.length === 0 && onlineList.length === 0;
  return (
    <div className="flex h-full flex-col bg-[#EDEDED] dark:bg-[#111111]">
      <GroupNavBar
        title="群聊"
        onBack={onBack}
        right={
          <button
            type="button"
            aria-label="发起群聊"
            data-testid="wx-grouplist-add"
            onClick={onCreate}
            className="p-1 text-black/75 active:opacity-50 dark:text-white/75"
          >
            <UserPlus className="h-[20px] w-[20px]" strokeWidth={1.9} />
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {empty ? (
          <div className="px-8 py-20 text-center text-[13px] leading-relaxed text-black/40 dark:text-white/40">
            还没有群聊
            <br />
            点击右上角「+」发起群聊
          </div>
        ) : (
          <div className="mt-2 bg-white dark:bg-[#1A1A1A]">
            {groups.map((g) => {
              const p = groupPreview(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  data-testid={`wx-grouplist-item-${g.id}`}
                  onClick={() => onOpen(g)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-black/5 dark:active:bg-white/5"
                >
                  <GroupAvatar group={g} contacts={contacts} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{g.name}</span>
                    {p.text && (
                      <span className="block truncate text-[12px] text-black/40 dark:text-white/40">{p.text}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-black/35 dark:text-white/35">{g.memberIds.length + 1}人</span>
                </button>
              );
            })}
            {/* v139 联机群行（同列混排；真人+AI 共群，服务端实时同步） */}
            {onlineList.map((g) => (
              <button
                key={`onl-${g.id}`}
                type="button"
                data-testid={`wx-grouplist-online-${g.id}`}
                onClick={() => onOpenOnlineGroup?.(g.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-black/5 dark:active:bg-white/5"
              >
                <AvatarImg src={g.avatar} name={g.name} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{g.name}</span>
                  <span className="block truncate text-[12px] text-black/40 dark:text-white/40">{g.members.length}人</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 群聊信息页 ----------------

export function WxGroupInfoPage({
  group,
  contacts,
  online = null,
  onBack,
  onUpdate,
  onQuit,
  onDissolve,
  onToast: onToastExternal,
}: {
  group: ChatGroup;
  contacts: ContactRecord[];
  /** v148 联机群：同一套群设置 UI（机主令），资料/成员/公告等动作路由服务端；null = 本地 AI 群原路径 */
  online?: OnlineGroupRef | null;
  onBack: () => void;
  onUpdate: (patch: Partial<Pick<ChatGroup, 'name' | 'remark' | 'avatar' | 'announcement' | 'memoryInterop' | 'memberIds'>>) => void;
  /** 退出群聊（仅机主本机移除；AI 成员的群记忆保留） */
  onQuit: () => void;
  /** 解散群聊（群对所有人消失；群聊记忆级联清理） */
  onDissolve: () => void;
  onToast: (m: string) => void;
}) {
  // 微信 App 主屏的根 toast 在群聊分支不渲染（提前 return）→ 群页自带页内 toast（与私聊页同方案）
  const [toastMsg, emitToast] = useLocalToast();
  const onToast = useCallback(
    (m: string) => {
      emitToast(m);
      onToastExternal(m);
    },
    [emitToast, onToastExternal]
  );
  const [dialog, setDialog] = useState<{ kind: 'name' | 'remark' } | null>(null);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState('');
  const [memberSheet, setMemberSheet] = useState<ContactRecord | null>(null);
  // 群管理页（置顶的集中管理入口）：管理员添加 / 取消管理员 / 禁言 / 转让群主
  const [mgmtOpen, setMgmtOpen] = useState<null | 'admin-add' | 'admin-remove' | 'mute' | 'transfer'>(null);
  // 禁言时长选择单（群主/管理员对目标成员发起）；转让群主确认弹窗
  const [muteSheet, setMuteSheet] = useState<ContactRecord | null>(null);
  const [transferConfirm, setTransferConfirm] = useState<ContactRecord | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  /* v148 联机群：邀请候选（联机好友 + 我的 AI 联系人）——与本地群邀请页同一 UI 混排 */
  const onlineInviteFriends = useOnline((st) => st.friends);
  const authPhase = useAuth((st) => st.phase);
  const onlineGroupInfo = useOnline((st) => (online ? st.groups.find((g) => g.id === online.groupId) ?? null : null));
  const [onlineAiChars, setOnlineAiChars] = useState<ContactRecord[]>([]);
  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    void listContactsFor('wx')
      .then((list) => {
        if (alive) setOnlineAiChars(list.filter((c) => c.kind === 'char'));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [online]);
  const [bgOpen, setBgOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [confirmDissolve, setConfirmDissolve] = useState(false);
  // 回复条数已按机主令移除群聊独立设置：各成员条数直接跟随该角色私聊会话自己的「回复条数」
  //（getReplyCount(sKey) 同一存储，群引擎发送现场读取——群设置页不再有该入口）
  const [sentenceOn, setSentenceOn] = useState(() => getSentenceSend(sessionKeyOf(group.id)));
  const gid = group.id;
  const [flags, setFlags] = useState<ChatFlags>(() => wxChatFlags.get());
  const [timeAwareOn, setTimeAwareOn] = useState(() => getTimeAware(sessionKeyOf(gid)));
  // 动作描写开关（渲染订阅版：切换后经事件即时刷新聊天页渲染）
  const actionDescOn = useActionDescOn(sessionKeyOf(gid));
  // 深度思考（B1，按群隔离）：渲染订阅版——群设置页切换后聊天页思维链卡片即时刷新
  const deepThinkOn = useDeepThinkOn(sessionKeyOf(gid));
  // 「回车键发送消息」开关（微信 App 级、按账号隔离，群聊与单聊共用；默认开启）
  const enterSend = useEnterSend('wx');
  const fileRef = useRef<HTMLInputElement>(null);

  const members = useMemo(
    () => group.memberIds.map((id) => contacts.find((c) => c.id === id)).filter((c): c is ContactRecord => !!c),
    [group.memberIds, contacts]
  );
  const candidates = useMemo(
    () => contacts.filter((c) => c.kind !== 'user' && isFriendIn(c, 'wx') && !group.memberIds.includes(c.id)),
    [contacts, group.memberIds]
  );

  // ---- 群角色 / 权限（六.权限规则）：群主全部权限；管理员可禁言/踢人（仅普通成员）；普通成员不能管理他人 ----
  const meRec = useMemo(() => contacts.find((c) => c.kind === 'user' && !c.altOf) ?? null, [contacts]);
  // 称呼方式（全局设置）：机主瓦片显示「凡凡（凑凑）」或「凑凑」
  const addressMode = useSettings((s) => s.addressMode);
  // 机主身份（兼容双键）：挽留流程旧版曾以字面量 'me' 写入 adminIds/ownerId，联系人 ID 查不到时回退 'me' 查一次
  const myRole: GroupMemberRole = meRec
    ? groupRoleOf(group, meRec.id) !== 'member'
      ? groupRoleOf(group, meRec.id)
      : groupRoleOf(group, 'me')
    : 'member';
  const amOwner = myRole === 'owner';
  const amAdmin = myRole === 'admin';
  const canManage = amOwner || amAdmin;
  // fix3-e①：机主操作者标注（群事件 actor/被禁言通知需要机主显示名；与 AI 侧参与成员名单的称呼名同源）
  const myActorLabel = meRec ? addressNameOf(meRec, addressMode) : '机主';
  /** 目标成员能否被我管理（管理员只能管普通成员；群主除自己外都能管） */
  const canManageTarget = (target: ContactRecord): boolean => {
    if (target.id === group.ownerId) return false; // 群主不可被管理
    return amOwner || (amAdmin && groupRoleOf(group, target.id) === 'member');
  };
  /** 群主身份标签（成员瓦片/操作单用） */
  const roleLabelOf = (id: string): string => (group.ownerId === id ? '群主' : group.adminIds.includes(id) ? '管理员' : '');

  useEffect(() => wxChatFlags.subscribe(() => setFlags({ ...wxChatFlags.get() })), []);

  // ---- 聊天背景（按群独立：标志在 wxChatFlags 的 group:<gid> 键，图片本体在 IndexedDB；与单聊互不影响） ----
  const rowFlags = flags[groupRowId(gid)];
  const bgMode = rowFlags?.bgMode ?? 'default';
  const bgColor = rowFlags?.bgColor ?? '';
  const bg: ChatSettingsBg = { mode: bgMode, color: bgColor };
  const [bgImageUrl, setBgImageUrl] = useState<string | null>(null);
  const [uploadingBg, setUploadingBg] = useState(false);

  useEffect(() => {
    let alive = true;
    if (bgMode === 'image') {
      void getChatBgImage('wx', `group:${gid}`).then((d) => {
        if (alive) setBgImageUrl(d);
      });
    }
    return () => {
      alive = false;
    };
  }, [bgMode, rowFlags?.bgV, gid]);

  const handlePickBgColor = (c: string) => {
    wxChatFlags.update(groupRowId(gid), { bgMode: 'color', bgColor: c, bgV: Date.now() });
  };
  const handleResetBg = () => {
    void removeChatBgImage('wx', `group:${gid}`).catch(() => undefined);
    wxChatFlags.update(groupRowId(gid), { bgMode: 'default', bgV: Date.now() });
  };
  const handleUploadBg = async (file: File) => {
    setUploadingBg(true);
    try {
      const data = await readImageFile(file, 1280);
      await setChatBgImage('wx', `group:${gid}`, data);
      wxChatFlags.update(groupRowId(gid), { bgMode: 'image', bgV: Date.now() });
      onToast('聊天背景已更新');
    } catch {
      onToast('图片处理失败，请重试');
    } finally {
      setUploadingBg(false);
    }
  };

  const pickAvatar = (file: File) => {
    const reader = new FileReader();
    reader.onerror = () => onToast('读取图片失败');
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => onToast('图片解析失败');
      img.onload = () => {
        const SIZE = 240;
        const canvas = document.createElement('canvas');
        canvas.width = SIZE;
        canvas.height = SIZE;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const scale = Math.max(SIZE / img.width, SIZE / img.height);
        ctx.drawImage(img, (SIZE - img.width * scale) / 2, (SIZE - img.height * scale) / 2, img.width * scale, img.height * scale);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        /* v149 联机群换头像（机主令「联机群换头像不管用」）：路由服务端 update.avatar ——
         *  成功后 refreshAll 同步（群成员列表/会话头像服务端广播 group-updated） */
        if (online) {
          void onlineApi
            .groupUpdate(online.groupId, { avatar: dataUrl })
            .then(() => useOnline.getState().refreshAll())
            .then(() => {
              onToast('群头像已更新');
              onUpdate({});
            })
            .catch((e: Error) => onToast(String(e?.message || '保存失败')));
          return;
        }
        // fix3-e①：群头像由机主改 → 直接走数据层带 actor（「群头像已更新」事件归属机主）；空补丁只刷新宿主
        updateGroup(gid, { avatar: dataUrl }, { actor: { kind: 'me', name: myActorLabel } });
        onUpdate({});
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const removeMember = (c: ContactRecord) => {
    setMemberSheet(null);
    setRemoveOpen(false);
    if (members.length <= 1) {
      onToast('至少保留一名成员');
      return;
    }
    // 踢人（三.3/六.3）：群主/管理员才可操作；群主不可被移出；成功后自动落「XX被移出群聊」系统消息
    if (!canManageTarget(c)) {
      onToast(amOwner ? '群主不可被移出' : '管理员只能移出普通成员');
      return;
    }
    /* v148 联机群：移出成员路由服务端（成员行 id，真人/AI 都支持），成功后 refreshAll 同步 */
    if (online) {
      const rowId = groupMemberRowIdOf(online.groupId, c.id);
      if (!rowId) {
        onToast('该成员暂不能移出');
        return;
      }
      void onlineApi
        .groupRemoveMember(online.groupId, rowId)
        .then(() => useOnline.getState().refreshAll())
        .then(() => onToast(`已将 ${memberNameOf(c)} 移出群聊`))
        .catch((e: Error) => onToast(String(e?.message || '移出失败')));
      return;
    }
    // fix3-e①：机主操作 → actor = { kind:'me' }（事件/感知注入知道是机主踢的人）
    const next = kickGroupMember(gid, c.id, {
      name: memberNameOf(c),
      actorName: meRec?.name || '机主',
      actor: { kind: 'me', name: myActorLabel },
    });
    if (next) {
      onToast(`已将 ${memberNameOf(c)} 移出群聊`);
      onUpdate({ memberIds: next.memberIds });
    }
  };

  /** 设为/取消管理员（仅群主；群主本人不可被设）：成功自动落系统消息（三.5）；fix3-e① actor = 机主 */
  const toggleAdmin = (c: ContactRecord, admin: boolean) => {
    setMemberSheet(null);
    if (!amOwner) return;
    /* v148 联机群：设/撤管理员路由服务端 */
    if (online) {
      const rowId = memberRowIdOfContact(online.groupId, c.id);
      if (!rowId) {
        onToast('该成员暂不能设置');
        return;
      }
      void onlineApi
        .groupSetRole(online.groupId, rowId, admin ? 'admin' : 'member')
        .then(() => useOnline.getState().refreshAll())
        .then(() => onToast(admin ? `已将 ${memberNameOf(c)} 设为管理员` : `已取消 ${memberNameOf(c)} 的管理员`))
        .catch((e: Error) => onToast(String(e?.message || '设置失败')));
      return;
    }
    const next = setGroupAdmin(gid, c.id, admin, { name: memberNameOf(c), actor: { kind: 'me', name: myActorLabel } });
    if (next) {
      onToast(admin ? `已将 ${memberNameOf(c)} 设为管理员` : `已取消 ${memberNameOf(c)} 的管理员`);
      onUpdate({}); // 空补丁：让宿主刷新群对象（adminIds 已在数据层落盘）
    }
  };

  /** 禁言（带时长；六.5 禁言期间不能发言）：成功自动落「XX被禁言 X」系统消息（三.4）；fix3-e① actor = 机主（写被禁言成员感知通知） */
  const applyMute = (c: ContactRecord, ms: number | null, label: string) => {
    setMuteSheet(null);
    setMemberSheet(null);
    /* v149 联机群禁言：路由服务端 mute（毫秒；0=解禁）；群主/管理员可对普通成员设置，
     *  服务端在消息发送侧强制拦截（被禁言期间不能发言） */
    if (online) {
      const rowId = memberRowIdOfContact(online.groupId, c.id);
      if (!rowId) {
        onToast('该成员暂不能禁言');
        return;
      }
      void onlineApi
        .groupMute(online.groupId, rowId, ms ?? 0)
        .then(() => useOnline.getState().refreshAll())
        .then(() => onToast(`已禁言 ${memberNameOf(c)} ${label}`))
        .catch((e: Error) => onToast(String(e?.message || '禁言失败')));
      return;
    }
    const next = muteGroupMember(gid, c.id, ms, { name: memberNameOf(c), actor: { kind: 'me', name: myActorLabel } });
    if (next) {
      onToast(`已禁言 ${memberNameOf(c)} ${label}`);
      onUpdate({});
    }
  };

  /** 解除禁言：自动落「XX被解除禁言」系统消息（三.4）；fix3-e① actor = 机主（写「禁言已被机主解除」感知通知） */
  const liftMute = (c: ContactRecord) => {
    setMemberSheet(null);
    if (online) {
      const rowId = memberRowIdOfContact(online.groupId, c.id);
      if (!rowId) {
        onToast('该成员暂不能解除禁言');
        return;
      }
      void onlineApi
        .groupMute(online.groupId, rowId, 0)
        .then(() => useOnline.getState().refreshAll())
        .then(() => onToast(`已解除 ${memberNameOf(c)} 的禁言`))
        .catch((e: Error) => onToast(String(e?.message || '解除失败')));
      return;
    }
    const next = unmuteGroupMember(gid, c.id, { name: memberNameOf(c), actor: { kind: 'me', name: myActorLabel } });
    if (next) {
      onToast(`已解除 ${memberNameOf(c)} 的禁言`);
      onUpdate({});
    }
  };

  /** 转让群主（仅群主；六.2 谁都不能取消群主，只能转让）：自动落「群主转让给 XX」系统消息（三.6）；确认后返回设置页；fix3-e① actor = 机主 */
  const doTransfer = (c: ContactRecord) => {
    setTransferConfirm(null);
    setMemberSheet(null);
    setMgmtOpen(null);
    /* v149 联机群转让群主：路由服务端 transfer（身份互换 + ownerId 移交 + 系统消息） */
    if (online) {
      const rowId = memberRowIdOfContact(online.groupId, c.id);
      if (!rowId) {
        onToast('该成员暂不能接任群主');
        return;
      }
      void onlineApi
        .groupTransfer(online.groupId, rowId)
        .then(() => useOnline.getState().refreshAll())
        .then(() => onToast(`群主已转让给 ${memberNameOf(c)}`))
        .catch((e: Error) => onToast(String(e?.message || '转让失败')));
      return;
    }
    const next = transferGroupOwner(gid, c.id, { name: memberNameOf(c), actor: { kind: 'me', name: myActorLabel } });
    if (next) {
      onToast(`群主已转让给 ${memberNameOf(c)}`);
      onUpdate({});
    }
  };

  const saveNotice = () => {
    /* v148 联机群：公告路由服务端 */
    if (online) {
      void onlineApi
        .groupUpdate(online.groupId, { announcement: noticeDraft.trim() })
        .then(() => useOnline.getState().refreshAll())
        .then(() => {
          setAnnounceOpen(false);
          onToast('群公告已更新');
          onUpdate({});
        })
        .catch((e: Error) => onToast(String(e?.message || '保存失败')));
      return;
    }
    // fix3-e①：公告由机主改 → 直接走数据层带 actor（「群公告已更新」事件归属机主）；空补丁只刷新宿主
    updateGroup(gid, { announcement: noticeDraft.trim() }, { actor: { kind: 'me', name: myActorLabel } });
    setAnnounceOpen(false);
    onToast('群公告已更新');
    onUpdate({});
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#EDEDED] dark:bg-[#111111]">
      <GroupNavBar title={`聊天信息(${members.length + 1})`} onBack={onBack} />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) pickAvatar(f);
          e.target.value = '';
        }}
      />

      {/* 成员格点（对照真微信：成员头像瓦片 + 虚线 ＋/－ 按钮；方形圆角头像与聊天页一致）。
          五.1 群成员列表：机主瓦片也在列；排序 = 群主 → 管理员 → 普通成员（机主按身份排位，不再恒居首位）；
          机主瓦片按称呼设置显示「凡凡（凑凑）」（用名字）或「凑凑」（用昵称），成员带群主/管理员身份徽标 */}
      <div className="bg-white px-4 py-4 dark:bg-[#1A1A1A]">
        <div className="grid grid-cols-5 gap-y-3">
          {[...(meRec ? [meRec] : []), ...members]
            .sort((a, b) => {
              // 群主在前、管理员其次、普通成员在后（同角色保持原序；机主按身份参与排序）
              const rank = (id: string) => (group.ownerId === id ? 0 : group.adminIds.includes(id) ? 1 : 2);
              return rank(a.id) - rank(b.id);
            })
            .map((m) => {
              const isMe = meRec != null && m.id === meRec.id;
              const rl = roleLabelOf(m.id);
              return (
                <div
                  key={m.id}
                  className="flex flex-col items-center gap-1.5"
                  data-testid={isMe ? 'wx-groupinfo-member-me' : `wx-groupinfo-member-${m.id}`}
                  onClick={isMe ? undefined : () => setMemberSheet(m)}
                  role={isMe ? undefined : 'button'}
                >
                  <WxAvatar src={m.avatar} alt={m.name} size={44} />
                  <span className="flex max-w-[64px] items-center gap-1 overflow-hidden">
                    <span className="truncate text-[11px] leading-none text-black/50 dark:text-white/50">
                      {isMe ? meTileLabel(m, addressMode) : memberNameOf(m)}
                    </span>
                    {rl && (
                      <span
                        className={`shrink-0 rounded-[3px] px-1 text-[9px] leading-[14px] ${
                          rl === '群主' ? 'bg-[#FA9D3B]/15 text-[#D07818]' : 'bg-[#07C160]/15 text-[#0C8B4D]'
                        }`}
                      >
                        {rl}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          <button
            type="button"
            aria-label="邀请成员"
            className="flex flex-col items-center gap-1.5"
            onClick={() => setInviteOpen(true)}
            data-testid="wx-groupinfo-invite"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-[6px] border-[1.5px] border-dashed border-black/[0.18] dark:border-white/[0.25]">
              <Plus className="h-[22px] w-[22px] text-black/30 dark:text-white/35" strokeWidth={1.6} />
            </span>
          </button>
          {canManage && members.length > 0 && (
            <button
              type="button"
              aria-label="移除成员"
              className="flex flex-col items-center gap-1.5"
              onClick={() => setRemoveOpen(true)}
              data-testid="wx-groupinfo-remove"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-[6px] border-[1.5px] border-dashed border-black/[0.18] dark:border-white/[0.25]">
                <Minus className="h-[22px] w-[22px] text-black/30 dark:text-white/35" strokeWidth={1.6} />
              </span>
            </button>
          )}
        </div>
      </div>

      {/* 置顶 / 免打扰（上移至成员栏下方首屏；按群独立） */}
      <div className="mt-2 divide-y divide-black/5 bg-white dark:divide-white/10 dark:bg-[#1A1A1A]">
        <SwitchRow
          label="置顶聊天"
          checked={flags[groupRowId(gid)]?.pinned === true}
          onChange={(v) => wxChatFlags.update(groupRowId(gid), { pinned: v })}
          testId="wx-groupinfo-pin"
        />
        <SwitchRow
          label="消息免打扰"
          checked={flags[groupRowId(gid)]?.muted === true}
          onChange={(v) => wxChatFlags.update(groupRowId(gid), { muted: v })}
          testId="wx-groupinfo-mute-switch"
        />
      </div>

      {/* 群资料 */}
      <div className="mt-2 divide-y divide-black/5 bg-white dark:divide-white/10 dark:bg-[#1A1A1A]">
        <InfoRow label="群聊名称" value={group.name} onClick={() => setDialog({ kind: 'name' })} testId="wx-groupinfo-name" />
        <InfoRow
          label="备注"
          value={group.remark?.trim() || '未设置'}
          onClick={() => setDialog({ kind: 'remark' })}
          testId="wx-groupinfo-remark"
        />
        {/* v149 联机群头像已支持修改（服务端 update.avatar）：与 AI 群同一入口 */}
        <button
          type="button"
          className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
          onClick={() => {
            fileRef.current?.click();
          }}
          data-testid="wx-groupinfo-avatar"
        >
          <span className="text-[16px]">群头像</span>
          <span className="ml-auto flex items-center gap-2">
            <GroupAvatar group={group} contacts={contacts} size={40} />
            <ChevronRight className="h-[18px] w-[18px] text-black/25 dark:text-white/25" strokeWidth={2} />
          </span>
        </button>
        <InfoRow
          label="群公告"
          value={group.announcement ? (group.announcement.length > 12 ? `${group.announcement.slice(0, 12)}…` : group.announcement) : '未设置'}
          onClick={() => {
            setNoticeDraft(group.announcement);
            setAnnounceOpen(true);
          }}
          testId="wx-groupinfo-notice"
        />
        <button
          type="button"
          data-testid="wx-groupinfo-bg"
          onClick={() => setBgOpen(true)}
          className="flex w-full items-center gap-3 px-4 py-[11px] text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]"
        >
          <span className="shrink-0 text-[16px]">聊天背景</span>
          <span className="ml-auto flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-[22px] w-[22px] rounded-[5px] border border-black/10 bg-cover bg-center dark:border-white/15"
              style={chatBgLayerStyle(bg, bgImageUrl) ?? { backgroundColor: WX_CHAT_BG_DEFAULT }}
            />
            <ChevronRight className="h-[18px] w-[18px] text-black/25 dark:text-white/25" strokeWidth={2} />
          </span>
        </button>
      </div>

      {/* 群管理（仅群主/管理员可见；管理员只能禁言，任命/转让仅群主；六.权限规则门控） */}
      {canManage && (
        <div className="mt-2 divide-y divide-black/5 bg-white dark:divide-white/10 dark:bg-[#1A1A1A]">
          <p className="px-4 pb-1 pt-3 text-[12px] text-black/40 dark:text-white/40">群管理</p>
          {amOwner && (
            <InfoRow
              label="管理员添加"
              value={group.adminIds.length > 0 ? `现有 ${group.adminIds.length} 名` : '未设置'}
              onClick={() => setMgmtOpen('admin-add')}
              testId="wx-groupinfo-mgmt-admin-add"
            />
          )}
          {amOwner && (
            <InfoRow
              label="取消管理员"
              value={group.adminIds.length > 0 ? `现有 ${group.adminIds.length} 名` : '无'}
              onClick={() => {
                if (group.adminIds.length === 0) {
                  onToast('当前没有管理员');
                  return;
                }
                setMgmtOpen('admin-remove');
              }}
              testId="wx-groupinfo-mgmt-admin-remove"
            />
          )}
          {/* v149 禁言/转让已支持联机群（服务端 mute/transfer），与 AI 群同一 UI 同一入口 */}
          <InfoRow
            label="禁言"
            value="选成员禁言/解禁"
            onClick={() => setMgmtOpen('mute')}
            testId="wx-groupinfo-mgmt-mute"
          />
          {amOwner && (
            <InfoRow
              label="转让群主"
              value="选一位成员接任"
              onClick={() => setMgmtOpen('transfer')}
              testId="wx-groupinfo-mgmt-transfer"
            />
          )}
        </div>
      )}

      {/* 记忆互通（按群开关；联机群 AI 成员在服务端跑，无本地互通概念 → 不显示） */}
      {!online && (
      <div className="mt-2 divide-y divide-black/5 bg-white dark:divide-white/10 dark:bg-[#1A1A1A]">
        <SwitchRow
          label="记忆与私聊互通"
          caption="开启后：群里发生的事，成员在私聊里也记得；关闭后群里的事不再进成员的私聊记忆。成员的私聊记忆始终会带进群聊（按群独立设置）。"
          checked={group.memoryInterop}
          onChange={(v) => {
            onUpdate({ memoryInterop: v });
            onToast(v ? '已开启互通' : '已关闭互通');
          }}
          testId="wx-groupinfo-interop"
        />
      </div>
      )}

      {/* 通用开关（分句发送/时间感知/置顶/免打扰；均按群独立；回复条数按机主令移除——成员条数跟随各自会话的设置） */}
      <div className="mt-2 divide-y divide-black/5 bg-white dark:divide-white/10 dark:bg-[#1A1A1A]">
        <SwitchRow
          label="分句发送"
          caption="开启后：你连续发的多条消息成员都不回复，把想说的话发完、输入框为空时再点一次「发送」，成员才统一回复"
          checked={sentenceOn}
          onChange={(v) => {
            saveSentenceSend(sessionKeyOf(gid), v);
            setSentenceOn(v);
            if (!v) {
              markPendingBatch(sessionKeyOf(gid), false);
            }
          }}
          testId="wx-groupinfo-sentence"
        />
        <SwitchRow
          label="回车键发送消息"
          checked={enterSend}
          onChange={(v) => setEnterSend('wx', v)}
          testId="wx-groupinfo-enter-send"
        />
        <SwitchRow
          label="时间感知"
          caption="让成员按当前时段与消息间隔感知时间（按群独立）"
          checked={timeAwareOn}
          onChange={(v) => {
            setTimeAware(sessionKeyOf(gid), v);
            setTimeAwareOn(v);
          }}
        />
        <SwitchRow
          label="动作描写"
          caption="开启后成员回复中的动作与情景描写会以灰色小字居中显示；关闭后自动过滤（按群独立）"
          checked={actionDescOn}
          onChange={(v) => {
            saveActionDescOn(sessionKeyOf(gid), v);
          }}
          testId="wx-groupinfo-action-desc"
        />
        {/* B1 群聊深度思考：指令始终注入（成员后台始终思考），开关只控制思维链卡片显隐（与单聊同口径） */}
        <SwitchRow
          label="深度思考"
          caption="开启后成员回复气泡上方可展开思维链卡片（按群独立）；关闭仅隐藏展示，成员仍会在后台深度思考"
          checked={deepThinkOn}
          onChange={(v) => {
            setDeepThinkOn(sessionKeyOf(gid), v);
          }}
          testId="wx-groupinfo-deep-think"
        />
      </div>

      <div className="mt-2 bg-white dark:bg-[#1A1A1A]">
        <InfoRow label="清空聊天记录" danger onClick={() => setConfirmClear(true)} testId="wx-groupinfo-clear" />
      </div>
      <button
        type="button"
        data-testid="wx-groupinfo-quit"
        onClick={() => setConfirmQuit(true)}
        className="mt-2 w-full bg-white py-[13px] text-center text-[16px] text-[#FA5150] active:bg-black/5 dark:bg-[#1A1A1A] dark:active:bg-white/5"
      >
        退出群聊
      </button>
      {/* #23 解散群聊仅群主可见：群主转让给 AI 后普通成员机主不再能一键解散全群（数据层不校验，UI 门控）；
          非群主用「退出群聊」复用既有退群路径（仅本机删除，群与 AI 成员保留） */}
      {amOwner && (
        <button
          type="button"
          data-testid="wx-groupinfo-dissolve"
          onClick={() => setConfirmDissolve(true)}
          className="mt-2 w-full bg-white py-[13px] text-center text-[16px] text-[#FA5150] active:bg-black/5 dark:bg-[#1A1A1A] dark:active:bg-white/5"
        >
          解散群聊
        </button>
      )}
      <div className="py-8 text-center text-[11px] text-black/30 dark:text-white/30">
        群聊为本地模拟，不含任何真实资金操作
      </div>

      {/* 成员操作（五.2-6：管理员/禁言/解禁/踢人/转让群主，按身份出按钮；六.权限规则门控） */}
      {memberSheet && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setMemberSheet(null)}>
          <div className="w-full rounded-t-[14px] bg-white p-2 pb-6 dark:bg-[#2C2C2C]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-3 py-2">
              <WxAvatar src={memberSheet.avatar} alt={memberSheet.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[15px]">
                  <span className="truncate">{memberNameOf(memberSheet)}</span>
                  {roleLabelOf(memberSheet.id) && (
                    <span
                      className={`shrink-0 rounded-[3px] px-1 text-[10px] leading-[16px] ${
                        roleLabelOf(memberSheet.id) === '群主' ? 'bg-[#FA9D3B]/15 text-[#D07818]' : 'bg-[#07C160]/15 text-[#0C8B4D]'
                      }`}
                    >
                      {roleLabelOf(memberSheet.id)}
                    </span>
                  )}
                </div>
                {groupMuteLeftText(group, memberSheet.id) && (
                  <div className="mt-0.5 flex items-center gap-1 text-[12px] text-[#FA5150]" data-testid="wx-groupinfo-mute-status">
                    <MicOff className="h-3 w-3" />
                    禁言中：{groupMuteLeftText(group, memberSheet.id)}
                  </div>
                )}
              </div>
            </div>
            {/* 设为/取消管理员（仅群主；群主本人不可被设） */}
            {amOwner && memberSheet.id !== group.ownerId && (
              <button
                type="button"
                data-testid="wx-groupinfo-toggle-admin"
                onClick={() => toggleAdmin(memberSheet, !group.adminIds.includes(memberSheet.id))}
                className="flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-left text-[15px] active:bg-black/5 dark:active:bg-white/5"
              >
                <Shield className="h-4 w-4" />
                {group.adminIds.includes(memberSheet.id) ? '取消管理员' : '设为管理员'}
              </button>
            )}
            {/* 禁言（群主：除自己外都能禁；管理员：仅普通成员） */}
            {canManageTarget(memberSheet) && !groupMuteLeftText(group, memberSheet.id) && (
              <button
                type="button"
                data-testid="wx-groupinfo-mute"
                onClick={() => setMuteSheet(memberSheet)}
                className="flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-left text-[15px] text-[#D07818] active:bg-black/5 dark:active:bg-white/5"
              >
                <MicOff className="h-4 w-4" />
                禁言
              </button>
            )}
            {/* 解除禁言 */}
            {canManageTarget(memberSheet) && groupMuteLeftText(group, memberSheet.id) && (
              <button
                type="button"
                data-testid="wx-groupinfo-unmute"
                onClick={() => liftMute(memberSheet)}
                className="flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-left text-[15px] text-[#0C8B4D] active:bg-black/5 dark:active:bg-white/5"
              >
                <Mic className="h-4 w-4" />
                解除禁言
              </button>
            )}
            {/* 转让群主（仅群主；六.2 只能转让不能取消） */}
            {amOwner && memberSheet.id !== group.ownerId && (
              <button
                type="button"
                data-testid="wx-groupinfo-transfer"
                onClick={() => {
                  setTransferConfirm(memberSheet);
                  setMemberSheet(null);
                }}
                className="flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-left text-[15px] text-[#D07818] active:bg-black/5 dark:active:bg-white/5"
              >
                <Crown className="h-4 w-4" />
                转让群主
              </button>
            )}
            {/* 移出群聊（群主：除自己外；管理员：仅普通成员） */}
            {canManageTarget(memberSheet) && (
              <button
                type="button"
                data-testid="wx-groupinfo-remove-member"
                onClick={() => removeMember(memberSheet)}
                className="mt-1 flex w-full items-center gap-3 rounded-[10px] px-3 py-3 text-left text-[15px] text-[#FA5150] active:bg-black/5 dark:active:bg-white/5"
              >
                <UserMinus className="h-4 w-4" />
                移出群聊
              </button>
            )}
            {!canManageTarget(memberSheet) && !amOwner && (
              <p className="px-3 pb-1 pt-2 text-[12px] leading-relaxed text-black/35 dark:text-white/35">
                你是普通成员，不能管理其他成员
              </p>
            )}
          </div>
        </div>
      )}

      {/* 禁言时长选择单（10 分钟 / 1 小时 / 3 小时 / 1 天 / 永久）：z-[60] 保证在群管理选择页之上立即弹出 */}
      {muteSheet && (
        <div className="fixed inset-0 z-[60] flex items-end bg-black/40" onClick={() => setMuteSheet(null)}>
          <div className="w-full rounded-t-[14px] bg-white p-2 pb-6 dark:bg-[#2C2C2C]" onClick={(e) => e.stopPropagation()}>
            <p className="px-3 py-2 text-[13px] text-black/45 dark:text-white/45">
              禁言 {memberNameOf(muteSheet)}（禁言期间不能在群里发言）
            </p>
            {GROUP_MUTE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                data-testid={`wx-groupinfo-mute-${p.ms === null ? 'forever' : p.ms}`}
                onClick={() => applyMute(muteSheet, p.ms, p.label)}
                className="flex w-full items-center justify-between rounded-[10px] px-3 py-3 text-left text-[15px] active:bg-black/5 dark:active:bg-white/5"
              >
                <span>{p.label}</span>
                {p.ms === null && <span className="text-[12px] text-[#FA5150]">直到解除</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 转让群主确认：z-[60] 保证在群管理选择页之上立即弹出（与禁言时长单同款修复）；确认后返回设置页 */}
      {transferConfirm && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-8" onClick={() => setTransferConfirm(null)}>
          <div className="w-full max-w-[300px] rounded-[14px] bg-white p-5 dark:bg-[#2C2C2C]" onClick={(e) => e.stopPropagation()}>
            <p className="text-[16px] font-medium">转让群主</p>
            <p className="mt-2 text-[13px] leading-relaxed text-black/55 dark:text-white/55">
              确定把群主转让给「{memberNameOf(transferConfirm)}」吗？转让后你将成为普通成员。
            </p>
            <div className="mt-4 flex gap-2.5">
              <button
                type="button"
                onClick={() => setTransferConfirm(null)}
                className="h-10 flex-1 rounded-[8px] bg-black/5 text-[14px] dark:bg-white/10"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="wx-groupinfo-transfer-confirm"
                onClick={() => doTransfer(transferConfirm)}
                className="h-10 flex-1 rounded-[8px] bg-[#07C160] text-[14px] font-medium text-white active:opacity-80"
              >
                确认转让
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 群管理选择页（集中管理入口）：管理员添加 / 取消管理员 / 禁言 / 转让群主；操作复用数据层同款函数（自动落系统消息） */}
      {mgmtOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#EDEDED] dark:bg-[#111111]">
          <GroupNavBar
            title={mgmtOpen === 'admin-add' ? '管理员添加' : mgmtOpen === 'admin-remove' ? '取消管理员' : mgmtOpen === 'mute' ? '禁言成员' : '转让群主'}
            onBack={() => setMgmtOpen(null)}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="px-8 py-3 text-center text-[12px] leading-relaxed text-black/35 dark:text-white/35">
              {mgmtOpen === 'admin-add' && '点击普通成员将其设为管理员（仅群主）'}
              {mgmtOpen === 'admin-remove' && '点击管理员取消其管理员身份（仅群主）'}
              {mgmtOpen === 'mute' && '点击成员进行禁言（可选时长）；已禁言成员可直接解除'}
              {mgmtOpen === 'transfer' && '点击成员把群主转让给 TA，转让后你将成为普通成员'}
            </p>
            <div className="bg-white dark:bg-[#1A1A1A]">
              {(mgmtOpen === 'admin-add'
                ? members.filter((m) => groupRoleOf(group, m.id) === 'member')
                : mgmtOpen === 'admin-remove'
                  ? members.filter((m) => groupRoleOf(group, m.id) === 'admin')
                  : mgmtOpen === 'mute'
                    ? members.filter((m) => canManageTarget(m))
                    : members.filter((m) => m.id !== group.ownerId)
              ).map((m) => {
                const mutedLeft = groupMuteLeftText(group, m.id);
                return (
                  <div key={m.id} className="flex w-full items-center gap-3 px-4 py-2.5">
                    <WxAvatar src={m.avatar} alt={m.name} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px]">{memberNameOf(m)}</p>
                      {mgmtOpen === 'mute' && mutedLeft && (
                        <p className="mt-0.5 text-[12px] text-[#FA5150]">禁言中：{mutedLeft}</p>
                      )}
                    </div>
                    {mgmtOpen === 'admin-add' && (
                      <button
                        type="button"
                        data-testid={`wx-groupinfo-mgmt-add-${m.id}`}
                        onClick={() => toggleAdmin(m, true)}
                        className="shrink-0 rounded-[8px] bg-[#07C160]/10 px-3 py-1.5 text-[13px] text-[#0C8B4D] active:opacity-70"
                      >
                        设为管理员
                      </button>
                    )}
                    {mgmtOpen === 'admin-remove' && (
                      <button
                        type="button"
                        data-testid={`wx-groupinfo-mgmt-remove-${m.id}`}
                        onClick={() => toggleAdmin(m, false)}
                        className="shrink-0 rounded-[8px] bg-[#FA5150]/10 px-3 py-1.5 text-[13px] text-[#FA5150] active:opacity-70"
                      >
                        取消管理员
                      </button>
                    )}
                    {mgmtOpen === 'mute' && (
                      mutedLeft ? (
                        <button
                          type="button"
                          data-testid={`wx-groupinfo-mgmt-unmute-${m.id}`}
                          onClick={() => liftMute(m)}
                          className="shrink-0 rounded-[8px] bg-[#07C160]/10 px-3 py-1.5 text-[13px] text-[#0C8B4D] active:opacity-70"
                        >
                          解除禁言
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid={`wx-groupinfo-mgmt-mute-${m.id}`}
                          onClick={() => setMuteSheet(m)}
                          className="shrink-0 rounded-[8px] bg-[#FA9D3B]/10 px-3 py-1.5 text-[13px] text-[#D07818] active:opacity-70"
                        >
                          禁言
                        </button>
                      )
                    )}
                    {mgmtOpen === 'transfer' && (
                      <button
                        type="button"
                        data-testid={`wx-groupinfo-mgmt-transfer-${m.id}`}
                        onClick={() => setTransferConfirm(m)}
                        className="shrink-0 rounded-[8px] bg-[#FA9D3B]/10 px-3 py-1.5 text-[13px] text-[#D07818] active:opacity-70"
                      >
                        转让给 TA
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 移除成员（虚线 － 入口） */}
      {removeOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#EDEDED] dark:bg-[#111111]">
          <GroupNavBar title="移除成员" onBack={() => setRemoveOpen(false)} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="bg-white dark:bg-[#1A1A1A]">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`wx-group-remove-${m.id}`}
                  onClick={() => removeMember(m)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
                >
                  <WxAvatar src={m.avatar} alt={m.name} size={40} />
                  <span className="min-w-0 flex-1 truncate text-[15px]">{memberNameOf(m)}</span>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/5 dark:bg-white/10">
                    <Minus className="h-4 w-4 text-black/45 dark:text-white/50" />
                  </span>
                </button>
              ))}
            </div>
            <div className="px-8 py-10 text-center text-[12px] text-black/35 dark:text-white/35">点击成员将其移出群聊（至少保留一名）</div>
          </div>
        </div>
      )}

      {/* 邀请成员 */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#EDEDED] dark:bg-[#111111]">
          <GroupNavBar title="邀请成员" onBack={() => setInviteOpen(false)} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {/* v148 联机群：邀请好友（服务端 groupAddMember）+ 拉我的 AI 入群（快照进服务端） */}
            {online ? (
              <>
                <p className="px-4 pb-1 pt-3 text-[12px] text-black/40 dark:text-white/40">邀请好友</p>
                {(authPhase === 'authed' ? onlineInviteFriends : []).filter((f) => !(onlineGroupInfo?.members ?? []).some((m) => m.kind === 'user' && m.userId === f.userId)).length === 0 ? (
                  <div className="px-8 py-6 text-center text-[13px] text-black/40 dark:text-white/40">没有可邀请的好友（都在群里了）</div>
                ) : (
                  <div className="bg-white dark:bg-[#1A1A1A]">
                    {(authPhase === 'authed' ? onlineInviteFriends : [])
                      .filter((f) => !(onlineGroupInfo?.members ?? []).some((m) => m.kind === 'user' && m.userId === f.userId))
                      .map((f) => (
                        <button
                          key={f.userId}
                          type="button"
                          data-testid={`wx-group-invite-online-${f.userId}`}
                          onClick={() => {
                            void onlineApi
                              .groupAddMember(online.groupId, { kind: 'user', userId: f.userId })
                              .then(() => useOnline.getState().refreshAll())
                              .then(() => {
                                onToast(`已邀请 ${f.nickname}`);
                                setInviteOpen(false);
                              })
                              .catch((e: Error) => onToast(String(e?.message || '邀请失败')));
                          }}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
                        >
                          <WxAvatar src={platformAvatar(f, 'wx')} alt={f.nickname} size={40} />
                          <span className="min-w-0 flex-1 truncate text-[15px]">{onlineDisplayName(f, 'wx')}</span>
                          <UserPlus className="h-4 w-4 shrink-0 text-black/40 dark:text-white/40" />
                        </button>
                      ))}
                  </div>
                )}
                <p className="px-4 pb-1 pt-4 text-[12px] text-black/40 dark:text-white/40">拉我的 AI 入群</p>
                {onlineAiChars.filter((c) => !(onlineGroupInfo?.members ?? []).some((m) => m.kind === 'ai' && m.localCharId === c.id)).length === 0 ? (
                  <div className="px-8 py-6 text-center text-[13px] text-black/40 dark:text-white/40">没有可拉入的 AI</div>
                ) : (
                  <div className="bg-white dark:bg-[#1A1A1A]">
                    {onlineAiChars
                      .filter((c) => !(onlineGroupInfo?.members ?? []).some((m) => m.kind === 'ai' && m.localCharId === c.id))
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          data-testid={`wx-group-invite-ai-${c.id}`}
                          onClick={() => {
                            void onlineApi
                              .groupAddMember(online.groupId, {
                                kind: 'ai',
                                name: c.nickname || c.name,
                                avatar: c.avatar ?? '',
                                snapshot: {
                                  gender: c.gender, age: c.age, height: c.height, weight: c.weight,
                                  occupation: c.occupation, company: c.company, region: c.region,
                                  persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                                  customRules: c.customRules, relation: c.relation, birthday: c.birthday, nickname: c.nickname,
                                },
                                localCharId: c.id,
                              })
                              .then(() => useOnline.getState().refreshAll())
                              .then(() => {
                                onToast(`${c.nickname || c.name} 已进群`);
                                setInviteOpen(false);
                              })
                              .catch((e: Error) => onToast(String(e?.message || '拉入失败')));
                          }}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
                        >
                          <WxAvatar src={c.avatar} alt={c.name} size={40} />
                          <span className="min-w-0 flex-1 truncate text-[15px]">{c.nickname || c.name}</span>
                          <UserPlus className="h-4 w-4 shrink-0 text-black/40 dark:text-white/40" />
                        </button>
                      ))}
                  </div>
                )}
              </>
            ) : candidates.length === 0 ? (
              <div className="px-8 py-20 text-center text-[13px] text-black/40 dark:text-white/40">没有可邀请的微信好友</div>
            ) : (
              <div className="bg-white dark:bg-[#1A1A1A]">
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`wx-group-invite-${c.id}`}
                    onClick={() => {
                      // 三.1：入群自动落「XX加入了群聊」系统消息（事件在数据层 addGroupMember 内生成）；
                      // fix3-e②：机主邀请 → 事件文案带邀请人（「{机主名}邀请{成员}加入了群聊」，AI 感知可还原是谁拉进来的）
                      const next = addGroupMember(gid, c.id, {
                        name: memberNameOf(c),
                        eventText: `${myActorLabel}邀请${memberNameOf(c)}加入了群聊`,
                      });
                      if (!next) {
                        onToast(`群成员已达上限（${GROUP_MEMBER_CAP} 人）`);
                        return;
                      }
                      onUpdate({ memberIds: next.memberIds });
                      onToast(`已邀请 ${memberNameOf(c)}`);
                      setInviteOpen(false);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
                  >
                    <WxAvatar src={c.avatar} alt={c.name} size={40} />
                    <span className="min-w-0 flex-1 truncate text-[15px]">{memberNameOf(c)}</span>
                    <UserPlus className="h-4 w-4 shrink-0 text-black/40 dark:text-white/40" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 群公告编辑页（独立整页：多行文本 + 字数 + 保存，替代原单行弹窗） */}
      {announceOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#EDEDED] dark:bg-[#111111]" data-testid="wx-group-notice-page">
          <div className="shrink-0 border-b border-black/5 bg-[#EDEDED]/95 pt-[54px] backdrop-blur dark:border-white/10 dark:bg-[#111111]/95">
            <div className="flex h-11 items-center px-2">
              <button
                type="button"
                aria-label="返回"
                data-testid="wx-group-notice-back"
                onClick={() => setAnnounceOpen(false)}
                className="flex items-center px-1 active:opacity-50"
              >
                <ChevronLeft className="h-7 w-7" strokeWidth={2} />
              </button>
              <div className="flex-1 text-center text-[17px] font-medium">群公告</div>
              <button
                type="button"
                data-testid="wx-group-notice-save"
                onClick={saveNotice}
                className="px-2 text-[15px] font-medium text-[#07C160] active:opacity-60"
              >
                保存
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 px-3 pt-3">
            <div className="rounded-[10px] bg-white p-3.5 dark:bg-[#1A1A1A]">
              <textarea
                data-testid="wx-group-notice-input"
                value={noticeDraft}
                maxLength={300}
                onChange={(e) => setNoticeDraft(e.target.value)}
                rows={9}
                placeholder="写入群公告：置顶须知、群规、本周安排…成员会在群聊语境里看到（AI 回复时也会参考）"
                className="w-full resize-none bg-transparent text-[15.5px] leading-[1.7] outline-none placeholder:text-black/30 dark:placeholder:text-white/30"
              />
            </div>
            <p className="px-1 pt-2 text-right text-[12px] text-black/35 dark:text-white/35">{noticeDraft.length}/300</p>
            <p className="px-1 text-[12.5px] leading-[1.6] text-black/40 dark:text-white/40">
              群公告会注入每个成员的聊天语境，让群聊更有真实感；清空内容并保存即可删除公告。
            </p>
          </div>
        </div>
      )}

      {/* 聊天背景页（与单聊同一套 ChatBgPage；按群隔离持久化） */}
      {bgOpen && (
        <div className="fixed inset-0 z-50">
          <ChatBgPage
            variant="wx"
            bg={bg}
            bgImageUrl={bgImageUrl}
            uploading={uploadingBg}
            onBack={() => setBgOpen(false)}
            onPickColor={handlePickBgColor}
            onPickImageFile={(f) => void handleUploadBg(f)}
            onResetBg={handleResetBg}
          />
        </div>
      )}


      {dialog?.kind === 'name' && (
        <CenterDialog
          title="群聊名称"
          initial={group.name}
          onCancel={() => setDialog(null)}
          onSave={(v) => {
            const t = v.trim();
            // fix3-e①：群名由机主改 → 直接走数据层带 actor（「群名被修改为…」事件归属机主）；空补丁只刷新宿主
            if (t) updateGroup(gid, { name: t }, { actor: { kind: 'me', name: myActorLabel } });
            if (t) onUpdate({});
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'remark' && (
        <CenterDialog
          title="群备注"
          initial={group.remark ?? ''}
          onCancel={() => setDialog(null)}
          onSave={(v) => {
            onUpdate({ remark: v.trim() });
            setDialog(null);
            onToast(v.trim() ? '备注已保存' : '备注已清除');
          }}
        />
      )}
      {confirmClear && (
        <ConfirmDialog
          text="确定清空该群的聊天记录？"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            /* v148 联机群：给现有消息全部登记 tombstone（服务端历史镜像回来不再出现） */
            if (online) {
              for (const m of loadGroupMsgs(gid)) if (m.oid) noteMsgDeleted(online.convKey, m.oid);
            }
            saveGroupMsgs(gid, []);
            setConfirmClear(false);
            onToast('已清空');
            onUpdate({});
          }}
        />
      )}
      {confirmQuit && (
        <ConfirmDialog
          text="退出后将删除本机的群聊记录，并不再接收此群消息，确定退出？"
          onCancel={() => setConfirmQuit(false)}
          onConfirm={() => {
            setConfirmQuit(false);
            onQuit();
          }}
        />
      )}
      {confirmDissolve && (
        <ConfirmDialog
          text="解散后所有成员都将退出该群，聊天记录与群聊记忆将被删除，确定解散？"
          onCancel={() => setConfirmDissolve(false)}
          onConfirm={() => {
            setConfirmDissolve(false);
            onDissolve();
          }}
        />
      )}
      {/* 页内 toast（微信根 toast 在群聊分支不渲染） */}
      <LocalToast msg={toastMsg} />
    </div>
  );
}

// ---------------- 群聊页 ----------------

/**
 * 群聊页。群回合引擎（多角色顺序流式回复）：
 * - runningRef 防重入；每个角色 await 一次 beginChatStream→finalize 的完整回合；
 * - 流式气泡头像/名字由 groupSpeaker 模块级 map 提供（页面中途退出重进也能对上发言角色）；
 * - finalize 里 loadGroupMsgs→append→saveGroupMsgs（组件卸载后照样落盘）+ 未读 + 记忆提取。
 */
let activeGroupKey: string | null = null;
const groupSpeaker = new Map<string, string>();

// #27 AI 成员 @ 级联节流（模块态，双端同构）：groupCascadeAt 记录同群同成员上次被级联必答的时间
// （5 分钟冷却，防用户消息回合与级联回合叠加刷屏）；groupCascadeDepth>0 表示正处于级联触发的回合，
// 禁止再级联（防 A@B → B@C → … 无限链）。
const GROUP_CASCADE_COOLDOWN_MS = 5 * 60_000;
const groupCascadeAt = new Map<string, number>();
let groupCascadeDepth = 0;

// v1.9.25 成员互相接话节流（模块态，双端同构）：groupInterjectAt 记录同群上次「自然插话」的
// 时间（3 分钟群级冷却，防每轮都有人插话刷屏）；是否插话由触发现场掷骰（最后一条是表情包 →
// 60% 斗图机会，普通消息 → 32%），深度标记复用 groupCascadeDepth（旁路回合统一防重入口径）。
const GROUP_INTERJECT_COOLDOWN_MS = 3 * 60_000;
const groupInterjectAt = new Map<string, number>();

// v1.9.26 链式接话轮数硬上限（双端同构）：用户一条消息的回合结束后，最多再链 N 个「AI→AI」
// 接话轮（@ 级联 + 自然插话共用预算；A@B → B 回应 → 再 @C/掷骰插话 → C 接话…到上限即止），
// 防多成员你一言我一语刷屏；[SKIP] 沉默同样计入预算，兜住请求成本。
const GROUP_BYPASS_MAX_TURNS = 2;

/** 群加号面板动作（与单聊加号面板同一组入口；红包/转账按群范围限定仅入口） */
type GroupPlusAction = 'camera' | 'image' | 'voicecall' | 'videocall' | 'redpacket' | 'transfer' | 'location' | 'favorite';

/** 群加号面板（机主令「群聊切主题后与私聊完全一致」）：主题语言与单聊 PlusPanel 同款——
 *  液态 = 右锚定悬浮玻璃竖列表（lg-sheet + lg-menu-row）；iOS 主题 = 毛玻璃宫格容器；
 *  古早 = 白底硬边顶线宫格；默认 = 原灰底宫格（像素级不变）。项集保持群范围（无 offline/textcard 等） */
function WxGroupPlusPanel({
  onAction,
  liquid = false,
  retro = false,
  glass = false,
}: {
  onAction: (a: GroupPlusAction) => void;
  /** 液态玻璃主题（与私聊同款竖列表玻璃容器） */
  liquid?: boolean;
  /** 古早主题（白底硬边顶线） */
  retro?: boolean;
  /** iOS 主题（毛玻璃容器） */
  glass?: boolean;
}) {
  const all: Array<{ key: GroupPlusAction; label: string; icon: React.ReactNode }> = [
    { key: 'camera', label: '相机', icon: <Camera className="h-[26px] w-[26px]" strokeWidth={1.6} /> },
    { key: 'image', label: '图片', icon: <ImageIcon className="h-[26px] w-[26px]" strokeWidth={1.6} /> },
    { key: 'voicecall', label: '语音通话', icon: <Phone className="h-[25px] w-[25px]" strokeWidth={1.6} /> },
    { key: 'videocall', label: '视频通话', icon: <Video className="h-[25px] w-[25px]" strokeWidth={1.6} /> },
    { key: 'redpacket', label: '红包', icon: <Gift className="h-[26px] w-[26px]" strokeWidth={1.6} /> },
    { key: 'transfer', label: '转账', icon: <ArrowLeftRight className="h-[25px] w-[25px]" strokeWidth={1.6} /> },
    { key: 'location', label: '位置', icon: <MapPin className="h-[26px] w-[26px]" strokeWidth={1.6} /> },
    { key: 'favorite', label: '收藏', icon: <Star className="h-[25px] w-[25px]" strokeWidth={1.6} /> },
  ];
  return (
    <div
      className={`shrink-0 ${
        liquid
          ? /* 液态（与私聊同款）：竖向乳白玻璃列表（宽度由外层包裹容器右锚定 248px 控制） */
            'lg-sheet mb-2.5 rounded-[20px] py-[4px]'
          : retro
          ? /* 古早（与私聊同款）：白底 + 硬边顶线 */
            'border-t border-[#C9CBD2] bg-[#F5F5F7] px-2 pb-[max(16px,env(safe-area-inset-bottom))] pt-4 dark:border-[#3A3A44] dark:bg-[#232329]'
          : glass
          ? /* iOS 主题（与私聊同款）：与顶栏/输入栏同语言的毛玻璃容器 */
            'border-t border-white/60 bg-white/60 px-2 pb-[max(16px,env(safe-area-inset-bottom))] pt-4 backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.06]'
          : 'border-t border-black/[0.05] bg-[#F7F7F7] px-2 pb-[max(16px,env(safe-area-inset-bottom))] pt-4 dark:border-white/[0.06] dark:bg-[#161616]'
      }`}
      data-testid="wx-group-plus-panel"
    >
      {liquid ? (
        /* 液态竖列表（与私聊同款 lg-menu-row 行） */
        <div className="flex flex-col">
          {all.map((it) => (
            <button
              key={it.key}
              type="button"
              data-testid={`wx-group-plus-${it.key}`}
              onClick={() => onAction(it.key)}
              className="lg-menu-row flex h-[44px] w-full items-center gap-3.5 px-5 text-left text-[14.5px] font-semibold text-[#1C1C1E] dark:text-white/90"
            >
              <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center text-black/80 dark:text-white/85 [&_svg]:h-[20px] [&_svg]:w-[20px]">{it.icon}</span>
              {it.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-4">
          {all.map((it) => (
            <button
              key={it.key}
              type="button"
              data-testid={`wx-group-plus-${it.key}`}
              onClick={() => onAction(it.key)}
              className="flex flex-col items-center gap-[7px] py-2 active:bg-black/[0.04] dark:active:bg-white/[0.06]"
            >
              <span
                className={
                  retro
                    ? /* 古早（与私聊同款）：无瓷贴的深灰实底圆角方块 + 深灰图标 */
                      'flex h-[52px] w-[52px] items-center justify-center rounded-[6px] bg-[#DEE0E4] text-[#3A3E4C] dark:bg-[#2C2C34] dark:text-white/85'
                    : 'flex h-[57px] w-[57px] items-center justify-center rounded-[14px] bg-white text-black/70 shadow-[0_1px_5px_rgba(0,0,0,0.05)] dark:bg-[#242428] dark:text-white/75'
                }
              >
                {it.icon}
              </span>
              <span className="text-[12px] text-black/60 dark:text-white/60">{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 输入框上方快捷功能条（群聊版）：图标/文案与群加号面板同源（仅群内可用的 7 项；
 *  「收藏」为群专属功能不在设置清单里；offline/textcard/together/gift 群内不支持，自动排除） */
const WXG_QUICK_META: Record<string, { label: string; icon: React.ReactNode }> = {
  camera: { label: '相机', icon: <Camera className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
  image: { label: '图片', icon: <ImageIcon className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
  voicecall: { label: '语音通话', icon: <Phone className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
  videocall: { label: '视频通话', icon: <Video className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
  redpacket: { label: '红包', icon: <Gift className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
  transfer: { label: '转账', icon: <ArrowLeftRight className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
  location: { label: '位置', icon: <MapPin className="h-[14px] w-[14px]" strokeWidth={2.2} /> },
};

// ---------------- 群红包/转账页面组件（微信风格；纯本地模拟） ----------------

/** 完整时间：2026年9月19日 20:32:08（群红包/转账详情页领取时间用） */
function fmtGrpFullTime(ts: number): string {
  const d = new Date(ts);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** 群红包总额：普通 = 单个金额×个数；拼手气 = 总金额；专属 = 单个金额 */
export function groupRpTotal(mode: GroupRpData['mode'], amount: number, count: number): number {
  return mode === 'normal' ? round2(amount * count) : round2(amount);
}

/**
 * 群发红包页（微信风格；与单聊发红包页同一套视觉，字段按群场景扩展）：
 * 普通（单个金额×个数）/ 拼手气（总金额+个数）/ 专属（单个金额 + 指定群成员领取）+ 祝福语 + 支付方式。
 * 支付方式 sheet 与单聊共用 WxPayMethodSheet。
 */
function GroupRpCompose({
  members,
  meBalanceLabel,
  onBack,
  onSubmit,
  onToast,
}: {
  members: ContactRecord[];
  meBalanceLabel: string;
  onBack: () => void;
  onSubmit: (p: { mode: GroupRpData['mode']; amount: number; count: number; blessing: string; target: ContactRecord | null }, methodId: string) => void;
  onToast: (m: string) => void;
}) {
  const [tab, setTab] = useState<GroupRpData['mode']>('normal');
  const [val, setVal] = useState('');
  const [count, setCount] = useState('1');
  const [blessing, setBlessing] = useState('');
  const [methodId, setMethodId] = useState('balance');
  const [methodOpen, setMethodOpen] = useState(false);
  const [target, setTarget] = useState<ContactRecord | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const num = parseFloat(val || '0');
  const cnt = Math.min(100, Math.max(1, Math.round(parseFloat(count) || 1)));
  const ok = num >= 0.01 && (tab !== 'exclusive' || target != null);
  const total = groupRpTotal(tab, num, cnt);
  const submit = () => {
    if (!ok) {
      onToast('请输入金额');
      return;
    }
    if (total > 2000) {
      onToast('红包总额不可超过 2000 元');
      return;
    }
    onSubmit({ mode: tab, amount: num, count: tab === 'lucky' ? cnt : tab === 'normal' ? cnt : 1, blessing: blessing.trim() || '恭喜发财，大吉大利', target }, methodId);
  };
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="wx-grp-rp-compose">
      <div className="shrink-0 bg-[#EDEDED] pt-[54px] dark:bg-[#111111]">
        <div className="flex h-11 items-center px-2">
          <button type="button" aria-label="返回" data-testid="wx-grp-rp-back" onClick={onBack} className="active:opacity-50">
            <ChevronLeft className="h-7 w-7" strokeWidth={2} />
          </button>
          <div className="flex-1 pr-8 text-center text-[17px] font-medium">发红包</div>
        </div>
      </div>
      {/* tab 行 */}
      <div className="flex shrink-0 items-center gap-7 bg-[#EDEDED] px-5 pt-1 dark:bg-[#111111]">
        {([['normal', '普通红包'], ['lucky', '拼手气红包'], ['exclusive', '专属红包']] as const).map(([t, label]) => (
          <button key={t} type="button" data-testid={`wx-grp-rp-tab-${t}`} onClick={() => setTab(t)} className="relative pb-2.5">
            <span className={`text-[15px] ${tab === t ? 'font-medium text-black dark:text-white' : 'text-black/45 dark:text-white/45'}`}>{label}</span>
            {tab === t ? <span className="absolute inset-x-1.5 bottom-0 h-[3px] rounded-full bg-[#F04A3A]" aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4">
        <div className="flex items-center justify-between rounded-[10px] bg-white px-4 py-[13px] dark:bg-[#1A1A1A]">
          <span className="text-[16px]">{tab === 'lucky' ? '总金额' : '单个金额'}</span>
          <span className="flex items-center gap-1 text-[15px]">
            <span className="text-black/50 dark:text-white/50">¥</span>
            <input
              value={val}
              inputMode="decimal"
              onChange={(e) => setVal(sanitizeAmount(e.target.value))}
              placeholder="0.00"
              aria-label="红包金额"
              data-testid="wx-grp-rp-amount"
              className="w-[96px] bg-transparent text-right text-[15px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
            />
          </span>
        </div>
        {tab !== 'exclusive' ? (
          <div className="mt-3 flex items-center justify-between rounded-[10px] bg-white px-4 py-[13px] dark:bg-[#1A1A1A]">
            <span className="text-[16px]">红包个数</span>
            <span className="flex items-center gap-2">
              <input
                value={count}
                inputMode="numeric"
                onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 3))}
                aria-label="红包个数"
                data-testid="wx-grp-rp-count"
                className="w-[72px] bg-transparent text-right text-[15px] outline-none"
              />
              <span className="text-[15px] text-black/50 dark:text-white/50">个</span>
            </span>
          </div>
        ) : (
          <button
            type="button"
            data-testid="wx-grp-rp-target"
            onClick={() => setPickOpen(true)}
            className="mt-3 flex w-full items-center justify-between rounded-[10px] bg-white px-4 py-[13px] text-left active:bg-black/[0.03] dark:bg-[#1A1A1A] dark:active:bg-white/[0.06]"
          >
            <span className="text-[16px]">指定成员</span>
            <span className="ml-auto flex items-center gap-2">
              {target ? (
                <>
                  <WxAvatar src={target.avatar} alt={memberNameOf(target)} size={26} />
                  <span className="text-[15px]">{memberNameOf(target)}</span>
                </>
              ) : (
                <span className="text-[14px] text-black/35 dark:text-white/35">选择群成员</span>
              )}
              <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} />
            </span>
          </button>
        )}
        <div className="mt-3 flex items-center gap-2 rounded-[10px] bg-white px-4 py-[14px] dark:bg-[#1A1A1A]">
          <input
            value={blessing}
            onChange={(e) => setBlessing(e.target.value.slice(0, 25))}
            placeholder="恭喜发财，大吉大利"
            data-testid="wx-grp-rp-blessing"
            className="h-8 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
          />
        </div>
        {/* 支付方式（与单聊共用同一套 sheet） */}
        <div className="mt-3 overflow-hidden rounded-[10px] bg-white dark:bg-[#1A1A1A]">
          <button
            type="button"
            data-testid="wx-grp-rp-method"
            onClick={() => setMethodOpen(true)}
            className="flex w-full items-center px-4 py-[14px] text-left active:bg-black/[0.03] dark:active:bg-white/[0.06]"
          >
            <span className="flex-1 text-[16px]">支付方式</span>
            <span className="mr-1 max-w-[58%] truncate text-[14px] text-black/45 dark:text-white/45">{meBalanceLabel}</span>
            <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} />
          </button>
        </div>

        <div className="mt-10 text-center">
          <p className="font-semibold" data-testid="wx-grp-rp-big">
            <span className="text-[28px]">¥</span>
            <span className="ml-2 text-[48px] leading-none">{val || '0.00'}</span>
            {tab === 'normal' && cnt > 1 ? <span className="ml-2 text-[15px] font-normal text-black/45 dark:text-white/45">× {cnt} 个</span> : null}
          </p>
          <button
            type="button"
            data-testid="wx-grp-rp-send"
            onClick={submit}
            className={`mt-8 h-[46px] w-[230px] rounded-[8px] text-[17px] font-medium text-white active:brightness-95 ${
              ok ? 'bg-[#F04A3A]' : 'bg-[#F04A3A]/45'
            }`}
          >
            塞钱进红包
          </button>
        </div>
      </div>
      <p className="shrink-0 pb-6 pt-4 text-center text-[12px] text-black/35 dark:text-white/35">未领取的红包，将于24小时后发起退款（群成员按人设领取）</p>
      {methodOpen ? (
        <WxPayMethodSheet
          cards={loadCards()}
          // audit4-L5：跨月惰性重置（对照单聊 wechat.tsx 同款）——直读 loadFamilyCardsIn() 跨月后
          // 「本月可用」显示旧值；扣款侧 wxCanPay/wxExecutePayment 自带重置不超额，仅显示路径需重置
          familyIn={resetFamilyCardsInMonth()}
          selectedId={methodId}
          onClose={() => setMethodOpen(false)}
          onPick={(id) => {
            setMethodId(id);
            setMethodOpen(false);
          }}
        />
      ) : null}
      {pickOpen ? (
        <div className="absolute inset-0 z-50 flex flex-col justify-end bg-black/45" onClick={() => setPickOpen(false)} data-testid="wx-grp-rp-target-sheet">
          <div className="max-h-[62%] overflow-hidden rounded-t-[14px] bg-white pb-4 dark:bg-[#2C2C2C]" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 pb-1 pt-4 text-[15px] font-medium">选择指定成员（只有 TA 能领这个红包）</div>
            <div className="max-h-[52vh] overflow-y-auto">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`wx-grp-rp-target-${m.id}`}
                  onClick={() => {
                    setTarget(m);
                    setPickOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
                >
                  <WxAvatar src={m.avatar} alt={memberNameOf(m)} size={38} />
                  <span className="min-w-0 flex-1 truncate text-[15px]">{memberNameOf(m)}</span>
                  {target?.id === m.id ? <Check className="h-5 w-5 shrink-0 text-[#07C160]" aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 群转账选人页：先从群成员里选一个收款人，再进与单聊同款的 TransferCompose（共用同一套组件） */
function GroupTrPickPage({
  members,
  groupName,
  onBack,
  onPick,
}: {
  members: ContactRecord[];
  groupName: string;
  onBack: () => void;
  onPick: (c: ContactRecord) => void;
}) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="wx-grp-tr-pick">
      <div className="shrink-0 bg-[#EDEDED] pt-[54px] dark:bg-[#111111]">
        <div className="flex h-11 items-center px-2">
          <button type="button" aria-label="返回" data-testid="wx-grp-tr-pick-back" onClick={onBack} className="active:opacity-50">
            <ChevronLeft className="h-7 w-7" strokeWidth={2} />
          </button>
          <div className="flex-1 pr-8 text-center text-[17px] font-medium">选择收款成员</div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        <p className="px-4 pb-2 pt-3 text-[12.5px] text-black/40 dark:text-white/40">转账给「{groupName}」中的一位成员，只有 TA 能收款</p>
        <div className="bg-white dark:bg-[#1A1A1A]">
          {members.map((m) => (
            <button
              key={m.id}
              type="button"
              data-testid={`wx-grp-tr-pick-${m.id}`}
              onClick={() => onPick(m)}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5"
            >
              <WxAvatar src={m.avatar} alt={memberNameOf(m)} size={40} />
              <span className="min-w-0 flex-1 truncate text-[15px]">{memberNameOf(m)}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 群红包详情页（红色弧形头 + 领取列表；普通/拼手气/专属/过期共用；与单聊详情页同一套视觉） */
function GroupRpDetailPage({
  senderName,
  senderAvatar,
  blessing,
  rp,
  onBack,
  onToast,
  resolveClaimAvatar,
}: {
  senderName: string;
  senderAvatar: string | null;
  blessing: string;
  rp: GroupRpData;
  onBack: () => void;
  onToast: (m: string) => void;
  /** 领取记录头像实时读取（可选）：快照 → 成员/机主当前头像（换头像立即同步） */
  resolveClaimAvatar?: (c: { contactId: string; name: string; avatar: string | null }) => string | null;
}) {
  const claimedSum = round2(rp.claims.reduce((s, c) => s + c.amount, 0));
  return (
    <div className="absolute inset-0 z-50 flex flex-col bg-white text-black dark:bg-[#111111] dark:text-white" data-testid="wx-grp-rp-detail">
      <div className="relative shrink-0 bg-[#F25844] pt-[54px]">
        <div className="relative flex h-11 items-center px-2">
          <button type="button" aria-label="返回" data-testid="wx-grp-rp-detail-back" onClick={onBack} className="active:opacity-60">
            <ChevronLeft className="h-7 w-7 text-[#F6CE93]" strokeWidth={2.2} />
          </button>
          <button type="button" aria-label="更多" onClick={() => onToast('更多暂未开放')} className="ml-auto px-2 active:opacity-60">
            <span className="flex items-center gap-[3px]" aria-hidden="true">
              <span className="h-[4px] w-[4px] rounded-full bg-[#F6CE93]" />
              <span className="h-[4px] w-[4px] rounded-full bg-[#F6CE93]" />
              <span className="h-[4px] w-[4px] rounded-full bg-[#F6CE93]" />
            </span>
          </button>
        </div>
        <div
          aria-hidden="true"
          className="absolute left-1/2 top-full h-[30px] w-[140%] -translate-x-1/2 rounded-[50%] bg-white dark:bg-[#111111]"
          style={{ boxShadow: '0 -3px 0 #E9C880' }}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto pt-[8vh]">
        <div className="flex items-center gap-2.5">
          <WxAvatar src={senderAvatar} alt={senderName} size={36} />
          <span className="text-[20px] font-medium" data-testid="wx-grp-rp-detail-title">
            {senderName}的红包
          </span>
        </div>
        <p className="mt-2.5 text-[15px] text-black/40 dark:text-white/40">{blessing}</p>
        <p className="mt-2 text-[13px] text-[#D8A244]" data-testid="wx-grp-rp-detail-status">
          {rp.mode === 'exclusive' && rp.targetName ? `专属红包 · 只给${rp.targetName} · ` : ''}
          {groupRpStateLabel(rp)}
        </p>
        <p className="mt-8 font-semibold text-[#D8A244]" data-testid="wx-grp-rp-detail-amount">
          <span className="text-[46px] leading-none">{fmtMoney(rp.mode === 'lucky' ? rp.amount : groupRpTotal(rp.mode, rp.amount, rp.count))}</span>
          <span className="ml-1.5 text-[20px]">元</span>
        </p>

        {/* 领取详情（谁领取了、领了多少；群里所有成员的领取记录） */}
        <div className="mt-9 w-[87%] max-w-[350px]" data-testid="wx-grp-rp-claim">
          <p className="text-[12px] text-black/35 dark:text-white/35" data-testid="wx-grp-rp-claim-caption">
            {rp.count}个红包共{fmtMoney(groupRpTotal(rp.mode, rp.amount, rp.count))}元，已领取{rp.claims.length}/{rp.count}
            {rp.expired ? `，已退回${fmtMoney(round2(groupRpTotal(rp.mode, rp.amount, rp.count) - claimedSum))}元` : ''}
          </p>
          {rp.claims.length > 0 ? (
            <div className="mt-1.5">
              {rp.claims.map((c, i) => (
                <div key={`${c.contactId}-${i}`} className="flex items-center gap-3 border-t border-black/[0.06] py-3.5 first:border-t-0 dark:border-white/[0.08]">
                  <WxAvatar src={resolveClaimAvatar ? resolveClaimAvatar(c) : c.avatar} alt={c.name} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{c.name}</span>
                    <span className="mt-0.5 block text-[11px] text-black/35 dark:text-white/35">{fmtGrpFullTime(c.ts || Date.now())}</span>
                  </span>
                  <span className="shrink-0 text-[15px] font-medium text-[#D8A244]">¥{fmtMoney(c.amount)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-7 text-center text-[13px] text-black/30 dark:text-white/30">
              {rp.expired ? '红包已过期，未领取金额已退回' : '等待领取…'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** 群转账详情页状态文案（收款人是机主时用「你」） */
function groupTrStatusText(tr: GroupTrData): string {
  if (tr.received) return tr.toId === 'me' ? '你已收款' : `${tr.toName}已收款`;
  const status = groupTrStateLabel(tr);
  if (status === '已退回' || status === '已拒收') return status;
  return tr.toId === 'me' ? '待你收款' : `待${tr.toName}收款`;
}

function GroupTrDetailPage({
  tr,
  fromName,
  onBack,
  /** 收款人是机主且待收款时开放「收款/退还」操作（成员转账给机主的场景） */
  canAct = false,
  onReceive,
  onReturn,
}: {
  tr: GroupTrData;
  fromName: string;
  onBack: () => void;
  canAct?: boolean;
  onReceive?: () => void;
  onReturn?: () => void;
}) {
  const status = groupTrStateLabel(tr);
  return (
    <div className="absolute inset-0 z-50 flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="wx-grp-tr-detail">
      <div className="shrink-0 bg-[#EDEDED] pt-[54px] dark:bg-[#111111]">
        <div className="flex h-11 items-center px-2">
          <button type="button" aria-label="返回" data-testid="wx-grp-tr-detail-back" onClick={onBack} className="active:opacity-50">
            <ChevronLeft className="h-7 w-7" strokeWidth={2} />
          </button>
          <div className="flex-1 pr-8 text-center text-[17px] font-medium">转账详情</div>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-10">
        <div className="w-full max-w-[380px] rounded-[10px] bg-white px-5 py-6 dark:bg-[#1A1A1A]" data-testid="wx-grp-tr-detail-card">
          <div className="flex items-center gap-3.5">
            <span
              className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full"
              style={{ background: 'linear-gradient(135deg, #F6AC3D, #EF9A2E)' }}
              aria-hidden="true"
            >
              <ArrowLeftRight className="h-6 w-6 text-white" strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <p className="text-[26px] font-semibold leading-tight" data-testid="wx-grp-tr-detail-amount">¥{fmtMoney(tr.amount)}</p>
              <p className="mt-0.5 truncate text-[13px] text-black/45 dark:text-white/45" data-testid="wx-grp-tr-detail-status">
                {groupTrStatusText(tr)}
              </p>
            </div>
          </div>
          {tr.note ? <p className="mt-4 border-t border-black/[0.06] pt-3 text-[14px] text-black/70 dark:border-white/[0.08] dark:text-white/70">留言：{tr.note}</p> : null}
          <div className="mt-4 space-y-2.5 border-t border-black/[0.06] pt-3 text-[13px] dark:border-white/[0.08]">
            <p className="flex justify-between">
              <span className="text-black/40 dark:text-white/40">转账人</span>
              <span>{fromName}</span>
            </p>
            <p className="flex justify-between">
              <span className="text-black/40 dark:text-white/40">收款成员</span>
              <span data-testid="wx-grp-tr-detail-to">{tr.toName}</span>
            </p>
            <p className="flex justify-between">
              <span className="text-black/40 dark:text-white/40">状态</span>
              <span>{status}</span>
            </p>
            <p className="flex justify-between">
              <span className="text-black/40 dark:text-white/40">当前状态说明</span>
              <span className="text-black/55 dark:text-white/55">群聊转账 · 只有被选中的成员能收款</span>
            </p>
          </div>
          {canAct ? (
            <div className="mt-5 flex gap-3 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <button
                type="button"
                data-testid="wx-grp-tr-detail-return"
                onClick={onReturn}
                className="h-10 flex-1 rounded-[6px] border border-black/15 text-[15px] text-black/75 active:bg-black/[0.04] dark:border-white/20 dark:text-white/75 dark:active:bg-white/[0.06]"
              >
                退还
              </button>
              <button
                type="button"
                data-testid="wx-grp-tr-detail-receive"
                onClick={onReceive}
                className="h-10 flex-1 rounded-[6px] bg-[#07C160] text-[15px] font-medium text-white active:brightness-95"
              >
                收款
              </button>
            </div>
          ) : null}
        </div>
        <p className="pt-6 text-center text-[12px] text-black/35 dark:text-white/35">群里其他成员只看到转账卡片，无法操作这笔转账</p>
      </div>
    </div>
  );
}

/** v1.9.2 分窗渲染（与微信/QQ 单聊端 v71 同款）：群聊页初始只渲染最近 WINDOW_FIRST 条消息，
 *  上滑到顶按 WINDOW_STEP 向前扩——长会话几千条一次性 map 渲染是「点进群聊界面卡顿」的主因，
 *  分窗后首屏只建百级 DOM；时间分隔/照片堆叠等按消息原始索引计算的逻辑全部带原索引渲染，
 *  行为与全量渲染完全一致 */
const WINDOW_FIRST = 120;
const WINDOW_STEP = 160;

export function WxGroupChatPage({
  group,
  me,
  contacts,
  ownerLabelOf,
  onBack,
  onUpdate,
  onOpenInfo,
  onQuit,
  onDissolve,
  onToast: onToastExternal,
  online: onlineRef,
}: {
  group: ChatGroup;
  me: { id: string; name: string; realName?: string | null; nickname?: string | null; avatar: string | null };
  contacts: ContactRecord[];
  /** NPC 归属者名解析（人设 prompt 用） */
  ownerLabelOf: (peer: ContactRecord) => string | null;
  onBack: () => void;
  onUpdate: (patch: Partial<Pick<ChatGroup, 'name' | 'memberIds' | 'memoryInterop'>>) => void;
  onOpenInfo: () => void;
  /** 退出群聊（仅机主本机移除） */
  onQuit: () => void;
  /** 解散群聊（群对所有人消失） */
  onDissolve: () => void;
  onToast: (m: string) => void;
  /** v147 联机群引用：群 id 为 ong:<groupId> 时由 wx main 注入——发送路由服务端、AI 回合服务端派发 */
  online?: OnlineGroupRef | null;
}) {
  /** v147 联机群：gid 带前缀即联机会话（发送/回合/卡片全部走服务端，本地 AI 管线停用）。
 *  引用必须 useMemo 稳定（依赖原始 groupId 字符串）——每次渲染新建对象会让会话 effect
 *  无限重跑（挂载→清理→挂载…触发 Maximum update depth，白屏根修） */
  const onlineGroupId = onlineRef?.groupId ?? (group.id.startsWith(ON_GROUP_GID) ? onlineGroupIdOf(group.id) : null);
  const online = useMemo<OnlineGroupRef | null>(() => (onlineGroupId ? { groupId: onlineGroupId, convKey: `g:${onlineGroupId}` } : null), [onlineGroupId]);
  // 微信 App 主屏的根 toast 在群聊分支不渲染（提前 return）→ 群页自带页内 toast（与私聊页同方案）
  const [toastMsg, emitToast] = useLocalToast();
  const onToast = useCallback(
    (m: string) => {
      emitToast(m);
      onToastExternal(m);
    },
    [emitToast, onToastExternal]
  );
  // Task 40：语音气泡播放失败 → 页内 toast（voice-player 无 UI，经全局事件解耦；播放器单例跨会话共用）
  useEffect(() => {
    const fn = (e: Event) => onToast((e as CustomEvent<string>).detail || '语音播放失败，请稍后重试');
    window.addEventListener(VOICE_PLAY_ERROR_EVENT, fn);
    return () => window.removeEventListener(VOICE_PLAY_ERROR_EVENT, fn);
  }, [onToast]);
  const gid = group.id;
  const sKey = sessionKeyOf(gid);
  // v147 联机群会话：打开会话（未读停增）+ 服务端已读 + 消息镜像安装（服务端真相 → 群消息存储 + 本页刷新事件）
  useOnlineGroupChatSession(online);
  // 动作描写开关（渲染订阅版：群设置页切换后经事件即时刷新渲染）
  const actionDescOn = useActionDescOn(sKey);
  // 深度思考（B1，按群隔离）：思维链卡片渲染开关（指令始终注入，开关只控制展示——与单聊同口径）
  const grpThinkOn = useDeepThinkOn(sKey);
  // 「显示思考过程」子开关（总开关开启时控制思维链卡片显隐；关闭 = 隐藏思考链只看正文）
  const grpShowThink = useDeepThinkShow(sKey);
  // 「回车键发送消息」开关（微信 App 级、按账号隔离，群聊与单聊共用；默认开启=回车发送，关闭=回车换行）
  const enterSend = useEnterSend('wx');
  // 退出群聊页/切群：停止语音播放与 TTS 朗读并释放播放器（单例，防跨群串音）
  useEffect(() => () => {
    stopSpeaking();
    stopVoicePlayback();
  }, [gid]);
  const [msgs, setMsgs] = useState<WxGroupMsg[]>(() => loadGroupMsgs(gid));
  // v1.3 Shizuku：AI 使用技能时聊天界面正中的椭圆形胶囊浮层（start/finish 稳定引用，异步闭包里安全调用）
  // 存储侧追加（AI 开场白/卡片接受后的「XX加入了群聊」事件等后台落盘）→ 广播后即时重读，
  // 修掉「接受邀请进群但加入事件晚一拍落盘时页面看不到」的时序缺口
  useEffect(() => {
    const fn = (e: Event) => {
      const gid2 = (e as CustomEvent<{ gid?: string }>).detail?.gid;
      if (gid2 && gid2 !== gid) return;
      setMsgs(loadGroupMsgs(gid));
    };
    window.addEventListener('group-msgs:updated', fn);
    return () => window.removeEventListener('group-msgs:updated', fn);
  }, [gid]);
  // v4.9.4 群聊生图占位卡尸体清扫（与单聊 stalePending 同口径）：生成中途页面被关/进程被杀 →
  // 挂载时残留的 pending 占位卡（等不到生成结果）原地降级为「文字图片」卡，不留永远转圈的空白
  useEffect(() => {
    const cur = loadGroupMsgs(gid);
    const stale = cur.filter((m) => m.kind === 'image' && m.img?.pending);
    if (stale.length === 0) return;
    const next = cur.map((m) =>
      m.kind === 'image' && m.img?.pending
        ? { ...m, kind: 'textcard' as const, img: undefined, card: { text: m.img?.desc ?? '' } }
        : m,
    );
    saveGroupMsgs(gid, next);
    setMsgs(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gid]);
  // Task 40 草稿箱：输入框草稿按群持久化（惰性恢复历史草稿；输入即存、发送清空；超长截断提示节流）
  const [draft, setDraft] = useState(() => getChatDraft('wx-group', gid));
  /** 草稿超长截断 toast 的节流时间戳（同一串超长输入不连环弹） */
  const draftTruncAtRef = useRef(0);
  /** 内置表情插入输入框（不直接发送）：真实表情图插到光标处，可与文字混排一起发送（真机微信交互） */
  const insertBuiltinEmoji = (s: Sticker) => {
    inputRef.current?.insertEmoji(s.meaning, s.url);
  };
  // 语音输入模式：输入框替换为「按住 说话」胶囊（左侧圆钮切换，与微信单聊同款）
  const [voiceMode, setVoiceMode] = useState(false);
  // 文字转语音发送：开启后输入框文字发出为语音气泡（不想说话时用）
  const [ttsSend, setTtsSend] = useState(false);
  const [quote, setQuote] = useState<{ name: string; content: string; id?: string; time?: number } | null>(null);
  const [atOpen, setAtOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [compose, setCompose] = useState<'location' | null>(null);
  // 大图查看器（与单聊共用 WxPhotoViewer）：urls 全部图片 + index 当前下标；表情包单图入口也走这里
  const [viewer, setViewer] = useState<{ urls: string[]; index: number } | null>(null);
  // 照片堆叠「展开」过的组（头部消息 id 集合）：展开后恢复逐条平铺（与微信一致，展开后不收回）
  const [expandedStacks, setExpandedStacks] = useState<Set<string>>(() => new Set());
  // 发图先预览（需求2）：相机/相册选图先进待发列表（缩略图条显示在输入行下方），主发送按钮才真正发出（可与输入框文字一起发送，组合发送见 send）
  const [pendingImgs, setPendingImgs] = useState<{ id: string; src: string }[]>([]);
  const [locView, setLocView] = useState<{ name: string; address: string } | null>(null);
  // 群红包/转账浮层流程：发红包页 / 转账选人页→转账页 / 红包开箱 / 红包详情 / 转账详情
  const [layer, setLayer] = useState<
    | null
    | { view: 'rp-compose' }
    | { view: 'tr-pick' }
    | { view: 'tr-compose'; member: ContactRecord }
    | { view: 'rp-open'; msgId: string }
    | { view: 'rp-detail'; msgId: string }
    | { view: 'tr-detail'; msgId: string }
  >(null);
  // 转账页提交后待验证的支付（开启支付密码时先弹自绘键盘，与单聊同规则）
  const [gate, setGate] = useState<null | { kind: 'redpacket' | 'transfer'; amount: number; methodId: string; rp?: { mode: GroupRpData['mode']; amount: number; count: number; blessing: string; target: ContactRecord | null }; tr?: { member: ContactRecord; note: string } }>(null);
  // 分句发送（按群独立；开启后连发消息不触发回复，空输入点「发送」统一触发）
  const [sentenceSend, setSentenceSend] = useState(() => getSentenceSend(sKey));
  // v147 联机群：分句发送/本地 AI 回合均不适用（AI 由服务端派发给归属人浏览器）——恒关防消息滞留队列
  useEffect(() => {
    if (online) setSentenceSend(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);
  const [pendingDispatch, setPendingDispatch] = useState(() => hasPendingBatch(sKey));
  const [speakerId, setSpeakerId] = useState<string | null>(() => groupSpeaker.get(sKey) ?? null);
  const stream = useChatStream(sKey);
  const apiConfig = useSettings((s) => s.apiConfig);
  /** v1.9.12 聊天滚动重做（全端共享 hook）：进入即到底/发送必到底/贴底跟随/看历史时浮轻提示 */
  const { scrollRef: listRef, scrollToBottom, showNewMsg } = useChatAutoScroll(
    `${msgs.length}:${msgs[msgs.length - 1]?.id ?? ''}:${stream?.content ?? ''}`,
    { mine: msgs[msgs.length - 1]?.role === 'me' },
  );
  // 聊天输入框自定义（本轮新增）：输入框占位文字 + 加号面板功能（与单聊共用；两种界面主题都生效）
  const chatDecorWx = useSettings((s) => s.chatDecor.wx);
  // v2.5.15 群聊装扮（机主令「群聊气泡也接入装扮系统」）：与私聊同一配置（微信宿主）
  const bubbleStyle = useSettings((s) => s.bubbleStyle);
  // 群聊铭件主题（机主令「群聊切主题后界面要与私聊完全一致，只有顶栏头像/名字区除外」）：
  // 与私聊 chat-page 同款判定（liquid 含 iOS 新版；iOS 旧版 iosOld 整条毛玻璃顶/底栏）——
  // 主题只接管根底/顶栏/输入栏铭件，气泡仍由上方 bubbleStyle 装扮系统管、聊天背景层一行不动；
  // 默认主题全部走原类（像素级保持现状）
  const iosChatVer = useSettings((s) => s.iosChatVer.wx);
  const liquid = isLiquidTheme(bubbleStyle, 'wx') || iosChatNew(bubbleStyle, iosChatVer, 'wx');
  const retro = isRetroTheme(bubbleStyle, 'wx');
  const iosT = iosChatNew(bubbleStyle, iosChatVer, 'wx');
  const iosOld = isIosTheme(bubbleStyle, 'wx') && !iosT;
  /** iOS 主题任一版本（新旧共用：强调色/发送键） */
  const iosAny = iosT || iosOld;
  // iOS 主题强调色（与私聊同款）：交互强调色从微信绿换 iOS 蓝；液态玻璃主题保持微信绿不变
  const iosAcc = iosAny
    ? {
        caret: 'caret-[#0A84FF] selection:bg-[#0A84FF]/20',
        tts: 'text-[#0A84FF]',
        smile: 'text-[#0A84FF]',
        send: 'bg-[#0A84FF] shadow-[0_3px_10px_rgba(10,132,255,0.35)] active:bg-[#0872DB]',
      }
    : {
        caret: 'caret-[#07C160] selection:bg-[#07C160]/20',
        tts: 'text-[#07C160]',
        smile: 'text-[#07C160]',
        send: 'bg-[#07C160] shadow-[0_3px_10px_rgba(7,193,96,0.35)] active:bg-[#06AD56]',
      };
  const runningRef = useRef(false);
  // react-hooks/refs：render 期需要读「回合进行中」标记（canDispatch/发送按钮态）——ref 不能在 render 读，
  // 增加 state 镜像：回合开始/收尾与 runningRef 同点置位（同一回调内连续写，批处理后渲染值一致）
  const [running, setRunning] = useState(false);
  // 分发最新 runGroupTurn 实例（#7 延迟重试自引用声明中的 const，改走 ref；与 QQ 群同口径）
  const runGroupTurnRef = useRef<(trigger?: WxGroupMsg) => void>(() => undefined);
  /** 排队回复标记：回合进行中用户又发了消息 → 本回合结束后自动再起一轮 */
  const groupQueuedRef = useRef(false);
  // Task 40「错误提示优化」：失败提示行「隐藏这条提示」的内存态（重挂载/刷新后恢复显示）
  const [hiddenFails, setHiddenFails] = useState<Set<string>>(() => new Set());
  // Task 40：成员回合流失败的原始错误中转（runCharTurn finalize 写入 → runGroupTurn 收口分类/记录；
  // 不改 resolve('error') 的取值语义，regenerate/级联等既有消费点零扰动）
  const lastTurnErrRef = useRef('');
  const mountedRef = useRef(true);
  // ---- v1.9.2 分窗渲染（界面提速）：初始只渲染最近 WINDOW_FIRST 条，上滑到顶自动向前扩 ----
  // 长会话几千条消息一次性 map 是点进群聊卡顿的主因；分窗后首屏只建百级 DOM，
  // 上翻历史时按 WINDOW_STEP 步进补更早的（配合下方锚定 effect 保持视口不跳，与单聊同款）。
  // 窗口尾部锚定：新消息到达时 winStart 数学上自然跟随，既有「新消息滚到底」effect 不受影响
  const [visibleCount, setVisibleCount] = useState(WINDOW_FIRST);
  const winStart = Math.max(0, msgs.length - visibleCount);
  /** 向前扩窗时记录「加载前内容底缘到视口顶的距离」，渲染提交后把 scrollTop 顶回，
   *  用户视口停留在原来的消息上（iOS 原生上翻加载同款体验） */
  const topAnchorRef = useRef<number | null>(null);
  useEffect(() => {
    if (topAnchorRef.current != null && listRef.current) {
      const el = listRef.current;
      el.scrollTop = Math.max(0, el.scrollHeight - topAnchorRef.current);
      topAnchorRef.current = null;
    }
  });
  const inputRef = useRef<ChatRichInputHandle | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const contactsRef = useRef(contacts);
  const groupRef = useRef(group);
  // react-hooks/refs：render 期写 ref → 移入 effect（读取方均为事件/异步回调，晚于 effect 执行）
  useEffect(() => {
    contactsRef.current = contacts;
    groupRef.current = group;
  });
  // 机主全部可识别名字（真名/展示名/昵称/「我」「机主」）：AI 管理标记与转账收款对象的目标解析共用
  const meVariants = useMemo(
    () => [...new Set([me.name, me.realName ?? '', me.nickname ?? '', '我', '机主'].map((v) => v.trim()).filter(Boolean))],
    [me.name, me.realName, me.nickname]
  );

  // 长按菜单
  const [menu, setMenu] = useState<null | { mid: string }>(null);
  // 编辑消息（长按菜单「编辑」）：弹窗改文本后写回该条消息并落盘
  const [editMsg, setEditMsg] = useState<WxGroupMsg | null>(null);
  const [editDraft, setEditDraft] = useState('');
  // 多选模式：勾选消息批量删除/转发/收藏（与单聊同套交互）
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // 转发流程：多选底栏「分享」→ 逐条/合并 → 选目标会话（微信好友/自己/其他微信群）
  const [fwdFlow, setFwdFlow] = useState<'choose' | 'target' | null>(null);
  const [fwdMode, setFwdMode] = useState<FwdMode>('each');
  // 合并转发「聊天记录」详情页（点卡片打开）
  const [fwdDetailId, setFwdDetailId] = useState<string | null>(null);
  // 免打扰角标（标题旁 BellOff，与私聊一致）+ 聊天背景（按群独立，wxChatFlags 的 group:<gid> 键）
  const [flags, setFlags] = useState<ChatFlags>(() => wxChatFlags.get());
  useEffect(() => wxChatFlags.subscribe(() => setFlags({ ...wxChatFlags.get() })), []);
  const rowFlags = flags[groupRowId(gid)];
  const bgMode = rowFlags?.bgMode ?? 'default';
  const bg: ChatSettingsBg = { mode: bgMode, color: rowFlags?.bgColor ?? '' };
  const [bgImageUrl, setBgImageUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (bgMode === 'image') {
      void getChatBgImage('wx', `group:${gid}`).then((d) => {
        if (alive) setBgImageUrl(d);
      });
    }
    return () => {
      alive = false;
    };
  }, [bgMode, rowFlags?.bgV, gid]);

  const members = useMemo(
    () =>
      // react-hooks/refs：原读 groupRef.current（render 期读 ref）——镜像赋值在 render 期与 group 同值，
      // 直接读 group.memberIds 等价（依赖数组本就含 group.memberIds）
      group.memberIds
        .map((id) => contacts.find((c) => c.id === id))
        .filter((c): c is ContactRecord => !!c),
    [contacts, group.memberIds]
  );
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  // ---------------- 照片堆叠分组（需求3）：连续 ≥4 张同一发送者的照片折叠成堆叠卡（渲染前算好索引） ----------------
  // isPhoto：图片消息且带图且未撤回；joined：同一发送者（senderId 恒有值：'me'/联系人 id，相等即同堆——
  // me 对 me 同堆，peer 按发送者 id 相等；空值兜底按 role 相等）且相邻间隔 ≤5 分钟（与时间分隔行同口径）
  const photoStackSpans = useMemo<Array<[number, number]>>(() => {
    if (selectMode) return []; // 多选模式不折叠：逐条勾选需要每条独立可点
    return findPhotoStackSpans(
      msgs.length,
      (i) => {
        const m = msgs[i];
        return m.kind === 'image' && !!m.img?.src && !m.recalled;
      },
      (a, b) => {
        const x = msgs[a];
        const y = msgs[b];
        const sameSender = x.senderId && y.senderId ? x.senderId === y.senderId : x.role === y.role;
        return sameSender && y.time - x.time <= 5 * 60_000;
      },
    );
  }, [msgs, selectMode]);
  /** 堆叠头部下标 → 该组全部照片（顺序 = 消息时间顺序） */
  const stackHead = useMemo(() => {
    const map = new Map<number, PhotoStackItem[]>();
    for (const [a, b] of photoStackSpans) {
      map.set(
        a,
        msgs.slice(a, b + 1).map((m) => ({ id: m.id, src: m.img?.src ?? '' })),
      );
    }
    return map;
  }, [photoStackSpans, msgs]);
  /** 堆叠成员下标 → 头部下标（折叠态成员行不渲染；按头部 id 判断展开后恢复平铺） */
  const stackMember = useMemo(() => {
    const map = new Map<number, number>();
    for (const [a, b] of photoStackSpans) {
      for (let k = a + 1; k <= b; k++) map.set(k, a);
    }
    return map;
  }, [photoStackSpans]);

  // 六.5：机主被禁言时的输入阻断（当前权限体系下机主通常为群主，此处为防御性支持；禁言过期自动恢复）
  // 兼容双键：挽留流程旧版曾以字面量 'me' 写入禁言表，联系人 ID 与 'me' 任一命中即视为被禁
  const meMuted = isGroupMuted(group, me.id) || isGroupMuted(group, 'me');
  const meMuteLeft = meMuted ? groupMuteLeftText(group, me.id) ?? groupMuteLeftText(group, 'me') : null;

  /** 就地更新一条群消息的附加数据（红包/转账状态流转、语音转写结果用）：读改写存储 + 页面存活时同步 state */
  const patchGroupMsg = useCallback(
    (mid: string, patch: Partial<Pick<WxGroupMsg, 'rp' | 'tr' | 'recalled' | 'content' | 'voice' | 'kind' | 'img' | 'card' | 'replyFail' | 'failReason' | 'thinking'>>) => {
      const next = loadGroupMsgs(gid).map((m) => (m.id === mid ? { ...m, ...patch } : m));
      saveGroupMsgs(gid, next);
      if (mountedRef.current) setMsgs(next);
    },
    [gid]
  );

  /** 追加一条带图标的资金通知行（xx领取了你的红包 / 收下了你的转账；定义在 appendMsg 之后，见下方） */
  /** 收集该成员当前可处理的群红包/转账（生成 system 待处理清单）：
   *  红包：不是自己发的（机主或任何成员发的）、未过期、还有剩余份、自己没领过、（专属 → 只给被指定成员）；
   *  转账：只有被指定的收款成员能处理（机主发的或群内其他成员转给你的） */
  const collectGroupPending = useCallback(
    (charId: string): PendingCardInfo[] => {
      const out: PendingCardInfo[] = [];
      for (const m of loadGroupMsgs(gid)) {
        if (m.recalled) continue;
        if (m.kind === 'redpacket' && m.rp && m.senderId !== charId) {
          const rp = m.rp;
          if (rp.expired || rp.claims.length >= rp.count) continue;
          if (rp.claims.some((c) => c.contactId === charId)) continue;
          if (rp.mode === 'exclusive' && rp.targetId !== charId) continue;
          const bits = [
            `祝福语"${rp.blessing}"`,
            rp.count > 1 ? `共${rp.count}份剩${rp.count - rp.claims.length}份` : '',
            rp.mode === 'exclusive' ? '专属发给你一个人的' : rp.mode === 'lucky' ? '拼手气' : '',
            m.senderId === 'me' ? '来自机主' : `来自${m.senderName}`,
          ].filter(Boolean);
          out.push({ id: rp.cid ?? m.id, kind: 'redpacket', amount: rp.count > 1 && rp.mode === 'normal' ? round2(rp.amount) : rp.amount, label: bits.join('，') });
        } else if (m.kind === 'transfer' && m.tr && m.tr.toId === charId && !m.tr.received && !m.tr.status) {
          const tr = m.tr;
          const from = m.role === 'me' ? '机主' : m.senderName || '群友';
          out.push({ id: tr.cid ?? m.id, kind: 'transfer', amount: tr.amount, label: tr.note ? `备注"${tr.note}"，${from}转给你的` : `${from}转给你的` });
        }
      }
      return out;
    },
    [gid]
  );

  useEffect(() => {
    mountedRef.current = true;
    activeGroupKey = sKey;
    // v3.6 单调逻辑钟续钟：重载后钟面从存储尾时间（loadGroupMsgs 已按 time 排序，尾条即最大）
    // 续走——后续机主消息/新批次的时间戳必然落在全部存量消息之后，排序不再倒置
    {
      const stored = loadGroupMsgs(gid);
      if (stored.length > 0) markMonoTime(sKey, stored[stored.length - 1].time);
    }
    return () => {
      mountedRef.current = false;
      if (activeGroupKey === sKey) activeGroupKey = null;
    };
  }, [sKey, gid]);

  /** 流结束后同步落盘消息并清流（与私聊同款：页面存活与否都正确）。
   *  react-hooks/set-state-in-effect：setMsgs 同步调用会级联渲染——并入清流同一个 setTimeout 回调
   *  （外部系统回写；相对原实现仅延后一个宏任务，落库消息快照更新鲜；清流时机不变、先后顺序不变） */
  useEffect(() => {
    if (stream && stream.status !== 'streaming') {
      const t = setTimeout(() => {
        setMsgs(loadGroupMsgs(gid));
        clearChatStream(sKey);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [stream, gid, sKey]);

  /** 逐条投递 tick：AI 回复由 ai-delivery 调度器按真人节奏逐条落盘（模块层，与页面是否存活无关）；
   *  每条到达后从存储重读（appendMsg 已落盘），保证重进群聊页后投递中的消息继续上屏 */
  useEffect(() => {
    return subscribeAiDelivery(sKey, () => {
      if (mountedRef.current) setMsgs(loadGroupMsgs(gid));
    });
  }, [sKey, gid]);

  /** 落盘一条消息（finalize 与本地发送共用；组件不在也正确写存储）。
   *  #7 投递插入边界（对照单聊 wechat 同款）：机主消息（所有发送路径共用本函数，含回合中排队/分句入列）
   *  落库即标记边界——上一轮还在投递队列里的回复落库时插到边界消息之前，落库顺序=对话时序，
   *  旧气泡不再倒挂在用户新消息之后随存储持久化；系统通知行不是用户发言不作边界。
   *  AI 投递消息走 appendWithBoundary：有边界且边界消息还在列表里时插到其前面，
   *  否则照旧追加；新回合 beginChatStream 清边界后照旧追加。
   *  audit4-M7：notice 通知行（空群/全员禁言提示、红包过期清算、资金通知等）改回普通追加——
   *  通知行永远是「此刻刚发生的新事件」，从不需要插边界；走 appendWithBoundary 会在「用户消息
   *  已落库、新回合 beginChatStream 未到」窗口内消费边界插到该用户消息之前，提示行浮在用户
   *  刚发的消息上方且随存储持久化。 */
  const appendMsg = useCallback(
    (raw: WxGroupMsg) => {
      // v147 联机群：本地不落库——消息路由服务端（服务端真相），SSE/轮询回推后由镜像层
      // （group-bridge installOnlineGroupMirror）回写群消息存储并广播 'group-msgs:updated' 上屏。
      // 本地未读/单调钟/投递边界等设施一并跳过（联机未读由 useOnline 统一记账）。
      if (online) {
        if (raw.kind === 'notice' || raw.kind === 'mtdraft') return; // 本地专用行（重试提示等）不路由
        const ref = online;
        void sendOnlineGroupMsg(ref, raw).catch((e) => onToast(String((e as Error)?.message || '发送失败，请重试')));
        return;
      }
      const isMeMsg = raw.role === 'me' && raw.kind !== 'notice';
      const isNotice = raw.kind === 'notice';
      const cur = loadGroupMsgs(gid);
      // v3.6 单调逻辑钟（机主令「AI 群聊回复的条数弄乱了」根修，与 QQ 群同款）：机主/系统消息
      // 落盘统一取 nextMonoTime（max(Date.now(), 钟面+1)，floor 含存储尾时间续钟）——必落在全部
      // 存量与待投递批次的未来合成时间戳之后；AI 消息保留批次构建时的合成时间（构建时钟面已
      // 推进到批次末条，机主消息因而落在整批之后，插入边界语义由排序自然保住）。
      const storedMax = cur.length > 0 ? cur[cur.length - 1].time : 0;
      const m: WxGroupMsg = isMeMsg || isNotice
        ? { ...raw, time: nextMonoTime(sKey, Math.max(raw.time, storedMax)) }
        : (markMonoTime(sKey, raw.time), raw);
      // （卡片沉底根治）追加后按 time 稳定排序再落盘/上屏：边界插入位置或磁盘遗留乱序
      // 都在这里归位，不再把乱序写回存储固化
      const next = sortMsgsByTime(isMeMsg || isNotice ? [...cur, m] : appendWithBoundary(sKey, cur, m));
      if (isMeMsg) markDeliverBoundary(sKey, m.id);
      saveGroupMsgs(gid, next);
      if (mountedRef.current) setMsgs(next);
      if (activeGroupKey !== sKey && m.kind !== 'notice') {
        wxUnreads.bump(groupRowId(gid), 1);
      }
    },
    [gid, sKey, online, onToast]
  );

  /** 过期清算：发出超 24h 仍有剩余的红包 → 标记已过期（终态），剩余金额退回发起人（机主发起 → 退回零钱+写账单）。
 *  v147 联机群跳过：红包状态由服务端管理（24h 退回走服务端钱包）。 */
  const expireStalePackets = useCallback(() => {
    if (online) return;
    const now = Date.now();
    for (const m of loadGroupMsgs(gid)) {
      if (m.kind !== 'redpacket' || !m.rp) continue;
      const rp = m.rp;
      if (rp.expired || rp.claims.length >= rp.count) continue;
      if (now - rp.sentAt < 24 * 3600_000) continue;
      const remaining = round2(groupRpTotal(rp.mode, rp.amount, rp.count) - rp.claims.reduce((s, c) => s + c.amount, 0));
      patchGroupMsg(m.id, { rp: { ...rp, expired: true, expiredAt: now } });
      if (m.senderId === 'me' && remaining > 0) {
        wxPatchBalance(remaining, { kind: '红包退款', amount: remaining });
      }
      appendMsg({
        id: uid(),
        role: 'me',
        senderId: 'me',
        senderName: '',
        content: '',
        time: now,
        kind: 'notice',
        // #22 「已退回」只对机主发起的红包真实成立（成员/AI 无钱包，退款无处可退）：
        // 非机主发起的过期行只说「已过期」，不再虚标「X元已退回」
        noticeText: `${m.senderId === 'me' ? '你' : m.senderName || '有人'}的红包已过期${
          m.senderId === 'me' && remaining > 0 ? `，${fmtMoney(remaining)}元已退回` : ''
        }`,
      });
    }
  }, [appendMsg, gid, patchGroupMsg, online]);

  useEffect(() => {
    expireStalePackets();
  }, [expireStalePackets]);

  /** 追加一条带图标的资金通知行（xx领取了你的红包 / 收下了你的转账） */
  const appendFundNotice = useCallback(
    (icon: 'rp' | 'tr' | 'fam', pre: string, accent: string) => {
      appendMsg({ id: uid(), role: 'me', senderId: 'me', senderName: '', content: '', time: Date.now(), kind: 'notice', notice: { icon, pre, accent } });
    },
    [appendMsg]
  );

  /** 应用成员对群红包/转账的处理动作（领取/收款/退回/拒收；幂等，状态流转后不可重复处理）：
   *  红包领取：每份金额按类型计算（普通=单个金额/拼手气=随机拆一份/专属=单个金额），写入领取记录（剩余份数减少）；
   *  转账：收款 → 状态已收款；退回 → 原路退回零钱（写账单）；拒收 → 终态。 */
  const applyGroupAiAction = useCallback(
    (char: ContactRecord, action: RichAction) => {
      const verb = actionVerb(action.kind);
      const all = loadGroupMsgs(gid);
      const m = all.find(
        (x) =>
          !x.recalled &&
          ((x.kind === 'redpacket' && x.rp && (x.rp.cid === action.targetId || x.id === action.targetId)) ||
            (x.kind === 'transfer' && x.tr && (x.tr.cid === action.targetId || x.id === action.targetId)))
      );
      if (!m) return;
      const charName = memberNameOf(char);
      if (m.kind === 'redpacket' && m.rp) {
        const rp = m.rp;
        if (verb !== 'claim') return; // 群红包没有退回/拒收语义（未领完 24h 自动过期退回）
        if (rp.expired || rp.claims.length >= rp.count || rp.claims.some((c) => c.contactId === char.id)) return;
        if (rp.mode === 'exclusive' && rp.targetId !== char.id) return;
        const remaining = round2(groupRpTotal(rp.mode, rp.amount, rp.count) - rp.claims.reduce((s, c) => s + c.amount, 0));
        const left = rp.count - rp.claims.length;
        const amt = rp.mode === 'lucky' ? (left > 1 ? splitLuckyAmount(remaining, left) : remaining) : rp.amount;
        patchGroupMsg(m.id, { rp: { ...rp, claims: [...rp.claims, { contactId: char.id, name: charName, avatar: char.avatar, amount: amt, ts: Date.now() }] } });
        appendFundNotice('rp', `${charName}领取了${m.senderId === 'me' ? '你' : m.senderName || '群友'}的`, rp.mode === 'exclusive' ? '专属红包' : '红包');
        return;
      }
      if (m.kind === 'transfer' && m.tr) {
        const tr = m.tr;
        if (tr.toId !== char.id) return; // 只有被选中的收款成员能处理
        if (tr.received || tr.status) return;
        // 发起方称呼（机主发的 →「你」；其他成员发的 → 对方名字）；退款只退机主发的（成员无钱包）
        const fromMe = m.role === 'me';
        const fromLabel = fromMe ? '你发的' : `${m.senderName || '群友'}发的`;
        if (verb === 'claim') {
          patchGroupMsg(m.id, { tr: { ...tr, received: true, receivedAt: Date.now() } });
          appendFundNotice('tr', `${charName}收下了${fromLabel}`, '转账');
          // v3.7 接收凭据卡（机主令「转给哪个人，哪个人都要发一个接收卡片，和私聊一样」）：
          // 收款成员追加一条自己的「已收款」转账卡消息（视觉与私聊收款凭据卡同款）
          appendMsg({
            id: uid(),
            role: 'peer',
            senderId: char.id,
            senderName: charName,
            content: '',
            time: nextMonoTime(sKey, loadGroupMsgs(gid).reduce((mx, x) => Math.max(mx, x.time), 0)),
            kind: 'transfer',
            tr: {
              amount: tr.amount,
              note: tr.note,
              toId: m.role === 'me' ? 'me' : m.senderId,
              toName: fromMe ? me.name : m.senderName || '群友',
              received: true,
              receivedAt: Date.now(),
            },
          });
        } else if (verb === 'return') {
          patchGroupMsg(m.id, { tr: { ...tr, status: 'returned' } });
          if (fromMe) wxPatchBalance(tr.amount, { kind: '转账退款', amount: tr.amount });
          appendFundNotice('tr', `${charName}退回了${fromLabel}`, '转账');
        } else {
          patchGroupMsg(m.id, { tr: { ...tr, status: 'rejected' } });
          // #3 拒收也退回：机主发的卡不能黑洞——拒收即原路退回零钱+写账单（与退回分支同口径，
          // wxPatchBalance 内部同时写零钱明细账单）；成员（AI）发的卡保持纯状态（AI 无钱包，本就不扣款）
          if (fromMe) wxPatchBalance(tr.amount, { kind: '转账退款', amount: tr.amount });
          appendFundNotice('tr', `${charName}拒收了${fromLabel}`, fromMe ? '转账（已退回）' : '转账');
        }
      }
    },
    [appendFundNotice, gid, patchGroupMsg]
  );

  /** 应用 AI 成员的管理动作（需求一：AI 被设为群主/管理员时可用权限）：
   *  禁言/解禁/移出群聊/改群名/改公告。硬性权限校验（群主>管理员>成员，越权/对自己动手一律丢弃），
   *  实际落盘走 groups.ts 数据层（自动生成系统消息并持久化）；成功后让宿主刷新群对象。 */
  const applyGroupAdminAction = useCallback(
    (char: ContactRecord, action: RichAction) => {
      // 群社交动作（[邀请:名字] / [设管理员:名字]）：关系/冷却/拒绝表/权限在 group-social 执行器硬校验
      if (isGroupChatSocialAction(action)) {
        const gNow = getGroup(gid);
        if (gNow) applyGroupChatSocialAction(gNow, char, 'wx', action.kind, action.targetId);
        onUpdate({});
        return;
      }
      const g = getGroup(gid);
      if (!g) return;
      if (groupRoleOf(g, char.id) === 'member') return; // 普通成员没有管理权限：标记直接丢弃
      // fix3-e①：执行者 = 输出管理标记的 AI 成员（事件 actorId/actorName + 被禁言/解禁感知通知都带上 TA）
      const actor = { kind: 'char' as const, id: char.id, name: memberNameOf(char) };
      // 成员名字 → 联系人（机主 + 全部 AI 成员；真名/展示名/昵称多变体：精确 → 互相包含逐级匹配）
      // 机主统一用登录联系人 ID（me.id）：与 ownerId/adminIds/mutes 的键口径一致；字面量 'me' 仅作旧数据兼容
      const resolveTarget = (name: string): { id: string; name: string } | null => {
        const n = name.trim();
        if (!n) return null;
        // 机主：名字/真名/昵称/「我」「机主」都指向同一个人（me.id），事件文案仍用显示名 me.name
        if (nameVariantHit(meVariants, n)) return { id: me.id, name: me.name };
        const pool = g.memberIds
          .map((id) => contactsRef.current.find((c) => c.id === id))
          .filter((c): c is ContactRecord => !!c && c.id !== char.id);
        const exact = pool.find((c) => contactNameVariants(c).some((v) => v === n));
        if (exact) return { id: exact.id, name: memberNameOf(exact) };
        const partial = pool.find((c) => nameVariantHit(contactNameVariants(c), n));
        return partial ? { id: partial.id, name: memberNameOf(partial) } : null;
      };
      switch (action.kind) {
        case 'mute-member': {
          const t = resolveTarget(action.targetId);
          // #81：AI 误写多人禁言时，parser 在 warn 字段记录警告 → 调用方 toast 提示（不影响禁言动作本身）
          if (action.warn) onToast(action.warn);
          if (!t || !canModerateTarget(g, char.id, t.id)) return;
          muteGroupMember(gid, t.id, parseMuteDuration(action.arg ?? ''), { name: t.name, actor });
          break;
        }
        case 'unmute-member': {
          const t = resolveTarget(action.targetId);
          if (!t || !canModerateTarget(g, char.id, t.id)) return;
          unmuteGroupMember(gid, t.id, { name: t.name, actor });
          break;
        }
        case 'kick-member': {
          const t = resolveTarget(action.targetId);
          if (!t || !canModerateTarget(g, char.id, t.id)) return;
          if (t.id === me.id) {
            // AI 把机主移出群聊（五.4：被踢出后本机看不到该群）：先落踢出事件，再按退群口径
            // 本机移除（同时触发退群挽留快照，AI 事后可按人设私信道歉/邀请回群）；
            // kickOwnerFromGroup 同步删群，直接 return（后续 onUpdate 无意义，宿主靠 toast 提示）
            onToast(`你已被${memberNameOf(char)}移出群聊`);
            kickOwnerFromGroup(gid, { name: t.name, actor });
            // 群已从本机移除：必须仍走 onUpdate 让宿主刷新（微信 setGroupPeer(null) 关页 / QQ 靠 groupVersion 重算回落列表）
            onUpdate({});
            return;
          }
          kickGroupMember(gid, t.id, { name: t.name, actorName: memberNameOf(char), actor });
          break;
        }
        case 'rename-group': {
          const n = action.targetId.trim().slice(0, 30);
          if (n && n !== g.name && canEditGroupInfo(g, char.id)) updateGroup(gid, { name: n }, { actor });
          break;
        }
        case 'announce-group': {
          const n = action.targetId.trim().slice(0, 200);
          if (n && canEditGroupInfo(g, char.id)) updateGroup(gid, { announcement: n }, { actor });
          break;
        }
        case 'grant-owner': {
          // AI（群主）在群里转让群主给指定成员（[转让群主:成员名字]）：此前该标记在群聊里被静默吞掉，
          // AI 会口头声称"已转让"而实际没执行——补真实执行：仅群主、要写名字、不能转给自己；
          // 转给机主也允许（机主不在 memberIds，resolveTarget 的 meVariants 分支可命中）。
          const t = resolveTarget(action.targetId);
          if (!t) return;
          if (groupRoleOf(g, char.id) !== 'owner') return; // 只有群主能转让（越权吞掉）
          if (t.id === char.id) return; // 不能转给自己
          if (t.id !== me.id && !g.memberIds.includes(t.id)) return; // 只能转给群内真实成员
          transferGroupOwner(gid, t.id, { name: t.name, actor });
          break;
        }
        default:
          return;
      }
      onUpdate({}); // 成员/禁言/群名/公告可能变了：让宿主刷新群对象
    },
    [gid, me, onToast, onUpdate]
  );

  /** @ 某成员：插入「@名字 」到草稿（输入框以 @ 结尾时替换该 @，与键入 @ 唤起浮层无缝衔接）；
   *  Task 40 草稿箱：直接改草稿的路径同样落草稿（与 onChange 同一持久化入口） */
  const insertMention = (c: ContactRecord) => {
    setAtOpen(false);
    const base = draft.endsWith('@') ? draft.slice(0, -1) : draft;
    const nv = `${base}${base && !base.endsWith(' ') ? ' ' : ''}@${memberNameOf(c)} `;
    /* v4.0 光标根修（机主令「艾特完别人光标会移到前面」）：旧版先 setDraft 再
       rAF 聚焦——渲染重建 DOM 时输入框尚无焦点（renderRichValue 的光标落尾逻辑
       跳过），事后 focus() 光标默认落在【开头】。改为先同步聚焦再改值：重建时
       hadFocus=true → 光标正确落到文本末尾，继续输入位置正确。 */
    inputRef.current?.focus();
    setDraft(nv);
    saveChatDraft('wx-group', gid, nv);
  };

  /** 解析文本里的 @ 提及（按成员显示名匹配，@名字 后必须跟边界——audit-chat #9 前缀误匹配修复）：
   *  成员按名字长度降序逐一匹配、命中后消费该段文本（互为前缀的名字不互相吞并：
   *  「@红红2」只命中红红2，不被「红红」抢先吞掉；长名命中后该区间对短名不可复用）；
   *  且要求 @名字 的下一字符非名字字符（标点/空白/结尾/其他@；中文名后不能再跟汉字/字母数字），
   *  「@红红，」只命中红红。结果仍按成员表顺序返回（@ 多人时必答发言顺序跟随成员表，与旧行为一致）。 */
  const parseMentions = (text: string): ContactRecord[] => {
    const sorted = [...members].sort((a, b) => memberNameOf(b).length - memberNameOf(a).length);
    const taken: Array<[number, number]> = []; // 已命中消费的 [start, end) 文本区间（@ + 名字整体）
    const hit = new Set<ContactRecord>();
    for (const c of sorted) {
      const name = memberNameOf(c);
      if (!name) continue;
      const re = new RegExp(`@${escapeRegExp(name)}(?![\\u4e00-\\u9fa5\\w])`, 'g');
      let m: RegExpExecArray | null = re.exec(text);
      while (m !== null) {
        const end = m.index + m[0].length;
        let overlapped = false;
        for (const [s, e] of taken) {
          if (m.index < e && s < end) {
            overlapped = true; // 该 @ 已被更长的名字消费
            break;
          }
        }
        if (!overlapped) {
          taken.push([m.index, end]);
          hit.add(c);
        }
        m = re.exec(text);
      }
    }
    return members.filter((c) => hit.has(c));
  };

  /** 语音消息的可读文本（进 AI 上下文/复制/引用共用）：转写优先，其次本地朗读原文（AI 语音消息两者同源） */
  const voiceTextOf = (m: WxGroupMsg): string =>
    m.voice?.transcript || (m.voice as VoiceMsgData | undefined)?.localText || '';

  /** 消息进入 AI 上下文的文本快照（图片/位置/表情包/红包/转账/语音有占位描述，与单聊一致） */
  const msgTextOf = (m: WxGroupMsg): string => {
    if (m.kind === 'image') return m.img?.desc ? `[图片]（图片内容：${m.img.desc}）` : '[图片]';
    // 「文字图片」卡片：AI 直接读卡片文字（对齐单聊 scanTextOf 口径，防读到空内容/乱码；空文字脏数据给占位）
    if (m.kind === 'textcard') return m.card?.text || '[文字图片]';
    // 语音消息：AI 直接读转写文本（自然对话；AI 语音消息的朗读原文同源冗余在 transcript/localText）；
    // 识别失败/未识别时用占位
    if (m.kind === 'voice') return voiceTextOf(m) || '[语音]';
    if (m.kind === 'sticker' && m.stk) {
      return m.role === 'me'
        ? `[发送了表情：${m.stk.meaning || '无描述'}]`
        : `[表情]${m.stk.meaning ? ` ${m.stk.meaning}` : ''}`;
    }
    if (m.kind === 'location' && m.loc) return locationAiText(m.loc, m.time);
    if (m.kind === 'redpacket' && m.rp) {
      const rp = m.rp;
      return `[红包 ID:${rp.cid ?? m.id} ¥${rp.amount}${rp.count > 1 ? `x${rp.count}` : ''} "${rp.blessing}"，${groupRpStateLabel(rp)}]`;
    }
    if (m.kind === 'transfer' && m.tr) {
      const tr = m.tr;
      return `[转账 ID:${tr.cid ?? m.id} ¥${tr.amount}${tr.note ? ` "${tr.note}"` : ''}，发给${tr.toName}，${groupTrStateLabel(tr)}]`;
    }
    if (m.kind === 'forward') {
      return m.fwd?.merged
        ? `[聊天记录：${(m.fwd.records ?? []).slice(-8).map((r) => `${r.name}：${r.text}`).join(' ／ ')}]`
        : `[转发] ${m.content}`;
    }
    // 美团代点卡：AI 读到结构化信息（谁帮点的/商家/菜品/状态），可自然接话
    if (m.kind === 'mtdraft' && m.mtdraft) return mtDraftHistoryLine(m.mtdraft.did, m.senderName || '群友');
    // v1.3 Shizuku：手机操作结果行（notice）回给 AI——动手成员下一轮看到自己刚才的结果。
    // 圆括号+显式“勿复述”指引：防 AI 把反馈原文抄给机主（曾出现复述「手机操作成功：已拉起…」）
    if (m.kind === 'notice' && ((m.noticeRaw ?? m.noticeText) || '').startsWith('手机操作')) {
      return `（内部反馈：你刚才的手机操作结果——${m.noticeRaw ?? m.noticeText}。这是只给你看的，用你自己的话告诉机主结果即可，严禁复述本行）`;
    }
    return m.content;
  };

  /** 消息的可复制/引用文本快照（长按菜单复制、引用、转发占位、收藏共用；语音→转写文本或占位，与单聊一致） */
  const msgSnapshotOf = (m: WxGroupMsg): string =>
    m.kind === 'image'
      ? m.img?.desc
        ? `[图片] ${m.img.desc}`
        : '[图片]'
      : m.kind === 'voice'
        ? voiceTextOf(m)
          ? `[语音] ${voiceTextOf(m)}`
          : '[语音]'
        : m.kind === 'sticker' && m.stk
        ? m.stk.meaning
          ? `[表情] ${m.stk.meaning}`
          : '[表情]'
        : m.kind === 'location' && m.loc
          ? `[位置] ${m.loc.name}${m.loc.address ? ` ${m.loc.address}` : ''}`
          : m.kind === 'redpacket' && m.rp
            ? `[红包] ¥${m.rp.amount} ${m.rp.blessing}`
            : m.kind === 'transfer' && m.tr
              ? `[转账] ¥${m.tr.amount}${m.tr.note ? ` ${m.tr.note}` : ''}`
              : m.kind === 'forward'
                ? m.fwd?.merged
                  ? `[聊天记录] ${m.fwd.title ?? m.content}`
                  : `[转发] ${m.content}`
                : m.kind === 'textcard'
                  ? m.card?.text
                    ? `[文字图片] ${m.card.text}`
                    : '[文字图片]'
                  : m.content;

  /** 单个角色的一个回复回合：组装独立 system → 流式 → finalize 落盘/记忆。
   *  allowSkip=false 的角色（被 @ 成员）必答；其余成员按人设自判（[SKIP] 整条丢弃不落盘）。
   *  turnImageSrcs = 本轮识图图片（src + 消息 id，id 用于规则排除与描述回写落盘）。 */
  const runCharTurn = useCallback(
    // 返回值（#21）：'ok'=正常产出消息；'skip'=[SKIP] 自判沉默/群已解散/已不在群或被禁言（中途变动守卫）/流被占用；'error'=流失败
    // （runGroupTurn 据此收口：整轮无人成功且存在错误时落一条系统提示）
    // audit4-L14：onSegmentDelivered 可选回调——流中每有分段排队投递（onSegment）时回调该批条数，
    // 重新生成（regenerate 直调旁路）据此维护「本轮已投递数」，error 收口时据此决定是否回滚原消息
    // v1.9.25 interject：插话回合专属提示（成员互相接话）——告知「谁刚说了话/是否表情包」，
    // 接不接、怎么接（接梗/@ 对方/回表情包斗图）由人设自决，[SKIP] 即沉默；插话走单条模式
    (char: ContactRecord, allowSkip: boolean, turnImageSrcs: { src: string; id: string }[], onSegmentDelivered?: (count: number) => void, interject?: { speakerName: string; isSticker: boolean }) =>
      new Promise<'ok' | 'skip' | 'error'>((resolve) => {
        const g = getGroup(gid);
        if (!g) {
          resolve('skip');
          return;
        }
        // 中途变动守卫（audit-chat #6）：开口前以群当前成员表/禁言表为准（getGroup 现读存储，非回合
        // 开始快照）——回合进行中被 [移出群聊]/[禁言] 的成员不再开口（被 @ 也不豁免，物理禁言口径），
        // 与 runGroupTurn 循环守卫、B-4 重新生成守卫同一口径
        if (!g.memberIds.includes(char.id) || isGroupMuted(g, char.id)) {
          resolve('skip');
          return;
        }
        const charName = memberNameOf(char);
        // 名字/昵称区分：AI 侧统一用称呼名指代机主（默认真名「凡凡」；用户选了用昵称才是「凑凑」）
        const meName = addressNameOf(me, useSettings.getState().addressMode);
        // #22 组连发修复：上一位成员的消息正按打字节奏逐条投递（可能还没落盘）时，只读已落盘历史
        // 会漏看一截——把投递队列里未落盘的尾巴拼进历史再过滤截断。同一消息要么已落盘要么在队列里
        // （deliveredIndex 在每条投递后同步推进），不会重复；lastMeMsg/lastUserText/memContext 均派生自此。
        // #35：按创建时间稳定排序——用户在上一轮投递中插话时，队列尾巴落库晚于用户消息（落库顺序倒挂），
        // 排序把尾巴放回用户消息之前，成员读到的对话时序才正确
        const pending = peekPendingMsgs<WxGroupMsg>(sKey);
        const ctxMsgs = sortMsgsByTime(
          // v1.3 Shizuku：手机操作结果行（noticeText 以「手机操作」开头）保留进上下文——
          // 动手的成员下一轮要知道自己刚才干成没干成；其余 notice（进群/红包过期等群事件）照旧过滤
          [...loadGroupMsgs(gid), ...pending].filter((m) => (m.kind !== 'notice' || ((m.noticeRaw ?? m.noticeText) ?? '').startsWith('手机操作')) && !m.recalled),
        ).slice(-30); // v3.7 群聊上下文注入（机主令）：最近 30 条全部角色消息（含说话人名字）
        // 上下文映射：自己 → assistant；机主/其他成员 → 「发言者：内容」user 消息（富媒体按占位文本；
        // 任何成员引用了别的消息都带「（引用 名字：「内容」）」前缀，群里 AI 也能理解引用关系）
        const history: ChatPayloadMessage[] = ctxMsgs.map((m): ChatPayloadMessage => {
          const quoted = m.quote ? `（引用 ${m.quote.name}：「${m.quote.content}」）` : '';
          if (m.role === 'me') {
            return { role: 'user', content: `${meName}：${quoted}${msgTextOf(m)}` };
          }
          // B1 群聊深度思考：成员自己的消息带思考过程时注入 [思考] 块（与单聊同口径——模型能
          // 延续自己上一轮的思考脉络）；其他成员的思考对 TA 不可见，不注入
          if (m.senderId === char.id) {
            const ownThink = m.thinking?.trim();
            return { role: 'assistant', content: `${ownThink ? `[思考]${ownThink}[/思考]\n` : ''}${quoted}${msgTextOf(m)}` };
          }
          return { role: 'user', content: `${m.senderName || '成员'}：${quoted}${msgTextOf(m)}` };
        });
        // 最后一条机主消息的快照文本（走 msgTextOf：语音→转写文本、图片→[图片]，与历史构建同口径）
        const lastMeMsg = [...ctxMsgs].reverse().find((m) => m.role === 'me');
        const lastUserText = lastMeMsg ? msgTextOf(lastMeMsg) : '';
        const memContext = [lastUserText, ...ctxMsgs.slice(-6).map(msgTextOf)].filter(Boolean).join(' ');

        // 表情包（用户本地添加的收藏清单，与单聊同一套）：按本群表情开关下发（默认开）；
        // 关闭时不下发清单也不让 AI 发表情包卡片（与单聊同规则）
        const stickers = loadStickers('wx');
        const stickersOn = getStickersOn(sKey);
        // 动作描写（按群独立，回合现场读取）：开启下发 *...* 格式约定，关闭下发显式禁令
        const actionDescOn = getActionDescOn(sKey);

        // 回复条数（发送时现场读取，与私聊同一存储）：单条模式只发一条，多条模式条数交给
        // 【连发短消息】指令（下方 system 拼装处）。按机主令移除群聊每轮 5 条上限——
        // 各成员按该会话自己的档位连发（不设最大上限，与私聊同语义）。
        // 插话回合固定单条模式（「插话要短，一条就好」；多条连发是正常回合的节奏）
        const replyCount = interject ? 1 : getReplyCount(sKey);
        // 群聊规则（每个角色独立声明：当前是群聊、参与者有谁、只代表自己、禁复读、可互相对话）
        const others = g.memberIds
          .map((id) => contactsRef.current.find((c) => c.id === id))
          .filter((c): c is ContactRecord => !!c)
          .filter((c) => c.id !== char.id);
        const groupRules = [
          // 名字规则（群聊版，Task 32 用户规则收敛）：参与成员里机主用称呼名（真名）；
          // 机主昵称绝不注入 AI（旧版「昵称「XX」也是 TA」科普行已删——AI 永远不知道机主昵称）。
          // 名单收敛（防双份注入）：完整成员枚举原与下方【群成员速览】（名字+关系+人设摘要，信息更全）
          // 重复列两遍，大群每回合双倍 token——速览会注入时（注入条件=others.length>0，与下方 memberLines
          // 同源，两处必须同步）名单只保留机主身份行 + 人数总览 + 指向速览的指引；速览不注入时
          // （群内只有机主+当前角色，名单是机主名字的唯一来源）保持原样。速览不含机主，故机主行始终保留。
          `【群聊模式】当前是群聊「${g.name}」，不是一对一私聊。参与成员：${meName}（机主用户）${
            others.length > 0
              ? `等共 ${others.length + 2} 名成员（你 + 其他 ${others.length + 1} 人），其余成员的名字、身份和与你的关系见下方【群成员速览】`
              : ''
          }。你以「${charName}」的身份参与其中。`,
          // fix3-e⑤：规则措辞与实际格式对齐——其他人的消息才带前缀、无前缀=自己说的、转发记录里自己名字开头的行也是原话
          '聊天记录里，其他人的消息都带「发言者：内容」前缀；没有前缀的消息都是你自己说的；转发来的聊天记录里以你名字开头的行也是你的原话，不要当成别人转述你。「[图片]」「[位置] …」「[发送了表情：…]」「[红包 …]」「[转账 …]」是图片/位置/表情包/红包/转账卡片消息，请自然理解并回应。',
          '只以「' + charName + '」的身份和口吻发言，绝不替其他成员发言、代答或描写他们的言行。',
          // v3.7 接话铁律（机主令「修听不懂人话」）：必须直接回应最新的发言，禁止自顾自开新话题
          '【接话铁律】发言必须直接回应聊天记录里最新的一条消息（机主或其他成员刚说的话）：正面接住 TA 的话往下聊，禁止无视别人刚说的话自顾自开新话题；没看懂就自然地追问，禁止答非所问、禁止自问自答、禁止复读自己之前说过的话。',
          '不复制、不复述、不换说法重复其他成员刚说过的内容（群里最忌跟风复读）。',
          '可以自然称呼、回应其他成员的观点，角色之间也能互相对话，不只是跟机主说话，像真实群聊那样互动，但始终保持自己的人设与语气（群聊语气可以比私聊随意，人设不能变）。',
          '在群里点名谁就直接 @TA 的名字（如「@某某 你怎么看」），被 @ 到的成员大概率会回应你；不需要点名时别乱加 @。',
          '把群里的每个成员都当作真实的群友，绝不出戏：不说「用户」「AI」「角色」「人设」这类幕后词汇，也不表现出「我知道谁在操作」。',
          // 条数跟随该群聊天设置的「回复条数」：多条模式不再写死「只发一条」
          ...(replyCount > 1
            ? ['像真人在群里随手打字：短句为主、一条消息只说一件事；连发几条按【连发短消息】指令执行，同时兼顾群聊节奏，别一个人长篇刷屏。']
            : ['每次只发一条简短消息（一两句话），像真人在群里随手打字。']),
          '不要刷屏：每个话题只说一两句就够，没新内容不要为了说话而说话；需要连发多条时也只说值得说的话，绝不硬凑条数，更不要在别人正在说话时抢话打断。',
          '【隐私边界】其他成员私下告诉你的事、或你只在私聊里知道的私密内容，绝不在群里说出去；同理不替其他成员公开他们的秘密；别人之间有分歧时不搬弄是非、不传话挑事。',
          '群里的红包、转账都是真实卡片：谁发了什么、谁领了/收了，以卡片和系统通知为准；没有对应卡片或通知时，绝不凭空说自己发过或收到过钱。',
          // 特殊消息标记（群聊格式：红包带个数、转账带收款对象；表情包清单按本群表情开关下发）
          ...buildGroupRichRules(stickersOn ? stickers : []),
          // 内置小表情 [微笑] 代码约定（开关开启才注入；群里点内置表情同样进输入框混排发送）
          ...(stickersOn ? [EMOJI_CODE_RULE] : []),
          ...(stickersOn ? [] : [STICKER_OFF_RULE]),
          // 动作描写：开启下发 *...* 格式约定（灰色小字居中显示），关闭下发显式禁令（渲染层另有硬剥离兜底）
          actionDescOn ? ACTION_DESC_RULE : ACTION_DESC_OFF_RULE,
        ];
        // 发钱节流（提示词层）：冷却期内提醒这轮不要再「发」新的红包/转账（落盘层硬节流同样只拦发钱卡）；
        // 处理别人发来的卡的标记（领取/收款等）走另一条执行器，不受冷却影响——边界写清楚，
        // 避免与同请求注入的【群红包/转账】待处理清单（要求可输出 [领取红包:ID] 等标记）反向冲突
        const lastMoneyAt = aiMoneyAt.get(moneyCooldownKey(sKey, char.id)) ?? 0;
        if (Date.now() - lastMoneyAt < AI_MONEY_COOLDOWN_MS) {
          groupRules.push('【发钱节流】你刚刚才发过红包或转账，短时间内别再发了：冷却期内不要再发新的红包/转账（不要再输出 [红包:…]/[转账:…] 这类发钱标记），正常聊天就好；处理别人发来的卡的标记（[领取红包:红包ID]、[收款转账:转账ID] 这些）不受影响，照常可用。');
        }
        // 群红包/转账待处理清单（每个成员独立视角）：是否抢/收完全按人设决定，不处理就不输出标记
        // （红包：机主或任何成员发的都可抢；转账：只有被指定的收款成员能处理——含其他成员转给你的）
        const pendingCards = collectGroupPending(char.id);
        if (pendingCards.length > 0) {
          groupRules.push(
            '【群红包/转账】下面的清单来自本群：红包由机主或群成员发出，多份红包每人限领一份；专属红包只有被指定的人能领；转账只有收款人能处理。抢不抢、收不收都按你的人设与当时的语境自然决定。',
            ...buildActionRules(pendingCards)
          );
        }
        // AI 管理权限（需求一）：被设为群主/管理员的成员可输出管理标记（禁言/解禁/移出/改群名/改公告），
        // 是否使用、分寸如何完全由人设决定；普通成员注入「无权限」说明（被要求执行时如实拒绝不假装成功）
        const groupNameOf = (id: string): string => {
          if (id === me.id) return meName; // AI 侧统一用称呼名（与参与成员名单一致）
          const c = contactsRef.current.find((x) => x.id === id);
          return c ? memberNameOf(c) : '群成员';
        };
        groupRules.push(...buildGroupAdminRules(g, char.id, groupNameOf));
        // 邀请能力（需求三）：群主/管理员可拉人进群（可拉名单=有关系 NPC/该 App 好友，冷却/拒绝表硬校验）；
        // 群主还能 [设管理员:名字] 任命管理员；普通成员不注入
        const inviteRules = buildGroupInviteRules(g, char, 'wx', contactsRef.current);
        if (inviteRules) groupRules.push(inviteRules);
        // 回群感知（需求一.5）：该角色被移出过本群又被拉回来 → 告知 TA（历史事件里也有被踢+回群记录）
        const kickNotice = kickNoticeOf(char.id);
        if (kickNotice && kickNotice.gid === gid && kickNotice.backAt) {
          groupRules.push(
            `【你回到了群聊】你之前被移出过群聊「${kickNotice.groupName}」，刚刚又被拉回来了。这段小插曲你记得，可以按人设自然提起，不要当成没发生过。`,
          );
        }
        // fix3-e① 被禁言成员感知：禁言/解禁的轻量待办通知在此注入（take 即删：只提醒一次；
        // 仍被禁言时取不到——物理禁言本来也不让开口，解禁/到期后首次开口才补知这段经历，
        // 注入方式参考 buildKickNoticeSection 的私聊【被移出群聊】段）
        const muteNotice = takeGroupMuteNotice(gid, char.id);
        if (muteNotice) {
          groupRules.push(
            `【你被禁言过】${muteNotice.text}。这是真实发生的事，你记得清清楚楚：可以按人设自然面对这件事（质问、委屈、调侃、无所谓都行），不要当成没发生过。`,
          );
        }
        // 群成员速览（关系感知）：其他成员是谁、与机主的关系、性格速写（角色间相处按双方人设自然把握）；
        // 注入条件=others.length>0（与上方【群聊模式】名单收敛条件同源，两处必须保持同步），
        // 注入时速览是其余成员名单的唯一完整来源（机主行在名单里，速览不含机主）
        const memberLines = others.map((c) => {
          const rel = (c.relation ?? '').trim();
          const ps = (c.persona ?? '').trim();
          const shown = memberNameOf(c);
          const real = (c.realName ?? '').trim();
          // v3.7 人设锁定：成员速览带性别（其他成员提到/称呼 TA 时性别永不张冠李戴）
          const gd = (c.gender ?? '').trim();
          const bits = [gd ? `性别${gd}` : '', real && real !== shown ? `大名叫${real}` : '', rel ? `与${meName}是${rel}` : '', ps ? ps.slice(0, 48) : ''].filter(Boolean);
          return `- ${shown}${bits.length ? `（${bits.join('；')}）` : ''}`;
        });
        if (memberLines.length > 0) {
          groupRules.push('【群成员速览】群里其他成员的情况（你与他们的相处方式按你的人设与各自人设自然把握）：', ...memberLines);
        }
        if (g.announcement) groupRules.push(`【群公告】${g.announcement}`);
        // 群内事件感知（四.1/4.3）：系统事件（加入/退出/禁言/管理员/转让/改名/公告/建群）按时间排序注入 system。
        // 事件不参与正常回复（历史里没有），但成员都在场看到了，不能装作不知道（四.2/4.4）；
        // fix3-e①：传观察者=当前角色 id，带操作者的事件按「你/机主/{角色名}」还原归属
        const evtLines = collectGroupEventLines(gid, 12, Date.now(), char.id);
        if (evtLines.length > 0) {
          groupRules.push(
            '【群内事件】最近群里发生的这些事你都在场看到了（按时间先后）：',
            ...evtLines,
            '这些事件都是真实发生的，不要装作没看见：有新成员加入可以按人设自然打招呼，有人退群/被禁言/成为管理员/群主转让等也可以在合适的时机自然反应；但不必逐条点评事件，没有想说的就不用特意回应。'
          );
        }
        // 占位防编造（AI 感知审计修复）：群里最近有听不到内容的语音 / 看不到内容的图片时注入——
        // 不得假装听过/看过并编造细节（本轮正在识图的图片排除：描述随后作为独立消息追加）
        const turnImageIdsForRules = new Set<string>(turnImageSrcs.map((x) => x.id));
        // fix3-e⑧：语音占位规则带发送者归属——群聊按「观察者视角」映射 role：
        // 机主发的 → 'me'（库文案：机主发来的语音）；观察者自己发过的 → 'peer'（按你发它时的本意处理）；
        // 其他成员发的 → 不带 role（库回退中性文案），避免把别人的语音说成「你自己发过的」（WxGroupMsg.role 只有机主/AI 两分，不能直接透传）
        const mediaMsgsForRules: MediaRuleMsg[] = ctxMsgs.map((m) => ({
          id: m.id,
          kind: m.kind,
          role: m.role === 'me' ? ('me' as const) : m.senderId === char.id ? ('peer' as const) : undefined,
          img: m.img,
          voice: m.voice,
        }));
        const mediaRules = [
          buildVoicePlaceholderRule(mediaMsgsForRules),
          buildImagePlaceholderRule(mediaMsgsForRules, { excludeIds: turnImageIdsForRules }),
        ].filter(Boolean);
        if (mediaRules.length > 0) groupRules.push(...mediaRules);
        // 发言自判（按人设来）：未被 @ 的成员无话可说时只回 [SKIP]（finalize 阶段整条丢弃，不落盘）；
        // 补 [SKIP] 边界：persona 全局说「没被点名时可以简短附和」，原句「与你无关只 [SKIP]」与之拉扯
        // （弱模型拿不准就一律 SKIP 潜水）——明确「与你无关」的口径，宁可说话也不误潜水
        if (allowSkip) {
          groupRules.push('【发言判断】刚发出的这条消息如果与你无关、不需要你表态或你无话可说（比如别人在单独聊天），只回复 [SKIP] 两个词，不要说任何其他内容；有你要说的就正常回复。——『与你无关』指话题跟你完全沾不上边（没被问到、也插不上话）；被@/被点名/被问、或话题涉及你和你在意的人时就正常回应；大家聊得热闹、你自然想接一句时也可以正常发言，实在拿不准才 [SKIP]。');
        }
        // v1.9.25 插话回合专属规则（成员互相接话）：非 @ 触发的自然插话机会，与上方 [SKIP]
        // 自判规则配合——想接就接、不想接就 [SKIP]，绝不逼成员说话
        if (interject) {
          groupRules.push(
            `【插话机会】${interject.speakerName} 刚刚在群里${interject.isSticker ? '发了一个表情包' : '说了话'}。你没有被 @，纯属自己想不想说话：想接就自然插一句嘴（接梗、吐槽、回应都可以，也可以 @${interject.speakerName} 单独对 TA 说，想把别的成员拉进话题就 @ TA 的名字），${
              interject.isSticker ? '想斗图就回一个表情包（用 [表情包:…] 标记）' : '也可以只丢一个表情包（用 [表情包:…] 标记）'
            }；没什么好说的就只回 [SKIP] 保持沉默。插话要短，一条就好，别刷屏。`,
          );
        }
        // 美团×AI 联动（C11 群内帮点外卖）：机主订单动态 + 食物话题命中时的商家目录与代点教学
        //（scope 'group'：只下帮点外卖草稿，代付/帮付/请客/自己点是单聊语义不下发）
        const mtEngage = buildMtEngageCtx(
          gid,
          'wx',
          [lastUserText, ...ctxMsgs.slice(-6).map(msgTextOf)],
          { scope: 'group' },
        );
        if (mtEngage.block) groupRules.push(mtEngage.block);
        if (mtEngage.rules.length > 0) groupRules.push(...mtEngage.rules);

        // B8 作用域竞态修复：人设组装读碎片前先落位WX作用域（群键本身随前缀作用域，碎片库依赖模块级状态）
        setMemScopeForApp('wx');
        const npcExtra = buildNpcPromptExtra(char, contactsRef.current);
        const system = buildPersonaSystemPrompt(char, {
          channel: '微信',
          // 群聊成员回合（#13）：最后一条消息可能是其他群成员发的，persona 禁止事项改用群聊语义
          // （先看清最后一条是谁说的，不把其他成员的话当成机主对你说的）
          groupTurn: true,
          userName: meName,
          ownerName: ownerLabelOf(char),
          // 跨 App 身份感知：互通开关（每联系人设置，发送时现场读取；群聊同样告知多端身份）
          multiApp: getMemSettings(char.id).share,
          ...npcExtra,
          extraRules: groupRules,
        });
        // 记忆（按角色隔离 + 群级互通开关）：mode='group' → 本群记忆 + 互通开启时的自己私聊记忆
        const memoryBlock = memRecallBlock(char.id, 'wx', memContext, {
          mode: 'group',
          groupId: gid,
          interopOn: effectiveInterop,
        });
        // fix3-e⑩：世界书调用点补名字（命中条目内可用 {char}/{user} 占位，库按角色名/机主名替换）
        const wbBlocks = collectWbBlocks(char.id, wbScanText([lastUserText, memContext]), { charName: charName, userName: meName });
        // 位置感知：群里最近发过的位置消息（谁发的/名称/地址/经纬度/发送时间）注入 system，
        // 成员被问“我在哪”时直接说出地点名；解析失败时诚实说无法识别，不编造；
        // fix3-e⑥：群聊传 userLabel（机主名）+ groupMode（位置归属按发送者名字描述，尾句不写死「对方告诉你的」）
        const locBlock = buildLocationBlock(ctxMsgs, { userLabel: meName, groupMode: true });
        const timeBlock = getTimeAware(sKey)
          ? buildTimeAwareBlock({ lastMsgTime: ctxMsgs[ctxMsgs.length - 1]?.time ?? null, regionHint: char.region })
          : '';
        const systemFull = [
          wbBlocks.beforeSystem,
          [wbBlocks.beforeChar, system, wbBlocks.afterChar].filter(Boolean).join('\n\n'),
          memoryBlock,
          locBlock,
          timeBlock,
          // v1.3 Shizuku 自主权：[手机操作:…] 教学规则按当前开关注入（总开关关/非手机APP环境 → 空，零 token）
          ...buildShizukuAutonomyRules(),
          wbBlocks.afterSystem,
          wbRulesBlock(wbBlocks),
        ]
          .filter(Boolean)
          .join('\n\n');
        // 回复条数 replyCount 已在群聊规则处提前读取（条数约束与连发指令共用同一份设置）
        // v2.8（用户指定「关闭以后不要深度思考了」）：深度思考指令只在总开关开启时注入——
        // 关闭 = 不注入、模型完全不思考；开启 = 注入 [思考] 块指令（展示与否由「显示思考过程」子开关控制）
        const thinkRuleNow = getDeepThinkOn(sKey) ? (promptRule('deep-think', DEEP_THINK_RULE) ?? '') : '';
        const payload: ChatPayloadMessage[] = [
          { role: 'system', content: replyCount > 1 ? `${systemFull}\n\n${buildReplyCountPrompt(replyCount, { groupMode: true })}\n\n${thinkRuleNow}` : `${systemFull}\n\n${thinkRuleNow}` },
          ...history,
        ];
        const messages = applyWbUserBlocks(payload, wbBlocks);

        // ---- 边接收边逐条投递（分段流式核心）----
        // 流中每凑齐一条完整消息（分段器回调 onSegment）立刻解析并排队投递上屏；
        // 流结束后 finalize 只处理剩余的最后一条（N 条上限的第 N 条）——
        // 不再有「先全文显示、消失、再逐条重放」的流式气泡，流式与分条也不改同一块展示状态。
        const aiMsgId = genId();
        let deliveredAny = false; // 本轮是否已有分段消息排队投递（决定兜底文案）
        let batchStarted = false; // 是否已排过批（首批立即上屏，后续批按打字节奏先停顿）
        let msgIdx = 0; // 本轮已构建消息数（延续 aiMsgId 与 -N 后缀的 id 序列）
        // 发钱节流（落盘层）：同一轮最多一张红包/转账卡 + 冷却期内不再发（文字部分照常投递）
        let moneySentThisTurn = false;
        const inMoneyCooldown = Date.now() - (aiMoneyAt.get(moneyCooldownKey(sKey, char.id)) ?? 0) < AI_MONEY_COOLDOWN_MS;
        // 群成员名字 → 成员解析（转账收款对象）：机主 + 全部 AI 成员（真名/展示名/昵称多变体匹配）
        const resolveMemberByName = (name: string): { id: string; name: string } | null => {
          const n = name.trim();
          if (!n) return null;
          if (nameVariantHit(meVariants, n)) return { id: 'me', name: me.name };
          const pool = (groupRef.current.memberIds ?? [])
            .map((id) => contactsRef.current.find((c) => c.id === id))
            .filter((c): c is ContactRecord => !!c && c.id !== char.id);
          const exact = pool.find((c) => contactNameVariants(c).some((v) => v === n));
          if (exact) return { id: exact.id, name: memberNameOf(exact) };
          const partial = pool.find((c) => nameVariantHit(contactNameVariants(c), n));
          return partial ? { id: partial.id, name: memberNameOf(partial) } : null;
        };
        /** 单条成员消息投递：落盘上屏 + 灵动岛通知 + 语音频率判定/合成（模块层调用，与群聊页是否存活无关）。
         *  v3.7（机主令「AI 语音后台合成以后再发出来，直接发出来语音气泡」+「群聊删 AI 语音频率、
         *  每个 AI 跟随私聊设置」）：档位读该成员【私聊会话】的设置（wx:<id>），计数器仍按
         *  「群会话键#角色 id」独立推进；命中 → 消息直接以语音气泡落盘（文字语音：url=''、
         *  点击实时朗读）+ 通知 [语音]；后台配置了语音 API 才合成真实音频原地升级 */
        const deliverGroupMsg = (m: WxGroupMsg) => {
          // 语音频率：档位跟随私聊（wx:<char.id>），计数分键群聊（互不干扰节奏）
          const voiceClip =
            (m.kind === undefined || m.kind === 'text') &&
            m.content.trim().length > 0 &&
            // B6：TTS 清洗后为空的内容（纯 *动作描写* 行等）跳过判定（不白吃语音名额）——对齐单聊 chat.tsx
            cleanTextForTts(m.content).trim().length > 0 &&
            decideAiVoiceMessage(`wx:${char.id}`, `${sKey}#${char.id}`)
              ? buildTextVoiceClip(m.content)
              : null;
          const outMsg: WxGroupMsg = voiceClip
            ? {
                ...m,
                content: '',
                kind: 'voice',
                voice: {
                  url: voiceClip.url,
                  duration: voiceClip.duration,
                  wave: voiceClip.wave,
                  localText: voiceClip.localText,
                  // 朗读原文同时冗余进 transcript（存储规范化丢 localText 后仍可转文字/进上下文）
                  transcript: voiceClip.localText,
                  synth: voiceClip.synth,
                  contactId: char.id,
                },
              }
            : m;
          appendMsg(outMsg);
          const notify = (asVoice: boolean) => {
            const body = asVoice
              ? '[语音]'
              : m.kind === 'textcard'
                ? // 文字图片卡片通知摘要：lib notifyPreviewText 不认识 textcard（按空 content 不弹），
                  // 这里按会话列表同口径给「[文字图片] …」摘要（Task 20-e 外围第 6 项）
                  `[文字图片]${m.card?.text ? ` ${m.card.text}` : ''}`
                : notifyPreviewText({
                  kind: m.kind,
                  content: m.content,
                  voiceText: m.voice?.transcript || (m.voice as VoiceMsgData | undefined)?.localText || null,
                  amount: m.rp?.amount ?? m.tr?.amount ?? null,
                  blessing: m.rp?.blessing ?? null,
                  note: m.tr?.note ?? null,
                  mergedFwd: m.fwd?.merged ?? false,
                });
            if (body !== null) {
              pushChatNotification({
                sessionKey: sKey,
                app: 'wechat',
                title: charName,
                subtitle: g.name,
                avatar: char.avatar ?? null,
                body,
                target: { app: 'wechat', groupId: gid },
              });
            }
          };
          if (voiceClip) {
            // v3.7：语音消息直接落盘 + 通知 [语音]；后台合成成功原地补真实音频（synth='api'）
            notify(true);
            const targetId = m.id;
            void upgradeVoiceInBackground({
              text: m.content,
              contactId: char.id,
              apply: (clip) => {
                patchGroupMsg(targetId, {
                  voice: {
                    ...(loadGroupMsgs(gid).find((x) => x.id === targetId)?.voice as VoiceMsgData | undefined) ?? {
                      url: '',
                      duration: clip.duration,
                      wave: clip.wave,
                      localText: clip.localText,
                      contactId: char.id,
                    },
                    url: clip.url,
                    duration: clip.duration,
                    synth: 'api',
                  },
                });
              },
            });
          } else {
            notify(false);
          }
        };
        /** 排队投递一批：首批立即上屏（边接收边显示），后续批先按打字节奏停顿（逐条冒出来） */
        const enqueueBatch = (built: WxGroupMsg[]) => {
          if (built.length === 0) return;
          void scheduleAiDelivery<WxGroupMsg>(
            sKey,
            built,
            deliverGroupMsg,
            {
              initialDelay: batchStarted ? typingDelayOf(built[0].content ?? '') : 0,
              delay: (i) => (i + 1 < built.length ? typingDelayOf(built[i + 1].content ?? '') : 0),
            },
          );
          batchStarted = true;
        };
        /**
         * 把一段回复文本解析成待投递消息（流中分段与 finalize 最后一段共用同一套管线，不重不漏）：
         * 动作标记就地应用（红包领取/转账状态流转 + 通知行跟随动作位置产出）；asSingle=true（单条模式，
         * 回复条数=1）时文字块只按 &&& 标记切分，false（多条模式）时每段再按「换行/句末标点/动作描写」
         * 稳定细切 —— 一句一条、动作描写独立成条，流中分段与 finalize 尾段都不挤成一个气泡。
         * [红包:总金额:个数:祝福语] 群红包卡片 / [转账:对象:金额:备注] 指定成员转账 / [位置…] / [表情包:ID]
         */
        const buildGroupReplyMsgs = (rawText: string, asSingle: boolean, baseTime: number): WxGroupMsg[] => {
          const all: WxGroupMsg[] = [];
          let t = baseTime;
          // v4.9.4 机主令「让ai在群聊会发语音图片」：AI 群成员可以用标记主动发语音/图片——
          // ① [语音:内容]（chat-rich.extractVoiceTags）剥出后生成语音气泡（kind='voice'，文字语音
          //    点击实时朗读；配置了语音 API 后台合成真实音频原地升级，与语音频率升级路径同款）；
          // ② [图片:描述]/[照片:描述]（imggen.extractPhotoTags）——生图配置完整时接真生图管线
          //    （占位卡 → 按该成员的角色形象生成 → 原地替换真实图片气泡），未配置/失败降级
          //    「文字图片」卡片（kind='textcard'，E1 老口径），失败兜底永不阻塞聊天；
          // 剥出的正文照常走下方既有分段/富标记管线；剥除后正文为空时只发卡片/语音、不发空文本。
          const voiceParsed = extractVoiceTags(rawText);
          const { text: tagStripped, tags: photoTags } = extractPhotoTags(voiceParsed.text);
          for (const part of extractRichActionParts(tagStripped)) {
            if (part.type === 'action') {
              // v1.3 Shizuku 自主权（[手机操作:命令:参数]）：AI 群成员真实操控机主手机。
              // 执行异步（Shizuku 通道 1~3s）：占位系统行同步入列，结果行完成后落盘回传 AI（下一轮天然看到：
              // 成功才说成功、失败如实报）。开关 gate 在 executePhoneOp 内（系统设置 → AI 动手，关了直接拒）。
              if (part.action.kind === 'phone-op') {
                const argText = part.action.targetId.trim();
                if (argText) {
                  const cmdName = argText.split(/[:：]/)[0] ?? '';
                  // v2.4.5 工具提示统一：占位/结果极简短文案；结果原文（含屏幕坐标情报）
                  // 存 noticeRaw 只回喂动手成员（AI），用户只看一句话
                  const verb = phoneOpVerb(cmdName);
                  all.push({ id: `${aiMsgId}-sys-${all.length}`, role: 'peer', senderId: char.id, senderName: charName, content: '', time: t, kind: 'notice', noticeText: `${charName} 正在${verb}…` });
                  t += 1;
                  void (async () => {
                    // 串行队列：多步指令（打开→播放→切歌）按书写顺序逐个执行
                    const res = await enqueuePhoneOp(argText);
                    const short = shortPhoneOpText(res.text);
                    const sysMsg: WxGroupMsg = {
                      id: `${aiMsgId}-sysres-${Date.now()}`,
                      role: 'peer',
                      senderId: char.id,
                      senderName: charName,
                      content: '',
                      // v3.6：结果通知走单调逻辑钟（floor 含存储尾时间）——永远落在全部存量之后
                      time: nextMonoTime(sKey, loadGroupMsgs(gid).reduce((mx, x) => Math.max(mx, x.time), 0)),
                      kind: 'notice',
                      noticeText: `${charName} ${res.ok ? `已${verb}` : `${verb}失败`}${short ? `：${short}` : ''}`,
                      noticeRaw: `手机操作${res.ok ? '成功' : '失败'}：${res.text}`,
                    };
                    const cur = loadGroupMsgs(gid);
                    saveGroupMsgs(gid, [...cur, sysMsg]);
                    if (mountedRef.current) setMsgs(loadGroupMsgs(gid));
                  })();
                }
                continue;
              }
              // 美团代点（C11 群内帮点外卖）：[帮点外卖:商家ID|菜名x数量,...] → 代点草稿卡
              //（机主确认后才真正下单并自己付；群里不接代付/帮付/请客/自己点）。
              // 成员只帮机主代点：草稿发起人 = 当前发言成员（char），确认入口/订单归属都在机主侧
              // v5.0 麦当劳 MCP 开启时停用（机主令「彻底切断网页假外卖」）：点外卖一律走 mcp_mcd。
              if (part.action.kind === 'mt-order-draft' && !getMcpEnabled('mcd')) {
                const mtUidInfo = mtEngageSessionUid();
                const mtBody = mtUidInfo ? parseMtOrderBody(part.action.targetId) : null;
                if (mtUidInfo && mtBody) {
                  const mtRes = mtCreateAiDraft({
                    uid: mtUidInfo.uid,
                    merchantId: mtBody.merchantId,
                    items: mtBody.items,
                    note: mtBody.note,
                    charId: char.id,
                    charName: charName,
                    app: 'wx',
                  });
                  if (mtRes.ok) {
                    all.push({
                      id: msgIdx === 0 ? aiMsgId : `${aiMsgId}-${msgIdx}`,
                      role: 'peer',
                      senderId: char.id,
                      senderName: charName,
                      content: `[美团代点]帮你挑了「${mtRes.draft.merchantName}」的外卖，确认后就去下单`,
                      time: t,
                      kind: 'mtdraft',
                      mtdraft: { did: mtRes.draft.id },
                    });
                    msgIdx += 1;
                    t += 600 + Math.floor(Math.random() * 400);
                  }
                }
                continue;
              }
              // 管理标记（禁言/解禁/移出/改群名/改公告）与卡片处理标记（领红包/收转账）分流入各自的执行器
              if (isGroupAdminAction(part.action) || isGroupChatSocialAction(part.action)) applyGroupAdminAction(char, part.action);
              else applyGroupAiAction(char, part.action);
              continue;
            }
            const segs = mergeRichSegments(splitReplySegments(part.text, !asSingle));
            for (const seg of segs) {
              for (const p of parseRichParts(seg, stickersOn ? stickers : [], { group: true })) {
                const id = msgIdx === 0 ? aiMsgId : `${aiMsgId}-${msgIdx}`;
                if (p.type === 'rich') {
                  const isMoney = p.rich.kind === 'redpacket' || p.rich.kind === 'transfer';
                  // 表情包开关关闭：AI 发的表情包卡片直接丢弃（红包/转账/位置卡片不受影响，与单聊同规则）
                  if (!stickersOn && p.rich.kind === 'sticker') continue;
                  // 发钱节流：同一轮已发过或冷却期内 → 丢弃钱卡（不影响其他内容）
                  if (isMoney && (moneySentThisTurn || inMoneyCooldown)) continue;
                  if (p.rich.kind === 'redpacket') {
                    const count = p.rich.count ?? 1;
                    all.push({
                      id,
                      role: 'peer',
                      senderId: char.id,
                      senderName: charName,
                      content: '',
                      time: t,
                      kind: 'redpacket',
                      rp: {
                        amount: p.rich.amount,
                        count,
                        // 多份红包按拼手气发进群（每人随机一份，与真人玩法一致）；单个 = 普通红包
                        mode: count > 1 ? 'lucky' : 'normal',
                        blessing: p.rich.blessing || '恭喜发财，大吉大利',
                        claims: [],
                        sentAt: Date.now(),
                        cid: nextGroupCid('rp'),
                      },
                    });
                    moneySentThisTurn = true;
                    aiMoneyAt.set(moneyCooldownKey(sKey, char.id), Date.now());
                  } else if (p.rich.kind === 'transfer') {
                    // 收款对象必须解析到群里真实成员（机主或 AI 成员），解析不到不成卡（资金真实性）
                    const target = resolveMemberByName(p.rich.target ?? '');
                    if (!target) continue;
                    all.push({
                      id,
                      role: 'peer',
                      senderId: char.id,
                      senderName: charName,
                      content: '',
                      time: t,
                      kind: 'transfer',
                      tr: { amount: p.rich.amount, note: p.rich.note, toId: target.id, toName: target.name, cid: nextGroupCid('tr') },
                    });
                    moneySentThisTurn = true;
                    aiMoneyAt.set(moneyCooldownKey(sKey, char.id), Date.now());
                  } else if (p.rich.kind === 'location') {
                    // 位置卡片（与用户手动发送同款渲染，全群可见；坐标串解析为经纬度）
                    const locD = locFromRich(p.rich.name, p.rich.coords);
                    all.push({
                      id,
                      role: 'peer',
                      senderId: char.id,
                      senderName: charName,
                      content: '',
                      time: t,
                      kind: 'location',
                      loc: { name: locD.name, address: locD.address || '地图上的一个位置', lat: locD.lat, lng: locD.lng },
                    });
                  } else if (p.rich.kind === 'sticker') {
                    // 表情包（从用户收藏清单按 ID 匹配；找不到时回退显示文字）
                    const sid = p.rich.stickerId;
                    const s = stickers.find((x) => x.id === sid);
                    if (s) {
                      all.push({ id, role: 'peer', senderId: char.id, senderName: charName, content: '', time: t, kind: 'sticker', stk: { url: s.url, meaning: s.meaning, sid: s.id } });
                    } else {
                      all.push({ id, role: 'peer', senderId: char.id, senderName: charName, content: '[表情包]', time: t });
                    }
                  }
                } else {
                  // 首尾清洗：剥掉模型偶尔输出的零宽/盲文空格等「看不见的占位字符」，避免气泡开头出现空隙
                  const cleaned = cleanBubbleText(p.text);
                  if (!cleaned) continue;
                  all.push({ id, role: 'peer', senderId: char.id, senderName: charName, content: cleaned, time: t });
                }
                msgIdx += 1;
                t += 600 + Math.floor(Math.random() * 600);
              }
            }
          }
          // v4.9.4 群聊语音（机主令「让ai在群聊会发语音图片」）：[语音:内容] → 语音气泡
          // （文字语音先行，点击实时朗读；后台合成真实音频原地升级——与语音频率升级同款链路）
          for (const vt of voiceParsed.tags.slice(0, 3)) {
            const clip = buildTextVoiceClip(vt);
            if (!clip) continue;
            all.push({
              id: msgIdx === 0 ? aiMsgId : `${aiMsgId}-${msgIdx}`,
              role: 'peer',
              senderId: char.id,
              senderName: charName,
              content: '',
              time: t,
              kind: 'voice',
              voice: { ...clip, contactId: char.id, transcript: clip.localText },
            });
            msgIdx += 1;
            t += 600 + Math.floor(Math.random() * 600);
            // 后台合成真实音频（未配置语音 API = 保持文字语音，零成本）：合成完成原地升级 url/synth
            const vid = all[all.length - 1].id;
            void upgradeVoiceInBackground({
              text: vt,
              contactId: char.id,
              apply: (up) => {
                const cur = loadGroupMsgs(gid).find((x) => x.id === vid)?.voice;
                if (!cur) return;
                patchGroupMsg(vid, { voice: { ...cur, url: up.url, duration: up.duration, synth: 'api' } });
              },
            });
          }
          // v4.9.4 群聊真图（机主令「让ai在群聊会发语音图片」）：生图配置完整 → 占位卡 + 按该成员
          // 角色形象生成真实照片（成功入该成员 AI 相册 + 原地替换气泡；失败降级文字图片卡）；
          // 未配置生图 → 文字图片卡（E1 老口径，卡片即最终形态）。单轮最多 2 张防刷屏（与单聊同口径）
          for (const job of photoTags.slice(0, 2)) {
            const pid = msgIdx === 0 ? aiMsgId : `${aiMsgId}-${msgIdx}`;
            const imgCfg = useSettings.getState().imgGenConfig;
            if (!(imgCfg.enabled && imgGenConfigReady(imgCfg))) {
              all.push({ id: pid, role: 'peer', senderId: char.id, senderName: charName, content: '', time: t, kind: 'textcard', card: { text: job.desc } });
              msgIdx += 1;
              t += 600 + Math.floor(Math.random() * 600);
              continue;
            }
            all.push({
              id: pid,
              role: 'peer',
              senderId: char.id,
              senderName: charName,
              content: '',
              time: t,
              kind: 'image',
              img: { src: '', desc: job.desc, pending: true },
            });
            msgIdx += 1;
            t += 600 + Math.floor(Math.random() * 600);
            // 生成完等占位卡落位后原地替换（打字节奏投递有延迟：轮询等消息落盘再 patch，防「生成快于投递」竞态）
            void (async () => {
              const landed = (tries: number): Promise<boolean> => {
                if (loadGroupMsgs(gid).some((x) => x.id === pid)) return Promise.resolve(true);
                if (tries <= 0) return Promise.resolve(false);
                return new Promise((r) => window.setTimeout(() => void landed(tries - 1).then(r), 1000));
              };
              try {
                const r = await generateCharacterPhoto({ cfg: imgCfg, contactId: char.id, desc: job.desc, charName, useRef: job.useRef });
                if (!await landed(30)) return;
                void addAlbum(char.id, r.src, { desc: job.desc, origin: 'ai' });
                patchGroupMsg(pid, { img: { src: r.src, desc: job.desc } });
              } catch {
                if (!await landed(30)) return;
                patchGroupMsg(pid, { kind: 'textcard', img: undefined, card: { text: job.desc } });
              }
            })();
          }
          return all;
        };
        /** 流中分段照片标签 carry-over（E1 防截断）：[图片:xxx] 被分段器切成两半时，未闭合的尾部
         *  留在本变量，与下一段拼接后再解析；回合收尾（finalize）拼回最后一段或剥除残留。
         *  用回合级闭包变量而非组件 ref：每个成员回合是独立流，随回合生命周期自动消亡，
         *  流错误中断时残留自动丢弃，无跨回合污染。 */
        let photoCarry = '';
        // v3.7 人设一致性校验（机主令「校验器增加人设一致性检查」）：流中分段/收尾段任一
        // 与人设性别冲突 → 拦截（不投递）；整条都没投出去时自动重生成一次（纠偏指令）
        let personaViolation = false;
        let personaRetried = false;
        /** 流中分段投递：分段器每凑齐一条完整消息回调一次，立刻解析并排队上屏（边接收边逐条显示） */
        const deliverSegment = (seg: string) => {
          // E1：每段进入解析前先拼接上一段遗留的未闭合标签起始，再把新的未闭合尾部截出留存
          const merged = photoCarry + seg;
          const { send, carry } = splitUnfinishedPhotoTag(merged);
          photoCarry = carry;
          // v3.7 人设一致性：性别冲突的分段拦截不上屏（等收尾统一重生成/丢弃）
          if (genderConflictsWithPersona(send, char.gender)) {
            personaViolation = true;
            return;
          }
          const built = buildGroupReplyMsgs(send, false, nextMonoTime(sKey));
          // v3.6：批次末条合成时间记入钟面——后续批次/机主消息必落在整批之后（跨成员/跨批次不再倒置）
          if (built.length > 0) markMonoTime(sKey, built[built.length - 1].time);
          if (built.length === 0) return;
          deliveredAny = true;
          onSegmentDelivered?.(built.length); // audit4-L14：通知直调方本轮已有分段排队投递（error 收口判定用）
          enqueueBatch(built);
        };

        /** 收尾投递（外层 finalize 与人设纠偏重试轮共用同一套管线）：错误/[SKIP] 已在调用方处理。
         *  myAiMsgId = 本轮（或纠偏重试轮）首条消息 id（思维链 thinking 回填锚点） */
        const finalizeDeliver = (result: ChatStreamResult, myAiMsgId: string): void => {
            // 多条模式：流中分段已通过 onSegment 逐条解析投递上屏（边接收边逐条显示），
            // 这里只处理剩余的最后一条（N 条上限的第 N 条）；单条模式：整条回复按旧管线落盘。
            // E1：收尾先把流中遗留的未闭合标签起始（photoCarry）拼回最后一段再解析；
            // 至此仍无法闭合的残留（服务端截断）由 stripUnfinishedPhotoTag 兜底剥除，不上屏
            let mergedTail = photoCarry + (replyCount > 1 ? (result.tail ?? '') : result.content);
            photoCarry = '';
            // v3.7 人设一致性：收尾段性别冲突 → 拦截丢弃不投递（纠偏重试轮仍冲突 = 按沉默收尾）
            if (genderConflictsWithPersona(stripUnfinishedPhotoTag(mergedTail), char.gender)) {
              personaViolation = true;
              mergedTail = '';
            }
            const built = buildGroupReplyMsgs(stripUnfinishedPhotoTag(mergedTail), replyCount <= 1, nextMonoTime(sKey));
            // v3.6：批次末条合成时间记入钟面（同 deliverSegment）
            if (built.length > 0) markMonoTime(sKey, built[built.length - 1].time);
            // 剩余为空且流中也没有任何分段/动作产出 = 该成员本轮无话可说（新版不再落「（…）」占位兜底，
            // 模板文字从聊天记录消失）：按沉默收尾（不投递、不触发级联），与 [SKIP] 同语义
            if (built.length === 0 && !deliveredAny) {
              resolve('skip');
              return;
            }
            const finalBatch: WxGroupMsg[] = built;
            // 逐条投递（模拟真人连发）：每条到达时才落盘上屏 + 弹灵动岛通知 + 判定语音频率，停顿按内容长度
            // 模拟打字节奏；空批仅作占位，群记忆提取挂在全部消息投递完之后；
            // 调度器在模块层运行，与群聊页是否存活无关；同会话批次串行排队，不同角色回合不会交错
            void scheduleAiDelivery<WxGroupMsg>(
              sKey,
              finalBatch,
              deliverGroupMsg,
              {
                initialDelay: finalBatch.length > 0 ? (batchStarted ? typingDelayOf(finalBatch[0].content ?? '') : 0) : 0,
                delay: (i) => (i + 1 < finalBatch.length ? typingDelayOf(finalBatch[i + 1].content ?? '') : 0),
              },
            ).then(() => {
              // B1 群聊深度思考回填：本回合该成员的思考过程挂到其第一条消息（id=aiMsgId，分段模式
              // 下第一条分段同样用该 id）；开关关闭时字段照存不渲染（与单聊同口径，重开可回看）
              const thinkText = (result.thinking ?? '').trim();
              if (thinkText) patchGroupMsg(myAiMsgId, { thinking: thinkText });
              // 群记忆提取（按角色 + 按群隔离轮次；碎片带群来源标记；全部消息投递完后执行，后台异步失败静默）
              void (async () => {
                try {
                  // 多账号 v2：微信群记忆按微信 App 当前账号取「我」的真名
                  const [u, p] = await Promise.all([ownerRealNameFor('wx'), contactRealName(char.id)]);
                  memAfterAiTurn(
                    char.id,
                    'wx',
                    apiConfig,
                    () =>
                      loadGroupMsgs(gid)
                        // #21 「（…）」空回复占位不进记忆素材（精确匹配占位串；不加 error 标记避免影响气泡 UI）
                        .filter((m) => m.kind !== 'notice' && !m.recalled && m.content !== '（…）')
                        .slice(-30)
                        .map((m): { role: 'me' | 'peer'; text: string; speakerPrefixed?: boolean } =>
                          m.role === 'me'
                            ? { role: 'me', text: msgTextOf(m) }
                            // #9 peer 消息客户端已拼「发言人：」前缀：逐条带 speakerPrefixed=true，
                            // /api/memory/extract 据此跳过 peerName 前缀（不再「陈默：陈默：火锅！」）
                            : { role: 'peer', text: `${m.senderName}：${msgTextOf(m)}`, speakerPrefixed: true }
                        ),
                    // 消息计数锚点用：未 slice/map 的有效消息数组（群消息流，含其他成员的消息）
                    () => loadGroupMsgs(gid).filter((m) => m.kind !== 'notice' && !m.recalled),
                    { user: u, peer: p },
                    {
                      roundScope: `group:${gid}`,
                      group: {
                        id: gid,
                        members: [me.id, ...groupRef.current.memberIds],
                        // 群记忆成员名（#12 / fix3-e④）：只放 AI 成员显示名（与转写「成员：」前缀同源）——
                        // 机主名由 names.user（真名）承担，转写里机主行前缀由服务端按真名补；
                        // 此处再放机主称呼名会成幽灵成员（称呼名≠真名时归因错乱），已移除
                        memberNames: [
                          ...new Set(
                            groupRef.current.memberIds
                              .map((id) => {
                                const rec = contactsRef.current.find((c) => c.id === id);
                                return rec ? memberNameOf(rec) : '';
                              })
                              .filter(Boolean)
                          ),
                        ],
                      },
                    }
                  );
                } catch {
                  // 名字解析失败不影响落盘
                }
              })();
            });
            resolve('ok');
        };

        const ok = beginChatStream({
          sessionKey: sKey,
          aiMsgId,
          messages,
          apiConfig,
          replyCount,
          // 配置识图模型后：群里发的图片先识图，成员结合图片按人设回复（与单聊同管线）；
          // 描述经 onVision 按图拆分回写本回合各张图片消息（img.desc 持久化，之后的聊天历史 AI 都能读到）
          ...(turnImageSrcs.length > 0
            ? {
                // fix3-e⑨：识图描述带发言者前缀（群里是机主发的图；库侧追加消息改为「{speakerLabel}发了 N 张图片…」）
                vision: { images: turnImageSrcs.map((x) => x.src), text: lastUserText, speakerLabel: `${meName}（机主）` },
                // 多图识图（#25）：一次识图返回的完整描述按「图N：」分行拆到本回合各张图片
                // （splitVisionDesc 返回长度恒等于图片数），每张图的 img.desc 各自持久化，
                // 不再把整段描述只挂到最后一张
                onVision: (desc: string) => {
                  const parts = splitVisionDesc(desc, turnImageSrcs.length);
                  turnImageSrcs.forEach((t, i) => {
                    const d = (parts[i] ?? '').trim();
                    if (!d) return;
                    patchGroupMsg(t.id, { img: { ...(loadGroupMsgs(gid).find((m) => m.id === t.id)?.img ?? { src: t.src }), desc: d } });
                  });
                },
              }
            : {}),
          // 边接收边逐条显示：分段器每凑齐一条完整消息立刻解析投递（多条模式）
          onSegment: deliverSegment,
          finalize: (result) => {
            // #21 流失败（网络/接口错误）：本轮不落任何成员消息（也不走「（…）」占位兜底，
            // 避免 N 个成员挨个发假消息污染聊天历史和记忆），结果标记为 'error' 交给
            // runGroupTurn 统一收口——整轮无人成功时才落一条系统提示
            if (result.error) {
              // Task 40：把流失败的原始错误带出（ref 中转 → runGroupTurn 收口分类/记录）；
              // resolve('error') 的取值语义不变，regenerate/级联等消费点零扰动
              lastTurnErrRef.current = result.error;
              resolve('error');
              return;
            }
            const text = (result.content ?? '').trim();
            // 人设自判沉默：整条回复是 [SKIP] 标记 → 不落盘、不提取记忆（本轮对 TA 没有发生任何社交事件）
            if (allowSkip && SKIP_RE.test(text)) {
              resolve('skip');
              return;
            }
            // v3.7 人设一致性校验（机主令「校验器增加人设一致性检查」）：完整回复与流中分段
            // 任一与人设性别冲突 → 拦截重生成一次——同上下文 + 纠偏指令重跑流，产物走同一套
            // 投递管线；只在【还没有任何分段上屏】时重生成（已有合规分段落盘的场合只丢弃
            // 冲突部分，避免重生成内容与已上屏内容重复）
            if (genderConflictsWithPersona(text, char.gender)) personaViolation = true;
            if (personaViolation && !personaRetried && !deliveredAny) {
              personaRetried = true;
              const retryId = genId();
              const retryOk = beginChatStream({
                sessionKey: sKey,
                aiMsgId: retryId,
                messages: [
                  ...messages,
                  {
                    role: 'user',
                    content: `（系统纠偏：你刚才那条回复的性别自称与你的固定设定不符——${charName}的性别是「${(char.gender ?? '').trim() || '按人设'}」，绝不能演错。请严格按你的固定人设重新回复刚才那番话：语气、内容、情绪可以保留，性别身份绝不许再错，也不要提到这次纠偏。）`,
                  },
                ],
                apiConfig,
                replyCount,
                onSegment: deliverSegment,
                finalize: (r2) => finalizeDeliver(r2, retryId),
              });
              if (!retryOk) resolve('skip');
              return;
            }
            finalizeDeliver(result, aiMsgId);
          },
        });
        if (!ok) {
          resolve('skip'); // 会话流被占用（不应发生：队列串行 + 防重入）；未落盘任何消息，不消耗语音计数
        }
      }),
    [apiConfig, appendMsg, applyGroupAdminAction, applyGroupAiAction, collectGroupPending, gid, me, ownerLabelOf, sKey]
  );

  /** 一个群回合：@ 成员必答优先，其余成员逐个按人设自判是否发言（无话可说 [SKIP] 沉默）。
   *  trigger 可省略（分句发送批次触发/红包/转账卡片入群时无文字可 @）：此时全员按人设自判。
   *  兜底约定（异常与边界）：全员都 [SKIP] 时不落盘不提示（真实群聊发消息也可能没人接）；
   *  单条回复为空时 finalize 已有「（…）」占位兜底；整轮无任何成员成功产出且存在流错误时落一条
   *  「网络开小差」系统提示（#21）；群已解散/无成员时静默返回。
   *  中途变动（audit-chat #6）：成员名单/禁言表只在回合开始算一次，循环内每次开口前由
   *  runCharTurn 入口与本循环守卫重读群当前成员表/禁言表（getGroup 现读存储）——回合进行中
   *  被 [移出群聊]/[禁言] 的成员本轮不再开口（被 @ 也不豁免）。 */
  const runGroupTurn = useCallback(
    async (trigger?: WxGroupMsg) => {
      // v147 联机群：本地 AI 回合停用——群消息发出后由服务端给每个 AI 归属人派发 ai-turn 任务，
      // 归属人浏览器（ai-runner）按人设/记忆/世界书组装回复发回服务端，全体成员经 SSE 收到。
      if (online) return;
      if (runningRef.current || isChatStreaming(sKey)) return;
      // #7 投递边界保护：上一轮的连发投递尾巴还没落库完时不开新回合（延迟重试）——新回合
      // beginChatStream 会清除投递插入边界，尾巴未清就开流会让旧回复落库到用户新消息之后
      // （倒挂随存储持久化）；等尾巴按边界归位（插到用户消息之前）落库完再起本轮，
      // 与单聊「流收尾且投递完毕再补跑」同口径
      if (isAiDelivering(sKey)) {
        // react-hooks/immutability：useCallback 体内不能自引用声明中的 const——改走 ref 分发最新实例
        window.setTimeout(() => void runGroupTurnRef.current(trigger), 400);
        return;
      }
      const g = getGroup(gid);
      if (!g) return; // 群已解散：无会话可提示，静默返回
      if (g.memberIds.length === 0) {
        // #25 空群零反馈修复：群里只剩机主（AI 成员已全部移出/未拉人）时发消息不再石沉大海，
        // 落一条群系统提示（notice 不进 AI 上下文也不进记忆，样式同下方网络错误提示行）
        appendMsg({
          id: uid(),
          role: 'me',
          senderId: 'me',
          senderName: '',
          content: '',
          time: Date.now(),
          kind: 'notice',
          noticeText: '群里暂时没有人能回复',
        });
        return;
      }
      runningRef.current = true;
      // render 期读 ref 的镜像 state（canDispatch/发送按钮态用）：与 ref 同点置位（同一回调内批处理）
      if (mountedRef.current) setRunning(true);
      try {
        expireStalePackets(); // 每轮开始前先清算过期红包（终态不可再改）
        // 六.5 禁言执行：被禁言的成员本轮不能发言（被 @ 也不行，物理禁言；禁言过期自动恢复）
        const fresh = getGroup(gid) ?? g;
        const all = fresh.memberIds
          .map((id) => contactsRef.current.find((c) => c.id === id))
          .filter((c): c is ContactRecord => !!c)
          .filter((c) => !isGroupMuted(fresh, c.id));
        // #24 被 @ 也要与本轮可发言名单求交集：被 @ 不豁免物理禁言（all 已过滤禁言成员）；
        // 这层交集同时挡住「被踢出群的成员残留在 mention 解析来源里」——parseMentions 读组件
        // state members（踢人后靠 onUpdate({}) 触发宿主刷新），可能短暂滞后于群成员变动
        const mentioned = (trigger ? parseMentions(trigger.content) : []).filter((m) => all.includes(m));
        /* v4.0 群聊说话顺序（机主令「先是艾特，再是引用；都没有就按上下文的意思来」）：
         * ① 被 @ 成员必答最优先（既有行为）；
         * ② 用户消息【引用】了某成员的消息 → 该成员紧随被 @ 者之后（引用≈点名，必答档）；
         * ③ 无 @ 无引用 → 主持人（moderateGroupOrder）按最近上下文排定谁该先接话/
         *    谁不接话；排序失败回落全员成员表顺序（老行为）。 */
        const quotedMember = (trigger?.quote?.id
          ? [...loadGroupMsgs(gid), ...peekPendingMsgs<WxGroupMsg>(sKey)].find((x) => x.id === trigger.quote?.id) ?? null
          : null) as WxGroupMsg | null;
        const quotedTarget =
          quotedMember && quotedMember.role === 'peer'
            ? all.find((m) => m.id === quotedMember.senderId) ?? null
            : null;
        let ordered: ContactRecord[];
        if (mentioned.length > 0 || quotedTarget) {
          ordered = [
            ...mentioned,
            ...(quotedTarget && !mentioned.includes(quotedTarget) ? [quotedTarget] : []),
            ...all.filter((m) => !mentioned.includes(m) && m !== quotedTarget),
          ];
        } else if (all.length > 1) {
          // ③ 上下文排序：主持人失败/名单空 → 回落全员原顺序
          const ctxLines = sortMsgsByTime(
            [...loadGroupMsgs(gid), ...peekPendingMsgs<WxGroupMsg>(sKey)].filter(
              (m) => m.kind !== 'notice' && !m.recalled,
            ),
          )
            .slice(-12)
            .map((m) => `${m.role === 'me' ? '机主' : m.senderName || '成员'}：${msgTextOf(m)}`);
          const moderated = await moderateGroupOrder(apiConfig, '机主', all, memberNameOf, ctxLines);
          ordered = moderated && moderated.length > 0 ? moderated : all;
        } else {
          ordered = all;
        }
        if (ordered.length === 0) {
          // #25 全员禁言零反馈修复：本轮没有人能开口也落一条系统提示（notice 不进 AI 上下文不进记忆）；
          // 空路径提前收口，finally 的排队补跑照常走（下一轮再试，禁言到期自然恢复）
          appendMsg({
            id: uid(),
            role: 'me',
            senderId: 'me',
            senderName: '',
            content: '',
            time: Date.now(),
            kind: 'notice',
            noticeText: '群里暂时没有人能回复',
          });
          return;
        }
        // 识图输入：从末尾向前收集连续「我」发的图片（最多 3 张，与单聊同规则；带消息 id，供规则排除与描述回写落盘）
        const turnImageSrcs: { src: string; id: string }[] = [];
        const persisted = loadGroupMsgs(gid);
        for (let i = persisted.length - 1; i >= 0 && turnImageSrcs.length < 3; i--) {
          const m = persisted[i];
          if (m.role !== 'me') break;
          if (m.kind === 'image' && m.img?.src) turnImageSrcs.unshift({ src: m.img.src, id: m.id });
        }
        // 收集每个成员的回合结果（#21）：'ok'=有产出 / 'skip'=自判沉默等 / 'error'=流失败
        const results: ('ok' | 'skip' | 'error')[] = [];
        lastTurnErrRef.current = ''; // Task 40：清上一轮错误中转，防旧错误串轮
        // v1.9.25 本轮实际说过话的成员（插话人选优先挑没说话的——大家轮流开口更像真群聊）
        const spokeIds = new Set<string>();
        // #27 级联素材：本轮最后一条 AI 成功发言（发言人 id + 消息文本 + 是否表情包），供回合结束后链式接话调度（@ 级联/插话）取源
        let lastOkMsg: { senderId: string; text: string; isSticker: boolean } | null = null;
        for (const char of ordered) {
          // 中途变动守卫（audit-chat #6）：每次开口前重读群当前状态（getGroup 现读存储，非回合开始
          // 快照）——群已解散 → 整轮终止；前面成员的 [移出群聊]/[禁言] 管理标记当场生效后，排在
          // 后面的被踢/被禁言成员本轮不再开口（被 @ 也不豁免，与回合开始的禁言过滤同一物理拦截口径）
          const gNow = getGroup(gid);
          if (!gNow) break; // 群已被解散
          if (!gNow.memberIds.includes(char.id) || isGroupMuted(gNow, char.id)) continue;
          groupSpeaker.set(sKey, char.id);
          if (mountedRef.current) setSpeakerId(char.id);
          const r = await runCharTurn(char, !mentioned.includes(char) && char !== quotedTarget, turnImageSrcs);
          results.push(r);
          // #27 级联素材：该成员本轮最后一条产出消息（已落盘或在投递队列尾巴），供回合结束后解析 @ 提及
          if (r === 'ok') {
            const produced = sortMsgsByTime(
              [...loadGroupMsgs(gid), ...peekPendingMsgs<WxGroupMsg>(sKey)].filter(
                (x) => x.role === 'peer' && x.senderId === char.id && !x.recalled && x.kind !== 'notice',
              ),
            );
            const lastM = produced[produced.length - 1];
            if (lastM) lastOkMsg = { senderId: char.id, text: msgTextOf(lastM), isSticker: lastM.kind === 'sticker' };
            spokeIds.add(char.id);
          }
          await sleep(420);
        }
        // #21 整轮没有任何成员成功产出且存在流错误：新版不再落「（网络开小差了…）」系统提示行——
        // 改为在触发消息（本轮用户消息）上打 replyFail 红色 ! 徽标（点击可重试整轮）；
        // 无触发消息（分句批次/红包转账卡片触发）时保持静默。部分成员成功时保持静默——
        // 那几位只是没说话，符合真实群聊，也不给聊天记录添噪音
        if (results.length > 0 && !results.includes('ok') && results.includes('error')) {
          if (trigger && loadGroupMsgs(gid).some((x) => x.id === trigger.id)) {
            // Task 40「错误提示优化」：错误分类为友好文案（failReason 随徽标/灰字行渲染）+
            // 记录失败（连续失败进入重试冷却；原始错误仅存内存供「复制错误详情」，不落库）
            const rawErr = lastTurnErrRef.current;
            patchGroupMsg(trigger.id, { replyFail: true, failReason: classifyChatError(rawErr).text });
            recordChatFail(sKey, rawErr);
          }
        } else if (results.includes('ok')) {
          // 有任何成员产出：清除触发消息上的失败徽标（重试成功场景）；Task 40：同步清失败计数/冷却与错误详情
          recordChatSuccess(sKey);
          if (trigger?.replyFail) patchGroupMsg(trigger.id, { replyFail: undefined, failReason: undefined });
        }
        // #27/v1.9.26 AI 成员互相接话——链式接话调度：回合结束后以本轮最后一条 AI 发言为源，
        // 最多再链 GROUP_BYPASS_MAX_TURNS 个「AI→AI」接话轮：每跳先解析源的 @ 提及（级联优先，
        // 一条消息 @ 多人时按提及顺序逐个给机会，一人 [SKIP] 换下一个），无可级联再掷骰自然
        // 插话（表情包 → 60% 斗图 / 文字 → 32%，优先本轮没说过话的成员）；每轮结束以该轮
        // 最后一条发言为新源续链，成员间真正「接得上话」（A@B → B 回应 → B@C/掷骰 → C 接话）。
        // 防刷屏六保险：①接话轮数硬上限；②级联同人 5 分钟冷却（groupCascadeAt）；③插话群级
        // 3 分钟冷却（同链斗图续接豁免）；④插话掷骰 + 未发言者优先；⑤接话期间用户新消息/
        // 新回合 → 让位（groupQueuedRef/runningRef 既有口径）；⑥每轮开口前重核群存续/在群/
        // 禁言。groupCascadeDepth 仍作旁路轮统一防重入标记（回合结束侧检查防与进行中的接话轮叠加）。
        const src0 = lastOkMsg;
        if (src0 && groupCascadeDepth === 0) {
          let curSrc = src0; // 当前链源（上一轮最后一条发言）
          let used = 0; // 已消耗的接话轮数（[SKIP] 也计数，兜住请求成本上限）
          let chainInterjected = false; // 本链是否已插过话（斗图续接豁免依据）
          const spoke = new Set(spokeIds); // 已发言成员（主轮 + 接话轮累计，插话选人用）
          const tried = new Set<string>(); // 当前源已尝试过的级联目标（一人 SKIP 换下一个 @ 提及者）
          const lastMsgOf = (charId: string): { senderId: string; text: string; isSticker: boolean } | null => {
            const produced = sortMsgsByTime(
              [...loadGroupMsgs(gid), ...peekPendingMsgs<WxGroupMsg>(sKey)].filter(
                (x) => x.role === 'peer' && x.senderId === charId && !x.recalled && x.kind !== 'notice',
              ),
            );
            const lastM = produced[produced.length - 1];
            return lastM ? { senderId: charId, text: msgTextOf(lastM), isSticker: lastM.kind === 'sticker' } : null;
          };
          /** 跑一个接话轮：等上一轮投递尾巴落库 → 单成员自判回合（级联无提示 / 插话带专属提示），
           *  结束后按结果链式调度下一跳；期间用户插话或新回合开始 → 让位排队补跑。 */
          const runBypassTurn = (char: ContactRecord, delayMs: number, hint?: { speakerName: string; isSticker: boolean }) => {
            used += 1;
            window.setTimeout(() => {
              if (runningRef.current || isChatStreaming(sKey)) return; // 新回合已开始：让位
              if (groupQueuedRef.current) return; // 用户已插话：让位排队补跑
              // 延迟窗口内群可能解散/成员变动/被禁言（AI 管理标记随时生效），触发前重核一次
              const gNow = getGroup(gid);
              if (!gNow || !gNow.memberIds.includes(char.id) || isGroupMuted(gNow, char.id)) return;
              groupCascadeDepth = 1; // 旁路轮标记：接话轮进行中不再叠加其他旁路调度
              // #7/#35 旁路回合双保险：a) 开新流前等连发投递尾巴落库完（延迟重试）——
              // beginChatStream 会清投递插入边界，尾巴未清就开流会让旧回复倒挂在排队用户消息之后；
              // 等待中被其他回合占用则放弃。b) 回合收尾检查排队补跑标记（runGroupTurn finally 同款兜底）。
              const kick = () => {
                if (runningRef.current || isChatStreaming(sKey)) {
                  groupCascadeDepth = 0;
                  return;
                }
                if (isAiDelivering(sKey)) {
                  window.setTimeout(kick, 400);
                  return;
                }
                if (groupQueuedRef.current) {
                  groupCascadeDepth = 0;
                  return;
                }
                groupSpeaker.set(sKey, char.id);
                if (mountedRef.current) setSpeakerId(char.id);
                void runCharTurn(char, true, [], undefined, hint).then(
                  (r) => {
                    groupCascadeDepth = 0;
                    groupSpeaker.delete(sKey);
                    if (mountedRef.current) setSpeakerId(null);
                    spoke.add(char.id);
                    // #35 旁路回合排队补跑：接话轮进行中用户发过消息（排队标记+toast 承诺）→ 兜底补跑
                    if (groupQueuedRef.current) {
                      groupQueuedRef.current = false;
                      kickMakeup();
                      return;
                    }
                    if (r === 'error') return; // 流失败：API 异常大概率影响全员，止链不硬试
                    if (r === 'skip') {
                      nextHop(); // 被 @ 成员自判沉默：同源换下一个 @ 提及者，或掷骰插话
                      return;
                    }
                    // 成功：以该轮最后一条发言为新源续链（换源重置已尝试的级联目标）
                    const produced = lastMsgOf(char.id);
                    if (!produced) return;
                    curSrc = produced;
                    tried.clear();
                    nextHop();
                  },
                  () => {
                    // 理论上不会 reject（流失败走 resolve('error')）：兜底复位防旁路标记卡死
                    groupCascadeDepth = 0;
                    groupSpeaker.delete(sKey);
                    if (mountedRef.current) setSpeakerId(null);
                  },
                );
              };
              kick();
            }, delayMs);
          };
          /** 一跳调度：级联优先（源的 @ 提及 → 冷却通过的第一个未尝试目标，首跳 80ms /
           *  续链 0.7~1.6s 人类节奏），无可级联再掷骰插话（1.2~2.6s「犹豫一下才插嘴」）。
           *  防重入/让位由 runBypassTurn 的定时器现场核（新回合/用户插话/群变动 → 让位）。 */
          const nextHop = () => {
            if (used >= GROUP_BYPASS_MAX_TURNS) return; // 接话轮预算耗尽：止链
            const gNow = getGroup(gid);
            if (!gNow) return; // 群已解散
            // ① @ 级联：parseMentions 只匹配本群 AI 成员名，天然排除机主与发言人本人
            const targets = parseMentions(curSrc.text).filter(
              (c) => c.id !== curSrc.senderId && !tried.has(c.id) && gNow.memberIds.includes(c.id) && !isGroupMuted(gNow, c.id),
            );
            for (const t of targets) {
              const coolKey = `${gid}:${t.id}`;
              if (Date.now() - (groupCascadeAt.get(coolKey) ?? 0) < GROUP_CASCADE_COOLDOWN_MS) continue; // 该成员冷却中：换下一个 @ 提及者
              groupCascadeAt.set(coolKey, Date.now());
              tried.add(t.id);
              runBypassTurn(t, used === 0 ? 80 : 700 + Math.random() * 900);
              return;
            }
            // ② 自然插话：群级 3 分钟冷却（同链斗图续接豁免——表情包一来一回想连击，
            // 仍受轮数上限与掷骰双重约束）；人选优先还没说过话的成员（都说过就从非发言者里随机）
            const cands = gNow.memberIds
              .filter((id) => id !== curSrc.senderId && !isGroupMuted(gNow, id))
              .map((id) => contactsRef.current.find((c) => c.id === id))
              .filter((c): c is ContactRecord => !!c);
            const coolOk =
              Date.now() - (groupInterjectAt.get(gid) ?? 0) >= GROUP_INTERJECT_COOLDOWN_MS ||
              (chainInterjected && curSrc.isSticker);
            if (cands.length === 0 || !coolOk) return;
            if (Math.random() >= (curSrc.isSticker ? 0.6 : 0.32)) return; // 掷骰未中：这轮没人想说话
            const silent = cands.filter((c) => !spoke.has(c.id));
            const pool = silent.length > 0 ? silent : cands;
            const pick = pool[Math.floor(Math.random() * pool.length)] ?? null;
            if (!pick) return;
            groupInterjectAt.set(gid, Date.now()); // 无论最终是否开口，冷却都从这里起算（含 [SKIP] 沉默的空转）
            chainInterjected = true;
            const lastSpk = contactsRef.current.find((c) => c.id === curSrc.senderId);
            runBypassTurn(pick, 1200 + Math.random() * 1400, {
              speakerName: lastSpk ? memberNameOf(lastSpk) : '群友',
              isSticker: curSrc.isSticker,
            });
          };
          nextHop();
        }
      } finally {
        runningRef.current = false;
        if (mountedRef.current) setRunning(false);
        groupSpeaker.delete(sKey);
        if (mountedRef.current) setSpeakerId(null);
        // 排队补跑：回合进行中用户又发了消息 → 本回合结束后自动再起一轮（消息已在群消息库，成员都能看到）。
        // #35 走 kickMakeup 统一入口：撞上占用中的回合（级联/催促等旁路回合）时改回排队标记自愈，
        // 不再静默丢弃（「回完这轮就聊」承诺兑现）；lastMe 由补跑现场重读（等待期间可能又有新消息）
        if (groupQueuedRef.current) {
          groupQueuedRef.current = false;
          if (getGroup(gid)) kickMakeup();
        }
      }
    },
     
    [appendMsg, expireStalePackets, gid, runCharTurn, sKey, patchGroupMsg, online]
  );
  // react-hooks/refs：render 期写 ref → 移入 effect（调用方均为事件回调/定时器，晚于 effect 执行）
  useEffect(() => {
    runGroupTurnRef.current = runGroupTurn;
  });

  /** 红色 ! 徽标/失败灰字行重试：整轮群回复失败的消息点击后重跑群回合（占用时静默，徽标保留可再点；
   *  任一成员产出后由 runGroupTurn 收口清除标记）。Task 40 冷却拦截：连续失败进入冷却后不再立刻
   *  发请求（toast 剩余秒数；用户发新消息不受限） */
  const retryGroupTurn = (m: WxGroupMsg) => {
    if (runningRef.current || isChatStreaming(sKey) || isAiDelivering(sKey)) return;
    const cd = cooldownRemainText(sKey);
    if (cd) {
      onToast(cd);
      return;
    }
    void runGroupTurn(m);
  };

  /** 排队补跑统一入口（#35）：500ms 后按最后一条机主消息起一轮补跑回合；撞上占用中的回合
   *  （级联/催促/重新生成等旁路回合，或下一个正常回合）时改回排队标记，由占用回合收尾时的
   *  排队检查重新触发——自愈不丢承诺（「回完这轮就聊」toast）；lastMe 在补跑现场重读，
   *  等待期间用户又发的消息一并覆盖。投递尾巴未清时由 runGroupTurn 入口的延迟重试兜住（#7）。 */
  const kickMakeup = () => {
    window.setTimeout(() => {
      if (runningRef.current || isChatStreaming(sKey)) {
        groupQueuedRef.current = true; // 占用中：改回排队标记，占用回合收尾时重新触发补跑
        return;
      }
      const lastMe = [...loadGroupMsgs(gid)].reverse().find((m) => m.role === 'me');
      if (lastMe && getGroup(gid)) void runGroupTurn(lastMe);
    }, 500);
  };

  /** 分句发送批次触发：把已发出的整批消息交给成员统一回复（输入框为空时点「发送」）。
   *  B-7：回合进行中不再硬挡丢弃——与文字消息同口径入 groupQueuedRef 排队补跑（批次消息已在
   *  群消息库，补跑时内容完整可见，runGroupTurn finally 按 lastMe 触发整批回复），
   *  并清掉待派发标记防止补跑后重复触发。 */
  const dispatchBatch = () => {
    if (!pendingDispatch) return;
    setPendingDispatch(false);
    markPendingBatch(sKey, false);
    if (runningRef.current || isChatStreaming(sKey)) {
      groupQueuedRef.current = true;
      onToast('消息已发出，成员们回完这轮就聊');
      return;
    }
    const persisted = loadGroupMsgs(gid);
    const lastMe = [...persisted].reverse().find((m) => m.role === 'me');
    void runGroupTurn(lastMe);
  };

  /** 文字转语音发送（定义在下方；send 在前引用 → 同 ref 模式，避免声明顺序问题） */
  const sendTextAsVoiceRef = useRef<(t: string) => void>(() => undefined);

  const send = () => {
    if (meMuted) {
      onToast('你已被禁言，暂时无法发言');
      return;
    }
    const text = draft.trim();
    if (!text && pendingImgs.length === 0) {
      // 空输入点「发送」= 触发分句发送批次回复（分句开启且有未回复的批次时）
      if (sentenceSend && pendingDispatch) dispatchBatch();
      return;
    }
    // 发送提示音（设置 › 通知可配；文字/图片/转语音共用的发送链入口）
    playNotifySound('send');
    // 文字转语音发送：合成语音气泡（transcript 带原文，成员直接读得到内容）；失败只 toast 不发文字。
    // 开着转语音时文字优先走语音（待发图片留在预览条，再点一次「发送」走纯图路径）
    if (ttsSend && text) {
      sendTextAsVoiceRef.current(text);
      return;
    }
    // 组合发送（输入框文字 + 待发图片一起发）：文字消息在前、图片在后全部落盘上屏，只触发一次群回合
    //（回合内历史与识图输入都从群消息库收集，整批 role='me' 连续，文字、图片成员都能读到；
    //  trigger 传文字消息——@ 解析吃 trigger.content，纯图才传最后一张图）
    const userMsg: WxGroupMsg | null = text
      ? { id: uid(), role: 'me', senderId: 'me', senderName: me.name, content: text, time: Date.now(), quote: quote ?? undefined }
      : null;
    const created: WxGroupMsg[] = pendingImgs.map((p) => ({
      id: p.id,
      role: 'me' as const,
      senderId: 'me',
      senderName: me.name,
      content: '',
      time: Date.now(),
      kind: 'image' as const,
      img: { src: p.src },
    }));
    const batch = [...(userMsg ? [userMsg] : []), ...created];
    const clearComposer = () => {
      setDraft('');
      clearChatDraft('wx-group', gid); // Task 40 草稿箱：发送即清草稿（发送失败时草稿仍在，重进不丢）
      setQuote(null);
      setPendingImgs([]);
    };
    // 成员们还在回复（回合进行中/流式接收中）：消息照常发出并排队，本回合结束后自动再起一轮。
    // 组合发送遇排队整批走同一口径（消息已在群消息库，补跑从存储读最新消息，成员都能看到）
    if (runningRef.current || isChatStreaming(sKey)) {
      clearComposer();
      for (const m of batch) appendMsg(m);
      groupQueuedRef.current = true;
      onToast('消息已发出，成员们回完这轮就聊');
      return;
    }
    clearComposer();
    // 分句发送开启：只入列不触发回复，等输入框为空再点一次「发送」统一触发（真人把几句话拆开发完）
    if (sentenceSend) {
      for (const m of batch) appendMsg(m);
      setPendingDispatch(true);
      markPendingBatch(sKey, true);
      return;
    }
    for (const m of batch) appendMsg(m);
    // 未配置识图也照常触发回复（#26）：chat-stream-store 会注入「我发了图片但你看不到内容」的临时上下文，
    // 成员按人设自然回应，不再让发图石沉大海
    void runGroupTurn(userMsg ?? created[created.length - 1]);
  };

  // ---------------- 语音消息：按住说话录音 / 文字转语音 / 转文字（与微信单聊同链路，适配群聊 senderId） ----------------

  /** 语音片段统一形态（录音带 blob 供转文字；文字转语音只有 dataURL） */
  type VoiceClip = { blob?: Blob; dataUrl: string; duration: number; wave: number[]; localText?: string };

  /** 语音消息落库：入列（senderId='me'）→ 直发语音先自动转写（成员读内容）再触发群回合；已有转写直接触发；
   *  回合进行中则只落库并排队（补跑从存储读最新消息） */
  const commitVoiceMsg = useCallback(
    (clip: VoiceClip, presetTranscript?: string) => {
      if (meMuted) {
        onToast('你已被禁言，暂时无法发言');
        return;
      }
      const hasText = typeof presetTranscript === 'string' && presetTranscript.trim().length > 0;
      const voice: VoiceMsgData = hasText
        ? { url: clip.dataUrl, duration: clip.duration, wave: clip.wave, localText: clip.localText, transcript: presetTranscript, stt: 'done' }
        : { url: clip.dataUrl, duration: clip.duration, wave: clip.wave, localText: clip.localText, stt: 'pending' };
      const msg: WxGroupMsg = { id: uid(), role: 'me', senderId: 'me', senderName: me.name, content: '', time: Date.now(), kind: 'voice', voice };
      // v147 联机群：实时转写文本（如有）随语音直接发服务端（成员/真人都能读）；服务端无补转写通道，跳过本地自动转写流程
      if (online) {
        appendMsg({ ...msg, voice: { ...voice, stt: hasText ? 'done' : undefined } });
        return;
      }
      appendMsg(msg);
      /** 触发群回合（回合进行中则排队补跑）；转写完成后再触发，成员才能读到语音内容 */
      const kickTurn = () => {
        if (runningRef.current || isChatStreaming(sKey)) {
          groupQueuedRef.current = true; // 成员们还在回复：本回合结束后自动补跑
          return;
        }
        window.setTimeout(() => void runGroupTurn(msg), 80);
      };
      if (hasText) {
        kickTurn();
        return;
      }
      // 直发语音：先自动转写（成员当轮就能读到内容），成功回填 transcript 后触发回合；
      // 失败/超时也照常触发——成员按「语音占位」防编造规则回应，不假装听过
      void autoTranscribeForAi(clip.blob).then((text) => {
        patchGroupMsg(msg.id, {
          voice: text
            ? { ...voice, transcript: text, stt: 'done' as const }
            : { ...voice, stt: 'failed' as const },
        });
        window.setTimeout(kickTurn, 150);
      });
    },
    [appendMsg, me.name, meMuted, onToast, patchGroupMsg, runGroupTurn, sKey, online],
  );

  /** 「划到转文字」松开后：先识别再预览，由用户决定发送文字 / 发送语音（原始录音）/ 取消 */
  const sttPreview = useSttPreview({
    onSendText: (text) => {
      const msg: WxGroupMsg = { id: uid(), role: 'me', senderId: 'me', senderName: me.name, content: text, time: Date.now(), quote: quote ?? undefined };
      if (runningRef.current || isChatStreaming(sKey)) {
        appendMsg(msg);
        groupQueuedRef.current = true;
        onToast('消息已发出，成员们回完这轮就聊');
        return;
      }
      if (sentenceSend) {
        appendMsg(msg);
        setPendingDispatch(true);
        markPendingBatch(sKey, true);
        return;
      }
      appendMsg(msg);
      void runGroupTurn(msg);
    },
    onSendVoice: (clip) => {
      void blobToDataUrl(clip.blob).then((dataUrl) =>
        commitVoiceMsg({ blob: clip.blob, dataUrl, duration: clip.duration, wave: clip.wave }, clip.transcript),
      );
    },
  });

  /** 录音手势结果分发：松开=发语音；划到转文字=预览确认；取消/太短=丢弃 */
  const handleVoiceOutcome = useCallback(
    (result: VoiceRecordResult | null, zone: VoiceRecordZone) => {
      // 取消手势（哪怕录够了时长）与太短结果一律丢弃；仅「原松开未滑动」的太短给提示
      if (!result || zone === 'cancel') {
        if (!result && zone === null) onToast('说话时间太短');
        return;
      }
      if (meMuted) {
        onToast('你已被禁言，暂时无法发言');
        return;
      }
      if (zone === 'stt') {
        // 划到「转文字」：先识别并预览，用户决定发送文字 / 发送语音 / 取消（不再直接发送）
        sttPreview.open(result);
        return;
      }
      // 原松开：语音气泡入列（附带 Web Speech 实时转写如有）；无转写由 commitVoiceMsg 自动补识别，再触发回合
      void blobToDataUrl(result.blob).then((dataUrl) =>
        commitVoiceMsg({ blob: result.blob, dataUrl, duration: result.duration, wave: result.wave }, result.transcript),
      );
    },
    [appendMsg, commitVoiceMsg, me.name, meMuted, onToast, sKey, sttPreview.open],
  );

  const rec = useVoiceRecorder({ onResult: handleVoiceOutcome, onStartError: (m) => onToast(m) });

  /** 文字转语音发送（不想说话时：输入文字 → 发出语音气泡）；失败只 toast，不当聊天内容 */
  const sendTextAsVoice = useCallback(
    (text: string) => {
      setDraft('');
      clearChatDraft('wx-group', gid); // Task 40 草稿箱：与文字发送同口径清草稿
      setQuote(null);
      void synthesizeSelfVoice(text)
        .then((clip) => commitVoiceMsg(clip, text))
        .catch((e: unknown) => onToast(e instanceof Error && e.message ? e.message : '语音生成失败，请重试'));
    },
    [commitVoiceMsg, gid, onToast],
  );
  // react-hooks/refs：render 期写 ref → 移入 effect（调用方均为事件回调，晚于 effect 执行）
  useEffect(() => {
    sendTextAsVoiceRef.current = sendTextAsVoice;
  });

  // ---------------- 发图先预览（需求2）：相机/相册选图 → 待发列表（输入行下缩略图条）→ 主发送按钮才上屏（可与文字组合发送，见 send） ----------------

  /** 相机/相册选图入待发列表：与单聊同一套 readImageFile 压缩；上限 9 张，超出提示（此步不发出） */
  const stageImageFiles = async (files: FileList) => {
    if (meMuted) {
      onToast('你已被禁言，暂时无法发言');
      return;
    }
    const added: { id: string; src: string }[] = [];
    let overflow = false;
    for (const f of Array.from(files)) {
      if (pendingImgs.length + added.length >= 9) {
        overflow = true;
        break;
      }
      try {
        const d = await readImageFile(f);
        added.push({ id: uid(), src: d });
      } catch {
        onToast('图片发送失败');
      }
    }
    if (added.length > 0) setPendingImgs((prev) => [...prev, ...added].slice(0, 9));
    if (overflow) onToast('最多发送 9 张图片');
  };

  /** 表情面板点选发送（表情包消息按群聊会话独立保存；成员结合表情含义按人设回应）。
   *  B-7：回合进行中与文字消息同口径——表情照常上屏并入队，本回合结束后自动补跑（不再硬挡丢弃）。 */
  const sendSticker = (s: Sticker) => {
    setStickerOpen(false);
    if (meMuted) {
      onToast('你已被禁言，暂时无法发言');
      return;
    }
    // 发送提示音（表情也走「发送消息」分类）
    playNotifySound('send');
    const msg: WxGroupMsg = {
      id: uid(),
      role: 'me',
      senderId: 'me',
      senderName: me.name,
      content: '',
      time: Date.now(),
      kind: 'sticker',
      stk: { url: s.url, meaning: s.meaning },
    };
    if (runningRef.current || isChatStreaming(sKey)) {
      // 成员们还在回复：入队，本回合结束后自动再起一轮（runGroupTurn finally 按 lastMe 补跑）
      appendMsg(msg);
      groupQueuedRef.current = true;
      onToast('消息已发出，成员们回完这轮就聊');
      return;
    }
    appendMsg(msg);
    if (sentenceSend) {
      setPendingDispatch(true);
      markPendingBatch(sKey, true);
      return;
    }
    void runGroupTurn(msg);
  };

  /** 发送位置卡片消息（内置地点 / 自定义位置；群里所有角色都能看到）。
   *  B-7：回合进行中与文字消息同口径——位置照常上屏并入队，本回合结束后自动补跑（不再硬挡丢弃）。 */
  const sendLocation = (name: string, address: string, coords?: { lat?: number; lng?: number }) => {
    setPlusOpen(false);
    setCompose(null);
    if (meMuted) {
      onToast('你已被禁言，暂时无法发言');
      return;
    }
    const msg: WxGroupMsg = {
      id: uid(),
      role: 'me',
      senderId: 'me',
      senderName: me.name,
      content: '',
      time: Date.now(),
      kind: 'location',
      loc: { name, address, lat: coords?.lat, lng: coords?.lng },
    };
    if (runningRef.current || isChatStreaming(sKey)) {
      // 成员们还在回复：入队，本回合结束后自动再起一轮（runGroupTurn finally 按 lastMe 补跑）
      appendMsg(msg);
      groupQueuedRef.current = true;
      onToast('消息已发出，成员们回完这轮就聊');
      return;
    }
    appendMsg(msg);
    if (sentenceSend) {
      setPendingDispatch(true);
      markPendingBatch(sKey, true);
      return;
    }
    void runGroupTurn(msg);
  };

  // ---------------- 群红包/转账（纯本地模拟，不涉及真实资金） ----------------

  /** 群红包提交：余额预检 → 开启支付密码先验证 → 扣款并插卡片消息 → 触发群回合（成员按人设领取/收款）。
 *  v147 联机群：改走服务端联机零钱（onlineApi.cardSend 扣服务端钱包；跳过本地支付方式/密码门） */
  const submitGroupRp = (p: { mode: GroupRpData['mode']; amount: number; count: number; blessing: string; target: ContactRecord | null }, methodId: string) => {
    if (online) {
      setLayer(null);
      const total = groupRpTotal(p.mode, p.amount, p.count);
      void sendOnlineGroupMsg(online, {
        id: uid(), role: 'me', senderId: 'me', senderName: me.name, content: '', time: Date.now(),
        kind: 'redpacket',
        rp: { amount: p.amount, count: p.mode === 'exclusive' ? 1 : p.count, mode: p.mode, blessing: p.blessing, claims: [], sentAt: Date.now() },
      }).catch((e) => onToast(String((e as Error)?.message || '发送失败，请重试')));
      onToast(p.mode === 'exclusive' && p.target ? `专属红包已发给${memberNameOf(p.target)}（联机零钱扣款 ${fmtMoney(total)} 元）` : `红包已发出（联机零钱扣款 ${fmtMoney(total)} 元）`);
      return;
    }
    const total = groupRpTotal(p.mode, p.amount, p.count);
    if (!wxCanPay(methodId, total)) {
      onToast(methodId === 'balance' ? '零钱不足，请先充值' : methodId.startsWith('fcin-') ? '亲属卡本月额度不足' : '卡内余额不足，请更换支付方式');
      return;
    }
    const pp = wxLoadPayPwd();
    if (pp.enabled && pp.pwd) {
      setGate({ kind: 'redpacket', amount: total, methodId, rp: p });
      return;
    }
    execGroupRp(p, methodId);
  };

  const execGroupRp = (p: { mode: GroupRpData['mode']; amount: number; count: number; blessing: string; target: ContactRecord | null }, methodId: string) => {
    if (meMuted) {
      onToast('你已被禁言，暂时无法发言');
      return;
    }
    const total = groupRpTotal(p.mode, p.amount, p.count);
    const pay = wxExecutePayment(methodId, total, '红包');
    if (!pay) {
      onToast(methodId === 'balance' ? '零钱不足，请先充值' : '余额不足，请更换支付方式');
      return;
    }
    const msg: WxGroupMsg = {
      id: uid(),
      role: 'me',
      senderId: 'me',
      senderName: me.name,
      content: '',
      time: Date.now(),
      kind: 'redpacket',
      rp: {
        amount: p.amount,
        count: p.mode === 'exclusive' ? 1 : p.count,
        mode: p.mode,
        blessing: p.blessing,
        targetId: p.mode === 'exclusive' && p.target ? p.target.id : undefined,
        targetName: p.mode === 'exclusive' && p.target ? memberNameOf(p.target) : undefined,
        claims: [],
        sentAt: Date.now(),
        cid: nextGroupCid('rp'),
      },
    };
    setLayer(null);
    appendMsg(msg);
    if (pay.fc) {
      // 第七十四轮（用户指定）：亲属卡扣款不再插「你用X送的亲属卡支付了¥N」提示行——
      // 消费流水/赠卡人记忆碎片照常落库（fire-and-forget，绝不触发 AI 回合）；
      // 多账号 v2：亲属卡消费记忆按微信 App 当前账号取「我」的真名
      const fc = pay.fc;
      void ownerRealNameFor('wx').then((o) => {
        recordFcSpend({ total: fc.total, scene: '红包', where: `发进「${groupDisplayName(group)}」的群红包`, note: p.blessing || undefined, parts: fc.parts, ownerName: o });
      });
    }
    onToast(p.mode === 'exclusive' && p.target ? `专属红包已发给${memberNameOf(p.target)}` : `红包已发出 ${fmtMoney(total)} 元`);
    if (sentenceSend) {
      setPendingDispatch(true);
      markPendingBatch(sKey, true);
      return;
    }
    void runGroupTurn(msg);
  };

  const submitGroupTr = (amount: number, note: string, member: ContactRecord, methodId: string) => {
    // v147 联机群：改走服务端联机零钱（指定收款成员 = 服务端成员行 id；跳过本地支付方式/密码门）
    if (online) {
      setLayer(null);
      const rowId = memberRowIdOfContact(online.groupId, member.id);
      if (!rowId) {
        onToast('只能转给群里的真人成员');
        return;
      }
      void sendOnlineGroupMsg(
        online,
        { id: uid(), role: 'me', senderId: 'me', senderName: me.name, content: '', time: Date.now(), kind: 'transfer', tr: { amount, note, toId: member.id, toName: memberNameOf(member) } },
        { transferMemberRowId: rowId },
      ).catch((e) => onToast(String((e as Error)?.message || '发送失败，请重试')));
      onToast(`转账已发出（联机零钱扣款 ${fmtMoney(amount)} 元）`);
      return;
    }
    if (!wxCanPay(methodId, amount)) {
      onToast(methodId === 'balance' ? '零钱不足，请先充值' : methodId.startsWith('fcin-') ? '亲属卡本月额度不足' : '卡内余额不足，请更换支付方式');
      return;
    }
    const pp = wxLoadPayPwd();
    if (pp.enabled && pp.pwd) {
      setGate({ kind: 'transfer', amount, methodId, tr: { member, note } });
      return;
    }
    execGroupTr(amount, note, member, methodId);
  };

  const execGroupTr = (amount: number, note: string, member: ContactRecord, methodId: string) => {
    if (meMuted) {
      onToast('你已被禁言，暂时无法发言');
      return;
    }
    const pay = wxExecutePayment(methodId, amount, '转账');
    if (!pay) {
      onToast(methodId === 'balance' ? '零钱不足，请先充值' : '余额不足，请更换支付方式');
      return;
    }
    const msg: WxGroupMsg = {
      id: uid(),
      role: 'me',
      senderId: 'me',
      senderName: me.name,
      content: '',
      time: Date.now(),
      kind: 'transfer',
      tr: { amount, note, toId: member.id, toName: memberNameOf(member), cid: nextGroupCid('tr') },
    };
    setLayer(null);
    appendMsg(msg);
    if (pay.fc) {
      // 第七十四轮（用户指定）：亲属卡扣款不再插「你用X送的亲属卡支付了¥N」提示行——
      // 消费流水/赠卡人记忆碎片照常落库（fire-and-forget，绝不触发 AI 回合）；
      // 多账号 v2：亲属卡消费记忆按微信 App 当前账号取「我」的真名
      const fc = pay.fc;
      void ownerRealNameFor('wx').then((o) => {
        recordFcSpend({ total: fc.total, scene: '转账', where: `转给「${memberNameOf(member)}」的转账`, note: note || undefined, parts: fc.parts, ownerName: o });
      });
    }
    onToast(`已向 ${memberNameOf(member)} 转账 ${fmtMoney(amount)} 元`);
    if (sentenceSend) {
      setPendingDispatch(true);
      markPendingBatch(sKey, true);
      return;
    }
    void runGroupTurn(msg);
  };

  /** 我领取成员发的红包（开箱「開」）：金额入零钱+记账单+领取记录+通知行 → 进详情；
   *  专属红包只给被指定成员，其他人点击提示不能领 */
  const claimGroupRp = (msgId: string) => {
    const m = loadGroupMsgs(gid).find((x) => x.id === msgId);
    if (!m?.rp) return;
    const rp = m.rp;
    // v147 联机群：领取走服务端（联机零钱入账；卡片状态经 SSE 'card' 补丁 → 镜像同步领取名单）
    if (online) {
      const cardId = m.ocid;
      if (!cardId) {
        onToast('卡片状态同步中，稍后再试');
        return;
      }
      void onlineApi.cardOpen(cardId)
        .then((res) => {
          if (res.message) useOnline.getState().appendMsg(res.message);
          onToast(`抢到 ${fmtMoney(res.amount)} 元`);
          void useOnline.getState().refreshWallet();
        })
        .catch((e) => onToast(String((e as Error)?.message || '领取失败')));
      setLayer({ view: 'rp-detail', msgId });
      return;
    }
    if (rp.mode === 'exclusive' && rp.targetId) {
      onToast(`这是发给${rp.targetName}的专属红包`);
      setLayer({ view: 'rp-detail', msgId });
      return;
    }
    if (rp.expired || rp.claims.length >= rp.count || rp.claims.some((c) => c.contactId === 'me')) {
      setLayer({ view: 'rp-detail', msgId });
      return;
    }
    const remaining = round2(groupRpTotal(rp.mode, rp.amount, rp.count) - rp.claims.reduce((s, c) => s + c.amount, 0));
    const left = rp.count - rp.claims.length;
    const amt = rp.mode === 'lucky' ? (left > 1 ? splitLuckyAmount(remaining, left) : remaining) : rp.amount;
    patchGroupMsg(msgId, { rp: { ...rp, claims: [...rp.claims, { contactId: 'me', name: me.name, avatar: me.avatar, amount: amt, ts: Date.now() }] } });
    wxPatchBalance(amt, { kind: '红包', amount: amt });
    appendFundNotice('rp', `你领取了${m.senderId === 'me' ? '自己发的' : m.senderName || '群友'}的`, '红包');
    // 用户领取后成员不再自动跟发回应；感知来自群历史卡片终态（claims/已收款/已退回）序列化与既有记忆管线
    setLayer({ view: 'rp-detail', msgId });
  };

  /** 红包卡片点击：成员发的未领完且我能领 → 先开箱；其余（自己发的/已领/已完/已过期）直接进详情 */
  const openRpMsg = (m: WxGroupMsg) => {
    const rp = m.rp;
    if (!rp) return;
    const claimable = m.senderId !== 'me' && !rp.expired && rp.claims.length < rp.count && !rp.claims.some((c) => c.contactId === 'me') && rp.mode !== 'exclusive';
    if (claimable) {
      setLayer({ view: 'rp-open', msgId: m.id });
      return;
    }
    if (rp.mode === 'exclusive' && m.senderId !== 'me' && !rp.claims.some((c) => c.contactId === 'me') && !rp.expired && rp.claims.length < rp.count) {
      onToast(`这是发给${rp.targetName}的专属红包`);
    }
    setLayer({ view: 'rp-detail', msgId: m.id });
  };

  /** 我收款：成员（AI）转账给我的卡片 → 状态已收款 + 金额入零钱（记账单）+ 通知行。
   *  用户操作后成员不再自动跟发回应；感知来自群历史卡片终态（claims/已收款/已退回）序列化与既有记忆管线 */
  const receiveGroupTr = (m: WxGroupMsg) => {
    const tr = m.tr;
    if (!tr || tr.toId !== 'me' || tr.received || tr.status) return;
    // v147 联机群：收款走服务端（联机零钱入账；状态经 SSE 补丁同步，双方气泡同时变已收款）
    if (online) {
      if (!m.ocid) {
        onToast('卡片状态同步中，稍后再试');
        return;
      }
      void onlineApi.cardAccept(m.ocid)
        .then((res) => {
          if (res.message) useOnline.getState().appendMsg(res.message);
          onToast(`已收款 ${fmtMoney(tr.amount)} 元`);
          void useOnline.getState().refreshWallet();
        })
        .catch((e) => onToast(String((e as Error)?.message || '收款失败')));
      setLayer(null);
      return;
    }
    patchGroupMsg(m.id, { tr: { ...tr, received: true, receivedAt: Date.now() } });
    wxPatchBalance(tr.amount, { kind: '转账', amount: tr.amount });
    appendFundNotice('tr', `你收下了${m.senderName || '群友'}发的`, '转账');
    // v3.7 接收凭据卡（机主令「转给哪个人，哪个人都要发一个接收卡片，和私聊一样」）：
    // 我收款后追加一条我的「已收款」转账卡（与 AI 收款同款）
    appendMsg({
      id: uid(),
      role: 'me',
      senderId: 'me',
      senderName: me.name,
      content: '',
      time: nextMonoTime(sKey, loadGroupMsgs(gid).reduce((mx, x) => Math.max(mx, x.time), 0)),
      kind: 'transfer',
      tr: {
        amount: tr.amount,
        note: tr.note,
        toId: m.senderId,
        toName: m.senderName || '群友',
        received: true,
        receivedAt: Date.now(),
      },
    });
    setLayer(null);
    onToast(`已收款 ${fmtMoney(tr.amount)} 元`);
  };

  /** 我退还：成员（AI）转账给我的卡片 → 终态已退回 + 通知行（纯本地模拟，不动钱包）。
   *  用户操作后成员不再自动跟发回应；感知来自群历史卡片终态（claims/已收款/已退回）序列化与既有记忆管线 */
  const returnGroupTr = (m: WxGroupMsg) => {
    const tr = m.tr;
    if (!tr || tr.toId !== 'me' || tr.received || tr.status) return;
    // v147 联机群：退还走服务端（原路退回对方联机零钱）
    if (online) {
      if (!m.ocid) {
        onToast('卡片状态同步中，稍后再试');
        return;
      }
      void onlineApi.cardReturn(m.ocid)
        .then(() => onToast('转账已退还'))
        .catch((e) => onToast(String((e as Error)?.message || '退还失败')));
      setLayer(null);
      return;
    }
    patchGroupMsg(m.id, { tr: { ...tr, status: 'returned' } });
    appendFundNotice('tr', `你退回了${m.senderName || '群友'}的`, '转账');
    setLayer(null);
    onToast('转账已退还');
  };

  /** 加号面板动作（图片/相机/位置同前；红包/转账 → 群级流程：发红包页 / 先选收款成员） */
  const handlePlusAction = (a: GroupPlusAction) => {
    if (a === 'image') {
      setPlusOpen(false);
      setStickerOpen(false);
      photoInputRef.current?.click();
      return;
    }
    if (a === 'camera') {
      setPlusOpen(false);
      setStickerOpen(false);
      cameraInputRef.current?.click();
      return;
    }
    if (a === 'location') {
      setPlusOpen(false);
      setStickerOpen(false);
      setCompose('location');
      return;
    }
    if (a === 'redpacket') {
      setPlusOpen(false);
      setStickerOpen(false);
      setLayer({ view: 'rp-compose' });
      return;
    }
    if (a === 'transfer') {
      setPlusOpen(false);
      setStickerOpen(false);
      if (members.length === 0) {
        onToast('群里还没有成员');
        return;
      }
      setLayer({ view: 'tr-pick' });
      return;
    }
    if (a === 'voicecall') {
      setPlusOpen(false);
      setStickerOpen(false);
      if (online) {
        /* v148 联机群：mesh 多人语音（原顶栏图标入口移到这里；通话中点按回房） */
        const g = useGroupCall.getState();
        if (g.call) {
          if (g.inRoom) {
            onToast('你已在群语音通话中');
            return;
          }
          void g.joinGroupCall(g.call.id).catch((e: Error) => onToast(String((e as Error).message || e)));
          return;
        }
        void g.startGroupCall(online.groupId).catch((e: Error) => onToast(String((e as Error).message || e)));
        return;
      }
      onToast('语音通话暂未开放');
      return;
    }
    const label: Record<string, string> = { videocall: '视频通话', favorite: '收藏' };
    onToast(`${label[a] ?? '该功能'}暂未开放`);
  };

  /** 输入框上方快捷功能条（与单聊共用微信槽位设置）：把加号面板里的功能放到输入框上面，
 *  点一下直接触发（与点面板里那一项等效）；未添加 = 不显示；「+」面板本身不受影响 */
  const quickItems: QuickBarItem[] = resolveQuickKeys('wx', chatDecorWx.quickKeys)
    .map((k): QuickBarItem | null => {
      const meta = WXG_QUICK_META[k];
      if (!meta) return null;
      return { key: k, label: meta.label, icon: meta.icon, onClick: () => handlePlusAction(k as GroupPlusAction) };
    })
    .filter((x): x is QuickBarItem => x !== null);

  // ---------------- 长按气泡菜单：复制/删除/编辑/引用/多选/撤回/转发/收藏/重新生成（与单聊完全一致） ----------------

  /** 消息是否可长按弹菜单 / 多选勾选（通知行与已撤回行除外） */
  const isSelectable = (m: WxGroupMsg): boolean => m.kind !== 'notice' && !m.recalled;

  /** 按发送方与消息类型组装长按菜单项（与单聊同构：我的/AI 气泡都可 复制 删除 编辑 引用 多选 撤回 转发 收藏；
   *  AI 气泡多一个重新生成；已收藏的消息显示「已收藏」） */
  const buildMsgMenuItems = (m: WxGroupMsg): BubbleMenuItem[] => {
    const B = BUBBLE_MENU_ICONS;
    const isText = !m.kind || m.kind === 'text';
    const isVoice = m.kind === 'voice';
    const items: BubbleMenuItem[] = [];
    // 语音消息首项「转文字」/「取消转文字」（toggle：已转写→取消收起；未转写→识别；失败可重试）
    if (isVoice) items.push({ key: 'stt', label: m.voice?.stt === 'done' && m.voice.transcript ? '取消转文字' : '转文字', icon: B.stt });
    items.push({ key: 'copy', label: '复制', icon: B.copy });
    items.push({ key: 'del', label: '删除', icon: B.del, danger: true });
    if (isText || isVoice) items.push({ key: 'edit', label: '编辑', icon: B.edit });
    /* v4.0 群聊引用对齐单聊（机主令「群聊里面 AI 发的语音不能引用」）：文字之外，
       语音/图片/表情/文字图片/位置也能引用——引用卡按源消息类型显示快照
       （msgSnapshotOf：语音→[语音]+转写文本、图片→[图片]+描述）。
       v4.9.75 tsc 收口：原末尾的 `|| m.kind === 'song'` 是从单聊抄来的死条件——
       群管道的 kind 联合里从来没有 'song'（歌曲卡是单聊专属消息），TS 报 no overlap，删除 */
    const isQuotable =
      isText || isVoice || m.kind === 'image' || m.kind === 'sticker' || m.kind === 'textcard' || m.kind === 'location';
    if (isQuotable) items.push({ key: 'quote', label: '引用', icon: B.quote });
    items.push({ key: 'multi', label: '多选', icon: B.multi });
    items.push({ key: 'recall', label: '撤回', icon: B.recall });
    items.push({ key: 'forward', label: '转发', icon: B.forward });
    items.push({ key: 'fav', label: isMsgFavorited('wx', m.id) ? '已收藏' : '收藏', icon: B.fav, filled: isMsgFavorited('wx', m.id) });
    if (m.role === 'peer') items.push({ key: 'regen', label: '重新生成', icon: B.regen });
    return items;
  };

  const menuMsg = menu ? msgs.find((m) => m.id === menu.mid) ?? null : null;

  /** 气泡长按手势（fire 里用 data-mid 反查消息并现场组装菜单项；多选模式下不弹菜单改为点选勾选）。
   *  onClickCapture 单独解出：多选模式下行级勾选拦截优先，普通模式沿用长按的点击拦截 */
  // react-hooks/immutability：setMenuRect 在声明前被闭包引用——useState 声明上移（hook 顺序稳定，无行为影响）
  const [menuRect, setMenuRect] = useState<ReturnType<typeof computeBubbleMenuPos> | null>(null);
  const { onClickCapture: pressClickCapture, ...pressHandlers } = useBubbleLongPress((el) => {
    const mid = el.closest('[data-mid]')?.getAttribute('data-mid') ?? null;
    const msg = mid ? msgs.find((x) => x.id === mid) ?? null : null;
    if (!msg || !isSelectable(msg)) return;
    const items = buildMsgMenuItems(msg);
    if (items.length === 0) return;
    setMenuRect(computeBubbleMenuPos(el.getBoundingClientRect(), listRef.current?.getBoundingClientRect() ?? null, items.length));
    setMenu({ mid: msg.id });
  }, !selectMode);
  const bubblePress = pressHandlers;

  /** 退出多选模式（同时退出转发流程） */
  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setSelectedIds([]);
    setFwdFlow(null);
  }, []);

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  /** 收藏项快照（单条收藏/批量收藏共用；msgId 用于「每条消息只能收藏一次」去重）：
   *  来源会话 = 群本身（contactId = 群 id / 名字 = 群名），内容带发言人前缀保留「谁说的」 */
  const favOf = (m: WxGroupMsg): Omit<MsgFavorite, 'id' | 'app' | 'savedAt'> => ({
    contactId: gid,
    contactName: group.name,
    contactAvatar: group.avatar,
    msgRole: m.role,
    kind: m.kind ?? 'text',
    content: `${m.role === 'me' ? me.name : m.senderName || '群友'}：${msgSnapshotOf(m)}`,
    msgId: m.id,
    imgSrc: m.kind === 'image' ? m.img?.src : undefined,
    stkUrl: m.kind === 'sticker' ? m.stk?.url : undefined,
    time: m.time,
  });

  /** 重新生成（仅 AI 气泡）：只删除该条成员回复（不影响其他成员的消息），以剩余历史重新请求该角色生成。
   *  B-4 旁路守卫：以群当前成员表/禁言表为准——被踢出群的成员不再靠 contactsRef 兜底放回来，
   *  被禁言成员也不能借「重新生成」开口（与 runGroupTurn 的过滤同一口径：memberIds + isGroupMuted）。
   *  #28 竞态修复：删除动作移入 80ms setTimeout 回调内、预检（群存在+成员在群+未禁言）通过之后执行——
   *  预检失败不删原消息并提示；极端竞态下 runCharTurn 仍 skip（如流被抢占）时按原文回滚落盘，不丢消息。
   *  audit4-L14：流失败但流中已有分段投递上屏时不回滚（恢复的原消息会与已上屏分段同义重复），仅提示。 */
  const regenerate = (m: WxGroupMsg) => {
    if (runningRef.current || isChatStreaming(sKey)) {
      onToast('成员们还在回复，稍等一下');
      return;
    }
    const g = getGroup(gid);
    if (!g || !g.memberIds.includes(m.senderId)) {
      onToast('该成员已不在群里');
      return;
    }
    if (isGroupMuted(g, m.senderId)) {
      onToast('TA 被禁言了');
      return;
    }
    const char = memberById.get(m.senderId) ?? contactsRef.current.find((c) => c.id === m.senderId) ?? null;
    if (!char) {
      onToast('该成员已不在群里');
      return;
    }
    window.setTimeout(() => {
      // #28 预检（回调内重查，原消息在预检通过前不动）：80ms 窗口内群可能解散/成员被移出/被禁言
      const gNow = getGroup(gid);
      if (!gNow || !gNow.memberIds.includes(char.id) || isGroupMuted(gNow, char.id)) {
        onToast('群聊状态已变化，无法重新生成');
        return; // 预检失败：不删原消息
      }
      const all = loadGroupMsgs(gid);
      if (!all.some((x) => x.id === m.id)) return; // 原消息已不在（用户已手动删除）：无事可做
      saveGroupMsgs(gid, all.filter((x) => x.id !== m.id));
      if (mountedRef.current) setMsgs(loadGroupMsgs(gid));
      groupSpeaker.set(sKey, char.id);
      if (mountedRef.current) setSpeakerId(char.id);
      // audit4-L14：本轮已投递分段计数——流中 onSegment 每排队投递一批 +n；
      // error 收口时已投递数 > 0 则跳过回滚（见下方 then 说明）
      let regenDelivered = 0;
      void runCharTurn(char, false, [], (n) => {
        regenDelivered += n;
      })
        .then((r) => {
          // #28 极端竞态兜底：预检通过但 runCharTurn 仍 skip（如流被其他回合抢占）→ 原消息按原文回滚。
          // #6 流失败（'error'）同构回滚：原消息已删、流失败不落任何成员消息也不走占位兜底，
          // 不回滚会让原消息凭空消失——与 skip 同款按原文回滚落盘，仅提示文案按网络口径区分。
          // audit4-L14：error 但流中已有分段投递上屏（chat-stream-store：流中已凑齐的分段已投递，
          // 出错不影响）时跳过回滚——恢复的原消息会与已上屏分段同义内容重复，仅提示部分送达；
          // 无任何分段投递（regenDelivered === 0）时保持原回滚行为，skip 分支不受影响
          if (r === 'skip' || r === 'error') {
            if (r === 'error' && regenDelivered > 0) {
              onToast('网络开小差了，部分回复已送达');
              return;
            }
            const cur = loadGroupMsgs(gid);
            if (!cur.some((x) => x.id === m.id)) {
              saveGroupMsgs(gid, sortMsgsByTime([...cur, m]));
              if (mountedRef.current) setMsgs(loadGroupMsgs(gid));
              onToast(r === 'skip' ? '成员们还在回复，稍等一下' : '网络开小差了，已恢复原消息');
            }
          }
        })
        .finally(() => {
          groupSpeaker.delete(sKey);
          if (mountedRef.current) setSpeakerId(null);
          // #35 重新生成也是 runCharTurn 直调旁路回合：进行中用户发过消息（排队标记+toast 承诺）
          // → 与 runGroupTurn finally 同款兜底补跑，不让排队消息石沉大海
          if (groupQueuedRef.current) {
            groupQueuedRef.current = false;
            kickMakeup();
          }
        });
    }, 80);
  };

  // ---------------- 转发（与单聊同流程：多选勾选 → 逐条/合并 → 选目标会话） ----------------

  /** 转发目标：微信好友 + 自己（单聊目标）+ 其他微信群（同宿主 App；与单聊/其他群的数据隔离不变） */
  const forwardTargets = useMemo<Array<FwdSheetTarget & { kind: 'contact' | 'group' }>>(() => {
    const self = contacts.find((c) => c.id === me.id);
    const contactList: Array<FwdSheetTarget & { kind: 'contact' | 'group' }> = contacts
      .filter((c) => c.kind !== 'user' && c.id !== me.id && isFriendIn(c, 'wx'))
      .map((c) => ({ id: c.id, name: c.name, avatar: c.avatar, kind: 'contact' }));
    if (self) contactList.unshift({ id: self.id, name: self.name, avatar: self.avatar, self: true, kind: 'contact' });
    const groupList = listGroups('wx')
      .filter((g) => g.id !== gid)
      .map((g) => ({ id: g.id, name: g.name, avatar: g.avatar, kind: 'group' as const }));
    return [...contactList, ...groupList];
  }, [contacts, me.id, gid]);

  /** 群内克隆（转发到另一个群）：文本 → 转发卡片；表情/图片/位置 → 同类型消息；合并卡片原样保留；
   *  红包/转账 → 占位文本卡片（不克隆活卡，不动资金）；语音 → 占位文本卡片（转写文本或 [语音]）；
   *  文字图片 → 占位文本卡片（「[文字图片] …」摘要；转发整卡无生成入口，群聊卡片不做，接入成本高于收益） */
  const groupForwardClone = (m: WxGroupMsg): WxGroupMsg => {
    const base = { id: uid(), role: 'me' as const, senderId: 'me', senderName: me.name, time: Date.now() };
    if (m.fwd?.merged) return { ...base, content: m.content, kind: 'forward', fwd: { from: m.fwd.from, merged: true, title: m.fwd.title, records: m.fwd.records } };
    if (m.kind === 'sticker' && m.stk) return { ...base, content: '', kind: 'sticker', stk: { url: m.stk.url, meaning: m.stk.meaning } };
    if (m.kind === 'image' && m.img) return { ...base, content: '', kind: 'image', img: { ...m.img } };
    if (m.kind === 'location' && m.loc) return { ...base, content: '', kind: 'location', loc: { ...m.loc } };
    const isCard = m.kind === 'redpacket' || m.kind === 'transfer' || m.kind === 'voice' || m.kind === 'textcard';
    return { ...base, content: isCard ? msgSnapshotOf(m) : m.content, kind: 'forward', fwd: { from: group.name }, quote: m.quote };
  };

  /** 单聊克隆（转发到微信好友/自己）：产出 wechat.tsx WxMsg 兼容对象（新 id、role=me、保留引用）；
   *  语音/文字图片 → 占位文本卡片（转写文本或 [语音]；WxSingleMsgShape 不含 voice/card 字段，不跨会话克隆） */
  const singleForwardClone = (m: WxGroupMsg): WxSingleMsgShape => {
    const base = { id: uid(), role: 'me' as const, time: Date.now() };
    if (m.fwd?.merged) return { ...base, content: m.content, kind: 'forward', fwd: { from: m.fwd.from, merged: true, title: m.fwd.title, records: m.fwd.records } };
    if (m.kind === 'sticker' && m.stk) return { ...base, content: '', kind: 'sticker', stk: { url: m.stk.url, meaning: m.stk.meaning } };
    if (m.kind === 'image' && m.img) return { ...base, content: '', kind: 'image', img: { ...m.img } };
    if (m.kind === 'location' && m.loc) return { ...base, content: '', kind: 'location', loc: { ...m.loc } };
    const isCard = m.kind === 'redpacket' || m.kind === 'transfer' || m.kind === 'voice' || m.kind === 'textcard';
    return { ...base, content: isCard ? msgSnapshotOf(m) : m.content, kind: 'forward', fwd: { from: group.name }, quote: m.quote };
  };

  /** 合并转发的对话快照（群内/单聊目标共用；记录定格原说话人头像与富媒体） */
  const mergedRecordsOf = (list: WxGroupMsg[]): GroupFwdRecord[] =>
    list.map((m) => ({
      name: m.role === 'me' ? me.name : m.senderName || '群友',
      role: m.role,
      text: msgSnapshotOf(m),
      quote: m.quote ? `${m.quote.name}：${m.quote.content}` : undefined,
      time: m.time,
      avatar: m.role === 'me' ? me.avatar : memberById.get(m.senderId)?.avatar ?? null,
      kind: m.kind === 'sticker' ? ('sticker' as const) : m.kind === 'image' ? ('image' as const) : ('text' as const),
      imgSrc: m.kind === 'sticker' ? m.stk?.url : m.kind === 'image' ? m.img?.src : undefined,
      stkMeaning: m.kind === 'sticker' ? m.stk?.meaning : undefined,
    }));

  /** 执行转发（逐条/合并；目标 = 微信好友/自己 或 其他微信群）：
   *  单聊目标写 wx-chat-msgs 存储（与单聊同键）+ 未读角标 + AI 感知事件；群目标写目标群消息库 + 未读角标 */
  const doForward = (mode: FwdMode, ids: string[], target: FwdSheetTarget & { kind: 'contact' | 'group' }) => {
    const list = msgs.filter((m) => ids.includes(m.id));
    if (list.length === 0) return;
    if (target.kind === 'group') {
      if (target.id === gid) return;
      const title = fwdRecordTitle(me.name, group.name);
      const clones =
        mode === 'each'
          ? list.map(groupForwardClone)
          : [
              {
                id: uid(),
                role: 'me' as const,
                senderId: 'me',
                senderName: me.name,
                content: title,
                time: Date.now(),
                kind: 'forward' as const,
                fwd: { from: group.name, merged: true, title, records: mergedRecordsOf(list) },
              },
            ];
      saveGroupMsgs(target.id, [...loadGroupMsgs(target.id), ...clones]);
      wxUnreads.bump(groupRowId(target.id), clones.length);
    } else {
      if (mode === 'each') {
        saveWxSingleMsgs(target.id, [...loadWxSingleMsgs(target.id), ...list.map(singleForwardClone)]);
      } else {
        const title = fwdRecordTitle(me.name, group.name);
        const card: WxSingleMsgShape = {
          id: uid(),
          role: 'me',
          content: title,
          time: Date.now(),
          kind: 'forward',
          fwd: { from: group.name, merged: true, title, records: mergedRecordsOf(list) },
        };
        saveWxSingleMsgs(target.id, [...loadWxSingleMsgs(target.id), card]);
      }
      wxUnreads.bump(target.id, mode === 'each' ? list.length : 1);
      if (target.id !== me.id) {
        const lines = list
          .slice(-8)
          .map((m) => `${m.role === 'me' ? me.name : m.senderName || '群友'}：${msgSnapshotOf(m)}`)
          .join(' ／ ')
          .slice(0, 240);
        pushWxAiEvent(
          target.id,
          `（系统事件：用户把来自「${group.name}」群聊的 ${list.length} 条消息${mode === 'merge' ? '合并转发' : '逐条转发'}给你了：${lines}。请用符合人设的一两句话自然回应这条转发。）`
        );
      }
    }
    setFwdFlow(null);
    exitSelect();
    onToast(target.self ? '已转发给自己' : `已转发给 ${target.name}`);
  };

  /** 从群记录里移除消息（单条删除/批量删除共用；只动选中的消息，不碰其他成员的消息）。
   *  一.5 引用联动：被删消息若被其他消息引用，引用内容改写为「原消息已删除」（引用关系用 quote.id 关联） */
  const removeMsgs = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const set = new Set(ids);
      /* v148 联机群：删除登记本机 tombstone（服务端镜像回来时不再复活） */
      if (online) {
        for (const m of loadGroupMsgs(gid)) if (set.has(m.id) && m.oid) noteMsgDeleted(online.convKey, m.oid);
      }
      const next = loadGroupMsgs(gid)
        .filter((m) => !set.has(m.id))
        .map((m) =>
          m.quote?.id && set.has(m.quote.id) ? { ...m, quote: { ...m.quote, content: '原消息已删除' } } : m
        );
      saveGroupMsgs(gid, next);
      if (mountedRef.current) setMsgs(next);
    },
    [gid, online]
  );

  /** 撤回消息的引用联动（一.5 同规则：撤回后原内容不再可见，引用显示「原消息已删除」） */
  const recallMsg = useCallback(
    (mid: string) => {
      const next = loadGroupMsgs(gid).map((m) => {
        if (m.id === mid) return { ...m, recalled: true };
        if (m.quote?.id && m.quote.id === mid && !m.recalled) return { ...m, quote: { ...m.quote, content: '原消息已删除' } };
        return m;
      });
      saveGroupMsgs(gid, next);
      if (mountedRef.current) setMsgs(next);
    },
    [gid]
  );

  /** 长按菜单动作分发（执行后关闭菜单；与单聊 handleMenuAction 同构） */
  const onMenuSelect = (key: string) => {
    const m = menuMsg;
    setMenu(null);
    setMenuRect(null);
    if (!m) return;
    switch (key) {
      case 'stt': {
        // 语音消息「转文字」：已有结果 → 再点一次=取消转文字（收起结果）；否则现场识别，失败可重试（与单聊同文案）
        const v = m.voice;
        if (!v) break;
        if (v.stt === 'done' && v.transcript) {
          setMsgs((prev) =>
            prev.map((x) => (x.id === m.id && x.voice ? { ...x, voice: { ...x.voice, transcript: undefined, stt: undefined } } : x)),
          );
          onToast('已取消转文字');
          break;
        }
        // 本地已存原文的语音（AI 语音消息/文字转语音）：直接显示原文，无需识别
        const localText = (v as VoiceMsgData).localText || v.transcript;
        if (localText) {
          patchGroupMsg(m.id, { voice: { ...v, transcript: localText, stt: 'done' as const } });
          onToast('已转文字');
          break;
        }
        onToast('正在转文字…');
        void (async () => {
          try {
            const blob = await (await fetch(v.url)).blob();
            const text = await transcribeAudioBlob(blob);
            if (!text) {
              onToast('转文字失败，请重试');
              return;
            }
            patchGroupMsg(m.id, { voice: { ...v, transcript: text, stt: 'done' as const } });
            onToast('已转文字');
          } catch {
            onToast('转文字失败，请重试');
          }
        })();
        break;
      }
      case 'copy':
        copyText(msgSnapshotOf(m), onToast);
        break;
      case 'del': {
        // #24 补 isAiDelivering 守卫：成员回复还在按打字节奏逐条投递（未落盘完）时也不可删除，
        // 防投递中的消息被删后队列后续条目继续落库造成半截对话
        if (runningRef.current || isChatStreaming(sKey) || isAiDelivering(sKey)) {
          onToast('成员们还在回复，稍等一下');
          return;
        }
        removeMsgs([m.id]);
        onToast('已删除');
        break;
      }
      case 'edit':
        // 语音消息编辑转写/朗读文本；文字消息编辑正文
        setEditMsg(m);
        setEditDraft(m.kind === 'voice' ? m.voice?.transcript ?? m.voice?.localText ?? '' : m.content);
        break;
      case 'quote':
        // 群聊引用带发言人：显示引用的是谁的消息（id 带上源消息，删除/撤回后显示「原消息已删除」）；
        // fix3-e⑦：机主引用自己消息时引用名用机主称呼名（与 AI 侧参与成员名单同源），不再是「我」
        setQuote({
          name: m.role === 'me' ? addressNameOf(me, useSettings.getState().addressMode) : m.senderName || '群友',
          content: msgSnapshotOf(m),
          id: m.id,
          time: m.time,
        });
        requestAnimationFrame(() => inputRef.current?.focus());
        break;
      case 'multi':
        setAtOpen(false);
        setStickerOpen(false);
        setPlusOpen(false);
        setSelectMode(true);
        setSelectedIds([m.id]);
        break;
      case 'recall': {
        // v147 联机群：撤回路由服务端（oid = 服务端消息 id）；服务端标记后 SSE 回推，镜像同步 recalled 状态
        if (online) {
          if (!m.oid) {
            onToast('这条消息暂时不能撤回');
            return;
          }
          void onlineApi.recall(m.oid)
            .then(() => onToast('已撤回'))
            .catch((e) => onToast(String((e as Error)?.message || '撤回失败')));
          return;
        }
        // #24 补 isAiDelivering 守卫：投递进行中不可撤回（同 del，防半截对话）
        if (runningRef.current || isChatStreaming(sKey) || isAiDelivering(sKey)) {
          onToast('成员们还在回复，稍等一下');
          return;
        }
        // 二.3/二.5：撤回不删原始记录（标记 recalled 渲染为居中灰字「谁撤回了一条消息」）；引用联动改写
        recallMsg(m.id);
        onToast('已撤回');
        // #13 撤回同步清除记忆素材（对照单聊 #17/wechat 同款 memPurgeMessageSources）：
        // 群消息会进每个 AI 成员各自的记忆库（mem-frag:<成员 id>），已提取成记忆的撤回内容
        // 不再留在召回结果里；memberIds 不含机主，逐成员按来源消息 id 清理（异步静默失败不提示）。
        // audit4-M8：第三参直传消息原文（msgTextOf 同口径，与记忆提取素材同源）——memFindMsgText
        // 只搜三个私聊存档键，群消息 id 找不回文本，不传则 #26② 的 ≥8 字包含兜底对群撤回恒失效
        const gRc = getGroup(gid);
        if (gRc) {
          for (const cid of gRc.memberIds) {
            if (!cid || cid === 'me') continue;
            void memPurgeMessageSources(cid, m.id, msgTextOf(m));
          }
        }
        break;
      }
      case 'forward':
        // 转发 → 进入聊天内多选勾选（该条预选）；点底栏「分享」图标后才弹出 逐条/合并 转发方式（与单聊一致）
        setAtOpen(false);
        setStickerOpen(false);
        setPlusOpen(false);
        setSelectMode(true);
        setSelectedIds([m.id]);
        break;
      case 'fav':
        // 收藏 toggle：首点收藏（toast 收藏成功）；已收藏再点 → 取消收藏（收藏页同步移除）
        if (isMsgFavorited('wx', m.id)) {
          unfavoriteMsg('wx', m.id);
          onToast('取消收藏');
          break;
        }
        addFavorite('wx', favOf(m));
        onToast('收藏成功');
        break;
      case 'regen':
        regenerate(m);
        break;
    }
  };

  /** 编辑保存：文字消息更新正文；语音消息更新转写文本（无音频 URL 的同步朗读原文），置为已转写；自动落盘 */
  const saveEdit = () => {
    const t = editDraft.trim();
    if (!editMsg) return;
    if (!t) {
      onToast('内容不能为空');
      return;
    }
    if (runningRef.current || isChatStreaming(sKey)) {
      onToast('成员们还在回复，稍等一下');
      return;
    }
    /* v148 联机群：编辑登记本机覆盖（content / 语音转写文本），镜像 merge 时套用 */
    if (online && editMsg.oid) noteMsgEdited(online.convKey, editMsg.oid, t);
    if (editMsg.kind === 'voice' && editMsg.voice) {
      patchGroupMsg(editMsg.id, {
        voice: { ...editMsg.voice, localText: editMsg.voice.url ? editMsg.voice.localText : t, transcript: t, stt: 'done' as const },
      });
      setEditMsg(null);
      onToast('已修改');
      return;
    }
    patchGroupMsg(editMsg.id, { content: t });
    setEditMsg(null);
    onToast('已修改');
  };

  /** 多选批量删除 */
  const batchDelete = () => {
    if (selectedIds.length === 0) return;
    // #24 补 isAiDelivering 守卫：投递进行中不可批量删除（同单条 del）
    if (runningRef.current || isChatStreaming(sKey) || isAiDelivering(sKey)) {
      onToast('成员们还在回复，稍等一下');
      return;
    }
    removeMsgs(selectedIds);
    onToast(`已删除 ${selectedIds.length} 条消息`);
    exitSelect();
  };

  /** 多选批量收藏（已收藏过的消息自动跳过） */
  const batchFav = () => {
    const list = msgs.filter((x) => selectedIds.includes(x.id));
    if (list.length === 0) return;
    const fresh = list.filter((m) => !isMsgFavorited('wx', m.id));
    if (fresh.length === 0) {
      onToast('所选消息均已收藏');
      exitSelect();
      return;
    }
    for (const m of fresh) addFavorite('wx', favOf(m));
    onToast(fresh.length === list.length ? `已收藏 ${fresh.length} 条消息` : `已收藏 ${fresh.length} 条（${list.length - fresh.length} 条已收藏过）`);
    exitSelect();
  };

  /** 多选批量转发（进入聊天内勾选模式，可继续增删、选逐条/合并） */
  const batchForward = () => {
    if (selectedIds.length === 0) return;
    setFwdFlow('choose');
  };

  const speaker = speakerId ? memberById.get(speakerId) ?? null : null;
  const streaming = stream?.status === 'streaming';

  /** 空输入时可点「发送」触发批次回复（分句发送开启且有未回复的批次）。
   *  react-hooks/refs：原读 runningRef.current（render 期读 ref）——改读同步置位的 running state（值一致） */
  const canDispatch = sentenceSend && pendingDispatch && !streaming && !running;
  const rpComposeLayer = layer?.view === 'rp-compose' ? layer : null;
  const layerMsg = layer && 'msgId' in layer ? msgs.find((m) => m.id === layer.msgId) ?? null : null;

  /** 消息行外层（头像 + 发言者名；文字与富媒体共用同一套行几何；多选模式下行首插入勾选圈） */
  /** 发言者身份徽标文案（群主/管理员；普通成员 null） */
  const roleLabelOfId = (id: string): string | null => {
    const role = groupRoleOf(group, id);
    return role === 'member' ? null : role === 'owner' ? '群主' : '管理员';
  };
  const renderMsgRow = (m: WxGroupMsg, media?: React.ReactNode) => {
    const mine = m.role === 'me';
    const sender = mine ? null : m.senderId === 'unknown' ? null : memberById.get(m.senderId) ?? null;
    const senderAvatar = mine ? me.avatar : sender?.avatar ?? null;
    const roleLabel = roleLabelOfId(mine ? me.id : m.senderId);
    /* v3.6 群聊行对齐三档（与私聊同规则）：① items-end 往上延伸——仅 iOS 气泡样式（装扮 kind=ios）
       的文字气泡：气泡底=头像底钉死、文字向上生长，小尾巴（挂气泡底角）恒在头像底部；引用/失败
       徽标移到行容器下方渲染，绝不把气泡顶上去；② items-center 居中——卡片/图片/表情与头像垂直
       居中（带尾巴的卡片尾巴挂卡片垂直中点=头像中间）；③ items-start（默认/其他装扮）：主内容
       顶=头像顶，引用向下延伸。三档互不干扰：往上延伸不影响其他的，其他的东西也不影响气泡。
       （bubbleVisual 为纯函数，此处按 index 0 重算只为取 override/tail 策略，不参与七彩取色） */
    const plainTextKind = !m.kind || m.kind === 'text';
    const gv = bubbleVisual(mine ? 'mine' : 'theirs', bubbleStyle, 0, 'wx');
    // v3.7 iOS 主题（非装扮）同样往上延伸（机主令「群聊气泡和私聊一样」——与私聊同口径）
    const grpExtendUp = plainTextKind && (iosAny || (gv.override && gv.tail === 'ios'));
    const centeredKind = m.kind !== undefined && m.kind !== 'text' && m.kind !== 'voice';
    /* v3.8（机主令「图片表情包卡片不要在头像中间，偏下一点，跟真机微信一样」）：卡片/图片/
       表情行改【items-start 顶对齐】——内容顶=头像顶、向下生长（真机微信同款），
       不再与头像垂直居中；文字气泡维持三档不变。 */
    const rowAlign = grpExtendUp ? 'items-end' : 'items-start';
    const quoteBlock = m.quote && m.kind !== 'forward' ? (
      <div
        data-testid="wx-grp-quote-block"
        className="mt-[3px] max-w-full overflow-hidden rounded-[4px] border border-black/15 bg-white/75 px-2 py-[3px] text-[12px] leading-[1.4] text-black/50 dark:border-white/15 dark:bg-white/[0.13] dark:text-white/60"
      >
        <p className="line-clamp-2 whitespace-pre-wrap break-all">
          {m.quote.name}：{m.quote.content}
        </p>
      </div>
    ) : null;
    const replyFailBadge = mine && m.replyFail ? (
      <button
        type="button"
        data-testid={`wxgrp-replyfail-${m.id}`}
        aria-label="AI 回复失败，点击重试"
        title="AI 回复失败，点击重试"
        onClick={() => retryGroupTurn(m)}
        className="flex h-[20px] w-[20px] shrink-0 cursor-pointer self-center items-center justify-center rounded-full bg-[#FA5151] text-[13px] font-bold leading-none text-white transition-opacity active:opacity-70"
      >
        !
      </button>
    ) : null;
    /* v3.7 卡片行布局（机主令「名字会在卡片的上面」根修）：卡片/图片/表情（centeredKind）改为
       「名字在头像顶部一行（pl-46 = 头像 38+gap 8，与文字消息名字同几何）+ 头像与卡片垂直居中」
       两行结构——名字不再随 items-center 漂到卡片上方的半空（与头像顶脱节），尾巴（卡片垂直
       中点）恒对头像中心（与私聊完全同几何）；语音/文字等其余行保持原结构 */
    /** 名字行（含群主/管理员徽标）——卡片结构与常规结构共用 */
    const nameRow = (padCls: string) => (
      <span className={`mb-0.5 flex max-w-full items-center gap-1 ${padCls} text-[12px] leading-none text-black/40 dark:text-white/40`}>
        <span className="truncate">{mine ? me.name : m.senderName}</span>
        {roleLabel && (
          <span
            className={`shrink-0 rounded-[3px] px-1 text-[9px] leading-[14px] ${
              roleLabel === '群主' ? 'bg-[#FA9D3B]/15 text-[#D07818]' : 'bg-[#07C160]/15 text-[#0C8B4D]'
            }`}
          >
            {roleLabel}
          </span>
        )}
      </span>
    );
    if (centeredKind) {
      /* v3.8 卡片行：名字置顶（贴头像顶）+ 头像与卡片 items-start 顶对齐（机主令「卡片/图片/
         表情不要在头像中间，偏下、跟真机微信一样」）——卡片顶=头像顶、向下生长，
         尾巴（卡片行顶+24px）钉在头像上半区指向头像。
         v4.1 名字侧向根修（机主令「我发卡片后我的名字在靠左面」）：名字行跟随发送者侧——
         TA 的名字贴左头像（pl-46），我的名字贴右头像（justify-end + pr-46，
         与文字消息「我的名字在右」同几何） */
      return (
        <>
        <div className="mb-3 flex flex-col">
          {nameRow(mine ? 'justify-end pr-[46px]' : 'pl-[46px]')}
          <div className={`flex items-start gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
            {selectMode && isSelectable(m) && (
              <span
                aria-hidden="true"
                data-testid={`wx-grp-select-${m.id}`}
                className={`flex h-[20px] w-[20px] shrink-0 self-center items-center justify-center rounded-full border ${
                  fwdFlow === 'choose' && mine ? 'order-last' : ''
                } ${selectedIds.includes(m.id) ? 'border-[#07C160] bg-[#07C160] text-white' : 'border-black/25 dark:border-white/35'}`}
              >
                {selectedIds.includes(m.id) && <Check className="h-[13px] w-[13px]" strokeWidth={3} />}
              </span>
            )}
            <WxAvatar src={senderAvatar} alt={mine ? me.name : m.senderName} size={38} />
            <div className={`flex min-w-0 max-w-[calc(100%-92px)] flex-col ${mine ? 'items-end' : 'items-start'}`}>
              {!mine && grpThinkOn && grpShowThink && m.thinking && !m.recalled ? (
                <div className="pl-0 pr-1 pb-[2px]">
                  <ThinkCard text={m.thinking} testId={`wxgrp-think-${m.id}`} />
                </div>
              ) : null}
              {media}
              {quoteBlock}
              {replyFailBadge}
            </div>
          </div>
        </div>
        </>
      );
    }
    return (
      <>
      <div className={`mb-3 flex ${rowAlign} gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
        {selectMode && isSelectable(m) && (
          <span
            aria-hidden="true"
            data-testid={`wx-grp-select-${m.id}`}
            className={`mt-2 flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border ${
              fwdFlow === 'choose' && mine ? 'order-last' : ''
            } ${selectedIds.includes(m.id) ? 'border-[#07C160] bg-[#07C160] text-white' : 'border-black/25 dark:border-white/35'}`}
          >
            {selectedIds.includes(m.id) && <Check className="h-[13px] w-[13px]" strokeWidth={3} />}
          </span>
        )}
        <WxAvatar src={senderAvatar} alt={mine ? me.name : m.senderName} size={38} />
        <div className={`flex min-w-0 max-w-[calc(100%-92px)] flex-col ${mine ? 'items-end' : 'items-start'}`}>
          {nameRow('px-1')}
          {/* B1 群聊思维链卡片：成员消息携带思考过程时渲染（发言者名与气泡之间，与头像左缘对齐）；
              开关按群隔离——关闭时不渲染但字段保留，重开开关可回看历史思考 */}
          {!mine && grpThinkOn && grpShowThink && m.thinking && !m.recalled ? (
            <div className="pl-0 pr-1 pb-[2px]">
              <ThinkCard text={m.thinking} testId={`wxgrp-think-${m.id}`} />
            </div>
          ) : null}
          {/* 引用块（截图样式）：独立半透明胶囊统一挂在气泡/卡片下方（「名字：内容」，小圆角 + 细黑边框）；
              文字/图片/红包等全部走这里（转发卡片自带引用展示，排除避免双渲染）；
              v3.6 往上延伸档（items-end）时移到行容器下方渲染（见行 close 后附属块） */}
          {media}
          {!grpExtendUp && quoteBlock}
          {!grpExtendUp && replyFailBadge}
        </div>
      </div>
      {/* v3.6 往上延伸档附属内容：引用/失败徽标渲染在行容器下方（对侧留头像宽+间距 46px）——
          行内只有头像+名字+气泡，气泡底=头像底恒成立（挂底角的小尾巴恒在头像底部同一位置） */}
      {grpExtendUp && (
        <div className={`mb-3 flex flex-col ${mine ? 'items-end pr-[46px]' : 'items-start pl-[46px]'}`}>
          {quoteBlock}
          {replyFailBadge}
        </div>
      )}
      </>
    );
  };

  return (
    <div
      data-liquid-theme={liquid ? 'true' : 'false'}
      data-rt-theme={retro ? 'true' : 'false'}
      className={
        liquid
          ? /* 液态/iOS 新版（与私聊同款）：lg-root 玻璃页面底接管 */
            `lg-root relative flex h-full flex-col text-black dark:text-white${iosAny ? ' ios-tail-scope' : ''}`
          : retro
          ? /* 古早（与私聊同款）：rt-chat-bg 灰底 + 深灰顶栏 */
            'rt-chat-bg relative flex h-full flex-col text-black dark:text-white'
          : iosOld
          ? /* v2.4.40 iOS 旧版（与私聊同款）：iOS 分组背景浅灰页面底 */
            'relative flex h-full flex-col bg-[#F2F2F7] text-black dark:bg-[#0E0E10] dark:text-white'
          : 'relative flex h-full flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white'
      }
    >
      {/* v1.3 Shizuku：AI 使用技能 → 聊天界面正中的椭圆形胶囊浮层（pointer-events-none 不挡交互） */}
      {/* 聊天背景层（聊天信息页设置：纯色/图片；顶栏与输入栏自身有底色，不受影响；按群独立） */}
      {bg.mode !== 'default' && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0" style={chatBgLayerStyle(bg, bgImageUrl)} />
      )}
      {/* 液态/iOS 主题（与私聊同款）：顶部渐变磨砂带——消息滚入顶栏下方被渐进模糊
          （顶缘全模糊 → 96px 处透明；不拦截交互，顶栏铭件浮于其上） */}
      {(liquid || iosOld) && (
        <div aria-hidden="true" data-testid="wx-groupchat-top-blur" className="lg-top-blur pointer-events-none absolute inset-x-0 top-0 z-[15] h-[96px]" />
      )}
      {/* 顶栏：与消息区/输入栏同色无边框（同私聊，pt 与私聊会话页保持一致）；多选模式下变为「取消 + 已选计数」操作栏（与单聊一致）。
          主题（机主令「群聊切主题后与私聊完全一致」）：液态/iOS 旧版 → 透明悬浮 + 玻璃胶囊钮；
          古早 → rt-dark 深灰安卓顶栏；默认 → 原微信灰（像素级不变）。名字区保持群聊结构（群名+人数，居中可点） */}
      <div
        className={
          'wx-group-topbar ' +
          (liquid || iosOld
            ? 'pointer-events-none absolute inset-x-0 top-0 z-20 shrink-0 bg-transparent pt-[42px]'
            : retro
            ? 'rt-dark relative z-10 shrink-0 pt-[42px] text-white [&_button]:text-white'
            : 'relative z-10 shrink-0 bg-[#EDEDED] pt-[42px] dark:bg-[#111111]')
        }
      >
        {selectMode ? (
          <div className="flex h-11 items-center px-2 [&_button]:pointer-events-auto">
            <button type="button" data-testid="wx-grp-select-cancel" onClick={exitSelect} className="flex items-center px-1 text-[16px] active:opacity-50">
              取消
            </button>
            <div className="flex flex-1 items-center justify-center">
              <span data-testid="wx-grp-select-count" className="text-[17px] font-medium">
                {fwdFlow === 'choose' ? '已选择' : '已选'} {selectedIds.length} 条消息
              </span>
            </div>
            {fwdFlow === 'choose' ? (
              <button
                type="button"
                aria-label="搜索"
                data-testid="wx-grp-fwd-search"
                onClick={() => onToast('搜索转发消息暂未开放')}
                className="flex w-[68px] justify-end px-2 active:opacity-50"
              >
                <Search className="h-[19px] w-[19px]" strokeWidth={2} />
              </button>
            ) : (
              <div className="w-[68px]" />
            )}
          </div>
        ) : (
        <div className="flex h-11 items-center px-2 [&_button]:pointer-events-auto">
          <button
            type="button"
            aria-label="返回"
            onClick={onBack}
            className={
              liquid
                ? 'lg-chip flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full active:opacity-60'
                : iosOld
                ? 'ios-glass-chip flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full active:opacity-60'
                : 'flex items-center px-1 active:opacity-50'
            }
          >
            <ChevronLeft className={liquid || iosOld ? 'h-[22px] w-[22px]' : 'h-7 w-7'} strokeWidth={2} />
          </button>
          <button type="button" onClick={onOpenInfo} data-testid="wx-groupchat-openinfo" className="flex min-w-0 flex-1 items-center justify-center gap-1.5 active:opacity-60">
            <span
              className={
                liquid
                  ? /* 液态（与私聊同款）：名字椭圆形玻璃胶囊包裹（黑色粗体字） */
                    'lg-title flex min-w-0 items-center gap-1.5 truncate rounded-full px-[16px] py-[6px] text-[16px] font-semibold'
                  : iosOld
                  ? /* v2.5.9 iOS 主题（与私聊同款）：名字独立毛玻璃胶囊（悬浮顶栏语言） */
                    'ios-glass-chip flex min-w-0 items-center gap-1.5 truncate rounded-full px-[16px] py-[6px] text-[16px] font-semibold'
                  : 'max-w-[220px] truncate text-[17px] font-medium'
              }
            >
              {groupDisplayName(group)}({members.length + 1})
            </span>
            {flags[groupRowId(gid)]?.muted === true && (
              <BellOff
                className={`h-4 w-4 shrink-0 ${retro ? 'text-white/60' : 'text-black/30 dark:text-white/30'}`}
                strokeWidth={2}
                aria-label="消息免打扰"
              />
            )}
          </button>
          {/* v148 群头部与 AI 群完全一致（返回/群名/···）；联机群语音入口移入「+」面板，不再在顶栏放多余电话图标 */}
          <button
            type="button"
            aria-label="聊天信息"
            onClick={onOpenInfo}
            data-testid="wx-groupchat-info"
            className={
              liquid
                ? 'lg-chip flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full active:opacity-60'
                : iosOld
                ? 'ios-glass-chip flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full active:opacity-60'
                : 'px-2 active:opacity-50'
            }
          >
            {/* 微信同款「···」三点图标 */}
            <span className="flex items-center gap-[3px]" aria-hidden="true">
              <span className="h-[4px] w-[4px] rounded-full bg-current opacity-70" />
              <span className="h-[4px] w-[4px] rounded-full bg-current opacity-70" />
              <span className="h-[4px] w-[4px] rounded-full bg-current opacity-70" />
            </span>
          </button>
        </div>
        )}
      </div>

      {/* 消息列表：自定义聊天背景时透出背景层
          v1.9.2 分窗渲染：onScroll 里滚到顶部 140px 内且前面还有未渲染的更早消息 → 记锚扩窗 */}
      <div
        ref={listRef}
        onScroll={(e) => {
          if (winStart <= 0) return;
          const el = e.currentTarget;
          if (el.scrollTop <= 140) {
            topAnchorRef.current = el.scrollHeight - el.scrollTop;
            setVisibleCount((v) => v + WINDOW_STEP);
          }
        }}
        className={`no-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto px-3 ${
          (liquid || iosOld)
            ? /* 液态/iOS 旧版（与私聊同款）：顶栏/输入栏悬浮——消息区上/下让位（pt 96 避开悬浮顶栏、pb 132 避开悬浮输入栏） */
              'pb-[132px] pt-[96px]'
            : 'py-2'
        }`}
        data-testid="wx-groupchat-list"
      >
        {msgs.length === 0 && (
          <div className="pt-16 text-center text-[13px] leading-relaxed text-black/35 dark:text-white/35">
            群聊已创建
            <br />
            发条消息打个招呼吧（@某位成员可让它优先回复）
          </div>
        )}
        {msgs.slice(winStart).map((m, wi) => {
          // 原始全量索引（时间分隔 msgs[i-1] / 照片堆叠 stackHead/stackMember 都按全量索引计算，
          // 分窗渲染也带原索引 → 行为与全量渲染完全一致）
          const i = winStart + wi;
          // v2.5.15 群聊装扮：按消息序号计算本条气泡视觉（七彩=序号递增循环取色；原生默认时零覆盖直通）
          const bvis = bubbleVisual(m.role === 'me' ? 'mine' : 'theirs', bubbleStyle, i, 'wx');
          // 组尾（同一发送者的连续消息的最后一条）：iOS 气泡样式的尾巴只挂组尾（iMessage 同款）
          const nextMsgForGrp = msgs[i + 1];
          const lastOfGroup =
            nextMsgForGrp === undefined ||
            nextMsgForGrp.role !== m.role ||
            (nextMsgForGrp.senderId ?? nextMsgForGrp.senderName) !== (m.senderId ?? m.senderName);
          // 旧版失败占位（「（…）」空回复兜底 / 「（网络开小差了…）」整轮失败提示行）：不再渲染，
          // 失败统一改由触发消息上的红色 ! 徽标表达
          if (m.role === 'peer' && m.content === '（…）') return null;
          if (m.kind === 'notice' && m.noticeText === '（网络开小差了，这条消息没有得到回复）') return null;
          const prev = msgs[i - 1];
          const showTime = !prev || m.time - prev.time > 5 * 60_000;
          if (m.kind === 'notice') {
            return (
              <div key={m.id} className="py-2 text-center">
                {showTime && (
                  <div className="pb-1.5">
                    <span className="inline-block rounded-[4px] border border-black/15 bg-white/75 px-2 py-[3px] text-[12px] leading-[1.4] text-black/50 dark:border-white/15 dark:bg-white/[0.13] dark:text-white/60">{fmtGroupTime(m.time)}</span>
                  </div>
                )}
                {m.notice ? (
                  <WxNoticeRow icon={m.notice.icon} pre={m.notice.pre} accent={m.notice.accent} />
                ) : (
                  <span className="inline-block max-w-[280px] truncate rounded-[4px] border border-black/15 bg-white/75 px-2 py-[3px] text-[12px] leading-[1.4] text-black/50 dark:border-white/15 dark:bg-white/[0.13] dark:text-white/60">
                    {m.noticeText ?? m.content}
                  </span>
                )}
              </div>
            );
          }
          const mine = m.role === 'me';
          // 照片堆叠成员行（需求3）：折叠态由头部堆叠卡统一渲染 → 成员行不再单独出块；该组被「展开」后恢复平铺
          const memberHeadIdx = stackMember.get(i);
          if (memberHeadIdx !== undefined) {
            const headMsg = msgs[memberHeadIdx];
            if (headMsg && !expandedStacks.has(headMsg.id)) return null;
          }
          // 照片堆叠头部（折叠态）：整行替换为堆叠卡（不挂头像/名字行与长按手势，避免与堆叠内部左右滑动冲突）
          const stackItems = stackHead.get(i);
          const isStackHead = Boolean(stackItems) && !expandedStacks.has(m.id);
          // 动作描写视图（仅 AI 成员的文本消息；机主/已撤回/其他类型/无星号内容 → null 走原渲染路径）
          const actView = !m.recalled && m.role === 'peer' && (!m.kind || m.kind === 'text') ? actionDescViewOf(m.content, actionDescOn) : null;
          const actLines = actView ? [...actView.before, ...actView.after] : [];
          const actBody = actView && actView.text ? actView.text : null;
          // 空白气泡防御：AI 成员纯文本消息清洗后没有任何可见内容（历史脏数据/空段/纯不可见字符）
          // → 整行不渲染气泡（与「整条只有动作描写」同分支：多选模式保留勾选圈行，其余渲染为空）
          const bubbleBlank =
            m.role === 'peer' && !m.recalled && (!m.kind || m.kind === 'text') && !cleanBubbleText(actBody ?? m.content);
          const lineOnly = (actView && !actView.text) || bubbleBlank;
          return (
            // Task 40：外包 Fragment 携带 key（行后可能追加失败灰字提示行，兄弟节点不能共用 key）
            <Fragment key={m.id}>
            <div
              data-mid={m.id}
              className={msgRowFadeClass(m.id)}
              onClickCapture={
                isStackHead
                  ? undefined
                  : selectMode && isSelectable(m)
                    ? (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggleSelect(m.id);
                      }
                    : pressClickCapture
              }
              {...(isStackHead ? {} : bubblePress)}
            >
              {showTime && (
                <div className="py-2 text-center">
                  <span className="inline-block rounded-[4px] border border-black/15 bg-white/75 px-2 py-[3px] text-[12px] leading-[1.4] text-black/50 dark:border-white/15 dark:bg-white/[0.13] dark:text-white/60">{fmtGroupTime(m.time)}</span>
                </div>
              )}
              {lineOnly ? (
                /* 整条消息只有动作描写（pure-action）或空白脏数据：多选=行首勾选圈+动作灰字列表；正常=仅居中灰字行（不出气泡/头像） */
                selectMode && isSelectable(m) ? (
                  <div className="mb-3 flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      data-testid={`wx-grp-select-${m.id}`}
                      className={`mt-2 flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border ${
                        fwdFlow === 'choose' && mine ? 'order-last' : ''
                      } ${selectedIds.includes(m.id) ? 'border-[#07C160] bg-[#07C160] text-white' : 'border-black/25 dark:border-white/35'}`}
                    >
                      {selectedIds.includes(m.id) && <Check className="h-[13px] w-[13px]" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      {actLines.map((a, k) => (
                        <ActionDescLine key={k} text={a} actorName={m.senderName} testId={`wx-grp-action-${m.id}-${k}`} />
                      ))}
                    </div>
                  </div>
                ) : (
                  actLines.map((a, k) => (
                    <ActionDescLine key={k} text={a} actorName={m.senderName} testId={`wx-grp-action-${m.id}-${k}`} />
                  ))
                )
              ) : (
                <>
                  {(actView?.before ?? []).map((a, k) => (
                    <ActionDescLine key={k} text={a} actorName={m.senderName} testId={`wx-grp-action-${m.id}-${k}`} />
                  ))}
              {m.recalled ? (
                <div className="py-1.5 text-center">
                  <span className="inline-block max-w-[280px] truncate rounded-[4px] border border-black/15 bg-white/75 px-2 py-[3px] text-[12px] leading-[1.4] text-black/50 dark:border-white/15 dark:bg-white/[0.13] dark:text-white/60">
                    {mine ? '你撤回了一条消息' : `"${m.senderName || '有人'}" 撤回了一条消息`}
                  </span>
                </div>
              ) : m.kind === 'image' && m.img && stackItems && !expandedStacks.has(m.id) ? (
                /* 照片堆叠卡（需求3）：左「展开 N」胶囊 + 主图右缘扇形露边；左滑下一张/右滑上一张、
                   点击开大图（大图内同样可滑动切换）；点「展开 N」取消折叠恢复逐条平铺 */
                <WxPhotoStack
                  items={stackItems}
                  onOpenAt={(k) => {
                    if (stackItems) setViewer({ urls: stackItems.map((p) => p.src), index: k });
                  }}
                  onExpand={() => setExpandedStacks((ps) => new Set(ps).add(m.id))}
                />
              ) : m.kind === 'image' && m.img && stackItems && expandedStacks.has(m.id) ? (
                /* 照片堆叠展开态的头图（第一张）：左侧「收起」胶囊（点回堆叠折叠态）+ 原图，与单聊同口径 */
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    data-testid="wx-grp-photo-stack-collapse"
                    aria-label="收起照片堆叠"
                    onClick={() =>
                      setExpandedStacks((ps) => {
                        const next = new Set(ps);
                        next.delete(m.id);
                        return next;
                      })
                    }
                    className="shrink-0 rounded-full bg-black/[0.055] px-3 py-[7px] text-[13.5px] leading-none text-black/55 backdrop-blur-sm transition-opacity active:opacity-60 dark:bg-white/[0.12] dark:text-white/65"
                  >
                    收起
                  </button>
                  <ImageMsgBubble
                    src={m.img.src}
                    onClick={() => {
                      // 展开态头图点击大图：带整组图片（可左右滑动切换），与折叠态堆叠卡点击行为一致
                      if (stackItems) setViewer({ urls: stackItems.map((p) => p.src), index: 0 });
                    }}
                  />
                </div>
              ) : m.kind === 'image' && m.img?.pending ? (
                /* v4.9.4 群聊生图占位卡：方形占位 + 旋转 Loading，生成完成原地替换真实图片气泡；失败降级文字图片卡 */
                renderMsgRow(m, <ImagePendingBubble desc={m.img.desc} />)
              ) : m.kind === 'image' && m.img ? (
                renderMsgRow(
                  m,
                  <ImageMsgBubble
                    src={m.img.src}
                    onClick={() => {
                      const src = m.img?.src;
                      if (src) setViewer({ urls: [src], index: 0 });
                    }}
                  />
                )
              ) : m.kind === 'location' && m.loc ? (
                renderMsgRow(
                  m,
                  <LocBubble
                    name={m.loc.name}
                    address={m.loc.address}
                    onClick={() => setLocView({ name: m.loc?.name ?? '', address: m.loc?.address ?? '' })}
                  />
                )
              ) : m.kind === 'sticker' && m.stk ? (
                renderMsgRow(
                  m,
                  <StickerMsgBubble
                    src={m.stk.url}
                    meaning={m.stk.meaning}
                    me={m.role === 'me'}
                    onClick={() => {
                      const url = m.stk?.url;
                      if (url) setViewer({ urls: [url], index: 0 });
                      if (m.stk?.meaning) onToast(`表情：${m.stk.meaning}`);
                    }}
                  />
                )
              ) : m.kind === 'redpacket' && m.rp ? (
                renderMsgRow(
                  m,
                  <RpBubble
                    fromMe={m.role === 'me'}
                    blessing={m.rp.blessing}
                    sub={
                      m.rp.expired
                        ? '已过期'
                        : m.rp.claims.length >= m.rp.count
                          ? `已领取 ${m.rp.claims.length}/${m.rp.count}`
                          : m.rp.claims.length > 0
                            ? `已领取 ${m.rp.claims.length}/${m.rp.count}`
                            : m.rp.mode === 'exclusive'
                              ? `专属红包 · 给${m.rp.targetName ?? '群友'}`
                              : m.rp.count > 1
                                ? `${m.rp.count} 个红包待领取`
                                : '待领取'
                    }
                    settled={m.rp.expired || m.rp.claims.length >= m.rp.count}
                    onClick={() => openRpMsg(m)}
                  />
                )
              ) : m.kind === 'transfer' && m.tr ? (
                renderMsgRow(
                  m,
                  <TrBubble
                    amount={m.tr.amount}
                    status={groupTrStatusText(m.tr)}
                    received={m.tr.received === true}
                    refunded={m.tr.status === 'returned'}
                    fromMe={m.role === 'me'}
                    note={m.tr.note || undefined}
                    settled={Boolean(m.tr.received || m.tr.status)}
                    onClick={() => setLayer({ view: 'tr-detail', msgId: m.id })}
                  />
                )
              ) : m.kind === 'forward' && m.fwd?.merged ? (
                /* 合并转发「聊天记录」卡片（与单聊同款：标题 + 逐条预览 + 「聊天记录」脚注；点击进详情） */
                renderMsgRow(
                  m,
                  <div
                    data-testid="wx-grp-forward-bubble"
                    onClick={() => {
                      if (!selectMode) setFwdDetailId(m.id);
                    }}
                    className={`relative w-fit max-w-full select-none rounded-[5px] px-3 py-2 text-black dark:bg-[#1E1E1E] dark:text-white ${
                      mine ? 'bg-[#95EC69] dark:bg-[#3EB575]' : 'bg-white'
                    }`}
                  >
                    <p className="text-[15.5px] font-semibold leading-[1.35]">{m.fwd.title ?? m.content}</p>
                    <div className="mt-1 space-y-[1px] text-[13.5px] leading-[1.5] text-black/55 dark:text-white/60">
                      {(m.fwd.records ?? []).slice(0, 4).map((r, i) => (
                        <p key={i} className="break-all">
                          {r.name}：{r.text}
                        </p>
                      ))}
                      {(m.fwd.records?.length ?? 0) > 4 && <p>…</p>}
                    </div>
                    <p className="mt-2 border-t border-black/10 pt-1.5 text-[11px] text-black/40 dark:border-white/15 dark:text-white/45">聊天记录</p>
                  </div>
                )
              ) : m.kind === 'forward' && m.fwd ? (
                /* 转发卡片：内嵌原消息内容（来源说明与单聊一致省略） */
                renderMsgRow(
                  m,
                  <div
                    data-testid="wx-grp-forward-bubble"
                    className={`relative w-fit max-w-full select-none rounded-[5px] px-3 py-2 ${
                      mine ? 'bg-[#95EC69] text-black dark:bg-[#3EB575]' : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
                    }`}
                  >
                    <div className="line-clamp-8 whitespace-pre-wrap break-words border-l-2 border-black/25 pl-2 text-[14px] leading-[1.4]">
                      {m.quote && (
                        <span className="mb-0.5 block text-[12px] text-black/50 dark:text-black/55">
                          {m.quote.name}：{m.quote.content}
                        </span>
                      )}
                      {m.content}
                    </div>
                  </div>
                )
              ) : m.kind === 'voice' && m.voice ? (
                /* 语音消息：播放/暂停 + 波形 + 时长（theme wx：我方绿/对方白，与单聊一致）；
                   长按菜单由外层行容器的 bubblePress 提供（转文字/复制/…），转写结果显示在气泡下方；
                   voice 经 voiceViewOf 兜底重建（存储规范化不透传 synth/contactId/localText，AI 语音重载后仍可播放）。
                   v2.5.15 群聊装扮（机主令「群聊气泡也接入装扮系统」）：语音泡与私聊同款接入
                   bubbleVisual（decorated/bubbleClassName/style/decorApp/msgIndex；胶囊装扮无尾巴） */
                renderMsgRow(
                  m,
                  <VoiceMsgBubble
                    msgId={m.id}
                    voice={voiceViewOf(m)}
                    side={mine ? 'me' : 'peer'}
                    theme={iosAny && !bvis.override ? 'im' : 'wx'}
                    bubbleClassName={
                      bvis.override
                        ? bvis.className
                        : iosAny
                          ? /* v3.7 iOS 主题（与私聊同款）：语音泡换信息 App 同款 im 布局 + ios-bub 底色 */
                            `ios-bub-${mine ? 'mine' : 'theirs'}`
                          : undefined
                    }
                    decorated={bvis.override}
                    hideTail={bvis.override && bvis.tail === 'none'}
                    style={bvis.override ? bvis.style : undefined}
                    decorApp="wx"
                    msgIndex={i}
                  />,
                )
              ) : m.kind === 'textcard' ? (
                /* 「文字图片」卡片（E1 降级产物）：视觉与单聊同款（text-card-bubble，variant wx）。
                   点击不弹生成面板——群聊暂不支持生图（多成员锁脸归属未实现），toast 说明不误导；
                   card.text 为空的脏数据整行不渲染（兜底）；长按菜单/多选/撤回走通用路径 */
                m.card?.text ? (
                  renderMsgRow(
                    m,
                    <TextCardBubble
                      variant="wx"
                      text={m.card.text}
                      signedBy={mine ? me.name : m.senderName || '群友'}
                      onClick={() => {
                        if (!selectMode) onToast('群聊暂不支持生成图片');
                      }}
                    />,
                  )
                ) : null
              ) : m.kind === 'mtdraft' && m.mtdraft ? (
                /* 美团代点草稿卡（C11 群内帮点外卖）：与单聊同渲染件（mt-draft-card），
                   pending 确认/取消、confirmed 实时跟订单时间线；确认后机主自己付款 */
                renderMsgRow(m, <MtDraftBubble did={m.mtdraft.did} onToast={onToast} />)
              ) : (
                /* v2.5.15 群聊装扮（机主令「群聊气泡也接入装扮系统」）：文本气泡与私聊同款
                   接入 bubbleVisual——装扮时覆盖底色/文字色/圆角 + 尾巴策略（im/ios 底部弯钩、
                   native 顶部小三角、retro 古早弯钩、胶囊无尾）；原生默认时零覆盖直通 */
                renderMsgRow(
                  m,
                  <>
                    <div
                      className={`relative w-fit max-w-full select-none bub-force-break ${
                        bvis.override
                          ? `rounded-[5px] px-3 py-2 text-[16px] leading-[1.45] ${bvis.className}`
                          : iosAny
                          ? /* v3.7 iOS 主题（机主令「群聊气泡和私聊的一样」）：iMessage 同款
                               ios-bub 配色 + 16px 圆角 + 尾巴侧底角收 4px（尾巴挂底角）——
                               与私聊微信 iOS 主题完全同款；v3.8（机主令「每条气泡都加小尾巴」）
                               不再按组尾限制，每条都收角带尾 */
                            `ios-bub-${mine ? 'mine' : 'theirs'} rounded-[16px] px-[14px] py-[10px] text-[16px] leading-[1.5] ${
                              mine ? 'rounded-br-[4px]' : 'rounded-bl-[4px]'
                            }`
                          : `rounded-[5px] px-3 py-2 text-[16px] leading-[1.45] ${
                              mine ? 'bg-[#95EC69] text-black dark:bg-[#3EB575] dark:text-black' : 'bg-white text-black dark:bg-[#1E1E1E] dark:text-white'
                            }`
                      }`}
                      style={
                        bvis.override
                          ? {
                              ...bvis.style,
                              ...(bvis.tail === 'im'
                                ? { borderRadius: mine ? '16px 16px 4px 16px' : '16px 16px 16px 4px' }
                                : bvis.tail === 'ios'
                                  ? { borderRadius: mine ? '16px 16px 4px 16px' : '16px 16px 16px 4px' }
                                  : {}),
                            }
                          : iosAny
                          ? /* v3.8 iOS 主题每条气泡带尾巴：尾巴侧底角恒收 4px（inline 盖掉类圆角） */
                            { borderRadius: mine ? '16px 16px 4px 16px' : '16px 16px 16px 4px' }
                          : undefined
                      }
                      data-testid={mine ? 'wx-groupmsg-me' : 'wx-groupmsg-peer'}
                    >
                      {/* v3.8 iOS 主题（非装扮）弯钩尾巴（机主令「每条气泡都加上小尾巴」）：挂底角
                          原始剪影（尖端朝下指向头像）、平色与气泡底一致无缝（与私聊微信 iOS 主题同款）、
                          不再仅组尾——每条都渲染 */}
                      {!bvis.override && iosAny && (
                        <span
                          aria-hidden="true"
                          className={`absolute bottom-0 ${mine ? '-right-[6px]' : '-left-[6px]'} h-[18px] w-[14px] ${
                            mine ? 'bg-[#147AFF] dark:bg-[#2C7DFF]' : 'bg-[#E9E9EB] dark:bg-[#262628]'
                          }`}
                          style={{ clipPath: mine ? TAIL_CLIP_RIGHT : TAIL_CLIP_LEFT }}
                        />
                      )}
                      {/* v2.5.15 群聊装扮尾巴：im/ios = 底部弯钩剪影（与私聊同几何随色）；
                          v3.8（机主令「iOS 主题每条气泡都加小尾巴」）ios 不再仅组尾 */}
                      {(bvis.tail === 'im' || bvis.tail === 'ios') && (
                        <span
                          aria-hidden="true"
                          className={`absolute bottom-0 ${mine ? '-right-[6px]' : '-left-[6px]'} h-[18px] w-[14px]${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`}
                          style={{
                            clipPath: mine ? TAIL_CLIP_RIGHT : TAIL_CLIP_LEFT,
                            ...(bvis.tailColor ? { backgroundColor: bvis.tailColor } : {}),
                          }}
                        />
                      )}
                      {/* 气泡小三角（微信同款，与私聊同规格；装扮 native 尾巴随色/古早走 tailClass）；
                          v3.8 菱形根修（机主令「群聊 iOS 主题气泡上面有一块菱形」）：iOS 主题时
                          bvis 为 NO_VISUAL（tail='native'），旧版此处无 !iosAny 门控 → 微信菱形
                          与 iOS 弯钩尾巴【双尾巴同渲染】＝顶部多出一块菱形。与私聊同款加 !iosAny。 */}
                      {bvis.tail === 'native' && !iosAny && (() => {
                        const retro = bvis.override && bvis.className.includes('bub-retro');
                        return (
                          <span
                            aria-hidden="true"
                            className={`absolute h-[8px] w-[8px] rotate-45 ${
                              retro
                                ? `top-[10px] ${mine ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`
                                : `top-[11px] ${mine ? '-right-[3px]' : '-left-[3px]'} ${
                                    bvis.tailColor
                                      ? ''
                                      : mine
                                        ? 'bg-[#95EC69] dark:bg-[#3EB575]'
                                        : 'bg-white dark:bg-[#1E1E1E]'
                                  }`
                            }`}
                            style={bvis.tailColor && !bvis.tailClass ? { backgroundColor: bvis.tailColor } : undefined}
                          />
                        );
                      })()}
                      {/* 古早 QQ 风尾巴不适用于微信宿主（wx 恒 native）——防御不渲染 */}
                      <span className="whitespace-pre-wrap break-words">
                        {/* 内置表情代码 [微笑] 还原为内联小图（混排小图/纯表情大图，真机同款） */}
                        <InlineEmojiText app="wx" text={cleanBubbleText(actBody ?? m.content)} />
                      </span>
                    </div>
                  </>,
                )
              )}
                  {(actView?.after ?? []).map((a, k) => (
                    <ActionDescLine key={k} text={a} actorName={m.senderName} testId={`wx-grp-action-${m.id}-aft-${k}`} />
                  ))}
                </>
              )}
            </div>
            {/* Task 40「错误提示优化」：整轮失败灰字提示行（只挂在带 replyFail 的触发消息行后，
                居中灰字不进气泡不落库；单击重试、长按菜单：重试/复制错误详情/隐藏这条提示）。
                成员级失败不落任何消息，不渲染行（保持既有语义） */}
            {mine && m.replyFail && !hiddenFails.has(m.id) ? (
              <ChatErrorLine
                testId={`wxgrp-errline-${m.id}`}
                text={m.failReason || CHAT_UNKNOWN_FAIL_TEXT}
                detail={lastChatErrorDetail(sKey)}
                cooldownText={cooldownRemainText(sKey)}
                onRetry={() => retryGroupTurn(m)}
                onHide={() => setHiddenFails((ps) => new Set(ps).add(m.id))}
              />
            ) : null}
            </Fragment>
          );
        })}
        {/* 正在输入指示（流式接收期间，当前发言角色）：AI 回复为「边接收边逐条显示」——
            完整分段直接作为真实消息逐条投递上屏（见 runCharTurn 的 onSegment/finalize），
            不再有先全文显示后消失的流式气泡 */}
        {streaming && stream && (() => {
          /* v2.5.15 群聊装扮：正在输入指示与正文气泡同一装扮视觉（序号取 msgs.length
             接续七彩循环；native 尾巴随装扮色；胶囊装扮无尾巴） */
          const tvis = bubbleVisual('theirs', bubbleStyle, msgs.length, 'wx');
          return (
          <div className="mb-3 flex items-start gap-2" data-testid="wx-group-stream-typing">
            <WxAvatar src={speaker?.avatar ?? null} alt={speaker ? memberNameOf(speaker) : '…'} size={38} />
            <div className="flex min-w-0 max-w-[calc(100%-92px)] flex-col items-start">
              <span className="mb-0.5 flex max-w-full items-center gap-1 px-1 text-[12px] leading-none text-black/40 dark:text-white/40">
                <span className="truncate">{speaker ? memberNameOf(speaker) : '…'}</span>
                {speaker && roleLabelOfId(speaker.id) && (
                  <span
                    className={`shrink-0 rounded-[3px] px-1 text-[9px] leading-[14px] ${
                      roleLabelOfId(speaker.id) === '群主' ? 'bg-[#FA9D3B]/15 text-[#D07818]' : 'bg-[#07C160]/15 text-[#0C8B4D]'
                    }`}
                  >
                    {roleLabelOfId(speaker.id)}
                  </span>
                )}
              </span>
              <div
                className={`relative rounded-[5px] px-3 py-2 ${tvis.override ? tvis.className : iosAny ? 'ios-bub-theirs rounded-[16px] rounded-bl-[4px]' : 'bg-white dark:bg-[#1E1E1E]'}`}
                style={tvis.override ? tvis.style : undefined}
              >
                {(tvis.tail === 'im' || tvis.tail === 'ios') && (
                  <span
                    aria-hidden="true"
                    className={`absolute -left-[6px] bottom-0 h-[18px] w-[14px]${tvis.tailClass ? ` ${tvis.tailClass}` : ''}`}
                    style={{ clipPath: TAIL_CLIP_LEFT, ...(tvis.tailColor ? { backgroundColor: tvis.tailColor } : {}) }}
                  />
                )}
                {/* v3.8 iOS 主题（非装扮）正在输入气泡同款带弯钩尾巴（菱形根修一并处理） */}
                {!tvis.override && iosAny && (
                  <span
                    aria-hidden="true"
                    className="absolute -left-[6px] bottom-0 h-[18px] w-[14px] bg-[#E9E9EB] dark:bg-[#262628]"
                    style={{ clipPath: TAIL_CLIP_LEFT }}
                  />
                )}
                {/* v3.8 菱形根修：native 菱形尾巴加 !iosAny 门控（iOS 主题下不再双尾巴） */}
                {tvis.tail === 'native' && !iosAny && (
                  <span
                    aria-hidden="true"
                    className="absolute -left-[3px] top-[11px] h-[8px] w-[8px] rotate-45"
                    style={tvis.tailColor ? { backgroundColor: tvis.tailColor } : undefined}
                  />
                )}
                <span className="flex h-[23px] items-center gap-1" aria-label="正在输入">
                  <span className={`h-[6px] w-[6px] animate-bounce rounded-full ${tvis.override ? 'bg-current opacity-70' : 'bg-black/25 dark:bg-white/35'}`} />
                  <span className={`h-[6px] w-[6px] animate-bounce rounded-full ${tvis.override ? 'bg-current opacity-70' : 'bg-black/25 [animation-delay:150ms] dark:bg-white/35'} ${tvis.override ? '[animation-delay:150ms]' : ''}`} />
                  <span className={`h-[6px] w-[6px] animate-bounce rounded-full ${tvis.override ? 'bg-current opacity-70 [animation-delay:300ms]' : 'bg-black/25 [animation-delay:300ms] dark:bg-white/35'}`} />
                </span>
              </div>
            </div>
          </div>
          );
        })()}
        {/* v1.9.12 「有新消息 ⬇️」轻提示：上翻看历史时新消息不拽回底部，点击胶囊才回底部 */}
        <ChatNewMsgPill show={showNewMsg} onClick={scrollToBottom} />
      </div>

      {/* 输入区（机主令「与私聊输入栏完全一致，去掉 @ 圆钮」：键入 @ 仍可唤起成员浮层）；
          主题与私聊同款：液态/iOS 旧版 → 整组输入铭件悬浮在消息流上（父容器透明）；
          古早 → rt-inputbar 拟物输入条；默认 → 原微信灰底（像素级不变）。
          多选模式下变为批量删除/分享/收藏操作栏（与单聊一致） */}
      <div
        className={
          (liquid || iosOld)
            ? /* v2.5.9 机主令「iOS 主题和液体玻璃主题聊天界面底部输入框：按钮排下面的毛玻璃
                 背景条去掉，按钮像一个个独立胶囊悬浮在聊天内容上」：整组输入铭件绝对定位
                 浮在消息流上，父容器完全透明，消息从背后穿行（与私聊同款悬浮） */
              'absolute inset-x-0 bottom-0 z-10 bg-transparent'
            : retro
            ? 'rt-inputbar relative z-10 shrink-0'
            : 'relative z-10 shrink-0 border-t border-black/[0.07] bg-[#EDEDED] dark:border-white/[0.06] dark:bg-[#111111]'
        }
      >
        {selectMode ? (
          <div className="flex items-center justify-around px-6 pb-[26px] pt-3" data-testid="wx-grp-select-bar">
            <button
              type="button"
              data-testid="wx-grp-select-del"
              disabled={selectedIds.length === 0}
              onClick={batchDelete}
              className="flex flex-col items-center gap-1 text-[12px] text-[#FA5151] disabled:opacity-35"
            >
              <Trash2 className="h-[21px] w-[21px]" strokeWidth={1.9} />
              删除
            </button>
            <button
              type="button"
              data-testid="wx-grp-select-forward"
              disabled={selectedIds.length === 0}
              onClick={batchForward}
              className="flex flex-col items-center gap-1 text-[12px] text-black/75 disabled:opacity-35 dark:text-white/75"
            >
              <Forward className="h-[21px] w-[21px]" strokeWidth={1.9} />
              分享
            </button>
            <button
              type="button"
              data-testid="wx-grp-select-fav"
              disabled={selectedIds.length === 0}
              onClick={batchFav}
              className="flex flex-col items-center gap-1 text-[12px] text-black/75 disabled:opacity-35 dark:text-white/75"
            >
              <Star className="h-[21px] w-[21px]" strokeWidth={1.9} />
              收藏
            </button>
          </div>
        ) : (
        <>
        {/* 六.5 禁言横幅：我被禁言时输入区上方提示（当前权限体系下机主通常为群主，此处为防御性支持） */}
        {meMuted && (
          <div className="px-2.5 pt-2" data-testid="wx-group-me-muted">
            <div className="flex items-center justify-center gap-1.5 rounded-[4px] border border-black/25 bg-white/75 px-2 py-1 text-[12px] text-black/50 dark:border-white/25 dark:bg-white/[0.13] dark:text-white/50">
              <MicOff className="h-3.5 w-3.5" />
              你已被禁言（{meMuteLeft ?? '永久'}），暂时无法发言
            </div>
          </div>
        )}
        {quote && (
          <div className="px-2.5 pt-2" data-testid="wx-group-quote-bar">
            <div className="flex items-start gap-2 rounded-[4px] border border-black/25 bg-white/75 px-2 py-1 dark:border-white/25 dark:bg-white/[0.13]">
              <p className="min-w-0 flex-1 truncate text-[12px] leading-[1.4] text-black/55 dark:text-white/55">
                引用 {quote.name}：{quote.content}
              </p>
              <button type="button" aria-label="取消引用" onClick={() => setQuote(null)} className="shrink-0 text-black/35 active:opacity-60 dark:text-white/35">
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          </div>
        )}
        <div className={liquid || iosOld ? 'px-2.5 pb-[max(14px,calc(env(safe-area-inset-bottom)+10px))] pt-1' : 'px-2.5 pb-[18px] pt-2'}>
          {/* 输入框上方快捷功能条（输入框自定义 › 输入框上方功能；群聊只含群内可用的功能） */}
          {quickItems.length > 0 && (
            <div className="mb-1.5">
              <ChatQuickBar items={quickItems} liquid={liquid} retro={retro} testPrefix="wxg" className={liquid ? '-mx-2.5 px-2.5' : '-mx-2.5 px-2.5'} />
            </div>
          )}
          <div className={`flex items-center ${iosT ? 'gap-3' : 'gap-2'}`}>
            {/* 语音输入切换（与微信单聊同款声波圆钮，按主题换胶囊/拟物）：语音模式下输入框替换为「按住 说话」胶囊。
                （机主令：@ 描边圆钮已移除——输入栏与单聊同款；键入 @ 仍唤起成员浮层） */}
            <button
              type="button"
              aria-label={voiceMode ? '切换到键盘输入' : '语音输入'}
              data-testid="wxg-voice-toggle"
              onClick={() => {
                if (rec.phase !== 'idle') return; // 录音按住中不允许切换
                setAtOpen(false);
                setStickerOpen(false);
                setPlusOpen(false);
                setVoiceMode((v) => !v);
              }}
              className="shrink-0 active:opacity-70"
            >
              <span
                className={
                  iosOld
                    ? /* v2.5.9 iOS 主题（与私聊同款）：玻璃正圆钮（ios-glass-chip 毛玻璃胶囊） */
                      'ios-glass-chip flex h-[33px] w-[33px] items-center justify-center rounded-full text-foreground transition-transform active:scale-95 dark:text-white'
                    : liquid
                    ? /* 液态（与私聊同款）：玻璃圆圈包裹黑圈语音钮 */ 'lg-chip flex h-[33px] w-[33px] items-center justify-center rounded-full transition-transform active:scale-95'
                    : retro
                    ? /* 古早（与私聊同款）：拟物方角按钮（rt-btn 材质） */
                      'rt-btn flex h-[32px] w-[32px] items-center justify-center text-[#3A3E4C] active:opacity-70'
                    : /* 与单聊同款（第一百轮口径）：外圈 30px 圆钮 */ 'flex h-[30px] w-[30px] items-center justify-center rounded-full border-[1.5px] border-black/85 text-black/90 transition-colors active:bg-black/[0.05] dark:border-white/70 dark:text-white/90 dark:active:bg-white/10'
                }
              >
                {iosOld ? (
                  voiceMode ? <KeyboardGlyph size={16} /> : <VoiceWaveGlyph size={17} />
                ) : liquid ? (
                  <span className="flex h-[24px] w-[24px] items-center justify-center rounded-full border-[1.5px] border-black/85 text-black/90 dark:border-white/70 dark:text-white/90">
                    {/* 键盘模式 → 声波图标（点按进语音）；语音模式 → 键盘图标（点按切回键盘） */}
                    {voiceMode ? <KeyboardGlyph size={15} /> : <VoiceWaveGlyph size={16} />}
                  </span>
                ) : retro ? (
                  /* 古早：按钮 32px，图标按比例缩一档 */
                  voiceMode ? <KeyboardGlyph size={16} /> : <VoiceWaveGlyph size={18} />
                ) : (
                  /* 键盘模式 → 声波图标（点按进语音）；语音模式 → 键盘图标（点按切回键盘） */
                  voiceMode ? <KeyboardGlyph size={16} /> : <VoiceWaveGlyph size={17} />
                )}
              </span>
            </button>
            {voiceMode ? (
              /* 语音输入模式：按住说话（上滑/左滑取消，右滑转文字，松开发送；转写进群成员上下文） */
              <VoiceHoldBar rec={rec} testId="wxg-voice-hold" glass={liquid} />
            ) : (
              <div className="relative min-w-0 flex-1">
                <ChatRichInput
                  app="wx"
                  ref={inputRef}
                  value={draft}
                  onChange={(v) => {
                    setDraft(v);
                    // Task 40 草稿箱：输入即持久化（防抖落库，切群/刷新不丢）；超长截断时节流提示一次
                    if (saveChatDraft('wx-group', gid, v) && Date.now() - draftTruncAtRef.current > 5000) {
                      draftTruncAtRef.current = Date.now();
                      onToast(`草稿过长，仅保留前 ${CHAT_DRAFT_MAX} 字`);
                    }
                    // 键入 @ 直接唤起成员浮层（微信/QQ 同款：点选后替换该 @ 并插入「@名字 」）
                    if (v.endsWith('@')) {
                      setStickerOpen(false);
                      setPlusOpen(false);
                      setAtOpen(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    // 多行输入：「回车键发送消息」开关统一口径（五端共用 guardEnterToSend）——
                    // 开启=Enter 发送 / Shift+Enter 换行；关闭=回车一律换行、点「发送」按钮才发送；中文输入法选词回车（isComposing）不发送
                    guardEnterToSend(e, enterSend, () => send());
                  }}
                  enterKeyHint={enterSend ? 'send' : undefined}
                  placeholder={ttsSend ? '输入文字，发送后转为语音' : chatPlaceholder(chatDecorWx)}
                  placeholderClass="absolute inset-0 flex items-center pl-3 pr-9 text-[16px] text-black/30 dark:text-white/30"
                  testId="wx-groupchat-input"
                  className={`block max-h-[132px] w-full overflow-y-auto py-[9px] pl-3 pr-9 text-[16px] leading-[22px] ${iosAcc.caret} outline-none transition-all duration-200 ${
                    iosOld
                      ? /* v2.5.9 iOS 主题（与私聊同款）：毛玻璃胶囊输入框 */
                        'ios-glass-chip min-h-[36px] rounded-full'
                      : liquid
                      ? /* 液态（与私聊同款）：毛玻璃椭圆输入胶囊（比背景稍深一档 + 内阴影下陷感） */
                        'lg-input min-h-[36px] rounded-full shadow-[inset_0_1px_3px_rgba(31,38,135,0.10)]'
                      : retro
                      ? /* 古早（与私聊同款）：白底内凹硬边输入框 */
                        'rt-input min-h-[34px] rounded-[4px] text-black'
                      : /* 与单聊同款（第九十三轮口径）：高 40px、圆角 6px、白底浅投影 */
                        'min-h-[40px] rounded-[6px] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)] dark:bg-[#232323] dark:shadow-none'
                  }`}
                />
                {/* 文字转语音开关（声波图标收进输入框内部右侧，与单聊同款）：
                    开启后输入文字发送为语音气泡（本地仿真，无需配置语音 API，点击不出声） */}
                <button
                  type="button"
                  aria-label={ttsSend ? '文字转语音发送：已开启，点击关闭' : '文字转语音发送：点击开启'}
                  aria-pressed={ttsSend}
                  data-testid="wxg-tts-toggle"
                  onClick={() => {
                    const nv = !ttsSend;
                    setTtsSend(nv);
                    onToast(nv ? '已开启文字转语音：发送后为语音气泡' : '已关闭文字转语音');
                  }}
                  className={`absolute bottom-[2px] right-1 flex h-8 w-8 items-center justify-center rounded-full transition-colors active:opacity-60 ${ttsSend ? iosAcc.tts : 'text-black/40 dark:text-white/40'}`}
                >
                  <AudioLines className="h-5 w-5" strokeWidth={ttsSend ? 2.2 : 1.8} />
                </button>
              </div>
            )}
            {/* 表情 + 加号：iOS 新版 = 玻璃胶囊组（表情常驻，空输入时加号在内）；
                液态 = 共用一个玻璃椭圆包裹（无内容时加号在内，有内容时移出换发送键）；
                iOS 旧版/默认/古早 = 表情常驻独立钮，有内容时发送键换下加号位（与私聊同款） */}
            {liquid || iosOld ? (
              <div className={iosOld ? 'flex shrink-0 items-center gap-2' : 'lg-chip flex shrink-0 items-center gap-1 rounded-full p-[4px]'}>
                <button
                  type="button"
                  aria-label="表情"
                  data-testid="wx-groupchat-sticker"
                  aria-expanded={stickerOpen}
                  onClick={() => {
                    /* 三面板互斥（与私聊同款）：录音按住中不允许切换，开表情面板时退出语音模式并关加号面板 */
                    if (rec.phase !== 'idle') return;
                    setVoiceMode(false);
                    setPlusOpen(false);
                    setAtOpen(false);
                    setStickerOpen((v) => !v);
                  }}
                  className={
                    iosOld
                      ? 'ios-glass-chip flex h-[33px] w-[33px] items-center justify-center rounded-full text-foreground active:opacity-60 dark:text-white'
                      : 'flex h-[30px] w-[30px] items-center justify-center active:opacity-60'
                  }
                >
                  <Smile
                    className={`h-[21px] w-[21px] ${stickerOpen ? iosAcc.smile : 'text-black/85 dark:text-white/85'}`}
                    strokeWidth={2}
                  />
                </button>
                {!(draft.trim() || canDispatch || pendingImgs.length > 0) && (
                  <button
                    type="button"
                    aria-label="更多功能"
                    data-testid="wx-groupchat-plus"
                    onClick={() => {
                      /* 三面板互斥（与私聊同款）：开加号面板时退出语音模式并关表情面板 */
                      if (rec.phase !== 'idle') return;
                      setVoiceMode(false);
                      setStickerOpen(false);
                      setAtOpen(false);
                      setPlusOpen((v) => !v);
                    }}
                    className={
                      iosOld
                        ? 'ios-glass-chip flex h-[33px] w-[33px] items-center justify-center rounded-full text-foreground active:opacity-60 dark:text-white'
                        : 'flex h-[28px] w-[28px] items-center justify-center active:opacity-60'
                    }
                  >
                    <CirclePlus
                      className={`h-[21px] w-[21px] text-black/85 dark:text-white/85 transition-transform duration-200 ${plusOpen ? 'rotate-45' : ''}`}
                      strokeWidth={1.8}
                    />
                  </button>
                )}
              </div>
            ) : (
              /* 表情钮常驻（真机微信同款排版）：有内容时排在发送键左侧，不再被发送键替换/遮挡 */
              <button
                type="button"
                aria-label="表情"
                data-testid="wx-groupchat-sticker"
                aria-expanded={stickerOpen}
                onClick={() => {
                  /* 三面板互斥（与私聊同款）：录音按住中不允许切换，开表情面板时退出语音模式并关加号面板 */
                  if (rec.phase !== 'idle') return;
                  setVoiceMode(false);
                  setPlusOpen(false);
                  setAtOpen(false);
                  setStickerOpen((v) => !v);
                }}
                className="flex h-10 w-[30px] shrink-0 items-center justify-center active:opacity-60"
              >
                <Smile className={`h-[24px] w-[24px] ${stickerOpen ? iosAcc.smile : ''}`} strokeWidth={2} />
              </button>
            )}
            {(draft.trim() || canDispatch || pendingImgs.length > 0) ? (
              <button
                type="button"
                aria-label={ttsSend && draft.trim() ? '发送（转语音）' : pendingImgs.length > 0 ? (draft.trim() ? `发送文字和 ${pendingImgs.length} 张图片` : `发送 ${pendingImgs.length} 张图片`) : draft.trim() ? '发送' : '发送（让成员回复）'}
                data-testid="wx-groupchat-send"
                disabled={streaming || running}
                onClick={() => {
                  // 有文字或待发图 → send()（内部处理组合/纯文字/纯图）；否则分句批次兜底
                  if (draft.trim() || pendingImgs.length) send();
                  else dispatchBatch();
                }}
                className={
                  iosAny
                    ? /* v2.4.40 机主令「微信QQ iOS主题发送按钮变成↑蓝色」：信息 App 同款蓝色圆形 ↑ 发送键（与私聊同款） */
                      'flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[#007AFF] text-white shadow-[0_3px_10px_rgba(0,122,255,0.35)] transition active:scale-90 disabled:opacity-50'
                    : liquid
                    ? /* 液态（纯液态主题保持微信绿；与私聊同款小号胶囊发送键） */
                      `flex h-[27px] shrink-0 items-center justify-center rounded-full px-3.5 text-[12px] font-medium text-white transition-transform active:scale-95 disabled:opacity-50 ${iosAcc.send}`
                    : retro
                    ? /* 古早（与私聊同款）：复古绿渐变拟物发送键 */
                      'rt-send flex h-8 shrink-0 items-center justify-center px-3 text-[13px] font-semibold text-[#1E3A0C] active:opacity-80 disabled:opacity-50'
                    : /* 与单聊同款（v2.3/v2.4.40 口径）：小号绿发送键 */ '-ml-1.5 flex h-[26px] shrink-0 items-center justify-center rounded-[6px] bg-[#07C160] px-2.5 text-[12px] font-medium text-white active:bg-[#06AD56] disabled:opacity-50'
                }
              >
                {iosAny ? (
                  <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.6} aria-hidden="true" />
                ) : (
                  '发送'
                )}
              </button>
            ) : /* 液态/iOS 旧版的加号已由上方玻璃胶囊分支渲染（空输入时），
                   此处兜底裸加号只留给默认/古早——不再双加号（与私聊 v2.5.12 修复同口径） */
            !liquid && !iosOld ? (
              <button
                type="button"
                aria-label="更多功能"
                data-testid="wx-groupchat-plus"
                onClick={() => {
                  /* 三面板互斥（与私聊同款）：开加号面板时退出语音模式并关表情面板 */
                  if (rec.phase !== 'idle') return;
                  setVoiceMode(false);
                  setStickerOpen(false);
                  setAtOpen(false);
                  setPlusOpen((v) => !v);
                }}
                className="-ml-1.5 flex h-10 w-[30px] shrink-0 items-center justify-center active:opacity-60"
              >
                <CirclePlus className={`h-[24px] w-[24px] transition-transform duration-200 ${plusOpen ? 'rotate-45' : ''}`} strokeWidth={1.8} />
              </button>
            ) : null}
          </div>
          {/* 发图预览条（需求2）：选图后先列在输入行下方（62px 缩略图 + 右上角 × 移除），点主发送按钮才真正发出
              （可与输入框文字一起发送，见 send）；加号/表情面板打开时隐藏（面板优先展示） */}
          {pendingImgs.length > 0 && !plusOpen && !stickerOpen && (
            <div className="mt-2 flex items-center gap-2.5" data-testid="wxg-img-preview-bar">
              <div className="no-scrollbar flex min-w-0 flex-1 flex-wrap gap-2 py-1">
                {pendingImgs.map((p, k) => (
                  <div key={p.id} className="relative shrink-0">
                    <img src={p.src} alt={`待发送图片 ${k + 1}`} className="block h-[62px] w-[62px] rounded-[6px] object-cover" />
                    <button
                      type="button"
                      aria-label="移除图片"
                      data-testid={`wxg-img-preview-remove-${k}`}
                      onClick={() => setPendingImgs((prev) => prev.filter((x) => x.id !== p.id))}
                      className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-black/60 text-white active:opacity-70"
                    >
                      <X className="h-3 w-3" strokeWidth={2.5} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        {/* 表情面板 / 加号面板（与单聊共用同一套组件与布局；主题按私聊同款传 liquid/glass） */}
        {stickerOpen && <WxStickerPanel onPick={sendSticker} onPickBuiltin={insertBuiltinEmoji} onClose={() => setStickerOpen(false)} onToast={onToast} liquid={liquid} glass={iosAny} />}
        {/* 加号面板：液态主题下悬浮在输入区上方（与私聊同款右锚定 248px 玻璃列表），
            其余主题保持原展开行为（默认/古早/iOS 旧版与私聊同口径配色） */}
        {plusOpen && (
          liquid ? (
            <div className="absolute bottom-full right-2.5 z-30 w-[248px]">
              <WxGroupPlusPanel onAction={handlePlusAction} liquid />
            </div>
          ) : (
            <WxGroupPlusPanel onAction={handlePlusAction} retro={retro} glass={iosAny} />
          )
        )}
        {/* @ 成员浮层：锚定输入区容器上方（含面板与引用条也不遮挡） */}
        {atOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setAtOpen(false)} aria-hidden="true" />
            {/* @ 成员浮层（整屏宽：左右贴满屏幕、顶栏圆角贴住输入区） */}
            <div className="absolute bottom-full left-0 right-0 z-40 w-full overflow-hidden rounded-t-[14px] border-t border-black/10 bg-white shadow-xl dark:border-white/10 dark:bg-[#2C2C2C]">
              <div className="border-b border-black/5 px-4 py-2.5 text-[12px] text-black/40 dark:border-white/10 dark:text-white/40">
                @ 群成员（被 @ 的成员必答优先）
              </div>
              <div className="max-h-[280px] overflow-y-auto">
                {members.length === 0 && <div className="px-4 py-4 text-center text-[12px] text-black/40">群内还没有成员</div>}
                {members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`wx-group-at-${m.id}`}
                    onClick={() => insertMention(m)}
                    className="flex w-full items-center gap-2.5 px-4 py-[9px] text-left active:bg-black/5 dark:active:bg-white/5"
                  >
                    <WxAvatar src={m.avatar} alt={m.name} size={32} />
                    <span className="min-w-0 flex-1 truncate text-[15px]">{memberNameOf(m)}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        </>
        )}
      </div>

      {/* 位置页（与单聊共用同一套组件） */}
      {compose === 'location' && <LocationPickerPage onClose={() => setCompose(null)} onSend={sendLocation} onToast={onToast} />}

      {/* 群红包/转账浮层流程（发红包页 / 选人页 / 转账页[共用单聊组件] / 开箱 / 详情） */}
      {rpComposeLayer && (
        <GroupRpCompose
          members={members}
          meBalanceLabel={wxMethodLabel('balance')}
          onBack={() => setLayer(null)}
          onSubmit={submitGroupRp}
          onToast={onToast}
        />
      )}
      {layer?.view === 'tr-pick' && (
        <GroupTrPickPage
          /* v147 联机群：转账只能给真人成员（服务端拒绝给 AI 转账） */
          members={online ? members.filter((m) => !m.id.startsWith('onai:')) : members}
          groupName={group.name}
          onBack={() => setLayer(null)}
          onPick={(c) => setLayer({ view: 'tr-compose', member: c })}
        />
      )}
      {layer?.view === 'tr-compose' && (
        <TransferCompose
          peer={layer.member}
          onBack={() => setLayer(null)}
          onSubmit={(amount, note, methodId) => submitGroupTr(amount, note, layer.member, methodId)}
          onToast={onToast}
        />
      )}
      {layer?.view === 'rp-open' && layerMsg?.rp && (
        <RpOpenLayer
          senderName={layerMsg.senderId === 'me' ? '我' : layerMsg.senderName || '群友'}
          senderAvatar={layerMsg.senderId === 'me' ? me.avatar : memberById.get(layerMsg.senderId)?.avatar ?? null}
          blessing={layerMsg.rp.blessing}
          onOpen={() => claimGroupRp(layer.msgId)}
          onClose={() => setLayer(null)}
        />
      )}
      {layer?.view === 'rp-detail' && layerMsg?.rp && (
        <GroupRpDetailPage
          senderName={layerMsg.senderId === 'me' ? '我' : layerMsg.senderName || '群友'}
          senderAvatar={layerMsg.senderId === 'me' ? me.avatar : memberById.get(layerMsg.senderId)?.avatar ?? null}
          blessing={layerMsg.rp.blessing}
          rp={layerMsg.rp}
          onBack={() => setLayer(null)}
          onToast={onToast}
          resolveClaimAvatar={(c) =>
            c.contactId === 'me' ? me.avatar : memberById.get(c.contactId)?.avatar ?? c.avatar
          }
        />
      )}
      {layer?.view === 'tr-detail' && layerMsg?.tr && (
        <GroupTrDetailPage
          tr={layerMsg.tr}
          fromName={layerMsg.role === 'me' ? me.name : layerMsg.senderName || '群友'}
          onBack={() => setLayer(null)}
          canAct={layerMsg.tr.toId === 'me' && !layerMsg.tr.received && !layerMsg.tr.status && layerMsg.senderId !== 'me'}
          onReceive={() => receiveGroupTr(layerMsg)}
          onReturn={() => returnGroupTr(layerMsg)}
        />
      )}

      {/* 支付密码验证浮层（开启支付密码后群红包/群转账发送前弹出自绘键盘，与单聊同规则） */}
      {gate && (
        <WxPayPwdGate
          label={`${gate.kind === 'redpacket' ? '发红包' : '转账'} ¥${fmtMoney(gate.amount)} 元`}
          onOk={() => {
            const g = gate;
            setGate(null);
            if (g.kind === 'redpacket' && g.rp) execGroupRp(g.rp, g.methodId);
            else if (g.kind === 'transfer' && g.tr) execGroupTr(g.amount, g.tr.note, g.tr.member, g.methodId);
          }}
          onClose={() => setGate(null)}
        />
      )}
      {/* 原生相机/相册隐藏 input：相机单张（capture 调起后置摄像头）、图片可多选（与单聊同款） */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) void stageImageFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) void stageImageFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {/* 图片/表情全屏预览（与单聊共用 WxPhotoViewer：左滑下一张/右滑上一张/点击关闭，支持键盘 ←→/Esc） */}
      {viewer && (
        <WxPhotoViewer
          urls={viewer.urls}
          index={viewer.index}
          testId="wx-group-img-view"
          onClose={() => setViewer(null)}
          onIndexChange={(k) => setViewer((v) => (v ? { ...v, index: k } : v))}
        />
      )}
      {/* 位置详情页（点位置卡片进入；与单聊共用同一套组件） */}
      {locView && <LocViewLayer name={locView.name} address={locView.address} onClose={() => setLocView(null)} />}

      {/* 编辑消息弹窗（长按菜单「编辑」；与单聊同款）：修改内容后更新该条消息并落盘 */}
      {editMsg && (
        <div className="absolute inset-0 z-[70] flex items-center justify-center bg-black/40 px-8" data-testid="wx-grp-edit-layer" onClick={() => setEditMsg(null)}>
          <div
            className="w-full max-w-[300px] overflow-hidden rounded-[14px] bg-white shadow-2xl dark:bg-[#2A2A2C]"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="pb-1 pt-4 text-center text-[16px] font-medium">编辑消息</p>
            <div className="px-4 pb-3 pt-2">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={4}
                maxLength={2000}
                autoFocus
                data-testid="wx-grp-edit-input"
                className="w-full resize-none rounded-[8px] border border-black/10 bg-black/[0.03] px-2.5 py-2 text-[15px] leading-[1.45] outline-none focus:border-[#07C160] dark:border-white/15 dark:bg-white/[0.06]"
              />
            </div>
            <div className="flex border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setEditMsg(null)}
                className="h-11 flex-1 text-[16px] active:bg-black/5 dark:active:bg-white/10"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="wx-grp-edit-save"
                onClick={saveEdit}
                className="h-11 flex-1 text-[16px] font-medium text-[#07C160] active:bg-black/5 dark:active:bg-white/10"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 转发方式弹层（多选底栏点「分享」图标才弹出：逐条转发 / 合并转发；与单聊同款） */}
      {selectMode && fwdFlow === 'choose' && (
        <div className="absolute inset-0 z-[60]" data-testid="wx-grp-fwd-choose-mask" onClick={() => setFwdFlow(null)}>
          <div
            className="absolute inset-x-3 bottom-[88px] overflow-hidden rounded-[14px] bg-white shadow-[0_8px_32px_rgba(0,0,0,0.20)] dark:bg-[#2C2C2C]"
            data-testid="wx-grp-fwd-choose-bar"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-testid="wx-grp-fwd-each"
              disabled={selectedIds.length === 0}
              onClick={() => {
                setFwdMode('each');
                setFwdFlow('target');
              }}
              className={`w-full py-[15px] text-center text-[17px] ${
                selectedIds.length === 0 ? 'text-black/25 dark:text-white/25' : 'text-black active:bg-black/[0.04] dark:text-white dark:active:bg-white/[0.06]'
              }`}
            >
              逐条转发
            </button>
            <button
              type="button"
              data-testid="wx-grp-fwd-merge"
              disabled={selectedIds.length === 0}
              onClick={() => {
                setFwdMode('merge');
                setFwdFlow('target');
              }}
              className={`w-full border-t border-black/[0.06] py-[15px] text-center text-[17px] dark:border-white/[0.08] ${
                selectedIds.length === 0 ? 'text-black/25 dark:text-white/25' : 'text-black active:bg-black/[0.04] dark:text-white dark:active:bg-white/[0.06]'
              }`}
            >
              合并转发
            </button>
          </div>
        </div>
      )}

      {/* 转发目标选择（群聊特有：可选转发到微信好友/自己的单聊，或另一个微信群） */}
      {fwdFlow === 'target' && (
        <div
          className="absolute inset-0 z-[70] flex flex-col justify-end bg-black/40"
          data-testid="wx-grp-fwd-target-layer"
        >
          <div className="mx-2 mb-3 overflow-hidden rounded-[14px] bg-white shadow-2xl dark:bg-[#1E1E1E]" onClick={(e) => e.stopPropagation()}>
            <p className="border-b border-black/[0.06] py-3 text-center text-[15px] font-medium dark:border-white/[0.08]">
              {fwdMode === 'merge' ? '合并转发给' : '逐条转发给'}
            </p>
            <div className="max-h-[46vh] overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
              {forwardTargets.map((c) => (
                <button
                  key={`${c.kind}-${c.id}`}
                  type="button"
                  data-testid={`wx-grp-fwd-target-${c.id}`}
                  onClick={() => doForward(fwdMode, selectedIds, c)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/[0.04] dark:active:bg-white/[0.06]"
                >
                  <WxAvatar src={c.avatar} alt={c.name} size={38} />
                  <span className="min-w-0 flex-1 truncate text-[15.5px]">
                    {c.id === me.id ? `${c.name}（我自己）` : c.name}
                    {c.kind === 'group' && <span className="ml-1.5 text-[11px] text-black/35 dark:text-white/40">群聊</span>}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="wx-grp-fwd-back"
              onClick={() => setFwdFlow('choose')}
              className="w-full border-t border-black/[0.06] py-3 text-center text-[15px] text-black/55 active:bg-black/5 dark:border-white/[0.08] dark:text-white/55 dark:active:bg-white/10"
            >
              上一步
            </button>
          </div>
        </div>
      )}

      {/* 合并转发「聊天记录」详情页（点卡片打开；与单聊同款布局，头像按群成员/机主解析） */}
      {(() => {
        const d = fwdDetailId ? msgs.find((x) => x.id === fwdDetailId) ?? null : null;
        if (!d || d.kind !== 'forward' || !d.fwd?.merged) return null;
        const records = d.fwd.records ?? [];
        /** 头像实时读取：转发记录里的快照 → 成员/机主当前头像优先（换头像立即同步）；找不到人回退快照 */
        const resolveAvatar = (r: FwdRecord): string | null => {
          if (r.name === me.name) return me.avatar;
          const hit = members.find((c) => memberNameOf(c) === r.name);
          if (hit) return hit.avatar;
          if (r.avatar !== undefined) return r.avatar;
          return r.role === 'me' ? me.avatar : null;
        };
        return (
          <div className="absolute inset-0 z-[65] flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="wx-grp-fwd-detail">
            <div className="shrink-0 bg-[#EDEDED] pt-[54px] dark:bg-[#111111]">
              <div className="flex h-11 items-center px-2">
                <button type="button" aria-label="返回" data-testid="wx-grp-fwd-detail-back" onClick={() => setFwdDetailId(null)} className="active:opacity-60">
                  <ChevronLeft className="h-7 w-7" strokeWidth={2} />
                </button>
                <p className="min-w-0 flex-1 truncate pr-2 text-center text-[16px] font-medium">{d.fwd.title ?? '聊天记录'}</p>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
              <p className="py-3 text-center text-[13px] text-black/40 dark:text-white/40">{fwdRecordDate(records[0]?.time ?? d.time)}</p>
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                {records.map((r, i) => (
                  <div key={i} className="flex items-start gap-2 py-3">
                    <WxAvatar src={resolveAvatar(r)} alt={r.name} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-[11.5px] text-black/40 dark:text-white/40">{r.name}</p>
                        <span className="shrink-0 text-[10.5px] text-black/30 dark:text-white/30">{fwdRecordTime(r.time)}</span>
                      </div>
                      {r.kind === 'sticker' && r.imgSrc ? (
                        <img
                          src={r.imgSrc}
                          alt={r.stkMeaning ? `表情：${r.stkMeaning}` : '表情'}
                          data-testid="wx-grp-fwd-detail-sticker"
                          className="mt-0.5 max-h-[96px] w-auto max-w-[110px] rounded-[8px] object-contain"
                          loading="lazy"
                        />
                      ) : r.kind === 'image' && r.imgSrc ? (
                        <img
                          src={r.imgSrc}
                          alt="图片消息"
                          data-testid="wx-grp-fwd-detail-image"
                          className="mt-0.5 max-h-[190px] w-auto max-w-[210px] rounded-[8px] object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.4]">{r.text}</p>
                      )}
                      {r.quote && (
                        <p className="mt-0.5 line-clamp-2 border-l-2 border-black/15 pl-1.5 text-[12px] leading-[1.35] text-black/45 dark:border-white/20 dark:text-white/50">{r.quote}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <p className="pt-8 text-center text-[12px] text-black/35 dark:text-white/35">聊天记录</p>
            </div>
          </div>
        );
      })()}

      {/* 按住说话全屏浮层（录音中显示：计时 + 实时波形 + 手势提示；与单聊同款） */}
      {rec.phase !== 'idle' && <RecordOverlayWx rec={rec} />}
      {sttPreview.state && (
        <SttPreviewOverlay
          state={sttPreview.state}
          accent="#07C160"
          onCancel={sttPreview.close}
          onSendText={sttPreview.sendText}
          onSendVoice={sttPreview.sendVoice}
          onChangeText={sttPreview.setText}
        />
      )}

      {/* 长按菜单（与单聊共用同一套组件，选项/样式/交互完全一致） */}
      {menu && menuRect && menuMsg && (
        <BubbleActionMenu pos={menuRect} items={buildMsgMenuItems(menuMsg)} onSelect={onMenuSelect} onClose={() => { setMenu(null); setMenuRect(null); }} testPrefix="wx-group" />
      )}
      {/* 页内 toast（微信根 toast 在群聊分支不渲染） */}
      <LocalToast msg={toastMsg} />
    </div>
  );
}
