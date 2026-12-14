'use client';

/**
 * 联机聊天页：单聊（真实好友）/ 群聊（真实用户 + AI 角色）/ 一起听房间消息。
 * - 输入：文本 + emoji 面板 + 贴纸面板（v137 升级：与微信 AI 聊天同款表情包——
 *   我的表情 + 微信表情 + 内置表情包，分组切换）+ 加号面板（图片 / 红包 / 转账 /
 *   亲属卡 / 一起听 / 美团送TA·分享 / 淘宝礼物 / 快递 / 论坛帖子 / 歌曲）；
 * - 卡片交互：红包开、转账收/拒、亲属卡详情、一起听接受/进入、礼物「收下」闭环（v135）、
 *   论坛帖卡（发方跳论坛/收方看快照全文，v137）、歌曲卡（点击本机播放，v137）；
 * - v137 互动补齐：拍一拍（双击对方头像）、长按菜单（引用/复制/撤回）、引用回复；
 * - 群聊：@ 快捷条（点 AI/成员名插入 @）；AI 消息带 AI 徽标。
 */
import { gameKindAppId, isGameKindId } from '@/lib/games/game-kinds';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onlineApi } from '@/lib/online/api';
// v4.9.37 联机一起听统一接受入口（回执卡并入 + 房间入 store → 桥接层切音乐 App）
import { acceptOnlineTogether } from '@/lib/ios/together-online';
import { useOnline } from '@/lib/online/store';
import type { OnlineMsg } from '@/lib/online/types';
import { directKey, groupKey, listenKey, intimacyOf, platformAvatar } from '@/lib/online/types';
import { AvatarImg, ImageViewer, MsgBubble, fmtTime } from './bubbles';
import { loadStickers, loadStickerGroups, type Sticker, type StickerGroup } from '@/lib/ios/stickers';
import { forumData, isPostVisible, resolveAuthor, likesOf, isUserAuthor, type ForumPost } from '@/lib/forum/core';
import { postSnippet, navigateToForumPost } from '@/lib/ios/forum-share';
import { useMusic } from '@/lib/ios/music-store';
import { songArtistText, songCover } from '@/lib/ios/music-api';
import { songPlatform } from '@/lib/ios/music-multi';
import { mtGetSession, mtLoadOrders, mtUidOf, MT_STATUS_LABEL } from '@/lib/ios/meituan-store';
import { tbGetSession, tbLoadOrders, tbUidOf } from '@/lib/ios/taobao-store';
import { useLocalToast, LocalToast } from '@/components/apps/page-toast';
import { useUI } from '@/lib/ios/store';
import { useOnlineCall } from '@/lib/online/call';
// v146 显示设置（同 AI 联系人）：头像形状/时间显示/已读未读，按会话隔离（直聊 on:<uid> / 群 on:g:<gid>）
import { useChatDisplay } from '@/lib/ios/chat-display';
import { ChatDisplaySection } from '@/components/apps/chat-display-settings';
// v141 群语音通话：群聊顶栏一键发起 mesh 多人语音
import { useGroupCall } from '@/lib/online/gcall';
import { startWebSpeechSession, type WebSpeechSession } from '@/lib/ios/web-speech';
import { transcribeAudioBlob } from '@/lib/ios/stt-client';
// v141 消息转发：长按菜单「转发」→ 转发面板（好友/群点选即发）
import ForwardSheet, { isForwardable, type ForwardMsg } from './forward-sheet';
import {
  DecorSheet, LocationPickerSheet, MiniMapModal, loadChatDecor, saveChatDecor,
  useLiveLocationSharing, type ChatDecor,
} from './extras';

const EMOJIS = ['😀','😂','🥰','😭','😡','🤔','😴','🥺','😎','🤗','😅','🙃','😍','😘','🤩','😬','😌','😔','🥵','🤯','😱','🤡','👻','💀','👏','🙏','👍','👎️','🤝','✌️','🫶','❤️','💔','💐','🎉','🎊','🧧','🎵','☕','🍚','🍜','🍰','🍺','🛒','📦','💰','💤','🔥','⭐','🌙'];

/** v137 拍一拍后缀文案（微信同款趣味；空串 = 裸拍） */
const PAT_SUFFIXES = ['', '', '的头像', '的肩膀', '的小脑袋', '的胳膊', '的背', '的良心（好像没有）', '的马屁'];

/** v137 长按菜单可选中的可引用消息 */
function quotableContent(m: OnlineMsg): string | null {
  if (m.recalled) return null;
  if (m.kind === 'text') return m.content.slice(0, 120) || null;
  if (m.kind === 'voice') return `[语音] ${Math.round(Number(m.payload.dur ?? 0))}"`;
  if (m.kind === 'sticker') return `[贴纸] ${m.payload.meaning ?? ''}`;
  if (m.kind === 'image') return '[图片]';
  if (m.kind === 'song') return `[音乐] 《${m.payload.songName ?? ''}》`;
  if (m.kind === 'forumcard') return `[X论坛帖子] ${m.payload.snippet ?? ''}`;
  return null;
}

async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const max = 1280;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.72);
}

export interface ChatTarget {
  convType: 'direct' | 'group' | 'listen';
  convKey: string;
  /** direct：对方 userId；group：群 id；listen：房间 id */
  targetId: string;
}

/** v135 卡片详情弹层视图（礼物/亲属卡/分享卡共用） */
interface CardDetailView {
  icon: string;
  title: string;
  sub?: string;
  image?: string;
  rows: Array<[string, string]>;
  note?: string;
  /** 亲属卡：赠送人可收回（status=active 且我是赠送人） */
  cardId?: string;
  canReturn?: boolean;
}

