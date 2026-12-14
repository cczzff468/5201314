'use client';

/**
 * 联机聊天气泡：文本(含引用/@高亮) / 图片 / 语音(含转写) / 贴纸 / 红包 / 转账 / 亲属卡 /
 * 一起听邀请 / 分享卡 / 礼物卡 / 论坛帖卡 / 歌曲卡 / 拍一拍 / 位置卡 / 通话卡 / 系统行。
 * 微信视觉语言：我方右侧绿泡、对方左侧白泡、系统消息居中灰字行；深色模式适配。
 * v146 显示设置（同 AI 联系人）：头像形状 + 时间显示 + 已读未读（头像下/气泡下），
 * 按会话隔离（直聊 on:<uid> / 群 on:g:<gid> / 一起听 on:l:<rid>）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { OnlineMsg } from '@/lib/online/types';
import SongMsgBubble from '../song-msg-bubble';
import { GameInviteCardView } from '@/components/apps/game-invite-card';
import { gameKindAppId, isGameKindId } from '@/lib/games/game-kinds';
import { fmtMsgTime, readTextOf, type ChatDisplayConfig } from '@/lib/ios/chat-display';

const AVATAR_COLORS = ['#07C160', '#5B7BFA', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4', '#EF4444', '#10B981'];

export function AvatarImg({ src, name, size = 44, ring, shape, noText }: { src?: string; name: string; size?: number; ring?: boolean; shape?: 'rounded' | 'circle'; noText?: boolean }) {
  const color = useMemo(() => {
    let h = 0;
    for (const ch of name || '?') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }, [name]);
  // v146 显示设置：circle = 圆形头像（QQ 原生观感）；默认圆角方形（微信原生）
  const radius = shape === 'circle' ? 'rounded-full' : 'rounded-[10px]';
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className={`shrink-0 ${radius} object-cover ${ring ? 'ring-2 ring-emerald-400/70' : ''}`}
        style={{ width: size, height: size }}
      />
    );
  }
  // v4.9.62 机主令「匹配 AI 的头像改纯色、不显示文字」：noText=true → 纯色块无字母
  // （匹配自动补位的 AI 路人/无头像 AI 用，避免头顶挂着文字像素头像）
  return (
    <div
      aria-hidden={noText ? true : undefined}
      className={`flex shrink-0 items-center justify-center ${radius} font-semibold text-white ${ring ? 'ring-2 ring-emerald-400/70' : ''}`}
      style={{ width: size, height: size, backgroundColor: color, fontSize: size * 0.4 }}
    >
      {noText ? '' : (name || '?').slice(0, 1).toUpperCase()}
    </div>
  );
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const yesterday = new Date(now.getTime() - 86400000);
  if (d.toDateString() === yesterday.toDateString()) {
    return `昨天 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 消息预览文本（会话列表/引用用） */
export function msgPreview(m: OnlineMsg): string {
  switch (m.kind) {
    case 'image':
      return '[图片]';
    case 'voice':
      return `[语音] ${Math.round(Number(m.payload.dur ?? 0))}"`;
    case 'sticker':
      return `[贴纸${m.payload.meaning ? ' ' + m.payload.meaning : ''}]`;
    case 'redpacket':
      return m.payload.mode === 'lucky' ? '[拼手气红包]' : '[红包]';
    case 'transfer':
      return '[转账]';
    case 'familycard':
      return '[亲属卡]';
    case 'listeninvite':
      return `[一起听] ${m.payload.songName ?? ''}`;
    case 'sharecard':
      return `[${m.payload.tag ?? '分享'}] ${m.payload.title ?? ''}`;
    case 'giftcard':
      return `[礼物] ${m.payload.title ?? m.payload.name ?? ''}`;
    case 'forumcard':
      return `[X论坛帖子] ${m.payload.snippet ?? m.payload.author ?? ''}`;
    case 'song':
      return `[音乐] 《${m.payload.songName ?? ''}》`;
    case 'pat':
      return `${m.senderName}拍了拍${m.payload.patTarget ?? 'TA'}${m.payload.patText ?? ''}`;
    case 'location':
      return m.payload.live === true ? `[实时位置] ${m.payload.name ?? ''}` : `[位置] ${m.payload.name ?? ''}`;
    case 'callcard':
      return `[${m.payload.media === 'video' ? '视频通话' : '语音通话'}] ${callCardText(m)}`;
    case 'gamecard':
      // v4.9.62 游戏卡（斗地主/跳一跳；邀请卡/同意卡，点卡片进房间）
      return `[${m.payload.gameKind === 'ddz' ? '斗地主' : '跳一跳'}${m.payload.cardType === 'agree' ? '已加入' : '邀请'}] ${m.payload.note ?? '点击进入房间'}`;
    case 'system':
      return m.content;
    default:
      return m.content;
  }
}

/** v138 通话卡文案（双方各自视角：callerId 与我的关系决定「已取消/未接听」的叙述） */
export function callCardText(m: OnlineMsg): string {
  const status = String(m.payload.status ?? 'ended');
  const dur = Number(m.payload.duration ?? 0);
  const mm = Math.floor(dur / 60);
  const ss = String(dur % 60).padStart(2, '0');
  switch (status) {
    case 'rejected':
      return '对方已拒绝';
    case 'cancelled':
      return '已取消';
    case 'missed':
      return '未接听';
    case 'busy':
      return '对方忙线中';
    case 'ended':
      return dur > 0 ? `通话时长 ${mm}:${ss}` : '通话结束';
    default:
      return '通话结束';
  }
}

/** v136 批次二：语音播放全局单例（同一时刻只播一条；切条自动停上一条） */
let voiceStopAll: (() => void) | null = null;

/** 声波条组（3 根，播放中脉冲动画） */
function WaveBars({ playing, dark }: { playing: boolean; dark?: boolean }) {
  return (
    <span className="flex items-end gap-[3px]">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`w-[3px] rounded-full ${dark ? 'bg-neutral-600 dark:bg-neutral-200' : 'bg-neutral-400'} ${playing ? 'animate-pulse' : ''}`}
          style={{ height: 7 + i * 3, animationDelay: `${i * 120}ms` }}
        />
      ))}
    </span>
  );
}

/** 语音气泡（微信同构：时长条，宽度随时长；点击播放/暂停；播放中声波动画；下方可展开转写文本） */
export function VoiceBubble({ src, dur, fromMe, transcript }: { src: string; dur: number; fromMe: boolean; transcript?: string }) {
  const [playing, setPlaying] = useState(false);
  const width = Math.min(64 + dur * 3.5, 216);
  const toggle = (): void => {
    if (playing) {
      voiceStopAll?.();
      return;
    }
    voiceStopAll?.();
    const el = new Audio(src);
    const stop = (): void => {
      try {
        el.pause();
      } catch {
        /* 已停 */
      }
      setPlaying(false);
    };
    el.onended = () => setPlaying(false);
    el.onpause = () => setPlaying(false);
    el.onerror = () => setPlaying(false);
    voiceStopAll = stop;
    void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };
  /* 我方：声波在右（微信绿泡内小黑条）；对方：声波在左；有转写时气泡下方展开文本（微信「转文字」同构） */
  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={toggle}
        className={`flex h-9 items-center gap-2.5 rounded-2xl px-3 ${fromMe ? 'rounded-tr-md bg-[#95EC69] dark:bg-[#0A7A43]' : 'rounded-tl-md bg-white shadow-sm dark:bg-[#2C2C2E]'}`}
        style={{ width }}
      >
        {fromMe ? <WaveBars playing={playing} dark /> : null}
        <span className="text-[12px] font-medium text-neutral-600 dark:text-neutral-300">{Math.round(dur)}&quot;</span>
        {!fromMe ? <WaveBars playing={playing} /> : null}
      </button>
      {transcript ? (
        <div className={`mt-1 max-w-[240px] rounded-2xl px-3 py-2 text-[13px] leading-relaxed ${fromMe ? 'bg-[#95EC69]/70 dark:bg-[#0A7A43]/60' : 'bg-white/90 shadow-sm dark:bg-[#2C2C2E]/90'} text-neutral-700 dark:text-neutral-200`}>
          {transcript}
        </div>
      ) : null}
    </div>
  );
}