export function OnlineChatPage({ target, onBack, onOpenGroupInfo, onEnterListen }: {
  target: ChatTarget;
  onBack: () => void;
  onOpenGroupInfo?: (groupId: string) => void;
  onEnterListen?: (roomId: string) => void;
}) {
  const me = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const groups = useOnline((s) => s.groups);
  const msgsMap = useOnline((s) => s.msgs);
  const loadHistory = useOnline((s) => s.loadHistory);
  const loadMoreHistory = useOnline((s) => s.loadMoreHistory);
  const appendMsg = useOnline((s) => s.appendMsg);
  const setOpenConv = useOnline((s) => s.setOpenConv);
  const refreshWallet = useOnline((s) => s.refreshWallet);
  const wallet = useOnline((s) => s.wallet);
  // v134：输入中（瞬时）+ 已读回执（持久）
  const typingMap = useOnline((s) => s.typing);
  const peerReadAtMap = useOnline((s) => s.peerReadAt);
  const [toastMsg, toast] = useLocalToast();

  const [input, setInput] = useState('');
  const [panel, setPanel] = useState<'none' | 'emoji' | 'plus'>('none');
  const [sending, setSending] = useState(false);
  const [imageViewer, setImageViewer] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'none' | 'redpacket' | 'transfer' | 'familycard' | 'mtshare' | 'tbgift' | 'express' | 'forum' | 'music' | 'contact'>('none');
  /** v141 名片推荐：点开名片卡 → 资料预览弹层（可加好友） */
  const [cardProfile, setCardProfile] = useState<{ userId: string; nickname: string; avatar: string; signature?: string; searchCode?: string; account?: string } | null>(null);
  const [profileSent, setProfileSent] = useState(false);
  const [rpAmount, setRpAmount] = useState('');
  const [rpNote, setRpNote] = useState('');
  /** 拼手气红包（群聊）：normal = 整包先到先得；lucky = 随机拆 N 份每人限领一份 */
  const [rpMode, setRpMode] = useState<'normal' | 'lucky'>('lucky');
  const [rpCount, setRpCount] = useState('3');
  /** 群转账目标（群内真人成员行 id + 名称） */
  const [transferTarget, setTransferTarget] = useState<{ rowId: string; name: string } | null>(null);
  const [fcLimit, setFcLimit] = useState('');
  const [fcRelation, setFcRelation] = useState('');
  /** v142 统一钱包支付方式：'wallet' = 微信零钱（服务端统一账户）；'family:<id>' = 我收到的亲属卡
   *  （对方送我的亲属卡代付——消费由赠卡人买单，不动我的零钱；服务端校验月额度） */
  const [payFrom, setPayFrom] = useState('wallet');
  /** v142 支付方式候选：我收到的可用亲属卡（生效中且本月有剩余额度——用它付款由赠卡人买单） */
  const usableFamilyCards = (wallet?.familyCards ?? []).filter((fc) => fc.monthlyLimit - fc.used > 0.005);
  const [busyCard, setBusyCard] = useState<string | null>(null);
  /** v135 美团弹层模式：gift=送给TA（收方点卡片收下闭环）/ share=分享订单动态 */
  const [mtMode, setMtMode] = useState<'gift' | 'share'>('gift');
  /** v135 礼物留言（美团送TA / 淘宝礼物附的一句话） */
  const [giftNote, setGiftNote] = useState('');
  /** v135 卡片详情弹层（亲属卡用量 / 礼物内容 / 分享卡详情 / 论坛帖全文） */
  const [cardDetail, setCardDetail] = useState<CardDetailView | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  /** v137 引用回复：待引用的消息（发送后清除；输入区上方常驻引用条） */
  const [quote, setQuote] = useState<{ id: string; name: string; content: string } | null>(null);
  /** v137 长按菜单：当前操作的消息（null = 关闭） */
  const [menuMsg, setMenuMsg] = useState<OnlineMsg | null>(null);
  /** v141 转发面板：待转发的消息快照（null = 关闭） */
  const [fwdMsg, setFwdMsg] = useState<ForwardMsg | null>(null);
  /** v137 贴纸面板：同款表情包（我的表情 + 微信表情 + 内置包）分组选择 */
  const [stickerGroupId, setStickerGroupId] = useState('my');
  const [stickerTick, setStickerTick] = useState(0);
  // ---- v138 新增状态 ----
  /** 位置选择器弹层 */
  const [locSheet, setLocSheet] = useState(false);
  /** 地图查看弹层（双方实时位置点集） */
  const [mapView, setMapView] = useState<Array<{ lat: number; lng: number; name: string; avatar?: string; live?: boolean }> | null>(null);
  /** 聊天装饰（背景/气泡色；本机每会话独立） */
  const [decor, setDecor] = useState<ChatDecor>({});
  const [decorSheet, setDecorSheet] = useState(false);
  /** v146 显示设置弹层（头像形状/时间显示/已读未读——同 AI 联系人「显示设置」区块） */
  const [displaySheet, setDisplaySheet] = useState(false);
  /** 语音转文字（msgId → 转写文本；含长按旧语音转写结果） */
  const [voiceTexts, setVoiceTexts] = useState<Record<string, string>>({});
  const [voiceBusy, setVoiceBusy] = useState<string | null>(null);
  /** 窗口渲染条数（超长会话先渲最近 N 条，滚顶扩窗；v138 流畅度优化） */
  const [renderCount, setRenderCount] = useState(60);
  /** 实时位置共享中（发出 live 位置后开启；离开聊天页自动停） */
  const [liveSharing, setLiveSharing] = useState(false);
  /** 录音实时转写会话（Web Speech 与 MediaRecorder 并行；微信同款「语音自动带文字」） */
  const speechRef = useRef<WebSpeechSession | null>(null);
  const speechTextRef = useRef('');
  const failedSends = useOnline((st) => st.failedSends);
  const retryFailed = useOnline((st) => st.retryFailed);
  const dropFailed = useOnline((st) => st.dropFailed);
  const startCall = useOnlineCall((st) => st.startCall);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickBottom = useRef(true);
  /** v134 输入中：上次上报时间（3s 节流，避免每键一请求） */
  const lastTypingSent = useRef(0);

  const group = target.convType === 'group' ? groups.find((g) => g.id === target.targetId) : undefined;
  const peer = target.convType === 'direct' ? friends.find((f) => f.userId === target.targetId) : undefined;
  // v149 对讲语音帧不显示在聊天界面（通话说的话只留在通话页；store 保留供通话页播放）
  const msgs = (msgsMap[target.convKey] ?? []).filter((m) => !m.payload?.walkie);
  const myUserId = me?.userId ?? '';

  const title = target.convType === 'group' ? (group?.name ?? '群聊') : target.convType === 'listen' ? '一起听 · 聊天' : (peer?.nickname ?? '聊天');
  // v146 显示设置（同 AI 联系人）：按会话隔离的存取键——直聊用来源 App 槽位（微信里加的在微信、
  // QQ 里加的在 QQ，与 im-bridge 伪造联系人同一口径 on:<uid>）；群/一起听固定微信槽位
  const displayApp = (target.convType === 'direct' ? (peer?.srcApp ?? 'wx') : 'wx') as 'wx' | 'qq';
  const displayKey =
    target.convType === 'direct' ? `on:${target.targetId}` : target.convType === 'group' ? `on:g:${target.targetId}` : `on:l:${target.targetId}`;
  const chatDisplay = useChatDisplay(displayApp, displayKey);
  /** v146 已读回执位（仅单聊有 peerReadAt；群/一起听不显示已读状态） */
  const peerReadAt = target.convType === 'direct' ? (peerReadAtMap[target.convKey] ?? 0) : undefined;
  /** v134 输入中：本会话 4.5s 内有对端输入事件 → 副标题临时换成「正在输入」 */
  const typingEntry = typingMap[target.convKey];
  const peerTypingNow = typingEntry && Date.now() - typingEntry.at < 4500 ? typingEntry : null;
  /** v134 亲密度：单聊副标题追加档位名（一面之缘/点头之交/…/灵魂共鸣） */
  const intim = peer ? intimacyOf(peer.msgCount) : null;
  /** v136 批次四：对方正在听的歌（60s 窗口内有效） */
  const peerNowPlaying = peer?.nowPlaying ? peer.nowPlaying.split('|') : null;
  const subtitle =
    target.convType === 'group'
      ? `${group?.members.length ?? 0} 人`
      : peer?.online
        ? `在线${intim ? ` · 亲密度 ${intim.name}` : ''}${peerNowPlaying ? ` · 正在听《${peerNowPlaying[0]}》` : ''}`
        : peer
          ? `离线${intim ? ` · 亲密度 ${intim.name}` : ''}`
          : '';

  useEffect(() => {
    void loadHistory(target.convKey);
    setOpenConv(target.convKey);
    return () => setOpenConv(null);
  }, [target.convKey, loadHistory, setOpenConv]);

  // v134 已读回执：进页 + 每次消息数变化（含新来信）→ 服务端落已读位（SSE 通知对端；限频轻量）
  useEffect(() => {
    void onlineApi.markRead(target.convKey).catch(() => undefined);
  }, [target.convKey, msgs.length]);

  useEffect(() => {
    if (stickBottom.current) bottomRef.current?.scrollIntoView({ behavior: msgs.length > 30 ? 'auto' : 'smooth' });
  }, [msgs.length, target.convKey]);

  // v138：进会话加载本机装饰 + 重置渲染窗口 + 读取已展开的转文字缓存（防重挂丢失）
  useEffect(() => {
    setDecor(loadChatDecor(target.convKey));
    setRenderCount(60);
  }, [target.convKey]);

  // v138 实时位置共享（15s/次；仅聊天页打开期间）
  useLiveLocationSharing(
    target.convKey,
    target.convType === 'direct' ? target.targetId : target.targetId,
    liveSharing && (target.convType === 'direct' || target.convType === 'group'),
  );

  const onScroll = (): void => {
    const el = listRef.current;
    if (!el) return;
    stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    // v138 窗口渲染：滚到顶部 → 先扩本地渲染窗（+60 条零延迟），历史不够再拉服务端
    if (el.scrollTop < 80) {
      if (renderCount < msgs.length) setRenderCount((c) => c + 60);
      else if (msgs.length >= 40) void loadMoreHistory(target.convKey);
    }
  };

  const send = useCallback(
    async (payload: { kind?: string; content?: string; payload?: Record<string, unknown> }) => {
      if (sending) return;
      setSending(true);
      try {
        const res = await onlineApi.send({
          convType: target.convType,
          ...(target.convType === 'direct' ? { peerId: target.targetId } : target.convType === 'group' ? { groupId: target.targetId } : { roomId: target.targetId }),
          ...payload,
        });
        appendMsg(res.message);
        stickBottom.current = true;
      } catch (e) {
        const err = String((e as Error).message || '发送失败');
        toast?.(err);
        // v138 失败重试队列：失败消息落本地（红感叹号行），点重试/SSE 重连自动补发
        useOnline.getState().pushFailed({
          convKey: target.convKey,
          convType: target.convType,
          targetId: target.targetId,
          kind: String(payload.kind ?? 'text'),
          content: String(payload.content ?? ''),
          payload: (payload.payload ?? {}) as Record<string, unknown>,
          error: err,
        });
      } finally {
        setSending(false);
      }
    },
    [sending, target, appendMsg, toast],
  );

  const sendText = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    const q = quote;
    setQuote(null);
    void send({ kind: 'text', content: text, ...(q ? { payload: { quote: q } } : {}) });
  }, [input, quote, send]);

  /** v137 拍一拍：双击对方头像 → 发 pat 消息（随机后缀；目标名单聊=对方昵称、群=成员名） */
  const sendPat = useCallback(
    (m: OnlineMsg) => {
      if (m.senderKind !== 'user') return;
      const targetName = target.convType === 'direct' ? (peer?.nickname ?? '对方') : m.senderName;
      const suffix = PAT_SUFFIXES[Math.floor(Math.random() * PAT_SUFFIXES.length)] ?? '';
      void send({ kind: 'pat', payload: { patTarget: targetName, patText: suffix } });
    },
    [send, target.convType, peer],
  );

  const pickImage = async (file: File): Promise<void> => {
    try {
      const img = await compressImage(file);
      await send({ kind: 'image', payload: { img } });
    } catch {
      toast?.('图片处理失败');
    }
  };

  // ---- v136 批次二：语音消息（按住说话，松开发送，上滑取消；≤60s） ----
  const [voiceMode, setVoiceMode] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [emojiTab, setEmojiTab] = useState<'emoji' | 'sticker'>('emoji');
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef(0);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recCancelRef = useRef(false);
  const holdYRef = useRef(0);

  /** 录音结束（松开→发送；上滑/取消→丢弃） */
  const stopRec = useCallback(
    (cancel: boolean) => {
      recCancelRef.current = cancel;
      // v138 实时转写会话收尾：取消→丢弃；正常→停会话留文本（onstop 里随语音一起发）
      if (cancel) {
        speechRef.current?.abort();
        speechRef.current = null;
        speechTextRef.current = '';
      } else {
        void speechRef.current?.stop().then((text) => {
          if (text) speechTextRef.current = text;
        }).catch(() => undefined);
        speechRef.current = null;
      }
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setRecording(false);
      try {
        recRef.current?.stop();
      } catch {
        /* 已停 */
      }
      recRef.current = null;
    },
    [],
  );

  const startRec = useCallback(async (): Promise<void> => {
    if (recording) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast?.('此环境不支持录音');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24_000 } : undefined);
      chunksRef.current = [];
      // v138 录音实时转写（Web Speech 与 MediaRecorder 共享麦克风，微信同款语音自带文字）
      speechTextRef.current = '';
      speechRef.current = startWebSpeechSession({
        onPartial: (text) => {
          speechTextRef.current = text;
        },
      });
      rec.ondataavailable = (e): void => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const dur = (Date.now() - recStartRef.current) / 1000;
        const cancelled = recCancelRef.current;
        if (cancelled) return;
        if (dur < 0.8) {
          toast?.('说话时间太短');
          return;
        }
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 540_000) {
          toast?.('语音太长，发不出去（最长 60 秒）');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (!dataUrl.startsWith('data:audio/')) {
            toast?.('录音格式异常');
            return;
          }
          // v138：带实时转写文本（有则随语音一起发；对端气泡下方直接可读）
          const transcript = speechTextRef.current.slice(0, 300);
          void send({ kind: 'voice', payload: { voice: dataUrl, dur: Math.min(dur, 60), ...(transcript ? { transcript } : {}) } });
        };
        reader.onerror = () => toast?.('录音读取失败');
        reader.readAsDataURL(blob);
      };
      recRef.current = rec;
      recStartRef.current = Date.now();
      recCancelRef.current = false;
      setRecSec(0);
      rec.start(250);
      setRecording(true);
      recTimerRef.current = setInterval(() => {
        const s = (Date.now() - recStartRef.current) / 1000;
        setRecSec(s);
        if (s >= 60) stopRec(false);
      }, 200);
    } catch {
      toast?.('麦克风不可用（请授权录音权限）');
    }
  }, [recording, send, stopRec, toast]);

  useEffect(() => {
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    try {
      recRef.current?.stop();
    } catch {
      /* 卸载时已停 */
    }
  }, []);

  // v137 同款表情包：贴纸面板每次打开重读落盘（微信里新收藏的表情立即可用）
  useEffect(() => {
    if (panel === 'emoji' && emojiTab === 'sticker') setStickerTick((v) => v + 1);
  }, [panel, emojiTab]);

  // ---- 卡片动作 ----
  /** v135 拉服务端卡片详情（亲属卡用量 / 礼物内容）→ 弹层 */
  const showCardDetail = async (cardId: string): Promise<void> => {
    setDetailBusy(true);
    try {
      const { detail } = await onlineApi.cardDetail(cardId);
      if (detail.type === 'familycard') {
        setCardDetail({
          icon: '💜',
          title: `亲属卡 · ${detail.relation || '亲人'}`,
          sub: detail.status === 'active' ? '生效中 · 对方在线消费由你的零钱按月额度代付' : '已停止',
          rows: [
            ['赠送人', detail.fromName || '好友'],
            ['每月额度', `¥${(detail.monthlyLimit ?? 0).toFixed(0)}`],
            ['本月已用', `¥${(detail.usedThisMonth ?? 0).toFixed(2)}`],
            ...(detail.note ? [['留言', detail.note] as [string, string]] : []),
          ],
          cardId,
          canReturn: detail.fromUserId === myUserId && detail.status === 'active',
        });
      } else if (detail.type === 'gift') {
        const srcName = detail.source === 'taobao' ? '淘宝' : '美团';
        setCardDetail({
          icon: '🎁',
          title: detail.title || '礼物',
          sub: `${srcName}礼物 · ${detail.status === 'received' ? `已收下${detail.claimedBy ? ' · ' + detail.claimedBy : ''}` : '待收下'}`,
          image: detail.image || undefined,
          rows: [
            ['来自', detail.fromName || '好友'],
            ...(detail.countLabel ? [['内容', detail.countLabel] as [string, string]] : []),
            ...(detail.giftDetail ? [['明细', detail.giftDetail] as [string, string]] : []),
            ...(detail.amount > 0 ? [['价值', `¥${detail.amount.toFixed(2)}`] as [string, string]] : []),
          ],
          note: detail.note || undefined,
        });
      }
    } catch (e) {
      toast?.((e as Error).message);
    } finally {
      setDetailBusy(false);
    }
  };

  const openCard = async (m: OnlineMsg): Promise<void> => {
    const p = m.payload;
    // v4.9.57 游戏邀请卡（机主令「点击卡片自动进入房间界面」）：接受邀请 → 直接进游戏房间
    if (m.kind === 'gamecard') {
      const roomId = String(p.roomId ?? '');
      if (!roomId) return;
      try {
        const r = await onlineApi.gameAccept(roomId);
        if (r.room) useOnline.getState().setGameRoom(r.room);
        useUI.getState().switchToApp(gameKindAppId(p.gameKind));
      } catch (e) {
        toast?.((e as Error).message);
      }
      return;
    }
    if (m.kind === 'listeninvite') {
      const roomId = String(p.roomId ?? '');
      if (p.status === 'accepted' || m.senderId === myUserId) {
        onEnterListen?.(roomId);
      } else if (p.status === 'pending') {
        try {
          // v4.9.37 统一接受入口：回执卡并入 + 房间写回 store（桥接层自动切音乐 App 进一起听界面）
          await acceptOnlineTogether(roomId);
          onEnterListen?.(roomId);
        } catch (e) {
          toast?.((e as Error).message);
        }
      }
      return;
    }
    // v135 亲属卡：点开详情弹层（额度用量 + 赠送人可收回）
    if (m.kind === 'familycard') {
      const cardId = String(p.cardId ?? '');
      if (cardId) await showCardDetail(cardId);
      else toast?.('亲属卡 · ' + (p.relation || '亲人') + ' · 每月 ¥' + Number(p.monthlyLimit ?? 0).toFixed(0));
      return;
    }
    // v135 礼物卡（美团送TA/淘宝礼物）：收方点「收下」闭环；发方/已收下 → 看详情
    if (m.kind === 'giftcard') {
      const cardId = String(p.cardId ?? '');
      if (!cardId) {
        toast?.('🎁 ' + (p.title ?? '礼物'));
        return;
      }
      if (m.senderId !== myUserId && p.status === 'pending') {
        setBusyCard(cardId);
        try {
          const r = await onlineApi.cardClaim(cardId);
          toast?.(`🎁 已收下「${r.title}」`);
          void refreshWallet();
        } catch (e) {
          toast?.((e as Error).message);
        } finally {
          setBusyCard(null);
        }
        return;
      }
      if (m.senderId === myUserId && p.status === 'pending') {
        toast?.('等待对方收下…');
        return;
      }
      await showCardDetail(cardId);
      return;
    }
    // v137 论坛帖卡：发方（帖子在自己本机论坛库）→ 跳论坛 App 直达帖子；
    // 收方没有发方的论坛库 → 弹层看快照全文
    if (m.kind === 'forumcard') {
      if (m.senderId === myUserId) {
        navigateToForumPost(String(p.pid ?? ''));
        return;
      }
      setCardDetail({
        icon: '𝕏',
        title: `${p.author || 'X用户'}的帖子`,
        sub: 'X论坛 · 好友分享',
        rows: [
          ['正文', String(p.body || p.snippet || '（无正文）')],
          ['互动', `♥ ${Number(p.likes ?? 0)} 赞 · 💬 ${Number(p.commentCount ?? 0)} 评论`],
          ...(Number(p.mediaCount ?? 0) > 0 ? [['配图', `${Number(p.mediaCount)} 张`] as [string, string]] : []),
        ],
      });
      return;
    }
    // v138 位置卡：点开地图查看（实时位置 = 双方最新 live 点集）
    if (m.kind === 'location') {
      const pts: Array<{ lat: number; lng: number; name: string; live?: boolean }> = [];
      const clickedLive = m.payload.live === true;
      if (clickedLive) {
        // 双方各自最后一条 live 位置（含本条）
        const lives = msgs.filter((x) => x.kind === 'location' && x.payload.live === true && !x.recalled);
        const bySender = new Map<string, OnlineMsg>();
        for (const x of lives) bySender.set(x.senderId, x);
        for (const x of bySender.values()) {
          pts.push({
            lat: Number(x.payload.lat ?? 0),
            lng: Number(x.payload.lng ?? 0),
            name: x.senderId === myUserId ? '我的位置' : `${x.senderName}的位置`,
            live: true,
          });
        }
      }
      if (pts.length === 0) {
        pts.push({
          lat: Number(m.payload.lat ?? 0),
          lng: Number(m.payload.lng ?? 0),
          name: m.senderId === myUserId ? '我的位置' : `${m.senderName}的位置`,
        });
      }
      setMapView(pts);
      return;
    }
    // v138 通话卡：点按重拨（单聊好友）
    if (m.kind === 'callcard') {
      if (target.convType === 'direct' && peer) {
        void startCall(
          { userId: peer.userId, nickname: peer.nickname, avatar: peer.avatar },
          m.payload.media === 'video' ? 'video' : 'voice',
        ).catch((e: Error) => toast?.(String((e as Error).message || e)));
      }
      return;
    }
    // v135 分享卡（美团/快递/淘宝订单动态）：本地弹层看全量信息
    if (m.kind === 'sharecard') {
      // v141 联系人名片：点开资料预览（已是好友 → 发消息提示；否则一键加好友）
      if (p.card && typeof p.card === 'object') {
        const c = p.card as { userId?: string; nickname?: string; avatar?: string; signature?: string; searchCode?: string; account?: string };
        if (!c.userId) return;
        setProfileSent(false);
        setCardProfile({ userId: c.userId, nickname: c.nickname ?? '玩家', avatar: c.avatar ?? '', signature: c.signature, searchCode: c.searchCode, account: c.account });
        return;
      }
      const tag = String(p.tag ?? '分享');
      setCardDetail({
        icon: tag === '快递' ? '🚚' : tag === '美团' ? '🍱' : '📦',
        title: String(p.title ?? '分享'),
        sub: String(p.subtitle ?? ''),
        image: String(p.image ?? '') || undefined,
        rows: [
          ['类型', tag === '快递' ? (p.inTransit ? '快递 · 在途' : '快递 · 已签收') : `${tag} · 订单动态`],
          ...(p.orderId ? [['订单号', String(p.orderId)] as [string, string]] : []),
        ],
      });
      return;
    }
    const cardId = String(p.cardId ?? '');
    if (!cardId) return;
    if (m.senderId === myUserId) {
      toast?.(m.kind === 'redpacket' ? '等待对方领取…' : '等待对方接收…');
      return;
    }
    setBusyCard(cardId);
    try {
      // v146 响应即并入：领取回包携带最新卡片消息 + 凭据卡，直接 appendMsg（按 id 替换）——
      // 不再单靠 SSE 'card' 帧（丢帧时旧 pending 会把已收款打回待收款）
      const absorb = (r: { message?: OnlineMsg | null; receipt?: OnlineMsg | null }): void => {
        if (r?.message) useOnline.getState().appendMsg(r.message);
        if (r?.receipt) useOnline.getState().appendMsg(r.receipt);
      };
      if (m.kind === 'redpacket') {
        const r = await onlineApi.cardOpen(cardId);
        absorb(r);
        toast?.(`🧧 已领取红包 ¥${Number(r.amount ?? 0).toFixed(2)}`);
      } else if (m.kind === 'transfer') {
        const r = await onlineApi.cardAccept(cardId);
        absorb(r);
        toast?.(`已收款 ¥${Number(r.amount ?? 0).toFixed(2)}`);
      }
      void refreshWallet();
    } catch (e) {
      toast?.((e as Error).message);
    } finally {
      setBusyCard(null);
    }
  };

  const recallMsg = async (m: OnlineMsg): Promise<void> => {
    try {
      await onlineApi.recall(m.id);
    } catch (e) {
      toast?.((e as Error).message);
    }
  };

  // ---- 分享数据源 ----
  const mtOrders = useMemo(() => {
    try {
      const session = mtGetSession();
      if (!session) return [];
      return mtLoadOrders(mtUidOf(session))
        .filter((o) => o.status !== 'pendingPay' && o.status !== 'canceled')
        .slice(0, 6);
    } catch {
      return [];
    }
  }, [sheet]);

  const tbOrders = useMemo(() => {
    try {
      const session = tbGetSession();
      if (!session) return [];
      return tbLoadOrders(tbUidOf(session))
        .filter((o) => o.status === 'completed' || o.status === 'shipped')
        .slice(0, 6);
    } catch {
      return [];
    }
  }, [sheet]);

  /** 在途快递：淘宝已发货且有物流轨迹的订单（分享物流动态用） */
  const expressOrders = useMemo(() => {
    try {
      const session = tbGetSession();
      if (!session) return [];
      return tbLoadOrders(tbUidOf(session))
        .filter((o) => (o.status === 'shipped' || o.status === 'completed') && o.track.length > 0)
        .slice(0, 6);
    } catch {
      return [];
    }
  }, [sheet]);

  // ---- v137 分享数据源：同款表情包 / 论坛帖子 / 歌曲 ----
  /** 同款表情包：与微信 AI 聊天同源（我的表情 + 微信表情 + 内置包，面板打开时重读落盘） */
  const stickerGroups: StickerGroup[] = useMemo(() => {
    void stickerTick;
    return loadStickerGroups('wx');
  }, [stickerTick]);
  const stickers: Sticker[] = useMemo(() => {
    void stickerTick;
    return loadStickers('wx');
  }, [stickerTick]);
  /** 当前分组下的贴纸（内置微信表情小图 8 列、其余大图 4 列，对齐微信面板） */
  const groupStickers = useMemo(
    () => stickers.filter((s) => (s.groupId ?? 'my') === stickerGroupId),
    [stickers, stickerGroupId],
  );

  /** 论坛帖子源：我发的主帖在前 + 近期其他帖（分享给好友；快照落 payload） */
  const forumPosts = useMemo(() => {
    if (sheet !== 'forum') return [];
    const d = forumData();
    const now = Date.now();
    const top = d.posts.filter((p) => p.replyTo === null && isPostVisible(p, now));
    const mine = top.filter((p) => isUserAuthor(p.authorKey)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
    const mineIds = new Set(mine.map((p) => p.id));
    const rest = top.filter((p) => !mineIds.has(p.id)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 22);
    return [...mine, ...rest];
  }, [sheet]);

  /** 论坛帖快照 payload（收方没有发方的本地论坛库——快照即全部信息） */
  const forumPayloadOf = (p: ForumPost): Record<string, unknown> => {
    const d = forumData();
    return {
      pid: p.id,
      author: resolveAuthor(p.authorKey).name,
      snippet: postSnippet(p, 100),
      body: p.content.split(/\s+/).join(' ').slice(0, 600),
      likes: likesOf(p),
      commentCount: d.posts.filter((x) => x.replyTo === p.id).length,
      mediaCount: (p.media?.length ?? 0),
    };
  };

  /** 歌曲源：最近播放（去重）+ 正在播（分享给好友；songId+platform 为公共曲库 id） */
  const musicHistory = useMusic((s) => s.history);
  const currentSong = useMusic((s) => s.current);
  const shareSongs = useMemo(() => {
    if (sheet !== 'music') return [];
    const out: Array<{ id: number; name: string; artist: string; cover: string; platform: string }> = [];
    const seen = new Set<number>();
    const push = (s: { id: number; name: string } | null): void => {
      if (!s || !s.id || seen.has(s.id)) return;
      seen.add(s.id);
      out.push({
        id: s.id,
        name: s.name,
        artist: songArtistText(s as never),
        cover: songCover(s as never),
        platform: songPlatform(s as never),
      });
    };
    if (currentSong) push(currentSong);
    for (const h of musicHistory) push(h.song);
    return out.slice(0, 16);
  }, [sheet, musicHistory, currentSong]);

  /** 群转账可选目标：群内真人成员（排除自己） */
  const transferTargets = useMemo(() => {
    if (target.convType !== 'group' || !group) return [];
    return group.members.filter((m) => m.kind === 'user' && m.userId && m.userId !== myUserId);
  }, [target.convType, group, myUserId]);

  const canListen = target.convType === 'direct' && !!peer;
  // 资金卡/分享只支持单聊与群聊（一起听房间仅文本/图片）
  const canCards = target.convType === 'direct' || target.convType === 'group';

  // v138 聊天装饰：纯色/渐变背景或自定义图片（本机生效）
  const decorStyle: React.CSSProperties = {};
  if (decor.bg) {
    if (decor.bg.startsWith('url(')) {
      decorStyle.backgroundImage = decor.bg;
      decorStyle.backgroundSize = 'cover';
      decorStyle.backgroundPosition = 'center';
    } else {
      decorStyle.background = decor.bg;
    }
  }

  return (
    <div className="relative flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]" style={decorStyle}>
      <LocalToast msg={toastMsg} />
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 border-b border-black/[0.06] bg-white/95 px-2 pb-2 pt-11 backdrop-blur dark:border-white/10 dark:bg-[#1C1C1E]">
        <button type="button" className="rounded-full p-1.5 text-neutral-600 dark:text-neutral-300" onClick={onBack} aria-label="返回">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="min-w-0 flex-1 text-center">
          <div className="truncate text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">{title}</div>
          {peerTypingNow ? (
            /* v134 输入中：副标题临时替换为「正在输入」（瞬时事件，4.5s 自动过期） */
            <div className="animate-pulse text-[10px] text-emerald-500">
              {target.convType === 'direct' ? '对方正在输入…' : `${peerTypingNow.name} 正在输入…`}
            </div>
          ) : (
            subtitle && <div className={`text-[10px] ${peer?.online ? 'text-emerald-500' : 'text-neutral-400'}`}>{subtitle}</div>
          )}
        </div>
        {/* v138 真人通话：语音/视频呼叫（单聊好友）；聊天装饰入口（所有会话） */}
        {/* v141 群语音：群聊顶栏一键发起 mesh 多人语音（通话中则直接进房） */}
        {target.convType === 'group' && (
          <button
            type="button"
            aria-label="群语音通话"
            className="rounded-full p-1.5 text-neutral-600 active:bg-black/5 dark:text-neutral-300 dark:active:bg-white/10"
            onClick={() => {
              const g = useGroupCall.getState();
              if (g.call) {
                // 已在通话中（本群或他群）→ 已在房直接提示；未入房则加入
                if (g.inRoom) {
                  toast?.('你已在群语音通话中');
                  return;
                }
                void g.joinGroupCall(g.call.id).catch((e: Error) => toast?.(String((e as Error).message || e)));
                return;
              }
              void g.startGroupCall(target.targetId).catch((e: Error) => toast?.(String((e as Error).message || e)));
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z" /><path d="M18 5a3 3 0 013 3" /><path d="M21.5 2.5A7 7 0 0124 8" /></svg>
          </button>
        )}
        {target.convType === 'direct' && peer && (
          <>
            <button
              type="button"
              aria-label="语音通话"
              className="rounded-full p-1.5 text-neutral-600 active:bg-black/5 dark:text-neutral-300 dark:active:bg-white/10"
              onClick={() => {
                void startCall({ userId: peer.userId, nickname: peer.nickname, avatar: peer.avatar }, 'voice')
                  .catch((e: Error) => toast?.(String((e as Error).message || e)));
              }}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z" /></svg>
            </button>
            <button
              type="button"
              aria-label="视频通话"
              className="rounded-full p-1.5 text-neutral-600 active:bg-black/5 dark:text-neutral-300 dark:active:bg-white/10"
              onClick={() => {
                void startCall({ userId: peer.userId, nickname: peer.nickname, avatar: peer.avatar }, 'video')
                  .catch((e: Error) => toast?.(String((e as Error).message || e)));
              }}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="聊天背景"
          className="rounded-full p-1.5 text-neutral-600 active:bg-black/5 dark:text-neutral-300 dark:active:bg-white/10"
          onClick={() => setDecorSheet(true)}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="13.5" cy="6.5" r="2.5" /><path d="M12 21a9 9 0 110-18c1.6 0 3.1.4 4.4 1.2" /><path d="M21 15l-4.8-1.6a2 2 0 00-2.1.5l-2 2a16 16 0 01-6-6l2-2a2 2 0 00.5-2.1L8 3" /></svg>
        </button>
        {target.convType === 'group' ? (
          <button type="button" className="rounded-full p-1.5 text-neutral-600 dark:text-neutral-300" onClick={() => onOpenGroupInfo?.(target.targetId)} aria-label="群信息">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3.2" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" /></svg>
          </button>
        ) : canListen ? (
          <button
            type="button"
            className="rounded-full px-2 py-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400"
            onClick={async () => {
              try {
                // 服务端建房间 + 自动落邀请卡片消息 + 对端弹窗，无需再手动发消息
                await onlineApi.listenInvite(target.targetId);
                toast?.('邀请已发出，等对方接受');
                setPanel('none');
              } catch (e) {
                toast?.((e as Error).message);
              }
            }}
          >
            一起听
          </button>
        ) : <span className="w-8" />}
        {/* v146 显示设置入口（···）：头像形状 / 时间显示 / 已读未读（同 AI 联系人「显示设置」） */}
        <button
          type="button"
          aria-label="聊天设置"
          data-testid="online-chat-settings-entry"
          className="rounded-full p-1.5 text-neutral-600 active:bg-black/5 dark:text-neutral-300 dark:active:bg-white/10"
          onClick={() => setDisplaySheet(true)}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
        </button>
      </div>

      {/* 消息列表 */}
      <div ref={listRef} className="flex-1 overflow-y-auto overscroll-contain py-2" onScroll={onScroll}>
        {msgs.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-neutral-400">
            <span className="text-3xl">💬</span>
            <span className="text-[13px]">
              {target.convType === 'group' ? '在群里说点什么吧，AI 也会参与哦' : '和真人好友开始聊天吧'}
            </span>
          </div>
        )}
        {/* v138 窗口渲染：先渲最近 renderCount 条（滚顶扩窗 + 拉历史），几千条会话也流畅 */}
        {msgs.length > renderCount && (
          <div className="py-2 text-center text-[10px] text-neutral-400">上滑加载更早的消息（{msgs.length - renderCount} 条）</div>
        )}
        {msgs.slice(-renderCount).map((m) => {
          const i = msgs.indexOf(m);
          const prev = msgs[i - 1];
          const showDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const fromMe = m.senderKind === 'user' && m.senderId === myUserId;
          return (
            <div key={m.id}>
              {showDay && (
                <div className="my-2 text-center text-[10px] text-neutral-400">{fmtTime(m.createdAt).split(' ')[0] === '昨天' ? '昨天' : new Date(m.createdAt).toLocaleDateString('zh-CN')}</div>
              )}
              <MsgBubble msg={m} fromMe={fromMe} isGroup={target.convType === 'group'} myUserId={myUserId} onOpenImage={setImageViewer} onOpenCard={(mm) => void openCard(mm)} onPat={sendPat} onLongPress={(mm) => setMenuMsg(mm)} voiceTexts={voiceTexts} myBubbleColor={decor.bubble} display={chatDisplay} peerReadAt={peerReadAt} />
            </div>
          );
        })}
        {/* v138 发送失败重试行：红色感叹号 + 重试/删除（SSE 重连也会自动补发） */}
        {(failedSends[target.convKey] ?? []).map((f) => (
          <div key={f.localId} className="flex items-start justify-end gap-2 px-3 py-1.5">
            <div className="flex flex-col items-end">
              <div className="max-w-[75%] rounded-2xl rounded-tr-md bg-[#95EC69]/60 px-3 py-2 text-[15px] leading-relaxed text-neutral-500 dark:bg-[#0A7A43]/50 dark:text-neutral-300">
                {f.kind === 'text' ? f.content || '（空）' : `[${f.kind === 'voice' ? '语音' : f.kind === 'image' ? '图片' : '消息'}]`}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-red-500">
                <span>{f.error}</span>
                <button type="button" className="font-medium text-emerald-600 dark:text-emerald-400" onClick={() => void retryFailed(target.convKey, f.localId)}>重试</button>
                <button type="button" className="text-neutral-400" onClick={() => dropFailed(target.convKey, f.localId)}>删除</button>
              </div>
            </div>
            <span className="mt-1 select-none text-[18px] leading-none text-red-500" title="发送失败">!</span>
          </div>
        ))}
        {/* v134 已读回执（单聊）：我的末条实质消息 → 已读（对端已读位晚于该消息）/ 送达；
            群聊不显示（对齐微信；服务端已读位已为群预留） */}
        {target.convType === 'direct' && (() => {
          const myLast = [...msgs].reverse().find((m) => m.senderKind === 'user' && m.senderId === myUserId && !m.recalled);
          if (!myLast) return null;
          const readMs = peerReadAtMap[target.convKey] ?? 0;
          const read = readMs >= Date.parse(myLast.createdAt);
          return (
            <div className="px-4 pb-1 text-right text-[10px] text-neutral-400">
              {read ? <span className="text-emerald-500">已读</span> : '送达'}
            </div>
          );
        })()}
        <div ref={bottomRef} />
      </div>

      {/* 群 @ 快捷条 */}
      {target.convType === 'group' && group && group.members.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-black/[0.05] bg-white/80 px-2 py-1.5 dark:border-white/10 dark:bg-[#1C1C1E]/80">
          <span className="text-[10px] text-neutral-400">提及：</span>
          {group.members.map((mm) => (
            <button
              key={mm.id}
              type="button"
              className="shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-600 dark:bg-white/10 dark:text-neutral-300"
              onClick={() => setInput((v) => `${v}@${mm.name} `)}
            >
              @{mm.name}{mm.kind === 'ai' ? '·AI' : ''}
            </button>
          ))}
        </div>
      )}

      {/* 输入区 */}
      <div className="shrink-0 border-t border-black/[0.06] bg-white px-2 pb-5 pt-2 dark:border-white/10 dark:bg-[#1C1C1E]">
        {/* v137 引用条：待引用消息常驻输入框上方（微信同构；点 × 取消） */}
        {quote && (
          <div className="mb-1.5 flex items-start gap-2 rounded-lg bg-neutral-100 px-2.5 py-1.5 dark:bg-[#2C2C2E]">
            <div className="min-w-0 flex-1 border-l-[3px] border-emerald-500/60 pl-2">
              <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">{quote.name}</div>
              <div className="line-clamp-1 text-[12px] text-neutral-500 dark:text-neutral-400">{quote.content}</div>
            </div>
            <button
              type="button"
              aria-label="取消引用"
              className="shrink-0 rounded-full p-0.5 text-neutral-400 active:bg-black/5 dark:active:bg-white/10"
              onClick={() => setQuote(null)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
            </button>
          </div>
        )}
        <div className="flex items-end gap-1.5">
          {/* v136 批次二：麦克风——切换语音/键盘输入（微信同构） */}
          <button
            type="button"
            className={`rounded-full p-2 text-xl leading-none ${voiceMode ? 'text-emerald-500' : 'text-neutral-500 dark:text-neutral-300'}`}
            onClick={() => {
              setVoiceMode((v) => !v);
              setPanel('none');
            }}
            aria-label="语音"
          >
            {voiceMode ? '⌨️' : '🎙️'}
          </button>
          {voiceMode ? (
            <button
              type="button"
              className="relative min-h-[38px] flex-1 select-none overflow-hidden rounded-2xl bg-neutral-100 text-center text-[15px] font-medium text-neutral-700 outline-none dark:bg-[#2C2C2E] dark:text-neutral-200"
              onPointerDown={(e) => {
                e.preventDefault();
                holdYRef.current = e.clientY;
                void startRec();
              }}
              onPointerUp={() => stopRec(false)}
              onPointerCancel={() => stopRec(true)}
              onPointerLeave={(e) => {
                /* 上滑（往上移 60px）取消 */
                if (recording && e.clientY < holdYRef.current - 60) stopRec(true);
              }}
            >
              {recording ? (
                <span className="flex h-full items-center justify-center gap-2 text-emerald-600 dark:text-emerald-400">
                  <span className="animate-pulse">●</span>
                  {recSec.toFixed(0)}s · 上滑取消
                </span>
              ) : (
                '按住 说话'
              )}
            </button>
          ) : (
          <textarea
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              /* v134 输入中：非空且距上次上报 ≥3s → 通知对端（服务端 SSE 直推，不落库） */
              if (e.target.value.trim() && Date.now() - lastTypingSent.current > 3000) {
                lastTypingSent.current = Date.now();
                void onlineApi.typing(target.convKey).catch(() => undefined);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                sendText();
              }
            }}
            rows={1}
            placeholder="说点什么…"
            className="max-h-24 min-h-[38px] flex-1 resize-none rounded-2xl bg-neutral-100 px-3 py-2 text-[15px] text-neutral-900 outline-none dark:bg-[#2C2C2E] dark:text-neutral-50"
          />
          )}
          <button
            type="button"
            className={`rounded-full p-2 text-xl leading-none ${panel === 'emoji' ? 'text-emerald-500' : 'text-neutral-500 dark:text-neutral-300'}`}
            onClick={() => {
              setVoiceMode(false);
              setPanel((p) => (p === 'emoji' ? 'none' : 'emoji'));
            }}
            aria-label="表情"
          >
            😊
          </button>
          <button
            type="button"
            className={`rounded-full p-2 ${panel === 'plus' ? 'bg-emerald-500 text-white' : 'text-neutral-500 dark:text-neutral-300'}`}
            onClick={() => setPanel((p) => (p === 'plus' ? 'none' : 'plus'))}
            aria-label="更多"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          {!voiceMode && input.trim() && (
            <button type="button" className="rounded-full bg-[#07C160] px-3.5 py-2 text-[14px] font-medium text-white" onClick={sendText} disabled={sending}>
              发送
            </button>
          )}
        </div>

        {panel === 'emoji' && (
          <div className="mt-2 rounded-xl bg-neutral-100 p-2 dark:bg-[#2C2C2E]">
            {/* v136 批次二：表情/贴纸双 tab（贴纸=微信内置表情大图，点按即发） */}
            <div className="mb-2 flex items-center gap-2">
              <button
                type="button"
                className={`rounded-full px-3 py-1 text-[12px] font-medium ${emojiTab === 'emoji' ? 'bg-emerald-500 text-white' : 'bg-white text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                onClick={() => setEmojiTab('emoji')}
              >
                😀 表情
              </button>
              <button
                type="button"
                className={`rounded-full px-3 py-1 text-[12px] font-medium ${emojiTab === 'sticker' ? 'bg-emerald-500 text-white' : 'bg-white text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                onClick={() => setEmojiTab('sticker')}
              >
                🖼️ 贴纸
              </button>
            </div>
            {emojiTab === 'emoji' ? (
              <div className="grid grid-cols-10 gap-1">
                {EMOJIS.map((e) => (
                  <button key={e} type="button" className="rounded p-1 text-xl" onClick={() => setInput((v) => v + e)}>
                    {e}
                  </button>
                ))}
              </div>
            ) : (
              /* v137 同款表情包：我的表情 / 微信表情 / 内置表情包，分组胶囊栏 + 网格（对齐微信 AI 聊天面板） */
              <div>
                <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {stickerGroups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        stickerGroupId === g.id ? 'bg-emerald-500 text-white' : 'bg-white text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'
                      }`}
                      onClick={() => setStickerGroupId(g.id)}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
                {groupStickers.length === 0 ? (
                  <div className="py-6 text-center text-[12px] text-neutral-400">
                    这个分组还没有表情——微信聊天里长按表情可添加到「我的表情」
                  </div>
                ) : (
                  <div className="max-h-44 overflow-y-auto">
                    <div className={`grid gap-1.5 ${stickerGroupId === 'builtin' ? 'grid-cols-8' : 'grid-cols-4'}`}>
                      {groupStickers.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className={`flex flex-col items-center rounded-lg transition active:scale-90 ${stickerGroupId === 'builtin' ? 'p-0.5' : 'p-1'}`}
                          onClick={() => {
                            if (s.url.startsWith('data:image/') && s.url.length > 550_000) {
                              toast?.('这张表情太大发不出去，换一张吧');
                              return;
                            }
                            setPanel('none');
                            void send({ kind: 'sticker', payload: { sticker: s.url, meaning: s.meaning } });
                          }}
                          title={s.meaning || '表情'}
                        >
                          <img src={s.url} alt={s.meaning || '表情'} className={stickerGroupId === 'builtin' ? 'h-9 w-9 object-contain' : 'h-14 w-14 object-contain'} loading="lazy" />
                          {stickerGroupId !== 'builtin' && <span className="mt-0.5 max-w-full truncate text-[9px] text-neutral-400">{s.meaning || '表情'}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {panel === 'plus' && (
          <div className="mt-2 grid grid-cols-4 gap-2 rounded-xl bg-neutral-100 p-3 dark:bg-[#2C2C2E]">
            <PlusItem icon="🖼️" label="图片" onClick={() => fileRef.current?.click()} />
            {canCards && <PlusItem icon="🧧" label="红包" onClick={() => { setRpAmount(''); setRpNote('恭喜发财'); setRpMode('lucky'); setRpCount(String(Math.min(3, Math.max(1, transferTargets.length + 1)))); setPayFrom('wallet'); void refreshWallet(); setSheet('redpacket'); }} />}
            {canCards && <PlusItem icon="💸" label="转账" onClick={() => { setRpAmount(''); setRpNote(''); setTransferTarget(null); setPayFrom('wallet'); void refreshWallet(); setSheet('transfer'); }} />}
            {canCards && target.convType === 'direct' && <PlusItem icon="💜" label="亲属卡" onClick={() => { setFcLimit('500'); setFcRelation('亲人'); setSheet('familycard'); }} />}
            {canListen && <PlusItem icon="🎧" label="一起听" onClick={async () => {
              try {
                const res = await onlineApi.listenInvite(target.targetId);
                setPanel('none');
                toast?.('邀请已发出，等待对方接受');
                void res;
              } catch (e) {
                toast?.((e as Error).message);
              }
            }} />}
            {canCards && <PlusItem icon="🍱" label="美团" onClick={() => { setMtMode('gift'); setGiftNote(''); setSheet('mtshare'); }} />}
            {canCards && <PlusItem icon="📦" label="快递" onClick={() => setSheet('express')} />}
            {canCards && target.convType === 'direct' && <PlusItem icon="🎁" label="淘宝礼物" onClick={() => { setGiftNote(''); setSheet('tbgift'); }} />}
            {canCards && <PlusItem icon="🐦" label="论坛帖子" onClick={() => setSheet('forum')} />}
            {canCards && <PlusItem icon="🎵" label="音乐" onClick={() => setSheet('music')} />}
            {canCards && <PlusItem icon="📍" label="位置" onClick={() => setLocSheet(true)} />}
            {/* v141 名片推荐：把好友的名片发给 TA（微信「推荐给朋友」同款） */}
            {canCards && <PlusItem icon="👤" label="名片" onClick={() => setSheet('contact')} />}
          </div>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pickImage(f);
        }}
      />

      {imageViewer && <ImageViewer img={imageViewer} onClose={() => setImageViewer(null)} />}

      {/* v138 实时位置共享提示条（发送方视角；点按停止） */}
      {liveSharing && (
        <button
          type="button"
          className="absolute bottom-[110px] left-1/2 z-20 -translate-x-1/2 rounded-full bg-emerald-500/90 px-3 py-1.5 text-[11px] font-medium text-white shadow-lg"
          onClick={() => setLiveSharing(false)}
        >
          🟢 实时位置共享中（15s/次）· 点击停止
        </button>
      )}

      {/* v138 位置选择器（搜索/地标/定位 + 实时位置开关） */}
      {locSheet && (
        <LocationPickerSheet
          onClose={() => setLocSheet(false)}
          onSend={(loc) => {
            setLocSheet(false);
            if (loc.live) setLiveSharing(true);
            void send({ kind: 'location', payload: { ...loc } });
          }}
        />
      )}

      {/* v138 地图查看弹层（高德瓦片 + GCJ02 纠偏） */}
      {mapView && <MiniMapModal points={mapView} onClose={() => setMapView(null)} />}

      {/* v138 聊天装饰弹层（背景 + 我方气泡色；本机持久） */}
      {decorSheet && (
        <DecorSheet
          convKey={target.convKey}
          decor={decor}
          onChange={(d) => {
            setDecor(d);
            saveChatDecor(target.convKey, d);
          }}
          onClose={() => setDecorSheet(false)}
        />
      )}

      {/* v146 显示设置弹层（头像形状 / 时间显示 / 已读未读——同 AI 联系人「显示设置」区块，按会话隔离） */}
      {displaySheet && (
        <div className="absolute inset-0 z-40 flex items-start justify-center bg-black/35 pt-[88px]" onClick={() => setDisplaySheet(false)} data-testid="online-display-sheet">
          <div
            className="mx-3 w-[min(340px,calc(100%-24px))] overflow-hidden rounded-2xl bg-[#EDEDED] shadow-2xl dark:bg-[#1C1C1E]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-2.5 dark:border-white/10">
              <span className="text-[15px] font-semibold text-neutral-800 dark:text-neutral-100">聊天设置</span>
              <button
                type="button"
                aria-label="关闭"
                className="rounded-full px-2 py-1 text-[13px] text-neutral-500 active:bg-black/5 dark:text-neutral-400 dark:active:bg-white/10"
                onClick={() => setDisplaySheet(false)}
              >
                完成
              </button>
            </div>
            <div className="thin-scrollbar max-h-[62vh] overflow-y-auto overscroll-contain pb-2">
              <ChatDisplaySection app={displayApp} contactId={displayKey} />
              {/* 聊天装饰入口（与显示设置同面板；点开底部弹层换背景/气泡色） */}
              <div className="mt-3 overflow-hidden rounded-[10px] bg-white dark:bg-[#1A1A1A]">
                <button
                  type="button"
                  data-testid="online-display-decor-entry"
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-[16px] active:bg-black/[0.04] dark:active:bg-white/[0.06]"
                  onClick={() => {
                    setDisplaySheet(false);
                    setDecorSheet(true);
                  }}
                >
                  <span>聊天背景与气泡</span>
                  <span className="text-[13px] text-black/35 dark:text-white/35">点开设置</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* v137 长按菜单：引用 / 复制 / 撤回（仅自己的消息且 2 分钟内）；同时展示消息时间 */}
      {menuMsg && (() => {
        const m = menuMsg;
        const fromMe = m.senderKind === 'user' && m.senderId === myUserId;
        const qContent = quotableContent(m);
        const canRecall = fromMe && !m.recalled && Date.now() - new Date(m.createdAt).getTime() < 120_000;
        const canCopy = m.kind === 'text' && !!m.content;
        // v138：语音可转文字；非系统消息可收藏
        const canVoiceText = m.kind === 'voice' && !m.recalled;
        const canFav = m.senderKind !== 'system' && m.kind !== 'system' && m.kind !== 'pat' && !m.recalled;
        // v141 转发：文本/图片/语音/贴纸/歌曲/帖子/位置等可转（资金卡/通话卡不可转）
        const canFwd = m.senderKind !== 'system' && isForwardable(m.kind) && !m.recalled;
        if (!qContent && !canCopy && !canRecall && !canVoiceText && !canFav && !canFwd) return null;
        return (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30" onClick={() => setMenuMsg(null)}>
            <div className="w-64 overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#2C2C2E]" onClick={(e) => e.stopPropagation()}>
              <div className="border-b border-black/[0.05] px-3 py-2 dark:border-white/10">
                <div className="truncate text-[11px] text-neutral-400">{fmtTime(m.createdAt)} · {fromMe ? '我' : m.senderName}</div>
                {qContent && <div className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-neutral-600 dark:text-neutral-300">{qContent}</div>}
              </div>
              {qContent && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] text-neutral-700 active:bg-neutral-100 dark:text-neutral-200 dark:active:bg-white/10"
                  onClick={() => {
                    setQuote({ id: m.id, name: fromMe ? '我' : m.senderName, content: qContent });
                    setMenuMsg(null);
                    setVoiceMode(false);
                  }}
                >
                  💬 引用
                </button>
              )}
              {canCopy && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] text-neutral-700 active:bg-neutral-100 dark:text-neutral-200 dark:active:bg-white/10"
                  onClick={() => {
                    try {
                      void navigator.clipboard.writeText(m.content);
                      toast?.('已复制');
                    } catch {
                      toast?.('复制失败');
                    }
                    setMenuMsg(null);
                  }}
                >
                  📋 复制
                </button>
              )}
              {canVoiceText && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] text-neutral-700 active:bg-neutral-100 dark:text-neutral-200 dark:active:bg-white/10"
                  disabled={voiceBusy === m.id}
                  onClick={() => {
                    setMenuMsg(null);
                    // 已有转写（发送时自带/已转过）→ 直接展开；旧语音 → 服务端/端侧识别
                    const existing = voiceTexts[m.id] || (typeof m.payload.transcript === 'string' && m.payload.transcript ? m.payload.transcript : '');
                    if (existing) {
                      setVoiceTexts((v) => ({ ...v, [m.id]: existing }));
                      return;
                    }
                    setVoiceBusy(m.id);
                    void (async () => {
                      try {
                        const url = String(m.payload.voice ?? '');
                        if (!url.startsWith('data:audio/')) throw new Error('语音数据无效');
                        const blob = await (await fetch(url)).blob();
                        const text = await transcribeAudioBlob(blob);
                        if (text) setVoiceTexts((v) => ({ ...v, [m.id]: text }));
                        else toast?.('没听清说什么（可配置语音识别或下载端侧模型）');
                      } catch (e) {
                        toast?.(String((e as Error).message || '转写失败'));
                      } finally {
                        setVoiceBusy(null);
                      }
                    })();
                  }}
                >
                  📝 {voiceBusy === m.id ? '转写中…' : '转文字'}
                </button>
              )}
              {canFav && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] text-neutral-700 active:bg-neutral-100 dark:text-neutral-200 dark:active:bg-white/10"
                  onClick={() => {
                    setMenuMsg(null);
                    void onlineApi
                      .favoriteAdd(m.id)
                      .then(() => toast?.('已收藏（联机朋友 › 我的收藏）'))
                      .catch((e: Error) => toast?.(String((e as Error).message || e)));
                  }}
                >
                  ⭐ 收藏
                </button>
              )}
              {canFwd && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] text-neutral-700 active:bg-neutral-100 dark:text-neutral-200 dark:active:bg-white/10"
                  onClick={() => {
                    setMenuMsg(null);
                    setFwdMsg({
                      kind: m.kind,
                      content: m.content,
                      payload: { ...m.payload },
                      fromName: fromMe ? '我' : m.senderName,
                    });
                  }}
                >
                  ➡️ 转发
                </button>
              )}
              {canRecall && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-[14px] text-red-500 active:bg-red-50 dark:active:bg-red-500/10"
                  onClick={() => {
                    setMenuMsg(null);
                    void recallMsg(m);
                  }}
                >
                  ↩️ 撤回
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* v141 转发面板：好友/群点选即转发（复用 send API，payload 带 fwd 原作者标记） */}
      {fwdMsg && (
        <ForwardSheet
          msg={fwdMsg}
          onClose={() => setFwdMsg(null)}
          onToast={(t) => toast?.(t)}
        />
      )}

      {busyCard && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/40">
          <div className="rounded-xl bg-white px-5 py-3 text-[14px] text-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-200">处理中…</div>
        </div>
      )}

      {/* 红包/转账/亲属卡 编排弹层 */}
      {sheet !== 'none' && (
        <div className="absolute inset-0 z-40 flex items-end" onClick={() => setSheet('none')}>
          <div className="w-full rounded-t-3xl bg-white p-5 pb-8 shadow-2xl dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
            {sheet === 'redpacket' || sheet === 'transfer' ? (
              <>
                <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">
                  {sheet === 'redpacket' ? '发红包' : '转账'}
                </div>
                <div className="mb-1 text-center text-[11px] text-neutral-400">
                  微信零钱余额 ¥{(wallet?.balance ?? 0).toFixed(2)}（微信-服务-钱包可充值）
                </div>
                {/* v142 支付方式：微信零钱 / 我收到的亲属卡（对方代付，不动我的零钱） */}
                {usableFamilyCards.length > 0 && (
                  <div className="mb-3 flex flex-wrap items-center justify-center gap-1.5">
                    <button
                      type="button"
                      className={`rounded-full px-2.5 py-1 text-[12px] ${payFrom === 'wallet' ? 'bg-[#07C160] text-white' : 'bg-neutral-100 text-neutral-600 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                      onClick={() => setPayFrom('wallet')}
                    >
                      微信零钱
                    </button>
                    {usableFamilyCards.map((fc) => (
                      <button
                        key={fc.cardId}
                        type="button"
                        className={`rounded-full px-2.5 py-1 text-[12px] ${payFrom === `family:${fc.cardId}` ? 'bg-[#F7A500] text-white' : 'bg-neutral-100 text-neutral-600 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                        onClick={() => setPayFrom(`family:${fc.cardId}`)}
                      >
                        {fc.relation || '亲属卡'}卡 · 剩¥{(fc.monthlyLimit - fc.used).toFixed(0)}
                      </button>
                    ))}
                  </div>
                )}
                <div className="mb-3 text-center text-[10px] text-neutral-300 dark:text-neutral-500">
                  24 小时未领取将自动退回
                </div>
                {/* 群转账：先选目标成员（服务端要求指定收款人） */}
                {sheet === 'transfer' && target.convType === 'group' && (
                  <div className="mb-3">
                    <div className="mb-1.5 text-[12px] font-medium text-neutral-500">转给群里的谁（必选）</div>
                    {transferTargets.length === 0 ? (
                      <div className="py-2 text-center text-[12px] text-neutral-400">群里没有其他真人成员可转</div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {transferTargets.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] ${transferTarget?.rowId === m.id ? 'bg-[#07C160] text-white' : 'bg-neutral-100 text-neutral-600 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                            onClick={() => setTransferTarget({ rowId: m.id, name: m.name })}
                          >
                            <AvatarImg src={m.avatar || undefined} name={m.name} size={20} />
                            {m.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {/* 群红包：拼手气 / 普通 切换 */}
                {sheet === 'redpacket' && target.convType === 'group' && (
                  <div className="mb-3 flex items-center gap-2">
                    <button
                      type="button"
                      className={`flex-1 rounded-xl py-1.5 text-[13px] font-medium ${rpMode === 'lucky' ? 'bg-[#F5554A] text-white' : 'bg-neutral-100 text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                      onClick={() => setRpMode('lucky')}
                    >
                      🎲 拼手气
                    </button>
                    <button
                      type="button"
                      className={`flex-1 rounded-xl py-1.5 text-[13px] font-medium ${rpMode === 'normal' ? 'bg-[#F5554A] text-white' : 'bg-neutral-100 text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                      onClick={() => setRpMode('normal')}
                    >
                      🧧 整包
                    </button>
                  </div>
                )}
                {sheet === 'redpacket' && rpMode === 'lucky' && target.convType === 'group' && (
                  <input
                    value={rpCount}
                    onChange={(e) => setRpCount(e.target.value.replace(/\D/g, ''))}
                    inputMode="numeric"
                    placeholder="分几个红包（每人限领一份）"
                    maxLength={2}
                    className="mb-2 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-[15px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                  />
                )}
                <input
                  value={rpAmount}
                  onChange={(e) => setRpAmount(e.target.value.replace(/[^\d.]/g, ''))}
                  inputMode="decimal"
                  placeholder="金额（元）"
                  className="mb-2 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-[16px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                />
                <input
                  value={rpNote}
                  onChange={(e) => setRpNote(e.target.value)}
                  placeholder={sheet === 'redpacket' ? '祝福语' : '转账说明'}
                  maxLength={30}
                  className="mb-3 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-[14px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                />
                <button
                  type="button"
                  className="w-full rounded-xl bg-[#07C160] py-3 text-[16px] font-semibold text-white"
                  onClick={async () => {
                    const amount = Number(rpAmount);
                    if (!amount || amount <= 0) return toast?.('请输入金额');
                    if (sheet === 'transfer' && target.convType === 'group' && !transferTarget) return toast?.('先选一位群成员');
                    if (sheet === 'redpacket' && rpMode === 'lucky' && target.convType === 'group') {
                      const cnt = Number(rpCount);
                      if (!cnt || cnt < 1) return toast?.('请输入红包份数');
                      if (amount < cnt * 0.01) return toast?.('金额至少够每份 0.01 元');
                    }
                    try {
                      const res = await onlineApi.cardSend({
                        type: sheet,
                        convType: target.convType === 'listen' ? 'direct' : target.convType,
                        ...(target.convType === 'direct' ? { peerId: target.targetId } : { groupId: target.targetId }),
                        amount,
                        note: rpNote,
                        ...(payFrom !== 'wallet' ? { payFrom } : {}),
                        ...(sheet === 'transfer' && target.convType === 'group' && transferTarget ? { targetMemberRowId: transferTarget.rowId } : {}),
                        ...(sheet === 'redpacket' && rpMode === 'lucky' && target.convType === 'group' ? { mode: 'lucky', count: Number(rpCount) } : {}),
                      });
                      appendMsg(res.message);
                      setSheet('none');
                      setPanel('none');
                      setPayFrom('wallet');
                      void refreshWallet();
                    } catch (e) {
                      toast?.((e as Error).message);
                    }
                  }}
                >
                  {sheet === 'redpacket' && rpMode === 'lucky' && target.convType === 'group'
                    ? `拆成 ${rpCount || '?'} 份塞进群`
                    : '塞进聊天'}
                </button>
              </>
            ) : sheet === 'familycard' ? (
              target.convType === 'direct' ? (
                <>
                  <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">赠送亲属卡</div>
                  <div className="mb-3 text-center text-[11px] text-neutral-400">对方在线消费可从你的微信零钱按月额度代付</div>
                  <input
                    value={fcLimit}
                    onChange={(e) => setFcLimit(e.target.value.replace(/[^\d.]/g, ''))}
                    inputMode="decimal"
                    placeholder="每月额度（10~5000 元）"
                    className="mb-2 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-[16px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                  />
                  <input
                    value={fcRelation}
                    onChange={(e) => setFcRelation(e.target.value)}
                    placeholder="关系（如：爱人 / 家人）"
                    maxLength={10}
                    className="mb-3 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-[14px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                  />
                  <button
                    type="button"
                    className="w-full rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 py-3 text-[16px] font-semibold text-white"
                    onClick={async () => {
                      const limit = Number(fcLimit);
                      if (!limit || limit < 10) return toast?.('每月额度至少 10 元');
                      try {
                        const res = await onlineApi.cardSend({
                          type: 'familycard',
                          convType: 'direct',
                          peerId: target.targetId,
                          monthlyLimit: limit,
                          relation: fcRelation,
                        });
                        appendMsg(res.message);
                        setSheet('none');
                        setPanel('none');
                      } catch (e) {
                        toast?.((e as Error).message);
                      }
                    }}
                  >
                    赠送
                  </button>
                </>
              ) : (
                <div className="py-6 text-center text-[13px] text-neutral-400">亲属卡只能送给好友（单聊）</div>
              )
            ) : sheet === 'mtshare' ? (
              <>
                <div className="mb-2 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">美团</div>
                {/* v135 单聊双模式：送TA（收方点卡片收下闭环）/ 分享订单动态；群聊只支持分享 */}
                {target.convType === 'direct' && (
                  <div className="mb-3 flex items-center gap-2">
                    <button
                      type="button"
                      className={`flex-1 rounded-xl py-1.5 text-[13px] font-medium ${mtMode === 'gift' ? 'bg-[#FFC300] text-neutral-900' : 'bg-neutral-100 text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                      onClick={() => setMtMode('gift')}
                    >
                      🎁 送给TA
                    </button>
                    <button
                      type="button"
                      className={`flex-1 rounded-xl py-1.5 text-[13px] font-medium ${mtMode === 'share' ? 'bg-[#FFC300] text-neutral-900' : 'bg-neutral-100 text-neutral-500 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
                      onClick={() => setMtMode('share')}
                    >
                      📢 订单动态
                    </button>
                  </div>
                )}
                {mtOrders.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-neutral-400">没有可用的美团订单（先去美团下一单）</div>
                ) : mtMode === 'gift' && target.convType === 'direct' ? (
                  <>
                    <div className="mb-2 text-center text-[11px] text-neutral-400">把你在美团买的这一单送给对方，TA 点礼物卡即可收下</div>
                    <input
                      value={giftNote}
                      onChange={(e) => setGiftNote(e.target.value)}
                      placeholder="附一句话（可选，如：请你吃！）"
                      maxLength={30}
                      className="mb-2 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-[14px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                    />
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {mtOrders.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          className="flex w-full items-center gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                          onClick={async () => {
                            try {
                              const res = await onlineApi.cardSend({
                                type: 'gift',
                                convType: 'direct',
                                peerId: target.targetId,
                                gift: {
                                  source: 'meituan',
                                  title: o.merchantName,
                                  image: o.merchantImg || '',
                                  detail: o.items.map((it) => `${it.name}${it.qty > 1 ? `×${it.qty}` : ''}`).join('、').slice(0, 300),
                                  countLabel: `${o.items.reduce((a, b) => a + b.qty, 0)} 件 · ¥${o.total.toFixed(2)}`,
                                  value: o.total,
                                  note: giftNote.trim(),
                                },
                              });
                              appendMsg(res.message);
                              setSheet('none');
                              setPanel('none');
                            } catch (e) {
                              toast?.((e as Error).message);
                            }
                          }}
                        >
                          {o.merchantImg ? <img src={o.merchantImg} alt="" className="h-11 w-11 rounded-lg object-cover" /> : <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-amber-400/20 text-xl">🍱</div>}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{o.merchantName}</div>
                            <div className="truncate text-[11px] text-neutral-400">{o.items.reduce((a, b) => a + b.qty, 0)} 件 · ¥{o.total.toFixed(2)} · 点一下整单送出</div>
                          </div>
                          <span className="shrink-0 rounded-full bg-[#FFC300] px-2 py-0.5 text-[10px] font-semibold text-neutral-900">送</span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {mtOrders.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        className="flex w-full items-center gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                        onClick={async () => {
                          try {
                            const res = await onlineApi.send({
                              convType: target.convType,
                              ...(target.convType === 'direct' ? { peerId: target.targetId } : { groupId: target.targetId }),
                              kind: 'sharecard',
                              payload: {
                                tag: '美团',
                                title: `${o.merchantName} · ${o.items.slice(0, 2).map((it) => it.name).join('、')}${o.items.length > 2 ? '…' : ''}`,
                                subtitle: `${MT_STATUS_LABEL[o.status] ?? o.status} · ¥${o.total.toFixed(2)}`,
                                image: o.merchantImg || '',
                              },
                            });
                            appendMsg(res.message);
                            setSheet('none');
                            setPanel('none');
                          } catch (e) {
                            toast?.((e as Error).message);
                          }
                        }}
                      >
                        {o.merchantImg ? <img src={o.merchantImg} alt="" className="h-11 w-11 rounded-lg object-cover" /> : <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-amber-400/20 text-xl">🍱</div>}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{o.merchantName}</div>
                          <div className="truncate text-[11px] text-neutral-400">{MT_STATUS_LABEL[o.status] ?? o.status} · ¥{o.total.toFixed(2)}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : sheet === 'express' ? (
              <>
                <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">分享快递物流</div>
                <div className="mb-3 text-center text-[11px] text-neutral-400">把淘宝订单的物流动态分享给 TA（在途/已签收）</div>
                {expressOrders.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-neutral-400">没有可分享的快递（去淘宝下单一笔，发货后这里就能分享物流）</div>
                ) : (
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {expressOrders.map((o) => {
                      const latest = o.track[o.track.length - 1];
                      return (
                        <button
                          key={o.id}
                          type="button"
                          className="flex w-full items-center gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                          onClick={async () => {
                            const first = o.items[0];
                            try {
                              const res = await onlineApi.send({
                                convType: target.convType,
                                ...(target.convType === 'direct' ? { peerId: target.targetId } : { groupId: target.targetId }),
                                kind: 'sharecard',
                                payload: {
                                  tag: '快递',
                                  title: first?.title ?? '快递包裹',
                                  subtitle: latest ? latest.text : '运输中',
                                  image: first?.img || '',
                                  orderId: o.id,
                                  inTransit: o.status === 'shipped',
                                },
                              });
                              appendMsg(res.message);
                              setSheet('none');
                              setPanel('none');
                            } catch (e) {
                              toast?.((e as Error).message);
                            }
                          }}
                        >
                          {o.items[0]?.img ? <img src={o.items[0].img} alt="" className="h-11 w-11 rounded-lg object-cover" /> : <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-sky-400/20 text-xl">🚚</div>}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{o.items[0]?.title ?? o.shopName}</div>
                            <div className="truncate text-[11px] text-neutral-400">{latest ? latest.text : '运输中'}</div>
                          </div>
                          <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${o.status === 'shipped' ? 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300' : 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>
                            {o.status === 'shipped' ? '在途' : '已签收'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : sheet === 'tbgift' ? (
              <>
                <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">送淘宝礼物</div>
                <div className="mb-2 text-center text-[11px] text-neutral-400">把你在淘宝买的宝贝送给对方，TA 点礼物卡即可收下</div>
                {tbOrders.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-neutral-400">没有已完成/已发货的淘宝订单可当礼物（先去淘宝买买买）</div>
                ) : (
                  <>
                    <input
                      value={giftNote}
                      onChange={(e) => setGiftNote(e.target.value)}
                      placeholder="附一句话（可选，如：送你的～）"
                      maxLength={30}
                      className="mb-2 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-[14px] outline-none focus:border-emerald-500 dark:border-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-50"
                    />
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {tbOrders.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          className="flex w-full items-center gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                          onClick={async () => {
                            const first = o.items[0];
                            try {
                              const res = await onlineApi.cardSend({
                                type: 'gift',
                                convType: 'direct',
                                peerId: target.targetId,
                                gift: {
                                  source: 'taobao',
                                  title: first?.title ?? '礼物',
                                  image: first?.img || '',
                                  detail: o.items.map((it) => `${it.title}${it.qty > 1 ? `×${it.qty}` : ''}`).join('、').slice(0, 300),
                                  countLabel: `${o.items.reduce((a, b) => a + b.qty, 0)} 件 · ¥${o.total.toFixed(2)}`,
                                  value: o.total,
                                  note: giftNote.trim(),
                                },
                              });
                              appendMsg(res.message);
                              setSheet('none');
                              setPanel('none');
                            } catch (e) {
                              toast?.((e as Error).message);
                            }
                          }}
                        >
                          {o.items[0]?.img ? <img src={o.items[0].img} alt="" className="h-11 w-11 rounded-lg object-cover" /> : <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-amber-400/20 text-xl">🎁</div>}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{o.items[0]?.title ?? o.shopName}</div>
                            <div className="truncate text-[11px] text-neutral-400">{o.shopName} · ¥{o.total.toFixed(2)} · 点一下送出</div>
                          </div>
                          <span className="shrink-0 rounded-full bg-amber-400/25 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">送</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : sheet === 'forum' ? (
              /* v137 论坛帖子分享：我的主帖在前 + 近期帖子；点选发送快照卡（收方看全文，发方可跳回论坛） */
              <>
                <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">分享 X 论坛帖子</div>
                <div className="mb-3 text-center text-[11px] text-neutral-400">把帖子分享给 TA，TA 点开就能看全文</div>
                {forumPosts.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-neutral-400">论坛还没有可分享的帖子（去 X 论坛发一条吧）</div>
                ) : (
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {forumPosts.map((p) => {
                      const a = resolveAuthor(p.authorKey);
                      const cCount = forumData().posts.filter((x) => x.replyTo === p.id).length;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className="flex w-full items-start gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                          onClick={async () => {
                            try {
                              const res = await onlineApi.send({
                                convType: target.convType,
                                ...(target.convType === 'direct' ? { peerId: target.targetId } : { groupId: target.targetId }),
                                kind: 'forumcard',
                                payload: forumPayloadOf(p),
                              });
                              appendMsg(res.message);
                              setSheet('none');
                              setPanel('none');
                            } catch (e) {
                              toast?.((e as Error).message);
                            }
                          }}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[15px] font-bold text-neutral-700 dark:bg-white/10 dark:text-neutral-200">𝕏</div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[13px] font-medium text-neutral-900 dark:text-neutral-50">{a.name}</span>
                              {isUserAuthor(p.authorKey) && <span className="shrink-0 rounded-[4px] bg-emerald-500/15 px-1 text-[9px] leading-[14px] text-emerald-600 dark:text-emerald-400">我的</span>}
                            </div>
                            <div className="line-clamp-2 text-[12px] leading-snug text-neutral-500 dark:text-neutral-400">{postSnippet(p, 60) || '（无正文）'}</div>
                            <div className="mt-0.5 text-[10px] text-neutral-400">♥ {likesOf(p)} · 💬 {cCount}{p.media?.length ? ` · 🖼️ ${p.media.length}` : ''}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : sheet === 'music' ? (
              /* v137 歌曲分享：正在播 + 最近播放去重；点选发送歌曲卡（双方点击都能播放） */
              <>
                <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">分享歌曲</div>
                <div className="mb-3 text-center text-[11px] text-neutral-400">TA 点卡片就能直接听，还能顺势邀请一起听</div>
                {shareSongs.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-neutral-400">还没有播放记录（去音乐 App 听几首再来分享）</div>
                ) : (
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {shareSongs.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="flex w-full items-center gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                        onClick={async () => {
                          try {
                            const res = await onlineApi.send({
                              convType: target.convType,
                              ...(target.convType === 'direct' ? { peerId: target.targetId } : { groupId: target.targetId }),
                              kind: 'song',
                              payload: { songName: s.name, artist: s.artist, cover: s.cover, songId: s.id, platform: s.platform },
                            });
                            appendMsg(res.message);
                            setSheet('none');
                            setPanel('none');
                          } catch (e) {
                            toast?.((e as Error).message);
                          }
                        }}
                      >
                        {s.cover ? (
                          <img src={s.cover} alt="" className="h-11 w-11 rounded-lg object-cover" />
                        ) : (
                          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-rose-500/15 text-xl">🎵</div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{s.name}</div>
                          <div className="truncate text-[11px] text-neutral-400">{s.artist || '未知歌手'}</div>
                        </div>
                        <span className="shrink-0 rounded-full bg-neutral-200/70 px-2 py-0.5 text-[9px] text-neutral-500 dark:bg-white/10 dark:text-neutral-400">
                          {s.platform === 'qq' ? 'QQ' : s.platform === 'kugou' ? '酷狗' : '网易云'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : sheet === 'contact' ? (
              /* v141 名片推荐：挑一位好友把 TA 的名片发给当前会话（微信「推荐给朋友」） */
              <>
                <div className="mb-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">推荐名片</div>
                <div className="mb-3 text-center text-[11px] text-neutral-400">选择一位好友，把 TA 的名片发给当前会话</div>
                {friends.filter((f) => !(target.convType === 'direct' && f.userId === target.targetId)).length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-neutral-400">暂无其他好友可推荐</div>
                ) : (
                  <div className="max-h-72 space-y-2 overflow-y-auto">
                    {friends
                      .filter((f) => !(target.convType === 'direct' && f.userId === target.targetId))
                      .map((f) => (
                        <button
                          key={f.userId}
                          type="button"
                          className="flex w-full items-center gap-3 rounded-xl bg-neutral-50 p-2.5 text-left dark:bg-[#2C2C2E]"
                          onClick={async () => {
                            try {
                              const res = await onlineApi.send({
                                convType: target.convType,
                                ...(target.convType === 'direct' ? { peerId: target.targetId } : { groupId: target.targetId }),
                                kind: 'sharecard',
                                payload: {
                                  card: {
                                    userId: f.userId,
                                    nickname: f.nickname,
                                    avatar: platformAvatar(f, 'wx'),
                                    signature: f.signature ?? '',
                                    searchCode: f.searchCode ?? '',
                                    account: f.account ?? '',
                                  },
                                },
                              });
                              appendMsg(res.message);
                              setSheet('none');
                              setPanel('none');
                            } catch (e) {
                              toast?.((e as Error).message);
                            }
                          }}
                        >
                          <AvatarImg src={platformAvatar(f, 'wx') || undefined} name={f.nickname} size={44} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{f.nickname}</div>
                            <div className="truncate text-[11px] text-neutral-400">{f.signature || `账号：${f.account || (f.searchCode ?? '')}`}</div>
                          </div>
                          <span className="shrink-0 text-[11px] text-neutral-400">推荐</span>
                        </button>
                      ))}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* v141 名片资料预览：头像+昵称+签名+玩家ID；不是好友可一键申请（微信名片同款） */}
      {cardProfile && (() => {
        const isFriend = friends.some((f) => f.userId === cardProfile.userId);
        const isSelf = me?.userId === cardProfile.userId;
        return (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/40" onClick={() => setCardProfile(null)}>
            <div className="w-64 overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#2C2C2E]" onClick={(e) => e.stopPropagation()}>
              <div className="flex flex-col items-center gap-2 px-4 py-5">
                <AvatarImg src={cardProfile.avatar || undefined} name={cardProfile.nickname} size={64} />
                <div className="text-[17px] font-semibold text-neutral-900 dark:text-neutral-50">{cardProfile.nickname}</div>
                {cardProfile.signature ? <div className="text-center text-[12px] text-neutral-400">{cardProfile.signature}</div> : null}
                {cardProfile.searchCode ? <div className="text-[11px] text-neutral-400">账号：{cardProfile.account || cardProfile.searchCode}</div> : null}
              </div>
              <div className="border-t border-black/[0.05] px-4 py-3 dark:border-white/10">
                {isSelf ? (
                  <div className="text-center text-[13px] text-neutral-400">这是我自己的名片</div>
                ) : isFriend ? (
                  <div className="text-center text-[13px] text-emerald-500">已经是好友了</div>
                ) : profileSent ? (
                  <div className="text-center text-[13px] text-neutral-400">申请已发送，等待对方通过</div>
                ) : (
                  <button
                    type="button"
                    className="w-full rounded-xl bg-[#07C160] py-2.5 text-[14px] font-semibold text-white active:opacity-80"
                    onClick={() => {
                      void onlineApi
                        .friendRequest(cardProfile.userId, me?.nickname ? `我是 ${me.nickname}，交个朋友吧` : '交个朋友吧')
                        .then(() => {
                          setProfileSent(true);
                          toast?.('好友申请已发送');
                        })
                        .catch((e: Error) => toast?.(String((e as Error).message || e)));
                    }}
                  >
                    添加到通讯录
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* v135 卡片详情弹层（礼物内容/亲属卡用量/分享卡详情；亲属卡赠送人可收回） */}
      {(detailBusy || cardDetail) && (
        <div className="absolute inset-0 z-40 flex items-end" onClick={() => { setCardDetail(null); }}>
          <div className="w-full rounded-t-3xl bg-white p-5 pb-8 shadow-2xl dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
            {detailBusy && !cardDetail ? (
              <div className="py-8 text-center text-[13px] text-neutral-400">加载中…</div>
            ) : cardDetail ? (
              <>
                <div className="mb-3 flex items-center gap-3">
                  {cardDetail.image ? (
                    <img src={cardDetail.image} alt="" className="h-14 w-14 rounded-xl object-cover" />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-neutral-100 text-2xl dark:bg-[#2C2C2E]">{cardDetail.icon}</div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">{cardDetail.title}</div>
                    {cardDetail.sub && <div className="truncate text-[11px] text-neutral-400">{cardDetail.sub}</div>}
                  </div>
                </div>
                {cardDetail.rows.length > 0 && (
                  <div className="mb-3 overflow-hidden rounded-xl bg-neutral-50 dark:bg-[#2C2C2E]">
                    {cardDetail.rows.map(([k, v]) => (
                      <div key={k} className="flex items-start gap-3 px-3 py-2 text-[13px]">
                        <span className="w-16 shrink-0 text-neutral-400">{k}</span>
                        <span className="min-w-0 flex-1 break-words text-neutral-800 dark:text-neutral-100">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
                {cardDetail.note && (
                  <div className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">「{cardDetail.note}」</div>
                )}
                {cardDetail.canReturn && cardDetail.cardId && (
                  <button
                    type="button"
                    className="w-full rounded-xl bg-neutral-100 py-2.5 text-[14px] font-medium text-neutral-600 dark:bg-[#3A3A3C] dark:text-neutral-300"
                    onClick={async () => {
                      try {
                        await onlineApi.cardReturn(cardDetail.cardId!);
                        toast?.('已收回亲属卡');
                        setCardDetail(null);
                      } catch (e) {
                        toast?.((e as Error).message);
                      }
                    }}
                  >
                    停止赠送（收回亲属卡）
                  </button>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function PlusItem({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="flex flex-col items-center gap-1" onClick={onClick}>
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-2xl shadow-sm dark:bg-[#3A3A3C]">{icon}</span>
      <span className="text-[11px] text-neutral-600 dark:text-neutral-300">{label}</span>
    </button>
  );
}

export { directKey, groupKey, listenKey };