function CardShell({
  children,
  tone,
  fromMe,
}: {
  children: React.ReactNode;
  tone: 'red' | 'orange' | 'blue' | 'purple';
  fromMe: boolean;
}) {
  const tones: Record<string, string> = {
    red: 'bg-gradient-to-br from-[#F5554A] to-[#E03A30] text-white',
    orange: 'bg-gradient-to-br from-[#FF9A3C] to-[#F5771F] text-white',
    blue: 'bg-gradient-to-br from-[#4E8CF5] to-[#3B6FD4] text-white',
    purple: 'bg-gradient-to-br from-[#8B5CF6] to-[#7C3AED] text-white',
  };
  return (
    <div
      className={`min-w-[190px] max-w-[240px] overflow-hidden rounded-2xl shadow-sm ${tones[tone]} ${
        fromMe ? 'rounded-tr-md' : 'rounded-tl-md'
      } opacity-95`}
    >
      {children}
    </div>
  );
}

interface BubbleProps {
  msg: OnlineMsg;
  fromMe: boolean;
  isGroup: boolean;
  myUserId: string;
  onOpenImage?: (img: string) => void;
  onOpenCard?: (msg: OnlineMsg) => void;
  /** v137 长按菜单（引用/复制/撤回；修复 v136 长按回调未接线的遗留） */
  onLongPress?: (msg: OnlineMsg) => void;
  /** v137 拍一拍：双击对方头像触发 */
  onPat?: (msg: OnlineMsg) => void;
  /** v138 语音转文字结果（msgId → 转写文本；气泡下方展开） */
  voiceTexts?: Record<string, string>;
  /** v138 聊天装饰：我方气泡自定义色（空=微信绿默认） */
  myBubbleColor?: string;
  /** v146 显示设置（同 AI 联系人）：头像形状/时间/已读未读；不传 = 全部默认（原生观感） */
  display?: ChatDisplayConfig;
  /** v146 已读回执位（单聊 peerReadAt 毫秒）：我方消息 createdAt ≤ 此值 = 已读；不传 = 永远已读观感（关回执） */
  peerReadAt?: number;
}

/** v138 @提及高亮：文本中「@昵称」渲染成蓝色（微信同构） */
function MentionText({ content }: { content: string }) {
  const parts = useMemo(() => content.split(/(@[^@\s:,，。！!?？\n]{1,24})/g), [content]);
  return (
    <>
      {parts.map((seg, i) =>
        seg.startsWith('@') && seg.length > 1 ? (
          <span key={i} className="text-[#576B95] dark:text-[#7D90C0]">{seg}</span>
        ) : (
          <span key={i}>{seg}</span>
        ),
      )}
    </>
  );
}

export function MsgBubble({ msg, fromMe, isGroup, onOpenImage, onOpenCard, onLongPress, onPat, voiceTexts, myBubbleColor, display, peerReadAt }: BubbleProps) {
  const holdRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const movedRef = useRef(false);
  const startHold = (): void => {
    movedRef.current = false;
    holdRef.current = setTimeout(() => {
      if (!movedRef.current) onLongPress?.(msg);
    }, 550);
  };
  const endHold = (): void => {
    if (holdRef.current) clearTimeout(holdRef.current);
  };

  if (msg.kind === 'system' || msg.senderKind === 'system') {
    return (
      <div className="my-2 flex justify-center px-8">
        <span className="rounded-md bg-black/[0.06] px-2 py-1 text-center text-[11px] leading-relaxed text-neutral-500 dark:bg-white/10 dark:text-neutral-400">
          {msg.content}
        </span>
      </div>
    );
  }

  // v137 拍一拍：居中胶囊行（双方视角统一按消息事实渲染：谁拍了谁）
  if (msg.kind === 'pat') {
    return (
      <div className="my-1.5 flex justify-center px-8">
        <span className="rounded-md bg-black/[0.06] px-2 py-1 text-center text-[11px] leading-relaxed text-neutral-500 dark:bg-white/10 dark:text-neutral-400">
          {fromMe ? '你' : msg.senderName}拍了拍{msg.payload.patTarget || 'TA'}
          {msg.payload.patText || ''}
        </span>
      </div>
    );
  }

  const bubbleBase = 'relative max-w-[75%] rounded-2xl px-3 py-2 text-[15px] leading-relaxed break-words';
  const mine = 'bg-[#95EC69] dark:bg-[#0A7A43] text-neutral-900 dark:text-neutral-50 rounded-tr-md';
  const theirs = 'bg-white dark:bg-[#2C2C2E] text-neutral-900 dark:text-neutral-100 rounded-tl-md shadow-sm';
  const isAi = msg.senderKind === 'ai';
  // v138 聊天装饰：自定义我方气泡色（文本/语音/通话卡气泡生效；其余卡片保持原样）
  // v143 通话卡跟随主题：电话气泡与文本/语音同款染色（机主令「电话气泡为什么不跟随主题气泡」）
  const myStyle = myBubbleColor && fromMe && (msg.kind === 'text' || msg.kind === 'voice' || msg.kind === 'callcard') ? { backgroundColor: myBubbleColor } : undefined;

  // v146 显示设置元信息：时间（fmtMsgTime 模板）+ 已读未读（仅我方消息；单聊按 peerReadAt 回执）
  const msgTs = Date.parse(msg.createdAt) || 0;
  const readKnown = peerReadAt != null;
  const msgRead = !readKnown || (readKnown && peerReadAt >= msgTs);
  const showRead = Boolean(display?.readEnabled) && fromMe;
  const showTime = Boolean(display?.timeEnabled);
  const readNode = showRead && display ? (
    <span className={`whitespace-nowrap leading-[1.3] ${msgRead ? 'text-black/35 dark:text-white/40' : 'text-black/60 dark:text-white/75'}`}>
      {readTextOf(display, !msgRead)}
    </span>
  ) : null;
  const timeNode = showTime && display ? (
    <span className="whitespace-nowrap leading-[1.3] text-black/40 dark:text-white/40">
      {fmtMsgTime(msgTs, display.timeFormat)}
    </span>
  ) : null;
  // 头像下（列宽内堆叠，我的右对齐/TA 左对齐）
  const avatarMeta = display && (readNode || timeNode) && (display.readPosition === 'avatar' || display.timePosition === 'avatar') ? (
    <span className={`mt-[2px] flex w-full flex-col gap-y-[1px] leading-none ${fromMe ? 'text-right' : 'text-left'} text-[8.5px]`}>
      {display.readPosition === 'avatar' && readNode}
      {display.timePosition === 'avatar' && timeNode}
    </span>
  ) : null;
  // 气泡下（我的靠左对齐气泡尾部/TA 靠右，微信元信息同款）
  const bubbleMeta = display && (readNode || timeNode) && (display.readPosition === 'bubble' || display.timePosition === 'bubble') ? (
    <span className={`mt-[2px] flex flex-col gap-y-[1px] leading-none text-[9px] ${fromMe ? 'items-start' : 'items-end'}`}>
      {display.readPosition === 'bubble' && readNode}
      {display.timePosition === 'bubble' && timeNode}
    </span>
  ) : null;

  return (
    <div
      className={`flex items-start gap-2 px-3 py-1.5 ${fromMe ? 'flex-row-reverse' : ''}`}
      onPointerDown={startHold}
      onPointerUp={endHold}
      onPointerCancel={endHold}
      onPointerLeave={endHold}
      onPointerMove={() => {
        movedRef.current = true;
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex w-[40px] shrink-0 flex-col items-center">
        <div
          className="relative"
          onDoubleClick={() => {
            if (!fromMe) onPat?.(msg);
          }}
          title={!fromMe ? '双击头像拍一拍 TA' : undefined}
        >
          <AvatarImg src={msg.senderAvatar} name={msg.senderName} size={40} shape={display?.avatarShape} />
          {isAi && (
            <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-[4px] bg-gradient-to-r from-violet-500 to-fuchsia-500 px-1 text-[9px] font-bold leading-[13px] text-white">
              AI
            </span>
          )}
        </div>
        {avatarMeta}
      </div>
      <div className={`flex min-w-0 flex-col ${fromMe ? 'items-end' : 'items-start'}`}>
        {isGroup && (
          <span className="mb-0.5 px-1 text-[11px] text-neutral-400">
            {msg.senderName}
            {isAi ? ' · AI' : ''}
          </span>
        )}
        {/* v141 转发标注：转发消息气泡上方小字「转发自 xx」（微信同款观感） */}
        {msg.payload.fwd && typeof (msg.payload.fwd as { name?: string }).name === 'string' && (msg.payload.fwd as { name?: string }).name ? (
          <span className="mb-0.5 px-1 text-[10.5px] text-neutral-400">
            转发自 {(msg.payload.fwd as { name?: string }).name}
          </span>
        ) : null}
        {msg.recalled ? (
          <div className="px-2 py-1 text-[12px] italic text-neutral-400">
            {fromMe ? '你' : msg.senderName}撤回了一条消息
          </div>
        ) : msg.kind === 'text' ? (
          <div className={`${bubbleBase} ${fromMe ? mine : theirs}`} style={myStyle}>
            {/* v137 引用回复：气泡内嵌小引用块（微信同构） */}
            {msg.payload.quote && (msg.payload.quote as { content?: string }).content ? (
              <div className="mb-1.5 rounded-md border-l-[3px] border-neutral-400/50 bg-black/[0.04] px-2 py-1 dark:bg-white/10">
                <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">{(msg.payload.quote as { name?: string }).name || 'TA'}</div>
                <div className="line-clamp-2 text-[12px] leading-snug text-neutral-500 dark:text-neutral-400">{(msg.payload.quote as { content?: string }).content}</div>
              </div>
            ) : null}
            {/* v138 @提及高亮（群聊场景；单聊有 @ 也照常渲染） */}
            {isGroup && msg.content.includes('@') ? (
              <MentionText content={msg.content} />
            ) : (
              msg.content
            )}
          </div>
        ) : msg.kind === 'song' ? (
          /* v137 歌曲分享卡：复用微信聊天的 SongMsgBubble（点击即在本机曲库播放） */
          <SongMsgBubble
            msgId={msg.id}
            role={fromMe ? 'me' : 'peer'}
            name={String(msg.payload.songName ?? '未知歌曲')}
            artist={String(msg.payload.artist ?? '')}
            cover={msg.payload.cover ? String(msg.payload.cover) : undefined}
            songId={Number(msg.payload.songId ?? 0) || undefined}
            autoPlay={false}
            time={Date.parse(msg.createdAt)}
          />
        ) : msg.kind === 'forumcard' ? (
          /* v137 X论坛帖子分享卡：暗色论坛风卡片（收方点开看快照全文；发方跳自己的论坛） */
          <button type="button" onClick={() => onOpenCard?.(msg)} className="text-left">
            <div
              className={`w-[236px] overflow-hidden rounded-2xl bg-[#16181C] text-[#E7E9EA] shadow-sm dark:bg-[#1E2023] ${
                fromMe ? 'rounded-tr-md' : 'rounded-tl-md'
              }`}
            >
              <div className="flex items-center gap-2 px-3 pt-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-[13px] font-bold">𝕏</span>
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#E7E9EA]">{msg.payload.author || 'X用户'}</span>
                <span className="shrink-0 text-[10px] text-[#71767B]">帖子</span>
              </div>
              <div className="px-3 pb-2 pt-1.5">
                <div className="line-clamp-4 text-[13px] leading-relaxed text-[#E7E9EA]">{msg.payload.snippet || msg.payload.body || '（无正文）'}</div>
                {!!msg.payload.mediaCount && Number(msg.payload.mediaCount) > 0 && (
                  <div className="mt-1 text-[10px] text-[#71767B]">配图 {Number(msg.payload.mediaCount)} 张</div>
                )}
              </div>
              <div className="flex items-center gap-2 border-t border-white/[0.08] px-3 py-1.5 text-[10px] text-[#71767B]">
                <span>♥ {Number(msg.payload.likes ?? 0)}</span>
                <span>💬 {Number(msg.payload.commentCount ?? 0)}</span>
                <span className="ml-auto">X论坛 · 分享</span>
              </div>
            </div>
          </button>
        ) : msg.kind === 'image' ? (
          <button
            type="button"
            className="overflow-hidden rounded-2xl"
            onClick={() => msg.payload.img && onOpenImage?.(msg.payload.img)}
          >
            <img src={msg.payload.img} alt="图片" className="max-h-64 max-w-[220px] object-cover" />
          </button>
        ) : msg.kind === 'voice' ? (
          <VoiceBubble src={String(msg.payload.voice ?? '')} dur={Number(msg.payload.dur ?? 1)} fromMe={fromMe} transcript={voiceTexts?.[msg.id] ?? (typeof msg.payload.transcript === 'string' && msg.payload.transcript ? msg.payload.transcript : undefined)} />
        ) : msg.kind === 'callcard' ? (
          /* v138 通话卡（微信通话记录同构：图标 + 类型 + 结果文案；点按重拨）
           * v143 跟随主题：气泡底色/自定义色与文本气泡同款（mine/theirs + myStyle 染色） */
          <button type="button" onClick={() => onOpenCard?.(msg)} className="text-left">
            <div
              className={`flex min-w-[200px] max-w-[240px] items-center gap-2.5 rounded-2xl px-3 py-3 shadow-sm ${fromMe ? mine : theirs}`}
              style={myStyle}
            >
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-full ${
                  msg.payload.media === 'video' ? 'bg-[#5B7BFA]/15 text-[#5B7BFA]' : 'bg-[#07C160]/15 text-[#07C160]'
                }`}
              >
                {msg.payload.media === 'video' ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z" /></svg>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-neutral-800 dark:text-neutral-100">{msg.payload.media === 'video' ? '视频通话' : '语音通话'}</div>
                <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">{callCardText(msg)}{msg.payload.channel === 'walkie' ? ' · 对讲模式' : ''}</div>
              </div>
              <span className="shrink-0 text-[10px] text-neutral-400">{fmtTime(msg.createdAt)}</span>
            </div>
          </button>
        ) : msg.kind === 'location' ? (
          /* v138 位置卡（静态/实时；点击打开地图查看） */
          <button type="button" onClick={() => onOpenCard?.(msg)} className="text-left">
            <div
              className={`w-[230px] overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-[#2C2C2E] ${
                fromMe ? 'rounded-tr-md' : 'rounded-tl-md'
              }`}
            >
              <div className="flex items-center gap-2.5 px-3 py-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#07C160]/10 text-[#07C160]">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" /><circle cx="12" cy="10" r="3" /></svg>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{msg.payload.name || '我的位置'}</div>
                  <div className="truncate text-[11px] text-neutral-400">{msg.payload.addr || '点击查看地图'}</div>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-neutral-100 px-3 py-1.5 text-[10px] text-neutral-400 dark:border-neutral-700">
                <span>{msg.payload.live === true ? '🟢 实时位置 · 点击查看' : '位置 · 点击查看地图'}</span>
                <span>#{Number(msg.payload.lat ?? 0).toFixed(3)}, {Number(msg.payload.lng ?? 0).toFixed(3)}</span>
              </div>
            </div>
          </button>
        ) : msg.kind === 'sticker' ? (
          <button
            type="button"
            className="overflow-hidden rounded-xl p-0.5"
            onClick={() => {
              const u = String(msg.payload.sticker ?? '');
              if (u.startsWith('data:image/')) onOpenImage?.(u);
            }}
            title={msg.payload.meaning ? `贴纸：${msg.payload.meaning}` : undefined}
          >
            <img src={String(msg.payload.sticker ?? '')} alt={msg.payload.meaning ?? '贴纸'} className="h-[112px] w-[112px] object-contain" />
          </button>
        ) : msg.kind === 'redpacket' ? (
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <CardShell tone="red" fromMe={fromMe}>
              <div className="flex items-center gap-2.5 px-3 py-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/25 text-lg">{msg.payload.mode === 'lucky' ? '🎲' : '🧧'}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium">{msg.payload.mode === 'lucky' ? '拼手气红包' : '红包'}</div>
                  <div className="truncate text-[11px] text-white/85">{msg.payload.note || '恭喜发财，大吉大利'}</div>
                </div>
                {msg.payload.status === 'opened' && <span className="text-[11px] text-white/80">{msg.payload.mode === 'lucky' ? '已抢完' : '已领取'}</span>}
                {msg.payload.status === 'returned' && <span className="text-[11px] text-white/80">已退回</span>}
              </div>
              {msg.payload.mode === 'lucky' && Number(msg.payload.count ?? 0) > 0 && (
                <div className="border-t border-white/20 px-3 py-2">
                  <div className="mb-1 text-[10px] text-white/75">
                    已领 {Array.isArray(msg.payload.taken) ? msg.payload.taken.length : 0} / {Number(msg.payload.count ?? 0)} 份
                  </div>
                  {Array.isArray(msg.payload.takenDetail) && msg.payload.takenDetail.length > 0 && (
                    <div className="space-y-0.5">
                      {(msg.payload.takenDetail as Array<{ name: string; amount: number; best: boolean }>).slice(0, 5).map((t, i) => (
                        <div key={i} className="flex items-center justify-between text-[11px] text-white/90">
                          <span className="truncate">{t.name}{t.best ? ' 👑' : ''}</span>
                          <span className="shrink-0 font-medium">¥{Number(t.amount ?? 0).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </CardShell>
          </button>
        ) : msg.kind === 'transfer' ? (
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <CardShell tone="orange" fromMe={fromMe}>
              <div className="flex items-center gap-2.5 px-3 py-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/25 text-lg">💰</div>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold">¥{(msg.payload.amount ?? 0).toFixed(2)}</div>
                  <div className="truncate text-[11px] text-white/85">
                    {msg.payload.targetLabel ? `转给 ${msg.payload.targetLabel}` : ''}
                    {msg.payload.targetLabel && msg.payload.note ? ' · ' : ''}
                    {msg.payload.note || '转账'}
                  </div>
                </div>
                {msg.payload.status === 'received' && <span className="text-[11px] text-white/80">已收</span>}
              </div>
            </CardShell>
          </button>
        ) : msg.kind === 'familycard' ? (
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <CardShell tone="purple" fromMe={fromMe}>
              <div className="flex items-center gap-2.5 px-3 py-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/25 text-lg">💜</div>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium">亲属卡</div>
                  <div className="truncate text-[11px] text-white/85">
                    {msg.payload.relation || '亲人'} · 每月 ¥{(msg.payload.monthlyLimit ?? 0).toFixed(0)}
                  </div>
                </div>
                {msg.payload.status !== 'active' && <span className="text-[11px] text-white/80">已停止</span>}
              </div>
            </CardShell>
          </button>
        ) : msg.kind === 'listeninvite' ? (
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <CardShell tone="blue" fromMe={fromMe}>
              <div className="flex items-center gap-2.5 px-3 py-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/25 text-lg">🎧</div>
                <div className="min-w-0 flex-1">
                  {/* v4.9.37 接受回执卡（receiptOf=peer）文案与 AI 版统一：已同意一起听 */}
                  <div className="text-[14px] font-medium">
                    {msg.payload.receiptOf === 'peer' ? '已同意一起听' : '一起听邀请'}
                  </div>
                  <div className="truncate text-[11px] text-white/85">
                    {msg.payload.songName ? `《${msg.payload.songName}》` : msg.payload.receiptOf === 'peer' ? '现在正在实时同步收听' : '邀请你一起听歌'}
                    {msg.payload.receiptOf !== 'peer' && (msg.payload.status === 'accepted' ? ' · 已接受' : msg.payload.status === 'declined' ? ' · 已婉拒' : msg.payload.status === 'ended' ? ' · 已结束' : '')}
                  </div>
                </div>
              </div>
            </CardShell>
          </button>
        ) : msg.kind === 'giftcard' ? (
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <div className={`min-w-[190px] max-w-[240px] overflow-hidden rounded-2xl border border-amber-300/60 bg-gradient-to-br from-[#1c1633] to-[#0f0c1d] text-amber-100 shadow-sm ${fromMe ? 'rounded-tr-md' : 'rounded-tl-md'}`}>
              <div className="px-3 py-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] tracking-[3px] text-amber-200/70">GIFT · {msg.payload.source === 'taobao' ? '淘宝' : '美团'}礼物</span>
                  {/* v135 收下状态角标：待收下（收方点卡片收下）/ 已收下（同步双方） */}
                  {msg.payload.cardId && (
                    <span className={`rounded-full px-1.5 py-px text-[9.5px] font-medium leading-[1.6] ${msg.payload.status === 'received' ? 'bg-emerald-400/20 text-emerald-300' : 'bg-amber-400/25 text-amber-200'}`}>
                      {msg.payload.status === 'received' ? `已收下${msg.payload.claimedBy ? ' · ' + msg.payload.claimedBy : ''}` : '待收下'}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-2.5">
                  {msg.payload.image ? (
                    <img src={msg.payload.image} alt="" className="h-12 w-12 rounded-lg object-cover" />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-amber-400/20 text-2xl">🎁</div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium text-white">{msg.payload.title ?? '礼物'}</div>
                    <div className="truncate text-[11px] text-amber-200/70">{msg.payload.countLabel ?? ''}</div>
                  </div>
                </div>
                {msg.payload.note && <div className="mt-1.5 truncate text-[11px] text-amber-200/60">「{msg.payload.note}」</div>}
                <div className="mt-2 text-right text-[10px] text-amber-200/50">{msg.payload.cardId ? '点按收下这份心意' : '来自淘宝的订单礼物'}</div>
              </div>
            </div>
          </button>
        ) : msg.kind === 'gamecard' ? (
          /* v4.9.62 机主令「把邀请卡片美化一下」：微信小程序分享卡样式（白卡+头排应用名+
             黑粗标题+蓝状态行+小程序脚注）；invite=邀请卡 / agree=同意卡；我发/对方发方向跟消息发送方 */
          <GameInviteCardView
            gameKind={isGameKindId(msg.payload.gameKind) ? msg.payload.gameKind : 'ddz'}
            cardType={msg.payload.cardType === 'agree' ? 'agree' : 'invite'}
            fromName={String(msg.payload.fromName ?? msg.senderName ?? '')}
            toName={String(msg.payload.toName ?? '')}
            note={String(msg.payload.note ?? '')}
            roomNo={String(msg.payload.roomNo ?? '')}
            fromMe={fromMe}
            onOpen={() => onOpenCard?.(msg)}
          />
        ) : msg.kind === 'sharecard' && msg.payload.card && typeof msg.payload.card === 'object' ? (
          /* v141 联系人名片（推荐给朋友）：微信同款名片卡——头像+昵称+签名，点开看资料可加好友 */
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <div className={`min-w-[200px] max-w-[240px] overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-[#2C2C2E] ${fromMe ? 'rounded-tr-md' : 'rounded-tl-md'}`}>
              <div className="flex items-center gap-2.5 px-3 py-3">
                <AvatarImg src={(msg.payload.card as { avatar?: string }).avatar || undefined} name={(msg.payload.card as { nickname?: string }).nickname || '名片'} size={46} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-50">{(msg.payload.card as { nickname?: string }).nickname ?? '玩家'}</div>
                  <div className="truncate text-[11px] text-neutral-400">{(msg.payload.card as { signature?: string }).signature || `账号：${((msg.payload.card as { account?: string; searchCode?: string }).account || (msg.payload.card as { searchCode?: string }).searchCode) ?? ''}`}</div>
                </div>
              </div>
              <div className="border-t border-neutral-100 px-3 py-1.5 text-[10px] text-neutral-400 dark:border-neutral-700">个人名片 · 点击查看</div>
            </div>
          </button>
        ) : msg.kind === 'sharecard' ? (
          <button type="button" onClick={() => onOpenCard?.(msg)}>
            <div className={`min-w-[200px] max-w-[240px] overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-[#2C2C2E] ${fromMe ? 'rounded-tr-md' : 'rounded-tl-md'}`}>
              <div className="flex items-center gap-2.5 px-3 py-2.5">
                {msg.payload.image ? (
                  <img src={msg.payload.image} alt="" className="h-12 w-12 rounded-lg object-cover" />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-neutral-100 text-2xl dark:bg-neutral-700">
                    {msg.payload.tag === '美团' ? '🍱' : msg.payload.tag === '快递' ? '🚚' : msg.payload.tag === '淘宝' ? '📦' : '🛍️'}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium text-neutral-900 dark:text-neutral-50">{msg.payload.title ?? '分享'}</div>
                  <div className="truncate text-[11px] text-neutral-400">{msg.payload.subtitle ?? ''}</div>
                </div>
              </div>
              <div className="border-t border-neutral-100 px-3 py-1.5 text-[10px] text-neutral-400 dark:border-neutral-700">
                {msg.payload.tag === '快递' ? (msg.payload.inTransit ? '快递 · 在途' : '快递 · 已签收') : `${msg.payload.tag ?? '分享'} · 订单动态`}
              </div>
            </div>
          </button>
        ) : null}
        {bubbleMeta}
      </div>
    </div>
  );
}

/** 全屏图片查看 */
export function ImageViewer({ img, onClose }: { img: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90" onClick={onClose}>
      <img src={img} alt="图片" className="max-h-full max-w-full object-contain" />
      <button type="button" className="absolute right-4 top-4 rounded-full bg-white/15 px-3 py-1.5 text-sm text-white" onClick={onClose}>
        关闭
      </button>
    </div>
  );
}
