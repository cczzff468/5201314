'use client';

/**
 * 斗地主 App（v4.9.57 机主令清单）：
 * 0) v4.9.57：①定地主即并入底牌（17→20，机主令「谁当上了地主那底牌就立马给他」，
 *    「底牌归地主」金徽删除）；②侧座名字单独一行对齐头像，身份/牌数/时钟标签行移旁边；
 *    ③出牌/不出/提示按钮下移 14px；④聊天预览气泡常驻（去 8s 时效窗）；⑤首页底部固定
 *    入口栏（战绩｜排行榜｜设置）；⑥退出房间闪屏根修（exitRoomId 抑制 SSE ended 回声）；
 *    ⑦我出牌乐观显示（本地校验过立即亮牌+手牌立即变短）；⑧横屏方向自适应+手动转向
 *    （game-landscape）；⑨邀请 AI 入座回执卡 / AI 自动邀请卡（game-invite.ts）。
 * 1) 布局：①右座标签行 [钟][牌数][身份]（时钟朝桌心）；左座 [身份][牌数][钟]；名字
 *    单独一行居中在头像正下方；②出牌/不出/提示按钮 + 叫抢按钮 + 等待提示 + 托管徽章
 *    全部在牌桌正中；我的时钟在出牌按钮右面（与按钮同排居中）；
 * 2) 「打不过」红色大字提示：选的牌压不过上家 → 桌面正中闪现「打不过」+ 吐司带牌型；
 *    提示按钮无解时告知「只能不出」；
 * 3) 底牌贴最上边缘居中（定地主即亮出，引擎 prepareDouble 已并入地主手牌）；
 * 4) 炸弹判定改 classify 牌型（旧版 4 张就当炸弹——三带一/四带二误闪误响）；
 * 5) registry fullBleedTop：APK 里海洋蓝从物理屏顶 y=0 铺起，系统状态栏条带不再是白带（沉浸式）。
 * 流程延续：发牌 → 叫地主 → 抢地主 → 加倍 → 出牌；超时 AI 代打 + 托管 + 看门狗自愈。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3, Bot, BookOpenText, ChevronLeft, History, Loader2, LogOut, Mic, Plus, Send,
  Settings as SettingsIcon, Sparkles, Swords, Users, Crown, Volume2, Trophy, X, Gamepad2,
  MessageCircle,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { GameMatchOverlay } from '@/components/apps/game-match-overlay';
import { LandscapeStage } from '@/components/apps/game-landscape';
import { useVoiceRecorder } from '@/components/apps/voice-input';
import { setImmersive } from '@/lib/ios/immersive-store';
import { useUI } from '@/lib/ios/store';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor, ownerRealName } from '@/lib/ios/contacts-store';
import { displayNameOf, type ContactRecord } from '@/lib/contacts';
import { platformAvatar, platformName, type GameRoomView, type GameMemberView } from '@/lib/online/types';
import { onlineDisplayName } from '@/lib/online/remarks';
import { pickStrangers } from '@/lib/games/stranger-pool';
import {
  beats, cardName, cardSuit, classify, decideBid, decideDouble, decideMoveState,
  genMoves, isRedSuit, type CardId, type DdzState, type MoveShape,
} from '@/lib/games/ddz';
import { gameAiChatReply, gameDdzPlay, gameDdzStyle, gameMemoryWrite, pickTableTalk, type GameChatMsg, type DdzPlayStyle } from '@/lib/games/game-ai';
import { recordGameResult, gameSoundAllOn } from '@/lib/games/records';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { appendLocalGameCard } from '@/lib/games/game-invite';
// v4.9.63 机主令「真实采样音效 + 轻快背景音乐（带开关）」：共享游戏音频引擎
import { sndCardFlick, sndDeal, sndExplosion, sndHorn, sndDefeat, bindBgm, ddzBgmFlag, hapticBomb, hapticWin } from '@/lib/games/game-audio';

type Screen = 'home' | 'lobby' | 'online';

// ---------------- 设计令牌（v4.9.60 机主令「斗地主所有界面背景变蓝色大海风格」） ----------------
/** 牌桌：大海蓝三层径向（机主令「打牌背景变成蓝色，大海的颜色」） */
const OCEAN_LIGHT = '#5ec3ef';
const OCEAN_MID = '#2f9ad2';
const OCEAN_DEEP = '#1173b4';
/** 大海蓝垂直渐变（首页/大厅/面板/邀请浮层全部换装——v4.9.60） */
const OCEAN_BG = 'linear-gradient(180deg, #c7e8fa 0%, #93d2f0 30%, #5fb3e4 62%, #2f9ad2 100%)';
/** 大海色系文字（深海军蓝，压在浅海背景上） */
const INK = 'text-[#12314e]';
const INK_SOFT = 'text-[#3d5a74]';
const INK_FAINT = 'text-[#557089]';
/** 玻璃面板 */
const GLASS = 'border border-white/80 bg-white/70 backdrop-blur-xl';
const GLASS_SOFT = 'border border-white/70 bg-white/50 backdrop-blur-lg';
const GLASS_SHADOW = 'shadow-[0_2px_12px_rgba(24,36,54,0.08)]';
/** 蓝主按钮（机主令「灰白蓝」） */
const BLUE_BTN = 'bg-[#2f6bdf] text-white shadow-[0_3px_12px_rgba(47,107,223,0.35)]';
/** 金色牌型提示（机主令：金色、放大、3 秒） */
const GOLD_HINT = 'text-[#f0b429]';

// ---------------- 音效（v4.9.63 机主令「真实采样音效」换装） ----------------
// 大动静（发牌沙沙 / 炸弹轰鸣 / 胜利号角 / 惜败）走 lib/games/game-audio 的
// 噪声层+谐波层合成（采样感）；小 UI 提示音保留轻量 ddzTone。
let ddzAudio: AudioContext | null = null;
function ddzEnsureAudio(): AudioContext | null {
  try {
    if (!ddzAudio) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ddzAudio = new AudioContext();
    }
    if (ddzAudio.state === 'suspended') void ddzAudio.resume();
    return ddzAudio;
  } catch {
    return null;
  }
}
function ddzTone(freqs: number[], dur = 0.14, gain = 0.045, type: OscillatorType = 'sine', gap = 0.06): void {
  if (!ddzSoundEnabled()) return; // v4.9.57 设置 › 音效关闭
  const ctx = ddzEnsureAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  freqs.forEach((f, i) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    const st = t0 + i * gap;
    g.gain.setValueAtTime(0.0001, st);
    g.gain.exponentialRampToValueAtTime(gain, st + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, st + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(st);
    osc.stop(st + dur + 0.05);
  });
}
const ddzSfxOn = (): boolean => ddzSoundEnabled();
const SND = {
  /** 出牌：牌擦声（采样感） */
  play: (): void => sndCardFlick(ddzSfxOn),
  pass: (): void => ddzTone([300], 0.08, 0.03, 'triangle'),
  bid: (): void => ddzTone([440, 554], 0.09, 0.04, 'sine', 0.05),
  rob: (): void => ddzTone([523, 660, 784], 0.16, 0.05, 'triangle', 0.055),
  /** 炸弹/王炸：真爆炸（低频轰鸣 + 下潜 + 冲击波）+ 触感重震（v4.9.64 机主令） */
  bomb: (): void => { sndExplosion(ddzSfxOn); hapticBomb(); },
  /** 发牌：沙沙（三连牌擦声） */
  deal: (): void => sndDeal(ddzSfxOn),
  /** 胜利：铜管号角三连（so-do-mi-do 上扬）+ 欢庆触感（v4.9.64 机主令） */
  win: (): void => { sndHorn(ddzSfxOn, true); hapticWin(); },
  /** 惜败：下行小调三音 */
  lose: (): void => sndDefeat(ddzSfxOn),
};

/** 牌桌动画关键帧（单点注入） */
const DDZ_KEYFRAMES = `
@keyframes ddzDeal { 0% { opacity: 0; transform: translateY(80px) scale(.4); } 100% { opacity: 1; } }
@keyframes ddzFlash { 0% { opacity: .7; } 100% { opacity: 0; } }
@keyframes ddzShake { 0%,100% { transform: translate(0,0); } 20% { transform: translate(-7px,4px); } 40% { transform: translate(6px,-5px); } 60% { transform: translate(-5px,3px); } 80% { transform: translate(4px,-2px); } }
@keyframes ddzRays { to { transform: rotate(360deg); } }
@keyframes ddzBottomIn { from { transform: rotateY(180deg) translateY(-8px); opacity: 0; } to { transform: rotateY(0) translateY(0); opacity: 1; } }
@keyframes ddzSlideR { from { transform: translateX(40px); opacity: 0; } }
@keyframes ddzSlideUp { from { transform: translateY(36px); opacity: 0; } }
@keyframes ddzPopIn { from { transform: scale(.72); opacity: 0; } }
@keyframes ddzFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
@keyframes ddzBubble { 0% { transform: translateY(0) scale(.6); opacity: 0; } 12% { opacity: .55; } 88% { opacity: .3; } 100% { transform: translateY(-64px) scale(1.05); opacity: 0; } }
@keyframes ddzRay { 0%,100% { opacity: .55; } 50% { opacity: 1; } }
`;

// ---------------- v4.9.57 设置页开关（首页底栏 › 设置）：音效 / 桌面装饰 ----------------
/** 音效开关（localStorage 'ddz-sound'，默认开）；模块级缓存避免每声一次读盘。
 *  v4.9.76 再叠全局游戏音效总开关（game-sound-all）：设置里关了全游戏音效全静 */
let ddzSoundCache: boolean | null = null;
function ddzSoundEnabled(): boolean {
  if (!gameSoundAllOn()) return false;
  if (ddzSoundCache == null) {
    try { ddzSoundCache = window.localStorage.getItem('ddz-sound') !== '0'; } catch { ddzSoundCache = true; }
  }
  return ddzSoundCache;
}
export function setDdzSound(on: boolean): void {
  try { window.localStorage.setItem('ddz-sound', on ? '1' : '0'); } catch { /* 忽略 */ }
  ddzSoundCache = on;
}
/** 大海装饰开关（localStorage 'ddz-decor'，默认开）；变化时广播事件，牌桌即时重绘 */
let ddzDecorCache: boolean | null = null;
export function ddzDecorOn(): boolean {
  if (ddzDecorCache == null) {
    try { ddzDecorCache = window.localStorage.getItem('ddz-decor') !== '0'; } catch { ddzDecorCache = true; }
  }
  return ddzDecorCache;
}
export function setDdzDecor(on: boolean): void {
  try { window.localStorage.setItem('ddz-decor', on ? '1' : '0'); } catch { /* 忽略 */ }
  ddzDecorCache = on;
  window.dispatchEvent(new CustomEvent('ddz-decor-change'));
}

// ---------------- 扑克牌面（v4.9.55：白瓷面 · 衬线双角标 · 自绘 SVG 花色 · 大小王小丑帽徽） ----------------
// v4.9.55 机主令「JQK 再美化，和其他牌一样」：JQK 不再另开宫廷框——与数字牌完全同一套
// 角标 + 中央大花色水印（只多一个角标衬线字母），视觉与其他牌完全一致。
const SUIT_RED = 'text-[#d6362b]';
const SUIT_BLACK = 'text-[#1d2330]';

/** 花色一套（简约几何 SVG——机主令「大王小王JQK不好看，找好看简约的一套」） */
const SUIT_PATH: Record<string, string> = {
  '♥': 'M12 20.7C12 20.7 3.7 14.7 3.7 9C3.7 6 6 3.7 8.7 3.7C10.3 3.7 11.4 4.5 12 5.6C12.6 4.5 13.7 3.7 15.3 3.7C18 3.7 20.3 6 20.3 9C20.3 14.7 12 20.7 12 20.7Z',
  '♠': 'M12 2.4C12 2.4 4.6 9.7 4.6 14C4.6 16.4 6.4 18 8.5 18C9.8 18 11 17.4 11.6 16.5C11.5 18.1 10.9 19.6 9.8 20.8H14.2C13.1 19.6 12.5 18.1 12.4 16.5C13 17.4 14.2 18 15.5 18C17.6 18 19.4 16.4 19.4 14C19.4 9.7 12 2.4 12 2.4Z',
  '♦': 'M12 2.4C13.5 6.2 16.1 9.9 18.7 12.2C16.1 14.5 13.5 18.2 12 22C10.5 18.2 8 14.5 5.4 12.2C8 9.9 10.6 6.2 12 2.4Z',
};

/** 花色图标（fill=currentColor——颜色由父级文字色控制） */
function SuitSvg({ suit, className }: { suit: string; className?: string }): ReactNode {
  if (suit === '♣') {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <circle cx="12" cy="7" r="4.05" />
        <circle cx="7.1" cy="13.2" r="4.05" />
        <circle cx="16.9" cy="13.2" r="4.05" />
        <path d="M11.4 16.2C11.3 18 10.7 19.6 9.7 20.8H14.3C13.3 19.6 12.7 18 12.6 16.2Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d={SUIT_PATH[suit] ?? SUIT_PATH['♠']} />
    </svg>
  );
}

/** v4.9.63 机主令「牌面素材升级：JQK 插画牌面、大小王定制美术」：
 *  ①JQK 中央插画——宫廷人物线稿（K 王冠+披须 / Q 头冠+发卷 / J 贝雷帽+羽饰），
 *    胸口佩本牌花色徽记，人物卡在椭圆框里（插画牌面口径）；
 *  ②大小王定制小丑全身像——双尖铃铛帽 + 笑脸 + 波浪领圈，大王朱红 / 小王墨色。 */

/** 牌面内嵌花色徽记（SUIT_PATH 24×24 缩放置于 SVG 指定位置；♣ 用三圆+柄） */
function suitPipInSvg(suit: string, x: number, y: number, scale: number): ReactNode {
  if (suit === '♣') {
    return (
      <g transform={`translate(${x},${y}) scale(${scale})`} fill="currentColor">
        <circle cx="12" cy="7" r="4.05" />
        <circle cx="7.1" cy="13.2" r="4.05" />
        <circle cx="16.9" cy="13.2" r="4.05" />
        <path d="M11.4 16.2C11.3 18 10.7 19.6 9.7 20.8H14.3C13.3 19.6 12.7 18 12.6 16.2Z" />
      </g>
    );
  }
  return (
    <g transform={`translate(${x},${y}) scale(${scale})`} fill="currentColor">
      <path d={SUIT_PATH[suit] ?? SUIT_PATH['♠']} />
    </g>
  );
}

/** JQK 宫廷人物插画（线稿：头 + 肩 + 专属头饰 + 胸口花色徽记） */
function RoyalFigure({ rank, suit, className }: { rank: 'J' | 'Q' | 'K'; suit: string; className?: string }): ReactNode {
  return (
    <svg viewBox="0 0 48 64" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {/* 身体：披肩斗篷 */}
      <path d="M11 56 Q12 40 24 37 Q36 40 37 56 Z" fill="currentColor" fillOpacity="0.12" />
      {/* 头 */}
      <circle cx="24" cy="23" r="8.2" fill="currentColor" fillOpacity="0.12" />
      {/* 眼睛 */}
      <circle cx="21.2" cy="22" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="26.8" cy="22" r="0.9" fill="currentColor" stroke="none" />
      {/* 嘴：K 威严平线 / Q 微笑 / J 活泼开口笑 */}
      {rank === 'K'
        ? <path d="M21.5 26.5 H26.5" />
        : rank === 'Q'
          ? <path d="M21.5 26.5 Q24 28.6 26.5 26.5" />
          : <path d="M21 26 Q24 30 27 26 Z" fill="currentColor" fillOpacity="0.5" stroke="none" />}
      {/* 头饰（rank 专属） */}
      {rank === 'K' && (
        <>
          {/* 王冠：三尖 + 珠 */}
          <path d="M14.5 13.5 L17 5.5 L21 11.5 L24 3.2 L27 11.5 L31 5.5 L33.5 13.5 Z" fill="currentColor" fillOpacity="0.22" />
          <circle cx="17" cy="5.5" r="1.3" fill="currentColor" stroke="none" />
          <circle cx="24" cy="3.2" r="1.3" fill="currentColor" stroke="none" />
          <circle cx="31" cy="5.5" r="1.3" fill="currentColor" stroke="none" />
          {/* 胡须 */}
          <path d="M19.5 28.5 Q24 33.5 28.5 28.5" strokeOpacity="0.75" />
        </>
      )}
      {rank === 'Q' && (
        <>
          {/* 头冠：弧带 + 中央宝石 */}
          <path d="M15.5 13.5 Q17.5 6.5 24 8.5 Q30.5 6.5 32.5 13.5 Z" fill="currentColor" fillOpacity="0.22" />
          <circle cx="24" cy="8" r="1.6" fill="currentColor" stroke="none" />
          {/* 发卷 */}
          <path d="M15 15 Q12.5 18.5 14.5 21.5" strokeOpacity="0.7" />
          <path d="M33 15 Q35.5 18.5 33.5 21.5" strokeOpacity="0.7" />
        </>
      )}
      {rank === 'J' && (
        <>
          {/* 贝雷帽 + 羽饰 */}
          <path d="M13.5 13.5 Q14 4.5 25 5 Q35.5 5.5 34.5 13.5 Z" fill="currentColor" fillOpacity="0.22" />
          <path d="M33.5 8 Q38.5 4.5 40.5 1.5" />
          <path d="M39.5 5.5 L41.5 1" strokeWidth="1" />
        </>
      )}
      {/* 胸口花色徽记 */}
      {suitPipInSvg(suit, 18, 42, 0.5)}
    </svg>
  );
}

/** 大小王定制小丑全身像（双尖铃铛帽 + 笑脸 + 波浪领圈 + 铃铛） */
function JokerFigure({ className }: { className?: string }): ReactNode {
  return (
    <svg viewBox="0 0 48 64" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {/* 双尖铃铛帽 */}
      <path d="M12.5 21 Q9 6 19.5 11 Q24 3 28.5 11 Q39 6 35.5 21 Q24 17.5 12.5 21 Z" fill="currentColor" fillOpacity="0.18" />
      {/* 帽尖铃铛 */}
      <circle cx="10.5" cy="7" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="24" cy="4.5" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="37.5" cy="7" r="1.7" fill="currentColor" stroke="none" />
      {/* 脸 */}
      <circle cx="24" cy="29" r="8.6" fill="currentColor" fillOpacity="0.12" />
      {/* 眯眯眼（小丑笑脸） */}
      <path d="M18.8 27.6 Q20.6 26 22.4 27.6" />
      <path d="M25.6 27.6 Q27.4 26 29.2 27.6" />
      {/* 大笑嘴 */}
      <path d="M19.8 31.4 Q24 36.2 28.2 31.4 Z" fill="currentColor" fillOpacity="0.5" stroke="none" />
      {/* 波浪领圈 */}
      <path d="M13 43.5 Q16.5 39 20 43.5 Q24 39 28 43.5 Q31.5 39 35 43.5 Q33 49.5 24 49.5 Q15 49.5 13 43.5 Z" fill="currentColor" fillOpacity="0.14" />
      {/* 领圈尖铃铛 */}
      <circle cx="14.5" cy="46" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="33.5" cy="46" r="1.2" fill="currentColor" stroke="none" />
      {/* 身体小衫 */}
      <path d="M17 50.5 Q24 48.5 31 50.5 L32 57.5 Q24 59.5 16 57.5 Z" fill="currentColor" fillOpacity="0.12" />
    </svg>
  );
}

function CardFace({ id, size = 'hand', selected, dim, onClick }: {
  id: CardId;
  size?: 'hand' | 'mid' | 'small' | 'bottom';
  selected?: boolean;
  dim?: boolean;
  onClick?: () => void;
}) {
  const isJoker = id >= 52;
  const bigJoker = id === 53;
  const red = bigJoker || (!isJoker && isRedSuit(id));
  const label = cardName(id);
  const suit = cardSuit(id);
  // v4.9.63 机主令「JQK 插画牌面」：J/Q/K 走宫廷人物插画（其余数字牌照旧花色水印）
  const isCourt = !isJoker && (label === 'J' || label === 'Q' || label === 'K');
  const courtRank = isCourt ? (label as 'J' | 'Q' | 'K') : null;
  const rankCls = size === 'hand' ? 'text-[19px]' : size === 'mid' ? 'text-[16px]' : size === 'small' ? 'text-[13px]' : 'text-[11px]';
  const pipCls = size === 'hand' ? 'h-[12px] w-[12px]' : size === 'mid' ? 'h-[10px] w-[10px]' : size === 'small' ? 'h-[8px] w-[8px]' : 'h-[7px] w-[7px]';
  const waterCls = size === 'hand' ? 'h-[36px] w-[36px]' : size === 'mid' ? 'h-[30px] w-[30px]' : size === 'small' ? 'h-[22px] w-[22px]' : 'h-[18px] w-[18px]';
  // 人物插画尺寸（48:64 比例）；王用全身像稍大
  const figureCls = size === 'hand'
    ? 'h-[58px] w-[43px]'
    : size === 'mid'
      ? 'h-[50px] w-[37px]'
      : size === 'small'
        ? 'h-[40px] w-[30px]'
        : 'h-[34px] w-[26px]';
  const sz = size === 'hand'
    ? 'h-[86px] w-[60px] rounded-[9px]'
    : size === 'mid'
      ? 'h-[74px] w-[52px] rounded-[8px]'
      : size === 'small'
        ? 'h-[60px] w-[42px] rounded-[7px]'
        : 'h-[52px] w-[36px] rounded-[6px]';
  return (
    <div
      role={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-label={isJoker ? label : `${label}${suit}`}
      className={`relative shrink-0 select-none bg-white font-serif ${sz} ${selected
        ? 'border-[1.5px] border-[#2f6bdf] shadow-[0_0_0_2px_rgba(47,107,223,0.28),0_8px_18px_rgba(9,42,74,0.3)]'
        : 'border border-[#12263c]/12 shadow-[0_3px_9px_rgba(9,42,74,0.28),0_1px_2px_rgba(9,42,74,0.16)]'} ${dim ? 'opacity-55' : ''} ${onClick ? 'cursor-pointer' : ''}`}
    >
      {/* 角标（左上：点数 + 花色——衬线体经典扑克观感）
          v4.9.61 机主令「大小王文字弄反了」：角标改为竖排 大/王、小/王（大/小在上，
          王在下——两字同字号；旧版「王」大字在上 + 「大/小」小字在下，读成「王大」「王小」反了） */}
      <div className={`absolute left-[5px] top-[4px] flex flex-col items-center leading-none ${red ? SUIT_RED : SUIT_BLACK}`}>
        <span className={`font-bold tracking-tight ${rankCls}`}>{isJoker ? (bigJoker ? '大' : '小') : label}</span>
        {isJoker
          ? <span className={`mt-[1px] font-bold tracking-tight ${rankCls}`}>王</span>
          : <SuitSvg suit={suit} className={`mt-[2px] shrink-0 ${pipCls}`} />}
      </div>
      {/* 角标（右下：倒转双索引——经典扑克） */}
      {!isJoker && (
        <div className={`absolute bottom-[3px] right-[5px] flex rotate-180 flex-col items-center leading-none ${red ? SUIT_RED : SUIT_BLACK}`}>
          <span className={`font-bold tracking-tight ${rankCls}`}>{label}</span>
          <SuitSvg suit={suit} className={`mt-[2px] shrink-0 ${pipCls}`} />
        </div>
      )}
      {isJoker && (
        <span className={`absolute bottom-[4px] right-[5px] rotate-180 text-[7px] font-bold tracking-[0.16em] ${red ? SUIT_RED : SUIT_BLACK}`}>JOKER</span>
      )}
      {/* 中央：大花色水印（数字牌） */}
      {!isJoker && !isCourt && (
        <div className={`absolute inset-0 flex items-center justify-center opacity-[0.15] ${red ? SUIT_RED : SUIT_BLACK}`}>
          <SuitSvg suit={suit} className={waterCls} />
        </div>
      )}
      {/* v4.9.63 机主令「JQK 插画牌面」：中央宫廷人物线稿 + 椭圆内框（插画牌面口径） */}
      {courtRank && (
        <div className={`absolute inset-0 flex items-center justify-center ${red ? SUIT_RED : SUIT_BLACK}`}>
          <RoyalFigure rank={courtRank} suit={suit} className={figureCls} />
        </div>
      )}
      {/* v4.9.63 机主令「大小王定制美术」：中央小丑全身像（大王朱红 / 小王墨色） */}
      {isJoker && (
        <div className={`absolute inset-0 flex items-center justify-center ${red ? SUIT_RED : SUIT_BLACK}`}>
          <JokerFigure className={figureCls} />
        </div>
      )}
    </div>
  );
}

/** 牌背（深海蓝织纹 + 斗徽记——配大海蓝桌面） */
function CardBack({ size = 'small' }: { size?: 'mid' | 'small' | 'bottom' }) {
  const sz = size === 'mid' ? 'h-[74px] w-[52px] rounded-[8px]' : size === 'small' ? 'h-[60px] w-[42px] rounded-[7px]' : 'h-[52px] w-[36px] rounded-[6px]';
  return (
    <div className={`relative shrink-0 overflow-hidden border border-white/55 shadow-[0_3px_9px_rgba(9,42,74,0.32)] ${sz}`} style={{ background: 'linear-gradient(160deg, #2f86c8 0%, #1c5f9e 55%, #164f84 100%)' }}>
      <div className="absolute inset-0" style={{ background: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.10) 0 4px, transparent 4px 9px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.10) 0 4px, transparent 4px 9px)' }} />
      <div className="absolute inset-[3px] rounded-[4px] border border-white/40" />
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-white/22 px-1 py-px text-[9px] font-black text-white">斗</span>
      </div>
    </div>
  );
}

/** 出牌展示行（整整齐齐一行、无旋转；zIndex 递增——后牌在上，后牌角标可见） */
function CardsRow({ cards, size = 'mid' }: { cards: CardId[]; size?: 'mid' | 'small' }) {
  const overlap = size === 'mid' ? (cards.length > 10 ? 18 : 22) : cards.length > 10 ? 13 : 16;
  return (
    <div className="flex items-end">
      {cards.map((c, i) => (
        <div key={`${c}-${i}`} className="relative" style={{ marginLeft: i > 0 ? -overlap : 0, zIndex: 30 + i }}>
          <CardFace id={c} size={size} />
        </div>
      ))}
    </div>
  );
}

// ---------------- 座位信息 ----------------
interface TableSeat {
  id: string;
  name: string;
  avatar?: string;
  /** v4.9.62 机主令「匹配 AI 的头像改纯色、不显示文字」：无档案 AI 路人纯色块 */
  noText?: boolean;
  isAi: boolean;
  isMe: boolean;
  isLandlord: boolean;
  isTurn: boolean;
  handCount: number;
  /** 最新表态气泡（叫/抢/加倍） */
  actPill: string | null;
  /** 该座位当前轮出牌（座位旁伸向中央——机主令「不要在中央再显示一份」） */
  lastCards: CardId[] | null;
  /** 气泡（牌桌插话/聊天预览——头像上面） */
  bubble: string | null;
  /** 本局累计得分（结算时） */
  score?: number | null;
  /** 真人座位（显示倒计时时钟数据源用） */
  isHuman: boolean;
}

/** 牌数小牌（机主令 v4.9.52：牌数放在名字的左右面） */
function CardCount({ n }: { n: number }) {
  return (
    <span
      className="flex h-[24px] w-[17px] shrink-0 items-center justify-center rounded-[3px] border border-[#1a2233]/12 bg-white shadow-[0_1px_4px_rgba(24,36,54,0.16)]"
      aria-label={`剩 ${n} 张牌`}
    >
      <span className={`text-[10.5px] font-extrabold tabular-nums leading-none ${n <= 2 ? 'text-[#d6362b]' : 'text-[#2f6bdf]'}`}>{n}</span>
    </span>
  );
}

/** 金色牌型提示（机主令 v4.9.52：放在那手牌旁边、金色、放大、3 秒） */
function GoldTypeHint({ text, className = '' }: { text: string; className?: string }) {
  return (
    <span
      className={`pointer-events-none absolute z-30 whitespace-nowrap text-[21px] font-black italic tracking-wide ${GOLD_HINT} ${className}`}
      style={{ textShadow: '0 1px 0 #7a5a00, 0 2px 8px rgba(122,82,0,0.38)', animation: 'ddzPopIn .25s cubic-bezier(.2,.9,.3,1.25) both' }}
      aria-label={`牌型 ${text}`}
    >
      {text}
    </span>
  );
}

/** 真时钟（机主令 v4.9.52：放头像偏上，每个座位都有）——模拟表盘指针扫秒 + 数字秒。
 *  externalLeft = 权威剩余秒（我的回合，与超时 AI 代打同步）；缺省时内部 20s 倒计时（对手/AI 座位近似）。 */
function TurnClock({ externalLeft, size = 32 }: { externalLeft?: number | null; size?: number }) {
  const [frac, setFrac] = useState(20);
  useEffect(() => {
    if (externalLeft != null) return;
    const t0 = Date.now();
    setFrac(20);
    const iv = window.setInterval(() => setFrac(Math.max(0, 20 - (Date.now() - t0) / 1000)), 100);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalLeft == null]);
  const left = externalLeft ?? frac;
  const urgent = left <= 5;
  const r = size / 2;
  const angle = ((20 - left) / 20) * 360; // 20s 扫一整圈
  const ticks = Array.from({ length: 12 }, (_, i) => (i * 30 * Math.PI) / 180);
  return (
    <span className="flex items-center gap-1" role="timer" aria-label={`剩余 ${Math.ceil(left)} 秒`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle cx={r} cy={r} r={r - 1.5} fill="white" stroke={urgent ? '#e5484d' : '#c7d2e4'} strokeWidth="1.5" />
        {ticks.map((a, i) => {
          const inner = r - 3.5;
          const outer = r - 1.5;
          const x1 = r + inner * Math.cos(a);
          const y1 = r + inner * Math.sin(a);
          const x2 = r + outer * Math.cos(a);
          const y2 = r + outer * Math.sin(a);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={i % 3 === 0 ? '#7183a0' : '#c7d2e4'} strokeWidth={i % 3 === 0 ? 1.4 : 1} />;
        })}
        {/* 指针（真时钟：扫秒针平滑扫动） */}
        <g transform={`rotate(${angle} ${r} ${r})`}>
          <line x1={r} y1={r} x2={r} y2={r - 7.5} stroke={urgent ? '#e5484d' : '#2f6bdf'} strokeWidth="2" strokeLinecap="round" />
        </g>
        <circle cx={r} cy={r} r="1.6" fill={urgent ? '#e5484d' : '#2f6bdf'} />
      </svg>
      <span className={`text-[10.5px] font-bold tabular-nums drop-shadow-[0_1px_2px_rgba(9,42,74,0.6)] ${urgent ? 'text-[#ffe3e0]' : 'text-white'}`}>{Math.ceil(left)}s</span>
    </span>
  );
}

/** 侧座（横屏左右 · v4.9.57 机主令「头像和名字对齐，标签按钮往旁边移移」）：
 *  头像在上；名字单独一行居中（正对头像下方对齐）；身份/牌数/时钟标签行移到名字
 *  下方（不跟名字挤一行）——右座 [钟][牌数][身份]、左座 [身份][牌数][钟]（时钟都朝桌心）；
 *  聊天气泡在头像上面（多行换行不截断）；当前轮出牌从头像旁伸向桌心（右座在时钟左面、
 *  左座在时钟右面）+ 金色牌型提示挂在那手牌旁。 */
function SeatBadge({ seat, side, clockLeft, hint }: {
  seat: TableSeat; side: 'left' | 'right'; clockLeft?: number | null; hint?: string | null;
}) {
  const identity = seat.isLandlord ? (
    <span className="flex items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow-[0_1px_4px_rgba(9,42,74,0.35)]">
      <Crown className="h-2 w-2" />地主
    </span>
  ) : (
    <span className="rounded-full bg-white/22 px-1 py-[1px] text-[8.5px] font-bold text-white/95 backdrop-blur-[2px]">农民</span>
  );
  const clock = seat.isTurn ? <TurnClock externalLeft={clockLeft ?? undefined} size={22} /> : null;
  return (
    <div className="relative flex flex-col items-center gap-[3px]">
      {/* v4.9.62 机主令「气泡大小随字数自适应 + 不许溢出边缘」：宽度随内容生长、
          上限内自动换行；bottom-full 锚定头像上方（旧版 -top 定位多行时会盖住头像） */}
      {seat.bubble && (
        <div
          className={`pointer-events-none absolute bottom-full left-1/2 z-30 mb-[5px] w-max max-w-[158px] -translate-x-1/2 break-words rounded-[13px] px-2 py-[3px] text-[11px] font-bold leading-[1.3] shadow-md line-clamp-4 ${side === 'left' ? 'rounded-bl-[4px]' : 'rounded-br-[4px]'} bg-white/92 text-[#2d3a4e] backdrop-blur`}
        >
          {seat.bubble}
        </div>
      )}
      {/* 头像（轮到 = 白描边）；当前轮出牌伸向桌心（唯一一份）+ 金色牌型提示 */}
      <div className="relative shrink-0">
        <div className={seat.isTurn ? 'rounded-full ring-[2.5px] ring-white/90' : ''}>
          <AvatarImg src={seat.avatar || undefined} name={seat.name} size={44} shape="circle" noText={seat.noText} />
        </div>
        {seat.lastCards && seat.lastCards.length > 0 && (
          <div className={`pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 ${side === 'left' ? 'left-full ml-2' : 'right-full mr-2'}`}>
            {hint && <GoldTypeHint text={hint} className="absolute -top-[26px] left-0" />}
            <div className="scale-[0.78] origin-top-left">
              <CardsRow cards={seat.lastCards} size="small" />
            </div>
          </div>
        )}
      </div>
      {/* v4.9.61 机主令：名字与标签同一行——左座 [名字][身份][牌数][钟]（时钟朝桌心=最右）、
          右座 [钟][牌数][身份][名字]（时钟朝桌心=最左）；不再名字一行、标签一行 */}
      <span className="flex min-w-0 max-w-full items-center gap-1">
        {side === 'left' && <span className="max-w-[58px] shrink truncate text-[11px] font-semibold leading-tight text-white drop-shadow-[0_1px_2px_rgba(9,42,74,0.5)]">{seat.name}</span>}
        {side === 'left' && identity}
        {side === 'left' && <CardCount n={seat.handCount} />}
        {side === 'left' && clock}
        {side === 'right' && clock}
        {side === 'right' && <CardCount n={seat.handCount} />}
        {side === 'right' && identity}
        {side === 'right' && <span className="max-w-[58px] shrink truncate text-[11px] font-semibold leading-tight text-white drop-shadow-[0_1px_2px_rgba(9,42,74,0.5)]">{seat.name}</span>}
      </span>
      {/* 叫地主/不叫提示（表态胶囊） */}
      {seat.actPill && (
        <span
          className={`rounded-full px-2 py-[2px] text-[9.5px] font-bold ${seat.actPill === '不叫' || seat.actPill === '不抢' || seat.actPill === '不加倍'
            ? 'bg-white/92 text-[#6b7280] shadow-md backdrop-blur'
            : `text-white ring-1 ring-white/40 ${BLUE_BTN}`}`}
        >
          {seat.actPill}
        </span>
      )}
      {typeof seat.score === 'number' && seat.score !== 0 && (
        <span className={`text-[10.5px] font-bold tabular-nums leading-none ${seat.score > 0 ? 'text-[#8de6a8]' : 'text-[#ffc2be]'}`}>
          {seat.score > 0 ? '+' : ''}{seat.score}
        </span>
      )}
    </div>
  );
}

/** 大海装饰（机主令 v4.9.53「背景变大海蓝，再弄一点装饰」）：斜光束 + 缓升气泡 + 底部浪沿 + 深水晕影 */
function OceanDecor(): ReactNode {
  const bubbles = [
    { l: '10%', s: 9, d: 0 }, { l: '24%', s: 6, d: 1.2 }, { l: '38%', s: 12, d: 0.6 },
    { l: '52%', s: 7, d: 1.8 }, { l: '66%', s: 10, d: 0.3 }, { l: '78%', s: 6, d: 1.5 },
    { l: '88%', s: 8, d: 0.9 }, { l: '31%', s: 5, d: 2.4 }, { l: '59%', s: 5, d: 2.1 },
  ];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* 水体晕影（四角暗下去——深海纵深感） */}
      <div className="absolute inset-0" style={{ boxShadow: 'inset 0 0 130px rgba(7,45,84,0.38), inset 0 0 34px rgba(7,45,84,0.2)' }} />
      {/* 斜漏光光束 */}
      <div className="absolute -top-[12%] left-[16%] h-[135%] w-[90px] rotate-[18deg] bg-gradient-to-b from-white/16 to-transparent blur-[2px]" style={{ animation: 'ddzRay 7s ease-in-out infinite' }} />
      <div className="absolute -top-[12%] left-[54%] h-[135%] w-[140px] rotate-[24deg] bg-gradient-to-b from-white/11 to-transparent blur-[3px]" style={{ animation: 'ddzRay 9s ease-in-out 1.5s infinite' }} />
      {/* 缓升气泡群 */}
      {bubbles.map((b, i) => (
        <span
          key={i}
          className="absolute bottom-[13%] rounded-full border border-white/45 bg-white/12"
          style={{ left: b.l, width: b.s, height: b.s, animation: `ddzBubble ${5 + (i % 4) * 1.4}s linear ${b.d}s infinite` }}
        />
      ))}
      {/* 底部浪沿（两条叠浪） */}
      <svg className="absolute bottom-0 left-0 w-full opacity-[0.17]" viewBox="0 0 400 30" preserveAspectRatio="none" aria-hidden>
        <path d="M0 14 Q25 2 50 14 T100 14 T150 14 T200 14 T250 14 T300 14 T350 14 T400 14 V30 H0 Z" fill="#ffffff" />
        <path d="M0 22 Q25 12 50 22 T100 22 T150 22 T200 22 T250 22 T300 22 T350 22 T400 22 V30 H0 Z" fill="#ffffff" opacity=".7" />
      </svg>
    </div>
  );
}

// ---------------- 牌桌（横屏 · v4.9.56 布局） ----------------
// 顶栏：退出（左）| 底分·倍数（右）| 托管（右上角带「托管」字）
// 底牌：贴最上边缘居中 + 「底牌归地主」金徽
// 中段：左座 [名字|身份|牌数|钟] | 中央列（叫抢面板+按钮 / 我出的牌 / 等待提示——全在正中，
//        我的时钟在出牌按钮右面）| 右座 [钟|牌数|身份|名字]
// 手牌行：我的头像名字（牌的左面）| 整齐手牌（行中间）
// 底边条：斗地主·房间号（左）| 聊天语音（右下角）
function TableView({ seats, phase, bidStage, bottom, multiplier, baseUnit, myHand, selected, onSelect,
  myTurn, busy, canPass, onBid, onPlay, onPass, onHint, chatLog, chatBar,
  resultPanel, onExit, dealKey, endSound, hosting, onHostToggle, myClockLeft, roomNo, seatHint,
}: {
  seats: TableSeat[];
  phase: 'bidding' | 'playing' | 'ended';
  bidStage: 'call' | 'rob' | 'double';
  bottom: { cards: CardId[]; revealed: boolean };
  multiplier: number;
  baseUnit: number;
  myHand: CardId[];
  selected: number[];
  onSelect: (i: number, mode: 'add' | 'remove' | 'toggle') => void;
  myTurn: boolean;
  busy?: boolean;
  canPass: boolean;
  /** 叫/不叫（返回是否被服务端接受；失败时乐观隐藏回滚——机主令「点了按钮马上消失」） */
  onBid: (v: number) => boolean | Promise<boolean>;
  /** 出牌（返回是否被接受；失败时乐观隐藏回滚——机主令 v4.9.53「点了出牌按钮马上消失」） */
  onPlay: () => boolean | Promise<boolean>;
  /** 不出（同上） */
  onPass: () => boolean | Promise<boolean>;
  onHint: () => void;
  /** v4.9.64 机主令「历史聊天记录放在右下角那片区域，不要任何气泡和边框」：牌桌右下角纯文本行 */
  chatLog?: ReactNode;
  /** v4.9.64 机主令「输入框没有横向」根修：底边输入条（在旋转舞台坐标系内恒横向）；
   *  提供 → 底边行 = 房间号标签 + 输入条；缺省 → 沿用旧底边条 */
  chatBar?: ReactNode;
  resultPanel?: ReactNode;
  onExit: () => void;
  /** 新一局标识（变化时手牌区重挂 → 重播发牌动画） */
  dealKey?: string;
  endSound?: 'win' | 'lose';
  /** 托管开关（右上角——机主令 v4.9.52） */
  hosting: boolean;
  onHostToggle: () => void;
  /** 我的回合剩余秒（权威倒计时；null=不显示） */
  myClockLeft: number | null;
  /** 房间号短码（底边条「斗地主 · 房间号」——机主令 v4.9.52 移到底部左面边缘） */
  roomNo: string;
  /** 座位金色牌型提示（机主令：挂在出的牌旁边，3 秒） */
  seatHint?: (seatId: string) => string | null;
}) {
  const [left, right] = [seats[1], seats[2]];
  const me = seats[0];
  const n = myHand.length;
  // v4.9.57 设置 › 大海装饰开关（localStorage 持久；事件广播即时生效）
  const [decor, setDecor] = useState(true);
  useEffect(() => {
    setDecor(ddzDecorOn());
    const h = (): void => setDecor(ddzDecorOn());
    window.addEventListener('ddz-decor-change', h);
    return () => window.removeEventListener('ddz-decor-change', h);
  }, []);
  // 滑动多选（划过即选/取消）
  const dragMode = useRef<'add' | 'remove' | null>(null);
  const idxFromPoint = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y);
    // v4.9.56 根修：点击命中花色 SVG（牌面中央水印/角标花色都是 <svg> 内的 path）时
    // el 是 SVGElement 不是 HTMLElement——旧判定直接丢弃 → 点牌正中/花色上选不中牌。
    // closest 在 Element 上通用（HTML/SVG 通吃），照常取 [data-hi]。
    const card = el ? el.closest('[data-hi]') : null;
    if (!card) return null;
    const v = Number(card.getAttribute('data-hi'));
    return Number.isFinite(v) ? v : null;
  };
  const onHandDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const idx = idxFromPoint(e.clientX, e.clientY);
    if (idx == null) return;
    ddzEnsureAudio();
    const has = selected.includes(idx);
    const mode = has ? 'remove' : 'add';
    dragMode.current = mode;
    onSelect(idx, mode);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  };
  const onHandMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragMode.current) return;
    const idx = idxFromPoint(e.clientX, e.clientY);
    if (idx != null) onSelect(idx, dragMode.current);
  };
  const onHandUp = (): void => { dragMode.current = null; };

  // 叫/抢/加倍按钮：点击立即消失（乐观隐藏）——机主令 v4.9.52「点了以后马上反应，按钮必须消失」；
  // 回合/阶段推进后重新武装；服务端拒绝（如陈旧回合被拒）→ 回滚重现按钮。
  const [bidSent, setBidSent] = useState(false);
  useEffect(() => { setBidSent(false); }, [myTurn, phase, bidStage, dealKey]);
  const sendBid = (v: number): void => {
    if (v) {
      if (bidStage === 'call') SND.bid();
      else SND.rob();
    } else {
      SND.pass();
    }
    setBidSent(true);
    void Promise.resolve(onBid(v)).then((accepted) => { if (!accepted) setBidSent(false); });
  };

  // 出牌/不出：点击即隐（乐观隐藏——机主令 v4.9.53「点了以后让按钮消失，提示也消失」）；
  // 回合/阶段推进后重新武装；服务端/本地拒绝 → 回滚重现按钮。
  const [playSent, setPlaySent] = useState(false);
  useEffect(() => { setPlaySent(false); }, [myTurn, phase, dealKey]);
  const sendPlay = (): void => {
    setPlaySent(true);
    void Promise.resolve(onPlay()).then((accepted) => { if (!accepted) setPlaySent(false); });
  };
  const sendPass = (): void => {
    SND.pass();
    setPlaySent(true);
    void Promise.resolve(onPass()).then((accepted) => { if (!accepted) setPlaySent(false); });
  };

  // 出牌音效 + 炸弹冲击（白闪 + 震屏）
  const [boom, setBoom] = useState(0);
  const [shaking, setShaking] = useState(false);
  const lastSigRef = useRef('');
  const lastSig = `${phase}|${seats.map((s) => (s.lastCards ? s.lastCards.join(',') : '')).join(';')}`;
  useEffect(() => {
    if (lastSigRef.current === lastSig) return;
    const prev = lastSigRef.current;
    lastSigRef.current = lastSig;
    if (prev === '') { SND.deal(); return; }
    if (phase === 'ended') return;
    // v4.9.56 根修：炸弹判定改 classify 牌型——旧版「4 张就当炸弹」把三带一/四带二也
    // 当炸弹（白闪+震屏+炸弹音全误触发）；现在只有真 bomb/rocket 才算
    const bombPlayed = seats.some((s) => {
      if (!s.lastCards || s.lastCards.length === 0) return false;
      const t = classify(s.lastCards)?.type;
      return t === 'bomb' || t === 'rocket';
    });
    if (bombPlayed) {
      SND.bomb();
      setBoom((k) => k + 1);
      setShaking(true);
      window.setTimeout(() => setShaking(false), 480);
    } else {
      SND.play();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSig]);
  useEffect(() => {
    if (phase === 'ended') {
      if (endSound === 'win') SND.win();
      else if (endSound === 'lose') SND.lose();
    }
  }, [phase, endSound]);

  // 手牌重叠密度（机主令 v4.9.53 根修「牌越少牌叠起来」：旧版反了——牌少反而叠得死；
  // 现在越少越摊开、每张露出越多，牌多才收紧；总宽永远不超出舞台）
  const overlap = n >= 17 ? 40 : n >= 13 ? 34 : n >= 9 ? 26 : n >= 5 ? 18 : 10;

  const stageText = bidStage === 'call' ? '叫地主' : bidStage === 'rob' ? '抢地主' : '选择加倍';
  const turnSeat = seats.find((s) => s.isTurn);
  // 机主令 v4.9.53：点过叫/抢后中央「轮到你…」提示不再显示（防误会；点过即隐）
  const bidPrompt = phase === 'bidding' && myTurn
    ? bidStage === 'call' ? '轮到你叫地主' : bidStage === 'rob' ? '轮到你抢地主' : '轮到你选择加倍'
    : turnSeat ? `${turnSeat.name} 正在${stageText}…` : '发牌完毕';
  const myHint = me ? seatHint?.(me.id) ?? null : null;

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: `radial-gradient(ellipse at 50% 30%, ${OCEAN_LIGHT} 0%, ${OCEAN_MID} 48%, ${OCEAN_DEEP} 100%)` }}>
      <style>{DDZ_KEYFRAMES}</style>
      {/* 大海装饰：斜光束 + 缓升气泡 + 底部浪沿（可关：设置 › 桌面装饰） */}
      {decor && <OceanDecor />}
      {boom > 0 && (
        <div key={`flash-${boom}`} className="pointer-events-none absolute inset-0 z-40 bg-white" style={{ animation: 'ddzFlash .55s ease-out both' }} />
      )}
      <div className="relative flex h-full w-full flex-col" style={shaking ? { animation: 'ddzShake .45s ease-out both' } : undefined}>
        {/* 顶栏：退出（左）| 底分·倍数（右——机主令 v4.9.53）| 托管（右上角，图标下带「托管」二字） */}
        <div className="relative z-20 flex h-[42px] shrink-0 items-center gap-2 px-3">
          <button type="button" aria-label="退出房间" onClick={onExit} className={`flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1.5 text-[12px] font-semibold text-[#0e2a45] active:opacity-60 ${GLASS} ${GLASS_SHADOW}`}>
            <ChevronLeft className="h-3.5 w-3.5" /> 退出
          </button>
          <div className="flex-1" />
          <span className={`rounded-full px-2.5 py-[3px] text-[10.5px] font-semibold text-[#0e2a45] tabular-nums ${GLASS}`}>底分{baseUnit || 10}</span>
          <span className="rounded-full bg-white px-2.5 py-[3px] text-[10.5px] font-bold text-[#1c63b0] tabular-nums shadow-[0_2px_8px_rgba(9,42,74,0.25)]">×{multiplier || 1}</span>
          {/* 托管：右上角（机主令 v4.9.53「托管按钮下面添加托管两个字」） */}
          <button
            type="button"
            aria-label={hosting ? '取消托管' : '托管：让AI帮你打'}
            aria-pressed={hosting}
            onClick={onHostToggle}
            className={`flex h-[36px] w-[42px] shrink-0 flex-col items-center justify-center gap-[1px] rounded-xl text-[12px] font-bold active:scale-95 ${hosting ? 'bg-[#2f6bdf] text-white ring-1 ring-white/60 shadow-[0_3px_10px_rgba(9,42,74,0.4)]' : `text-[#0e2a45] ${GLASS} ${GLASS_SHADOW}`}`}
          >
            <Bot className="h-[14px] w-[14px]" />
            <span className="text-[8px] font-bold leading-none">托管</span>
          </button>
        </div>

        {/* 底牌：贴最上边缘居中（机主令 v4.9.54「底牌需要往上移，挨着边缘」）——无外框；
            定地主后亮底牌（v4.9.57：底牌在定地主那刻就已并入地主手牌，「底牌归地主」金徽已按机主令删除） */}
        {bottom.cards.length > 0 && (
          <div className="absolute left-1/2 top-0 z-30 flex -translate-x-1/2 flex-col items-center">
            {/* v4.9.92 美化：定地主亮底牌的高光时刻——逐张翻亮动画 + 玻璃托盘 + 底牌小签 */}
            <div className={`flex ${bottom.revealed ? 'rounded-b-xl bg-white/20 px-2.5 py-1.5 shadow-[0_4px_14px_rgba(9,42,74,0.35)] backdrop-blur-sm' : ''}`}>
              {bottom.cards.map((c, i) => (
                <div
                  key={`${i}-${bottom.revealed ? 'open' : 'hide'}`}
                  style={{
                    marginLeft: i > 0 ? -14 : 0,
                    zIndex: 40 + i,
                    ...(bottom.revealed ? { animation: `ddzBottomIn .34s cubic-bezier(.2,.9,.3,1.2) ${i * 90}ms both` } : {}),
                  }}
                >
                  {bottom.revealed ? <CardFace id={c} size="bottom" /> : <CardBack size="bottom" />}
                </div>
              ))}
            </div>
            {bottom.revealed && (
              <span className="mt-0.5 rounded-full bg-black/35 px-2 py-px text-[9.5px] font-bold tracking-widest text-white/85 backdrop-blur-sm">底牌</span>
            )}
          </div>
        )}

        {/* v4.9.64 机主令「历史聊天记录放在右下角那片区域，不要任何气泡和边框」→ v4.9.66 再进化：
            消息相对对齐——我发的靠右、别人发的靠左；仍在牌桌右下角、历史正下方就是小输入条 */}
        {chatLog && (
          <div className="pointer-events-none absolute bottom-[50px] right-3 z-20 flex flex-col items-end">
            {chatLog}
          </div>
        )}

        {/* 中段：左座 | 中央列（机主令 v4.9.56：行动按钮+提示+我出的牌全在牌桌正中；我的时钟在按钮右面）| 右座 */}
        <div className="relative z-10 flex min-h-0 flex-1">
          <div className="flex w-[168px] shrink-0 items-center justify-center pl-1">
            {left && <SeatBadge seat={left} side="left" hint={seatHint?.(left.id) ?? null} />}
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-3 px-2">
            {/* —— 叫地主/抢地主/加倍阶段：叫抢面板 + 按钮（全在正中——机主令 v4.9.56）—— */}
            {phase === 'bidding' && (
              <>
                {!(myTurn && bidSent) && (
                  <div className={`rounded-2xl px-5 py-2 text-center ${GLASS} ${GLASS_SHADOW}`} style={{ animation: 'ddzPopIn .25s ease-out both' }}>
                    <div className="text-[13px] font-semibold text-[#0e2a45]">{bidPrompt}</div>
                    <div className="mt-0.5 text-[10px] text-[#7a8496]">叫地主 → 抢地主 → 加倍 · 每抢/加倍倍数 ×2</div>
                  </div>
                )}
                {hosting && (
                  <span className="flex items-center gap-1.5 rounded-full bg-white/92 px-3.5 py-2 text-[12.5px] font-semibold text-[#1c63b0] backdrop-blur">
                    <Bot className="h-3.5 w-3.5" /> AI 托管中 · 你看着就行
                  </span>
                )}
                {!hosting && myTurn && !bidSent && (
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => sendBid(0)}
                      className={`rounded-full px-5 py-2 text-[13.5px] font-semibold text-[#2a2f3a] active:scale-95 disabled:opacity-50 ${GLASS} ${GLASS_SHADOW}`}
                    >
                      {bidStage === 'call' ? '不叫' : bidStage === 'rob' ? '不抢' : '不加倍'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => sendBid(1)}
                      className={`rounded-full px-7 py-2 text-[13.5px] font-bold text-white ring-1 ring-white/55 active:scale-95 disabled:opacity-50 ${BLUE_BTN}`}
                    >
                      {bidStage === 'call' ? '叫地主' : bidStage === 'rob' ? '抢地主' : '加倍'}
                    </button>
                    {/* 我的时钟：按钮右面（机主令） */}
                    <TurnClock externalLeft={myClockLeft} size={30} />
                  </div>
                )}
                {(!myTurn || bidSent) && !hosting && (
                  <span className="flex items-center gap-1.5 text-[12px] font-medium text-white/85">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white/90" /> 等其他玩家{stageText}…
                  </span>
                )}
              </>
            )}
            {/* —— 出牌阶段：轮到我 → 出牌/不出/提示按钮在正中（+时钟在按钮右面）；否则我出的牌 + 等待提示也在正中 —— */}
            {phase === 'playing' && (() => {
              const showButtons = !hosting && myTurn && !playSent;
              return (
                <>
                  {hosting && (
                    <span className="flex items-center gap-1.5 rounded-full bg-white/92 px-3.5 py-2 text-[12.5px] font-semibold text-[#1c63b0] backdrop-blur">
                      <Bot className="h-3.5 w-3.5" /> AI 托管中 · 你看着就行
                    </span>
                  )}
                  {showButtons && (
                    <div className="flex translate-y-[14px] items-center gap-2.5">
                      {/* v4.9.57 机主令「出牌/不出/提示按钮往下移一点」：整排下探 14px，
                          与中央牌区拉开距离，不再贴着我出的牌 */}
                      <button type="button" disabled={!canPass || busy} onClick={() => sendPass()} className={`rounded-full px-5 py-2 text-[13.5px] font-semibold text-[#2a2f3a] active:scale-95 disabled:opacity-40 ${GLASS} ${GLASS_SHADOW}`}>
                        不出
                      </button>
                      <button type="button" onClick={onHint} className={`rounded-full px-4.5 py-2 text-[13.5px] font-semibold text-[#2a2f3a] active:scale-95 ${GLASS} ${GLASS_SHADOW}`}>
                        提示
                      </button>
                      <button type="button" disabled={selected.length === 0 || busy} onClick={() => sendPlay()} className={`rounded-full px-8 py-2 text-[14px] font-bold text-white ring-1 ring-white/55 active:scale-95 disabled:opacity-40 ${BLUE_BTN}`}>
                        出牌
                      </button>
                      {/* 我的时钟：出牌按钮右面（机主令 v4.9.54/56） */}
                      <TurnClock externalLeft={myClockLeft} size={30} />
                    </div>
                  )}
                  {!showButtons && (
                    <>
                      {/* v4.9.61 机主令「提示和我打出来的牌往下移一点，在我的牌的上面」：
                          下探 64px 落座在手牌行正上方（金色牌型提示挂在这手牌上方跟随） */}
                      {me?.lastCards && me.lastCards.length > 0 && (
                        <div className="relative translate-y-[64px]" key={me.lastCards.join('-')}>
                          {myHint && <GoldTypeHint text={myHint} className="absolute -top-[26px] left-1/2 -translate-x-1/2" />}
                          <div style={{ animation: 'ddzPopIn .25s ease-out both' }}>
                            <CardsRow cards={me.lastCards} size="mid" />
                          </div>
                        </div>
                      )}
                      {!hosting && (
                        <span className="flex items-center gap-1.5 text-[12px] font-medium text-white/85">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white/90" /> 等待对手出牌…
                        </span>
                      )}
                    </>
                  )}
                </>
              );
            })()}
            {/* —— 结束阶段：我最后一手牌留在正中（结算面板覆盖在上）—— */}
            {phase === 'ended' && me?.lastCards && me.lastCards.length > 0 && (
              <div className="relative translate-y-[64px]" key={me.lastCards.join('-')}>
                {myHint && <GoldTypeHint text={myHint} className="absolute -top-[26px] left-1/2 -translate-x-1/2" />}
                <CardsRow cards={me.lastCards} size="mid" />
              </div>
            )}
          </div>
          <div className="flex w-[168px] shrink-0 items-center justify-center pr-1">
            {right && <SeatBadge seat={right} side="right" hint={seatHint?.(right.id) ?? null} />}
          </div>
        </div>

        {/* 手牌行：我的头像名字（最左）| 手牌（行中间——机主令 v4.9.55「把我的牌放在中间」） */}
        <div className="relative z-20 flex h-[128px] shrink-0 items-end px-3 pb-1">
          {/* 我的座位列：头像 → 名字 → 农民/地主 → 牌数（牌数在身份右面——机主令 v4.9.55） */}
          <div className="relative flex w-[104px] shrink-0 flex-col items-center gap-[3px] pb-1">
            {/* v4.9.69 机主令「头像上面的信息气泡和头像上下对齐」：我的座位气泡改头像正上方
                居中（left-1/2 -translate-x-1/2），与侧座同口径；max-w 124px 保证居中后不溢出
                牌桌左缘（气泡中心=列中心=64px，最宽 124px 时左缘 2px ≥ 0 不裁切） */}
            {me?.bubble && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-[5px] w-max max-w-[124px] -translate-x-1/2 break-words rounded-[13px] rounded-bl-[4px] bg-white/92 px-2 py-[3px] text-[11px] font-bold leading-[1.3] text-[#2d3a4e] shadow-md backdrop-blur line-clamp-4">
                {me.bubble}
              </div>
            )}
            <div className={myTurn ? 'rounded-full ring-[2.5px] ring-white/90' : ''}>
              <AvatarImg src={me?.avatar || undefined} name={me?.name ?? '我'} size={40} shape="circle" />
            </div>
            <span className="flex max-w-full shrink-0 items-center gap-1">
              <span className="max-w-[46px] truncate text-[11.5px] font-semibold text-white drop-shadow-[0_1px_2px_rgba(9,42,74,0.5)]">{me?.name ?? '我'}</span>
              {me?.isLandlord ? (
                <span className="flex items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06]"><Crown className="h-2 w-2" />地主</span>
              ) : (
                <span className="rounded-full bg-white/22 px-1 py-[1px] text-[8.5px] font-bold text-white/95">农民</span>
              )}
              <CardCount n={me?.handCount ?? myHand.length} />
            </span>
            {typeof me?.score === 'number' && me.score !== 0 && (
              <span className={`text-[10px] font-bold tabular-nums leading-none ${me.score > 0 ? 'text-[#8de6a8]' : 'text-[#ffc2be]'}`}>
                {me.score > 0 ? '+' : ''}{me.score}
              </span>
            )}
          </div>
          {/* 手牌：整行居中（机主令 v4.9.55）；牌越少越摊开；仅新局重播发牌动画 */}
          <div
            key={dealKey}
            className="relative flex h-[120px] min-w-0 flex-1 touch-none items-end justify-center overflow-hidden"
            onPointerDown={onHandDown}
            onPointerMove={onHandMove}
            onPointerUp={onHandUp}
            onPointerCancel={onHandUp}
          >
            <div className="flex -translate-x-9 items-end justify-center">
              {myHand.map((c, i) => {
                const selUp = selected.includes(i) ? 18 : 0;
                return (
                  <div
                    key={c}
                    data-hi={i}
                    className="relative cursor-pointer"
                    style={{
                      marginLeft: i > 0 ? -overlap : 0,
                      zIndex: i, // 递增：后牌在上——前牌右缘被压、后牌角标可见
                      transform: `translateY(${-selUp}px)`,
                      transition: 'transform .12s ease-out', // v4.9.92 美化：选牌上浮不再生硬跳变
                      animation: 'ddzDeal .42s cubic-bezier(.2,.85,.3,1) both',
                      animationDelay: `${i * 26}ms`,
                    }}
                  >
                    <CardFace id={c} size="hand" selected={selected.includes(i)} />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* v4.9.64 机主令「输入框没有横向」根修：输入条在旋转舞台底边恒横向。
            v4.9.66 机主令「输入框变小一点，放在右下角历史信息下面」：
            底边行 = 房间号标签（左）+ 紧凑小输入条（右）——正对右下角聊天历史的正下方；
            无 chatBar（单机预留）→ 沿用旧底边条 */}
        {chatBar ? (
          <div className="relative z-20 flex shrink-0 items-center justify-between px-3 pb-[6px]">
            <span className="flex shrink-0 flex-col items-start leading-none">
              <span className="text-[12px] font-black tracking-[0.16em] text-white drop-shadow-[0_1px_3px_rgba(9,42,74,0.5)]">斗地主</span>
              <span className="mt-[2px] text-[9px] font-medium tracking-wide text-white/75">房间 {roomNo}</span>
            </span>
            <div className="min-w-0 shrink-0">{chatBar}</div>
          </div>
        ) : (
          <div className="relative z-20 flex h-[30px] shrink-0 items-center justify-between px-3 pb-1">
            <span className="flex items-baseline gap-1.5 leading-none">
              <span className="text-[12px] font-black tracking-[0.16em] text-white drop-shadow-[0_1px_3px_rgba(9,42,74,0.5)]">斗地主</span>
              <span className="text-[9.5px] font-medium tracking-wide text-white/75">房间 {roomNo}</span>
            </span>
          </div>
        )}
      </div>

      {/* 结算面板（居中覆盖） */}
      {phase === 'ended' && resultPanel && (
        <div className="absolute inset-0 z-30 flex items-center justify-center px-8">{resultPanel}</div>
      )}
    </div>
  );
}

// ---------------- 结算面板（白瓷 + 蓝） ----------------
function ResultPanel({ title, sub, rows, onRestart, onExit, myWin }: {
  title: string; sub?: string; rows: ReactNode; onRestart: () => void; onExit: () => void; myWin: boolean;
}) {
  return (
    <div
      className={`relative w-full max-w-[380px] overflow-hidden rounded-3xl border bg-white/95 p-5 pt-[24px] text-center shadow-[0_24px_60px_rgba(9,42,74,0.35)] backdrop-blur-2xl ${myWin ? 'border-2 border-[#f0b429]/60' : 'border-white/80'}`}
      style={{ animation: 'ddzPopIn .3s cubic-bezier(.2,.9,.3,1.2) both' }}
    >
      {/* v4.9.92 美化：胜局金蓝渐变顶饰条 / 负局海蓝条 */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-[6px]"
        style={{ background: myWin ? 'linear-gradient(90deg,#f5b73d,#ffd88f,#2f6bdf)' : 'linear-gradient(90deg,#1173b4,#5ec3ef,#1173b4)' }}
      />
      {myWin && (
        <div
          className="pointer-events-none absolute -inset-16"
          style={{
            animation: 'ddzRays 10s linear infinite',
            background: 'repeating-conic-gradient(from 0deg, rgba(47,107,223,0.12) 0deg 10deg, transparent 10deg 22deg)',
            maskImage: 'radial-gradient(circle at 50% 35%, black 20%, transparent 68%)',
            WebkitMaskImage: 'radial-gradient(circle at 50% 35%, black 20%, transparent 68%)',
          }}
        />
      )}
      <div className={`relative flex items-center justify-center gap-2 text-[24px] font-black tracking-wide ${myWin ? 'bg-gradient-to-b from-[#f5b73d] to-[#2f6bdf] bg-clip-text text-transparent' : 'text-[#0e2a45]'}`}>
        {myWin ? (
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#2f6bdf]/12">
            <Trophy className="h-6 w-6 text-[#f0b429] drop-shadow" />
          </span>
        ) : (
          <X className="h-6 w-6 text-[#3d5a74]" />
        )}
        {title}
      </div>
      {sub && <div className="relative mt-1 text-[12px] font-medium text-[#3d5a74]">{sub}</div>}
      <div className="relative mt-3 space-y-1.5">{rows}</div>
      <button type="button" onClick={onRestart} className="relative mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#3d7bf5] to-[#2f6bdf] py-2.5 text-[15px] font-bold text-white shadow-[0_6px_18px_rgba(47,107,223,0.45)] transition active:scale-95">
        <Sparkles className="h-4 w-4" /> 再来一局
      </button>
      {/* v4.9.61 机主令「本局结果弹窗再来一局下面添加一个返回」 */}
      <button
        type="button"
        onClick={onExit}
        className="relative mt-2.5 flex w-full items-center justify-center gap-2 rounded-full border border-white/70 bg-white/70 py-2 text-[14px] font-bold text-[#0e2a45] backdrop-blur-xl transition active:scale-95"
      >
        <ChevronLeft className="h-4 w-4" /> 返回
      </button>
    </div>
  );
}

// ---------------- 牌型中文名（金色提示用——机主令 v4.9.52） ----------------
const ZH_TYPE: Record<string, string> = {
  single: '单张',
  pair: '对子',
  triple: '三张',
  triple1: '三带一',
  triple2: '三带二',
  straight: '顺子',
  pairstraight: '连对',
  plane: '飞机',
  plane1: '飞机带单',
  plane2: '飞机带对',
  four2: '四带二',
  four2pair: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};

// ---------------- 联系人解析（头像/名字跟随全局 + 备注优先） ----------------
function useRosterChars() {
  const [chars, setChars] = useState<ContactRecord[]>([]);
  useEffect(() => {
    let alive = true;
    void listContactsFor('wx')
      .then((list) => { if (alive) setChars(list.filter((c) => c.kind === 'char')); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return chars;
}

export default function DouDizhuApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'invite'>('none');
  const [busy, setBusy] = useState(false);
  const [matchBusy, setMatchBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number } | null>(null);
  const myIdentity = useMyGlobalIdentity();

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  // v4.9.63 机主令「加轻快背景音乐（带开关）」：App 打开即按开关起 BGM（设置可关），
  // 开关翻转即时生效；离开 App 停止
  useEffect(() => bindBgm('ddz'), []);

  // 匹配成功（SSE 'matched' → gameRoom 落地）→ 关等待浮层自动进对局
  // v4.9.54 根修「弹窗消失后还要等几秒」：sync 会带回 10 分钟内结束的旧房（再来一局窗口），
  // 旧判定只看 kind==='ddz' 就关浮层——浮层提前消失、干等几秒才进对局；现在只认
  // 「真正落地的进行中房间」才关浮层：浮层消失的那一刻就是进对局的那一刻（零间隙）
  useEffect(() => {
    if (matchState && gameRoom?.kind === 'ddz' && gameRoom.status !== 'ended') setMatchState(null);
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind, matchState]);

  // 已有进行中的斗地主房间 → 直接进房
  useEffect(() => {
    if (gameRoom?.kind === 'ddz' && gameRoom.status !== 'ended' && screen === 'home') {
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'online');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind]);

  // 房间脱落（离开/散场/超时清理）→ 兜底回首页
  useEffect(() => {
    if (!gameRoom && (screen === 'online' || screen === 'lobby')) setScreen('home');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom, screen]);

  // 收到斗地主邀请 → 自动接受
  useEffect(() => {
    if (gameInvite?.gameKind === 'ddz' && gameInvite.roomId) {
      void (async () => {
        try {
          const r = await onlineApi.gameAccept(gameInvite.roomId);
          if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
          setScreen('lobby');
        } catch (e) {
          toast((e as Error).message);
        } finally {
          useOnline.getState().clearGameInvite();
        }
      })();
    }
  }, [gameInvite, toast]);

  const createRoom = async (): Promise<void> => {
    if (!me) { toast('先登录联机账号，就能建房邀请好友'); return; }
    setBusy(true);
    try {
      const r = await onlineApi.gameCreate('ddz');
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      setScreen('lobby');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 匹配陌生人（机主令 v4.9.53：点击即显示「正在匹配中」浮层，匹配到才消失——不再 2s 吐司闪一下就没）
  const matchStranger = async (): Promise<void> => {
    if (!me) { toast('先登录联机账号，再匹配陌生人'); return; }
    if (matchBusy) return;
    setMatchBusy(true);
    setMatchState({ open: true, players: 1, at: Date.now() });
    try {
      const r = await onlineApi.gameMatch('ddz');
      if (r.room) {
        setMatchState(null);
        useOnline.getState().setGameRoom(r.room as GameRoomView);
        setScreen('online');
      } else {
        // 入队成功：浮层继续挂着（SSE matched → gameRoom 落地 → 自动关浮层进对局）
        setMatchState((s) => (s ? { ...s, players: r.players ?? s.players } : s));
      }
    } catch (e) {
      setMatchState(null);
      toast((e as Error).message);
    } finally {
      setMatchBusy(false);
    }
  };

  const cancelMatch = async (): Promise<void> => {
    await onlineApi.gameCancelMatch('ddz').catch(() => undefined);
    setMatchState(null);
    toast('已取消匹配');
  };

  /** v4.9.60 机主令「首页再添加几个，有点空旷」：一键人机场——建房 + 自动邀 2 位 AI 路人 + 直接开局，
   *  全链路用现有 API（create/addAi/start），AI 回合由 OnlineGame 看门狗代跑，落地即开打 */
  const quickAiTable = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onlineApi.gameCreate('ddz');
      const roomId = r.room.id;
      useOnline.getState().setGameRoom(r.room as GameRoomView);
      const strangers = pickStrangers(2, [me?.nickname ?? '我']);
      for (const s of strangers) {
        const a = await onlineApi.gameAddAi(roomId, {
          name: s.name, avatar: '', localCharId: null,
          persona: s.persona, expressStyle: s.expressStyle, occupation: s.occupation,
        });
        if (a.room) useOnline.getState().setGameRoom(a.room as GameRoomView);
      }
      const st = await onlineApi.gameStart(roomId);
      if (st.room) useOnline.getState().setGameRoom(st.room as GameRoomView);
      setScreen('online');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const kindRoom = gameRoom?.kind === 'ddz' ? gameRoom : null;
  // v4.9.57 根修「从房间退出为什么一闪而过斗地主界面」：退出时服务端会广播 ended 房
  // （跳一跳/斗地主 ended 房保留 10 分钟供再来一局），SSE 回声把 ended 房塞回 gameRoom
  // ——screen 还没切走时 inOnline 仍成立，空牌桌/结算面板闪现一帧。退出瞬间给房间打
  // 「退出中」标：同房间一律不渲染；换新房间（受邀自动接受）或房态脱落时自动解标。
  const [exitRoomId, setExitRoomId] = useState<string | null>(null);
  useEffect(() => {
    if (exitRoomId && (!gameRoom || gameRoom.id !== exitRoomId)) setExitRoomId(null);
  }, [gameRoom?.id, exitRoomId]);
  const exitedRoom = exitRoomId != null && kindRoom?.id === exitRoomId;
  /** 退出：先打标记+切首页（SSE ended 回声不再闪现牌桌），网络在子组件 leave() 里走 */
  const handleExit = useCallback((): void => {
    if (kindRoom) setExitRoomId(kindRoom.id);
    setScreen('home');
  }, [kindRoom]);
  const inLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting' && !exitedRoom;
  const inOnline = (screen === 'online' || screen === 'lobby') && kindRoom && kindRoom.status !== 'waiting' && !exitedRoom;

  return (
    <IOSScreen className="bg-[#93d2f0] dark:bg-[#0c1622]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-[#22304a]/88 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && (!kindRoom || kindRoom.status === 'ended' || exitedRoom) && (
        <DdzHome busy={busy} matchBusy={matchBusy} onToast={toast} onCreate={createRoom} onMatch={matchStranger} onQuickAi={() => void quickAiTable()} />
      )}
      {inLobby && <DdzLobby room={kindRoom} onToast={toast} onExit={handleExit} setSheet={setSheet} />}
      {inOnline && <OnlineGame room={kindRoom} onToast={toast} onExit={handleExit} />}
      {sheet === 'invite' && kindRoom && kindRoom.status === 'waiting' && (
        <InviteSheet room={kindRoom} onClose={() => setSheet('none')} onToast={toast} />
      )}
      {matchState?.open && (
        <GameMatchOverlay
          gameName="斗地主"
          players={matchState.players}
          startedAt={matchState.at}
          myAvatar={myIdentity.avatar || undefined}
          myName={myIdentity.name}
          onCancel={() => void cancelMatch()}
        />
      )}
    </IOSScreen>
  );
}

// ---------------- 首页（v4.9.60 大海蓝换装 + 悬浮毛玻璃胶囊底栏 + 新增入口） ----------------
function DdzHome({ busy, matchBusy, authed: _authed, onToast, onCreate, onMatch, onQuickAi }: {
  busy: boolean; matchBusy: boolean; authed?: boolean; onToast: (m: string) => void; onCreate: () => void; onMatch: () => void; onQuickAi: () => void;
}) {
  const [panel, setPanel] = useState<'none' | 'stats' | 'rank' | 'settings' | 'rules'>('none');
  // v4.9.59 战绩速览：登录即拉最近战绩，汇成 总局数 / 胜率 / 总积分
  const me = useOnline((s) => s.me);
  const [summary, setSummary] = useState<{ games: number; wins: number; score: number } | null>(null);
  // v4.9.60 机主令「点击首页左上角斗地主标签返回主界面」：点标题区即关 App 回主屏
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);
  useEffect(() => {
    if (!me) { setSummary(null); return; }
    let alive = true;
    onlineApi.gameHistory()
      .then((r) => {
        if (!alive) return;
        const items = ((r.history ?? []) as unknown as DdzHistoryItemLite[]).filter((h) => !h.interrupted);
        setSummary({
          games: items.length,
          wins: items.filter((h) => h.myScore > 0).length,
          score: items.reduce((acc, h) => acc + (h.myScore ?? 0), 0),
        });
      })
      .catch(() => { if (alive) setSummary(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.userId]);
  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: OCEAN_BG }}>
      <style>{DDZ_KEYFRAMES}</style>
      {/* 顶部日光 + 海面微光（大海风） */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[300px]" style={{
        background: 'radial-gradient(ellipse 85% 55% at 50% -14%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.18) 38%, transparent 70%)',
      }} />
      {/* v4.9.91 美化：斜纹网点再弱一档（v4.9.60 的 0.045 偏抢戏，显「网格塑料感」） */}
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.026) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.026) 0 3px, transparent 3px 9px)',
      }}/>
      {/* 标题（可点回主屏）+ 卡扇装饰（红黑大王混搭）。v4.9.71 安全区口径统一：旧值
          pt-[64px] 是 v4.9.56 沉浸式改造时的遗留（registry 注释「首页/大厅自带
          pt-[54~64px]」的历史口径）——比 54px 状态栏带多让 10px，首页标题比同构的
          五子棋/你画我猜/谁是卧底首页（均 pt-[54px]）低一截；收敛到 54 全游戏口径 */}
      <div className="relative flex shrink-0 items-end justify-between px-6 pb-3 pt-[54px]">
        <button
          type="button"
          onClick={backHome}
          aria-label="斗地主，点按返回主界面"
          className="flex items-center gap-1 text-left active:opacity-60"
        >
          <ChevronLeft className="h-6 w-6 shrink-0 text-[#12314e]/70" strokeWidth={2.5} />
          <span className="text-[27px] font-black tracking-wide text-[#0e2a45]">斗地主</span>
        </button>
        {/* v4.9.91 美化：牌扇整体缩 6% 下沉 2px、旋转角收拢（20°→10°），与标题各安其位不再打架 */}
        <div className="flex origin-bottom-right scale-[0.94] items-center translate-y-[2px]" style={{ animation: 'ddzFloat 4s ease-in-out infinite', filter: 'drop-shadow(0 6px 12px rgba(9,42,74,0.3))' }}>
          <div className="rotate-[10deg]"><CardFace id={45} size="small" /></div>
          <div className="-ml-4 -rotate-[6deg]"><CardFace id={40} size="small" /></div>
          <div className="-ml-4 rotate-[3deg]"><CardFace id={39} size="small" /></div>
          <div className="-ml-4 rotate-[10deg]"><CardFace id={53} size="small" /></div>
        </div>
      </div>

      <div className="thin-scrollbar relative flex-1 overflow-y-auto px-5 pb-[calc(96px+env(safe-area-inset-bottom))] pt-2">
        {/* 战绩速览卡（点整卡开战绩面板） */}
        <button
          type="button"
          onClick={() => setPanel('stats')}
          className={`flex w-full items-stretch gap-0 overflow-hidden rounded-3xl text-left active:scale-[0.985] ${GLASS} ${GLASS_SHADOW}`}
        >
          {me && summary ? (
            <>
              <StatBlock label="总局数" value={`${summary.games}`} unit="局" />
              <span className="my-2.5 w-px shrink-0 bg-[#12314e]/10" />
              <StatBlock label="胜率" value={summary.games ? `${Math.round((summary.wins / summary.games) * 100)}` : '0'} unit="%" tone={summary.games && summary.wins / summary.games >= 0.5 ? 'up' : 'down'} />
              <span className="my-2.5 w-px shrink-0 bg-[#12314e]/10" />
              <StatBlock label="总积分" value={summary.score > 0 ? `+${summary.score}` : `${summary.score}`} unit="分" tone={summary.score > 0 ? 'up' : summary.score < 0 ? 'down' : 'flat'} />
            </>
          ) : (
            <div className="flex w-full items-center gap-3 px-4 py-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/75">
                <History className="h-5 w-5 text-[#1d5f9e]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-[14.5px] font-bold ${INK}`}>{me ? '最近战绩' : '战绩速览'}</span>
                <span className={`mt-0.5 block text-[11.5px] font-medium ${INK_FAINT}`}>{me ? '打完几局就汇总在这里 · 点击查看明细' : '登录联机账号后自动记录战绩'}</span>
              </span>
              <ChevronLeft className="h-5 w-5 rotate-180 text-[#12314e]/40" />
            </div>
          )}
        </button>

        {/* 主入口：邀请好友一起 */}
        <button
          type="button"
          disabled={busy}
          onClick={onCreate}
          className="relative mt-4 flex w-full items-center gap-3.5 overflow-hidden rounded-3xl p-4 text-left text-white active:scale-[0.98] disabled:opacity-45"
          style={{ background: 'linear-gradient(135deg, #3d7bf5 0%, #2f6bdf 58%, #2558bd 100%)', boxShadow: '0 6px 18px rgba(47,107,223,0.35)' }}
        >
          <span className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 52% 80% at 18% -6%, rgba(255,255,255,0.30) 0%, transparent 55%)' }} />
          <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/25">
            <Users className="h-6 w-6 text-white" />
          </span>
          <span className="relative min-w-0 flex-1">
            <span className="block text-[17.5px] font-black">邀请好友一起</span>
            <span className="mt-0.5 block text-[12px] font-medium text-white/85">建房邀请好友 · 满 3 人开局</span>
          </span>
          {busy ? <Loader2 className="relative h-5 w-5 animate-spin opacity-80" /> : <ChevronLeft className="relative h-5 w-5 rotate-180 opacity-80" />}
        </button>

        {/* 次入口：匹配陌生人 */}
        <button
          type="button"
          disabled={matchBusy}
          onClick={onMatch}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-60 ${GLASS} ${GLASS_SHADOW}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Swords className="h-6 w-6 text-[#1d5f9e]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>匹配陌生人</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>快速匹配牌友开局</span>
          </span>
          {matchBusy ? <Loader2 className="h-5 w-5 animate-spin text-[#1d5f9e]" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-[#12314e]/40" />}
        </button>

        {/* v4.9.60 新增入口：一键人机场（不用等人，两位 AI 牌友立刻开局） */}
        <button
          type="button"
          disabled={busy}
          onClick={onQuickAi}
          className={`mt-3.5 flex w-full items-center gap-3.5 rounded-3xl p-4 text-left active:scale-[0.98] disabled:opacity-60 ${GLASS} ${GLASS_SHADOW}`}
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/75">
            <Bot className="h-6 w-6 text-[#1d5f9e]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[16.5px] font-bold ${INK}`}>一键人机场</span>
            <span className={`mt-0.5 block text-[12px] font-medium ${INK_FAINT}`}>两位 AI 牌友已就位 · 落地即开打</span>
          </span>
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-[#1d5f9e]" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-[#12314e]/40" />}
        </button>

        {/* v4.9.60 新增宫格：玩法说明 + 跳一跳（填满版面，全部真实可用） */}
        <div className="mt-3.5 grid grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => setPanel('rules')}
            className={`flex flex-col items-start gap-2 rounded-3xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
          >
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-white/75">
              <BookOpenText className="h-5 w-5 text-[#1d5f9e]" />
            </span>
            <span className="min-w-0">
              <span className={`block text-[14.5px] font-bold ${INK}`}>玩法说明</span>
              <span className={`mt-0.5 block truncate text-[11px] font-medium ${INK_FAINT}`}>发牌 → 叫地主 → 出牌</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => useUI.getState().switchToApp('jumpjump')}
            aria-label="打开跳一跳"
            className={`flex flex-col items-start gap-2 rounded-3xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
          >
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-white/75">
              <Gamepad2 className="h-5 w-5 text-[#1d5f9e]" />
            </span>
            <span className="min-w-0">
              <span className={`block text-[14.5px] font-bold ${INK}`}>跳一跳 · 同乐</span>
              <span className={`mt-0.5 block truncate text-[11px] font-medium ${INK_FAINT}`}>好友轮流出场的跳跳棋局</span>
            </span>
          </button>
        </div>
      </div>

      {/* v4.9.60 机主令「下面的 tab 变成毛玻璃胶囊，悬浮」：不再是通栏底栏——
          悬浮胶囊居中贴底（安全区避让），内容区留白不遮挡 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center pb-[max(14px,env(safe-area-inset-bottom))] px-5">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/70 bg-white/60 p-1.5 shadow-[0_10px_30px_rgba(9,42,74,0.28)] backdrop-blur-xl">
          <HomePillEntry icon={<History className="h-[17px] w-[17px]" />} label="战绩" onClick={() => setPanel('stats')} />
          <span className="mx-0.5 h-4 w-px bg-[#12314e]/12" />
          <HomePillEntry icon={<BarChart3 className="h-[17px] w-[17px]" />} label="排行榜" onClick={() => setPanel('rank')} />
          <span className="mx-0.5 h-4 w-px bg-[#12314e]/12" />
          <HomePillEntry icon={<SettingsIcon className="h-[17px] w-[17px]" />} label="设置" onClick={() => setPanel('settings')} />
        </div>
      </div>

      {/* 面板浮层：战绩 / 排行榜 / 设置 / 玩法说明 */}
      {panel === 'stats' && <DdzStatsPanel onClose={() => setPanel('none')} onToast={onToast} />}
      {panel === 'rank' && <DdzRankPanel onClose={() => setPanel('none')} onToast={onToast} />}
      {panel === 'settings' && <DdzSettingsPanel onClose={() => setPanel('none')} />}
      {panel === 'rules' && <DdzRulesPanel onClose={() => setPanel('none')} />}
    </div>
  );
}

/** 战绩速览分块：标签在上、数值大字在下 */
function StatBlock({ label, value, unit, tone = 'flat' }: { label: string; value: string; unit: string; tone?: 'up' | 'down' | 'flat' }) {
  const color = tone === 'up' ? 'text-[#0f8a3d]' : tone === 'down' ? 'text-[#d6362b]' : 'text-[#0e2a45]';
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-4">
      <span className={`text-[10.5px] font-bold tracking-wide ${INK_FAINT}`}>{label}</span>
      <span className={`flex items-baseline gap-0.5 text-[21px] font-black leading-none tabular-nums ${color}`}>
        {value}<span className={`text-[10.5px] font-bold ${INK_FAINT}`}>{unit}</span>
      </span>
    </div>
  );
}

/** 首页悬浮胶囊小入口（v4.9.60 毛玻璃胶囊：图标 + 文字同行胶囊块） */
function HomePillEntry({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-[#12314e] transition-colors active:bg-[#12314e]/8"
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

/** 面板通用头部（v4.9.60 机主令「排行榜/我的战绩/设置界面顶部的后面把白色背景删除」：
 *  头排去白底 → 透明压在海洋蓝渐变上；面板根也换大海蓝。pt-[54px] 避状态栏照旧） */
function DdzPanelShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col pt-[54px]" style={{ animation: 'ddzPopIn .18s ease-out both', background: OCEAN_BG }}>
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.026) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.026) 0 3px, transparent 3px 9px)',
      }} />
      <div className="relative flex h-[52px] shrink-0 items-center justify-between px-4">
        <span className={`text-[17px] font-black ${INK}`}>{title}</span>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/70 text-[#12314e] shadow-sm backdrop-blur active:scale-90"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>
      <div className="thin-scrollbar relative min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3">{children}</div>
    </div>
  );
}

/** 战绩面板：最近已结束的对局（胜败/得分/同桌） */
function DdzStatsPanel({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const me = useOnline((s) => s.me);
  const [items, setItems] = useState<DdzHistoryItemLite[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!me) { setLoading(false); setItems([]); return; }
    let alive = true;
    setLoading(true);
    onlineApi.gameHistory()
      .then((r) => { if (alive) setItems((r.history ?? []) as unknown as DdzHistoryItemLite[]); })
      .catch((e) => { if (alive) { onToast((e as Error).message); setItems([]); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <DdzPanelShell title="我的战绩" onClose={onClose}>
      {loading && (
        <div className="flex items-center justify-center gap-2 py-16 text-[13px] font-medium text-[#557089]">
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      )}
      {!loading && !me && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium text-[#3d5a74] ${GLASS}`}>
          先登录联机账号，就能记录战绩啦
        </div>
      )}
      {!loading && me && items && items.length === 0 && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium text-[#3d5a74] ${GLASS}`}>
          还没有打完的对局 · 先来一局吧
        </div>
      )}
      {!loading && items && items.map((h) => {
        const won = h.myScore > 0;
        const d = new Date(h.at);
        const time = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        return (
          <div key={h.roomId} className={`mb-2.5 rounded-2xl p-3 ${GLASS} ${GLASS_SHADOW}`}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className={`rounded-full px-2 py-[2px] text-[10.5px] font-black ${h.interrupted ? 'bg-[#12314e]/10 text-[#3d5a74]' : won ? 'bg-[#e2f5e9] text-[#0f8a3d]' : 'bg-[#fdecec] text-[#d6362b]'}`}>
                  {h.interrupted ? '中断' : won ? '胜利' : '惜败'}
                </span>
                <span className="text-[11px] font-medium text-[#557089]">房间 {h.roomNo} · {time}</span>
              </span>
              <span className={`text-[15px] font-black tabular-nums ${h.myScore > 0 ? 'text-[#0f8a3d]' : h.myScore < 0 ? 'text-[#d6362b]' : 'text-[#3d5a74]'}`}>
                {h.myScore > 0 ? '+' : ''}{h.myScore}
              </span>
            </div>
            {!h.interrupted && (
              <div className="mt-1 text-[11px] font-medium text-[#3d5a74]">
                {h.landlordWon ? '地主赢了' : '农民赢了'}{h.spring ? '（春天）' : ''}{h.landlordName ? ` · 地主 ${h.landlordName}` : ''}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {h.members.map((m, i) => (
                <span key={`${h.roomId}-${i}`} className={`flex items-center gap-1 rounded-full px-1.5 py-[2px] text-[11px] font-semibold ${m.isMe ? 'bg-[#2f6bdf]/10 text-[#2f6bdf]' : 'text-[#3d5a74]'}`}>
                  <AvatarImg src={m.avatar || undefined} name={m.name} size={16} shape="circle" />
                  {m.name}{m.kind === 'ai' ? '·AI' : ''}
                  <span className={`tabular-nums ${m.score > 0 ? 'text-[#0f8a3d]' : m.score < 0 ? 'text-[#d6362b]' : 'text-[#9aa1aa]'}`}>
                    {m.score > 0 ? '+' : ''}{m.score}
                  </span>
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </DdzPanelShell>
  );
}

/** 排行榜面板：联机好友斗地主排行榜（胜场 / 总积分 / 局数） */
function DdzRankPanel({ onClose, onToast }: { onClose: () => void; onToast: (m: string) => void }) {
  const me = useOnline((s) => s.me);
  const [rows, setRows] = useState<DdzLeaderRowLite[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!me) { setLoading(false); setRows([]); return; }
    let alive = true;
    setLoading(true);
    onlineApi.gameLeaderboard()
      .then((r) => { if (alive) setRows((r.leaderboard ?? []) as unknown as DdzLeaderRowLite[]); })
      .catch((e) => { if (alive) { onToast((e as Error).message); setRows([]); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const medal = (i: number): string => i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '';
  return (
    <DdzPanelShell title="好友排行榜" onClose={onClose}>
      <div className="mb-2.5 text-center text-[11px] font-medium text-[#557089]">联机好友 · 按胜场与总积分排名</div>
      {loading && (
        <div className="flex items-center justify-center gap-2 py-16 text-[13px] font-medium text-[#557089]">
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      )}
      {!loading && !me && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium text-[#3d5a74] ${GLASS}`}>
          先登录联机账号，就能和好友比拼啦
        </div>
      )}
      {!loading && me && rows && rows.length === 0 && (
        <div className={`mx-auto mt-6 rounded-2xl px-4 py-8 text-center text-[13px] font-medium text-[#3d5a74] ${GLASS}`}>
          还没有好友一起打过 · 去邀请好友开一局
        </div>
      )}
      {!loading && rows && rows.map((r, i) => (
        <div
          key={r.userId}
          className={`mb-2 flex items-center gap-2.5 rounded-2xl p-2.5 ${r.isMe ? `ring-1 ring-[#2f6bdf]/40 ${GLASS}` : GLASS}`}
        >
          <span className="w-7 shrink-0 text-center text-[15px] font-black tabular-nums text-[#557089]">{medal(i) || i + 1}</span>
          <AvatarImg src={r.avatar || undefined} name={r.name} size={36} shape="circle" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className="max-w-[110px] truncate text-[14px] font-bold text-[#0e2a45]">{r.name}</span>
              {r.isMe && <span className="rounded-full bg-[#2f6bdf] px-1.5 py-[1px] text-[9px] font-black text-white">我</span>}
            </span>
            <span className="mt-0.5 block text-[10.5px] font-medium text-[#557089]">{r.games} 局 · 胜 {r.wins}</span>
          </span>
          <span className={`shrink-0 text-[15px] font-black tabular-nums ${r.score > 0 ? 'text-[#0f8a3d]' : r.score < 0 ? 'text-[#d6362b]' : 'text-[#9aa1aa]'}`}>
            {r.score > 0 ? '+' : ''}{r.score}
          </span>
        </div>
      ))}
    </DdzPanelShell>
  );
}

/** 设置面板：音效 / BGM / 桌面装饰 / 玩法说明（localStorage 持久，即时生效） */
function DdzSettingsPanel({ onClose }: { onClose: () => void }) {
  const [sound, setSound] = useState(true);
  const [bgm, setBgm] = useState(true);
  const [decor, setDecor] = useState(true);
  useEffect(() => {
    setSound(ddzSoundEnabled());
    setBgm(ddzBgmFlag.on());
    setDecor(ddzDecorOn());
  }, []);
  const Toggle = ({ on, label, desc, onChange }: { on: boolean; label: string; desc: string; onChange: (v: boolean) => void }) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left active:scale-[0.98] ${GLASS} ${GLASS_SHADOW}`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold text-[#0e2a45]">{label}</span>
        <span className="mt-0.5 block text-[11.5px] font-medium text-[#557089]">{desc}</span>
      </span>
      <span className={`flex h-[26px] w-[44px] shrink-0 items-center rounded-full p-[3px] transition-colors ${on ? 'bg-[#2f6bdf]' : 'bg-[#12314e]/20'}`}>
        <span className={`h-[20px] w-[20px] rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[18px]' : ''}`} />
      </span>
    </button>
  );
  return (
    <DdzPanelShell title="斗地主设置" onClose={onClose}>
      <Toggle
        on={sound}
        label="游戏音效"
        desc="发牌沙沙 / 出牌 / 炸弹轰鸣 / 胜利号角"
        onChange={(v) => { setSound(v); setDdzSound(v); if (v) SND.bid(); }}
      />
      <div className="h-2.5" />
      {/* v4.9.63 机主令「加轻快背景音乐（带开关）」 */}
      <Toggle
        on={bgm}
        label="背景音乐"
        desc="轻快小曲循环播放，不影响聊天语音"
        onChange={(v) => { setBgm(v); ddzBgmFlag.set(v); }}
      />
      <div className="h-2.5" />
      <Toggle
        on={decor}
        label="桌面装饰"
        desc="大海气泡与光束特效（关闭更流畅）"
        onChange={(v) => { setDecor(v); setDdzDecor(v); }}
      />
      <div className={`mt-4 rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className="text-[13.5px] font-bold text-[#0e2a45]">玩法说明</div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-[#3d5a74]">
          三人斗地主：发牌 → 叫地主 → 抢地主 → 加倍 → 出牌。定地主后底牌 3 张立即归入地主手牌；炸弹/火箭每出一次倍数 ×2；春天再翻倍。倒计时走完 AI 帮你出，也可随时托管。
        </p>
      </div>
    </DdzPanelShell>
  );
}

/** 玩法说明面板（v4.9.60 首页宫格入口）：分步流程 + 牌型速查 */
function DdzRulesPanel({ onClose }: { onClose: () => void }) {
  const steps: Array<[string, string]> = [
    ['发牌', '每人 17 张，留 3 张底牌'],
    ['叫地主', '按顺序表态，可以不叫'],
    ['抢地主', '叫过的人可抢，地主由此诞生'],
    ['加倍', '自愿加倍，底分随之上涨'],
    ['出牌', '地主先出，压不住可不出'],
  ];
  const shapes: Array<[string, string]> = [
    ['单张 / 对子', '比大小，A 最大'],
    ['三张 / 三带一', '三张同点，可带一张'],
    ['顺子 / 连对', '五张顺子起，飞机更帅'],
    ['炸弹', '四张同点，倍数 ×2'],
    ['王炸', '大小王齐发，无敌'],
  ];
  return (
    <DdzPanelShell title="玩法说明" onClose={onClose}>
      <div className={`rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className="text-[14px] font-bold text-[#0e2a45]">一局的流程</div>
        <div className="mt-2.5 space-y-2.5">
          {steps.map(([t, d], i) => (
            <div key={t} className="flex items-center gap-2.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#2f6bdf]/15 text-[11px] font-black text-[#2f6bdf]">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="text-[13.5px] font-bold text-[#0e2a45]">{t}</span>
                <span className="ml-1.5 text-[11.5px] font-medium text-[#557089]">{d}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className={`mt-3 rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className="text-[14px] font-bold text-[#0e2a45]">常见牌型</div>
        <div className="mt-2 grid grid-cols-1 gap-1.5">
          {shapes.map(([t, d]) => (
            <div key={t} className="flex items-center justify-between rounded-xl bg-white/60 px-3 py-2">
              <span className="text-[12.5px] font-bold text-[#12314e]">{t}</span>
              <span className="text-[11px] font-medium text-[#557089]">{d}</span>
            </div>
          ))}
        </div>
      </div>
      <div className={`mt-3 rounded-2xl p-4 ${GLASS} ${GLASS_SHADOW}`}>
        <div className="text-[14px] font-bold text-[#0e2a45]">记分</div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-[#3d5a74]">
          底分 × 叫抢倍数 × 炸弹翻倍 × 春天翻倍；倒计时走完 AI 帮你出，随时可托管，退出前战绩自动记录。
        </p>
      </div>
    </DdzPanelShell>
  );
}

/** 战绩条目（服务端 ddzHistoryFor 的客户端形状） */
interface DdzHistoryItemLite {
  roomId: string;
  roomNo: string;
  at: string;
  myScore: number;
  landlordName: string;
  landlordWon: boolean;
  interrupted: boolean;
  spring: boolean;
  members: Array<{ name: string; avatar: string; score: number; isMe: boolean; kind: string }>;
}

/** 排行榜行（服务端 ddzLeaderboardFor 的客户端形状） */
interface DdzLeaderRowLite {
  userId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  score: number;
  isMe: boolean;
}

// ---------------- 房间大厅（v4.9.52：人数在顶、无补位提示、开局在邀请好友下面、无房间闲聊） ----------------
function DdzLobby({ room, onToast, onExit, setSheet }: {
  room: GameRoomView; onToast: (m: string) => void; onExit: () => void; setSheet: (s: 'none' | 'invite') => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const [busy, setBusy] = useState(false);
  const iAmHost = room.hostUserId === myUserId;
  const roomNo = room.id.slice(-6).toUpperCase();

  /** 头像/名字跟随全局：我 = 全局档案（名字=微信槽位名>全局昵称——机主令「显示全局名字不是ID」）；
   *  联机好友 = 槽位链头像 + 备注名；陌生人 = 纯色头像 */
  const resolveMember = useCallback((m: GameMemberView | undefined): { name: string; avatar?: string } => {
    if (!m) return { name: '', avatar: undefined };
    if (m.isMe) {
      return {
        name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    // 陌生人（匹配认识/非好友）：纯色头像
    return { name: m.name, avatar: undefined };
  }, [chars, friends, meProfile]);

  const start = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameStart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const leave = async (): Promise<void> => {
    // v4.9.57：先回调退出（打标记+切首页，SSE ended 回声不再闪现牌桌），再走网络拆座位
    onExit();
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
  };

  const others = room.members.filter((m) => !m.isMe);
  const [oA, oB] = [others[0], others[1]];

  /** 房主徽章：只给真人成员（机主令 v4.9.52 根修「邀请AI他变成房主」——AI 成员 userId=归属人，
   *  旧逻辑拿 userId 匹配 hostUserId 把 AI 误标成房主） */
  const isRealHost = (m: GameMemberView | undefined): boolean =>
    !!m && m.kind === 'user' && !!room.hostUserId && m.userId === room.hostUserId;

  return (
    <div className="relative flex h-full w-full flex-col" style={{ background: OCEAN_BG }}>
      <div className="pointer-events-none absolute inset-0" style={{
        background: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.026) 0 3px, transparent 3px 9px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.026) 0 3px, transparent 3px 9px)',
      }} />
      <IOSNavBar
        title="斗地主房间"
        large={false}
        transparent
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-[#0e2a45] active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={null}
      />
      <div className="relative flex-1 overflow-y-auto px-4 pb-6">
        {/* 人数放最上面（机主令 v4.9.52）：房间号 + 人数，无自动补位提示 */}
        <div className={`mx-auto mt-1 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#3d5a74] ${GLASS}`}>
          <span className="text-[#557089]">房间 {roomNo}</span>
          <span className="h-3 w-px bg-[#12314e]/12" />
          <span className="font-bold tabular-nums text-[#2f6bdf]">{room.members.length}/3</span>
        </div>

        {/* 座位：全部圆形（机主令 v4.9.54「等待加入那里变成圆形」）——
            空位 = 虚线圆 + 等待加入；就座 = 圆头像 + 名字/房主/身份在下面 */}
        <div className="mx-auto mt-3.5 flex w-full max-w-[340px] flex-col gap-2.5">
          {/* 两位对手并排（圆形座位） */}
          <div className="flex justify-center gap-8">
            {[oA, oB].map((m, i) => {
              if (!m) {
                return (
                  <div key={`slot-${i}`} className="flex w-[92px] flex-col items-center gap-1.5">
                    <span className="flex h-[62px] w-[62px] items-center justify-center rounded-full border-[1.5px] border-dashed border-[#7fa8c9]/80 bg-white/45">
                      <Plus className="h-5 w-5 text-[#7fa8c9]" />
                    </span>
                    <span className="text-[11px] font-medium text-[#557089]">等待加入</span>
                  </div>
                );
              }
              const r = resolveMember(m);
              return (
                <div key={m.id} className="flex w-[92px] flex-col items-center gap-1.5 active:scale-[0.97]">
                  <span className="rounded-full shadow-[0_3px_12px_rgba(24,36,54,0.18)]">
                    <AvatarImg src={r.avatar} name={r.name} size={62} shape="circle" />
                  </span>
                  <span className="flex max-w-full items-center gap-1">
                    <span className="max-w-[62px] truncate text-[12px] font-bold text-[#0e2a45]">{r.name}</span>
                    {isRealHost(m) && (
                      <span className="flex shrink-0 items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow">
                        <Crown className="h-2 w-2" />房主
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-[#557089]">{m.kind === 'ai' ? '牌友' : '已就座'}</span>
                </div>
              );
            })}
          </div>
          {/* 桌心：玻璃桌面 + 三张牌背 */}
          <div className="relative my-1 flex h-[80px] w-full items-center justify-center">
            <div className={`absolute inset-x-5 top-1/2 h-[54px] -translate-y-1/2 rounded-[999px] ${GLASS} ${GLASS_SHADOW}`}>
              <div className="absolute inset-0 flex items-center justify-center gap-1.5">
                <CardBack size="small" />
                <CardBack size="small" />
                <CardBack size="small" />
              </div>
            </div>
          </div>
          {/* 我的座位（圆形——与对手同规格；房主徽章真人限定） */}
          {(() => {
            const m = room.members.find((x) => x.isMe);
            if (!m) return null;
            const r = resolveMember(m);
            return (
              <div className="flex w-[92px] flex-col items-center gap-1.5">
                <span className="rounded-full shadow-[0_3px_12px_rgba(24,36,54,0.18)]">
                  <AvatarImg src={r.avatar} name={r.name} size={62} shape="circle" />
                </span>
                <span className="flex max-w-full items-center gap-1">
                  <span className="max-w-[62px] truncate text-[12px] font-bold text-[#0e2a45]">{r.name}</span>
                  {isRealHost(m) && (
                    <span className="flex shrink-0 items-center rounded-full bg-[#f0b429] px-1 py-[1px] text-[8.5px] font-bold text-[#5b3a06] shadow">
                      <Crown className="h-2 w-2" />房主
                    </span>
                  )}
                </span>
                <span className="text-[10px] text-[#557089]">{iAmHost ? '房间由你做主' : '已就座'}</span>
              </div>
            );
          })()}
        </div>

        {/* 邀请好友（开局按钮在它下面——机主令 v4.9.52） */}
        {iAmHost && (
          <button type="button" onClick={() => setSheet('invite')} className={`mx-auto mt-5 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3 text-[15px] font-bold active:opacity-70 text-[#2f6bdf] ${GLASS} ${GLASS_SHADOW}`}>
            <Users className="h-4 w-4" /> 邀请好友
          </button>
        )}
        {iAmHost && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className={`mx-auto mt-3 flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl py-3.5 text-[16px] font-bold active:scale-[0.98] disabled:opacity-50 ${BLUE_BTN}`}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {busy ? '开局中…' : '开局'}
          </button>
        )}
        {!iAmHost && (
          <div className={`mx-auto mt-5 flex w-full max-w-[320px] items-center justify-center rounded-2xl py-3 text-[13px] font-medium text-[#3d5a74] ${GLASS_SOFT}`}>
            等房主开局
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请浮层（好友 + AI 角色混排 · 无标签 · 灰白蓝底片） ----------------
function InviteSheet({ room, onClose, onToast }: {
  room: GameRoomView; onClose: () => void; onToast: (m: string) => void;
}) {
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const [busy, setBusy] = useState(false);

  const inviteFriend = async (peerId: string): Promise<void> => {
    try {
      await onlineApi.gameInvite(room.id, peerId);
      onToast('邀请已发出');
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const addAi = async (c: ContactRecord): Promise<void> => {
    setBusy(true);
    try {
      // v4.9.63 机主令「我邀请他玩游戏，应该是我发给他卡片，然后他再给我发送一张同意卡片」：
      // 先以我的口吻落一张由我发出的邀请卡（右侧气泡，点卡片回房间）
      const meProfile = useOnline.getState().me;
      const myName = meProfile ? (platformName(meProfile, 'wx') || meProfile.nickname || '我') : '我';
      const inviteNotes = [
        `来一局斗地主？房间开好了，点下面的卡片进来，就差你一个~`,
        `手痒了想斗地主！房间给你留了座，点卡片直接进房间~`,
        `三缺一就等你了！点卡片进房间，咱们开一局~`,
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'ddz', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: myName, mine: true, cardType: 'invite',
        toName: displayNameOf(c), note: inviteNotes[Math.floor(Math.random() * inviteNotes.length)],
      });
      const r = await onlineApi.gameAddAi(room.id, {
        name: displayNameOf(c), avatar: c.avatar ?? '', localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      // v4.9.63 对齐机主令：AI 接受邀请入座 → 由 AI 发一张「同意卡」给我（点卡片回房间大厅）
      const acceptNotes = [
        '来啦来啦！房间我进来了，就等你开局了，点这张卡回房间~',
        '收到！我已经在桌边坐好，快点开局吧，手都痒了！',
        '进房间啦！三缺一就等你这个房主发车了，点卡片回房间~',
      ];
      appendLocalGameCard('wx', c.id, {
        gameKind: 'ddz', roomId: room.id, roomNo: room.id.slice(-6).toUpperCase(),
        contactId: c.id, fromName: displayNameOf(c), fromAvatar: c.avatar ?? '',
        cardType: 'agree', toName: myName,
        note: acceptNotes[Math.floor(Math.random() * acceptNotes.length)],
      });
      onToast(`${displayNameOf(c)} 进房间了`);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-[#22304a]/35" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl border-t border-white/70 bg-white/92 p-4 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#12314e]/20" />
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-bold text-[#0e2a45]">邀请好友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className={`rounded-full px-2.5 py-1 text-[12.5px] font-medium text-[#3d5a74] ${GLASS}`}>关闭</button>
        </div>

        {friends.length === 0 && chars.length === 0 && (
          <div className="rounded-xl bg-[#eef0f5] px-3 py-8 text-center text-[13px] font-medium text-[#557089]">
            还没有好友 · 先去微信「找人」加好友，或在联系人里添加 AI 角色
          </div>
        )}
        {friends.map((f) => (
          <button key={`f-${f.userId}`} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eef0f5]">
            <AvatarImg src={platformAvatar(f, 'wx') || f.avatar || undefined} name={onlineDisplayName(f, 'wx')} size={42} shape="circle" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-[#0e2a45]">{onlineDisplayName(f, 'wx')}</div>
              <div className="text-[11px] text-[#557089]">{f.online ? '在线' : '离线'}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${BLUE_BTN}`}>邀请</span>
          </button>
        ))}
        {chars.map((c) => (
          <button
            key={`c-${c.id}`}
            type="button"
            disabled={busy}
            onClick={() => void addAi(c)}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-[#eef0f5] disabled:opacity-50"
          >
            <AvatarImg src={c.avatar ?? undefined} name={displayNameOf(c)} size={42} shape="circle" noText={!c.avatar} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium text-[#0e2a45]">{displayNameOf(c)}</div>
              <div className="truncate text-[11px] text-[#557089]">{c.persona?.slice(0, 30) ?? ''}</div>
            </div>
            <span className={`rounded-full px-3 py-1 text-[12px] font-bold ${BLUE_BTN}`}>邀请</span>
          </button>
        ))}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- v4.9.62 机主令「发信息界面不要面板、直接显示在页面上」：聊天重做 ----------------
// 旧版「右侧抽屉面板 + 历史区 + 输入行」整体删除：历史消息改为牌桌上的玻璃胶囊行
//（TableView chatLog，最近 16 秒自动淡出），输入改为屏幕底部细输入条（在旋转舞台外，
// 竖屏时与键盘同向）；头顶 7 秒气泡照旧。
// v4.9.63 机主令「点击语音怎么没有反应」根修：语音钮是「按住说话」——点一下（<0.7s）
// 录音太短会被静默丢弃，用户看起来就是没反应。现在：①按住即弹录音浮层（红点脉动+计时+
// 「松开发送」），让「正在录音」看得见；②太短/快速点按 → 浮层提示「按住说话，说完松开」；
// ③权限失败照旧红字提示。
function ChatInputRow({ text, setText, onSend, onVoice, compact }: {
  text: string; setText: (t: string) => void; onSend: () => void;
  onVoice: (voiceDataUrl: string, dur: number, wave: number[], transcript: string) => void;
  /** v4.9.66 机主令「输入框变小一点，放在右下角历史信息下面」：紧凑态——右下角小输入条 */
  compact?: boolean;
}) {
  const [holdErr, setHoldErr] = useState('');
  /** v4.9.63 太短/快速点按提示（1.6s 自隐） */
  const [tapHint, setTapHint] = useState('');
  const tapHintTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(tapHintTimer.current), []);
  const flashTapHint = (): void => {
    setTapHint('按住说话，说完松开');
    window.clearTimeout(tapHintTimer.current);
    tapHintTimer.current = window.setTimeout(() => setTapHint(''), 1600);
  };
  const rec = useVoiceRecorder({
    onResult: (result) => {
      if (!result) {
        // v4.9.63 太短或取消：明确提示这是「按住说话」按钮（旧版静默 = 机主实测「没反应」）
        flashTapHint();
        return;
      }
      const fr = new FileReader();
      fr.onload = (): void => {
        onVoice(String(fr.result), result.duration, result.wave, result.transcript ?? '');
      };
      fr.readAsDataURL(result.blob);
    },
    onStartError: (msg) => setHoldErr(msg),
  });

  const h = compact ? 'h-7' : 'h-9';
  const sendCls = compact
    ? 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full shadow'
    : 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow';

  return (
    <div className={`relative flex items-center gap-1.5 ${compact ? 'w-[218px] px-0' : 'flex-1 px-1'}`}>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onSend(); }}
        placeholder="说点什么…"
        maxLength={400}
        className={`min-w-0 rounded-full border border-[#12314e]/12 bg-white px-3 ${h} ${compact ? 'flex-1 text-[12px]' : 'flex-1 px-4 text-[14px]'} text-[#0e2a45] outline-none placeholder:text-[#9aa1aa]`}
      />
      <button type="button" aria-label="发送" onClick={onSend} className={`${sendCls} ${BLUE_BTN}`}>
        <Send className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      </button>
      <button
        type="button"
        aria-label={rec.phase === 'recording' ? '松开结束录音' : '按住说话'}
        onPointerDown={(e) => { e.preventDefault(); setTapHint(''); rec.start(); }}
        onPointerUp={(e) => { e.preventDefault(); rec.finish(); }}
        onPointerLeave={() => { if (rec.phase === 'recording') rec.finish(); }}
        className={`flex ${h} shrink-0 touch-none select-none items-center gap-1 rounded-full ${compact ? 'px-2 text-[10.5px]' : 'px-3 text-[12px] font-medium'} ${rec.phase === 'recording' ? 'bg-[#e5484d] text-white' : 'border border-[#12314e]/12 bg-white text-[#3d5a74]'}`}
      >
        <Mic className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        {rec.phase === 'recording' ? `${Math.floor(rec.seconds)}s` : (compact ? '' : '语音')}
      </button>
      {/* v4.9.63 录音中浮层：红点脉动 + 计时 + 松开发送（「点击没反应」根修——录音态看得见） */}
      {rec.phase === 'recording' && (
        <div
          className="pointer-events-none absolute -top-[46px] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#1d2733]/92 px-4 py-2 text-[12.5px] font-bold text-white shadow-lg backdrop-blur"
          style={{ animation: 'ddzPopIn .15s ease-out both' }}
        >
          <span className="h-2 w-2 rounded-full bg-[#ff5b57]" style={{ animation: 'jjPulse2 .9s ease-in-out infinite' }} />
          录音中 {Math.floor(rec.seconds)}s · 松开发送
          <style>{'@keyframes jjPulse2 { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.75); } }'}</style>
        </div>
      )}
      {/* v4.9.63 快速点按提示：这是「按住说话」按钮 */}
      {tapHint && rec.phase !== 'recording' && (
        <div className="pointer-events-none absolute -top-[42px] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#1d2733]/92 px-3.5 py-1.5 text-[12px] font-bold text-white shadow-lg backdrop-blur">
          <Mic className="h-3.5 w-3.5" /> {tapHint}
        </div>
      )}
      {/* v4.9.63 权限失败也走胶囊提示（旧版 10px 小红字几乎看不见 = 机主实测「没反应」） */}
      {holdErr && rec.phase !== 'recording' && (
        <div className="pointer-events-none absolute -top-[42px] left-1/2 z-50 flex max-w-[90%] -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#b3282d]/94 px-3.5 py-1.5 text-[12px] font-bold text-white shadow-lg backdrop-blur">
          <Mic className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{holdErr}</span>
        </div>
      )}
    </div>
  );
}

/** v4.9.70 视口（系统 UI）方向探测：浏览器窗口横向 → true。
 *  键盘方向跟视口走而不是跟输入框的 CSS transform 走——聊天面板挂点用它选坐标系
 *  （横向=旋转舞台内 / 竖向=舞台外机身坐标系，见 OnlineGame 内注释）。resize +
 *  orientationchange 双监听：转屏 / 旋转锁定开关 / 桌面拖窗口都即时响应。 */
function useViewportLandscape(): boolean {
  const [land, setLand] = useState(() => typeof window !== 'undefined' && window.innerWidth > window.innerHeight);
  useEffect(() => {
    const on = (): void => setLand(window.innerWidth > window.innerHeight);
    on();
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  return land;
}

// ---------------- 联机对局（横屏牌桌 + AI 归属代跑 + 倒计时 AI 代打 + 托管 + 聊天/语音 + 记忆写入） ----------------
function OnlineGame({ room, onToast, onExit }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void }) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const meProfile = useOnline((s) => s.me);
  const friends = useOnline((s) => s.friends);
  const chars = useRosterChars();
  const ddz = room.ddz;
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [sel, setSel] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  /** v4.9.57 机主令「我出牌的时候有时候会很慢才出现出的牌」：出牌乐观显示——本地校验
 *  通过立即亮牌+手牌立即少牌（不等服务端 SSE 广播回来）；服务端状态追上（lastPlay 变成
 *  我这手）或超时/被拒时回落真实房态，网络慢也能秒见反馈。 */
  const [optPlay, setOptPlay] = useState<{ cards: CardId[]; seq: number } | null>(null);
  const [tableTalk, setTableTalk] = useState<{ id: string; memberRowId: string; text: string; at: number }[]>([]);
  const [hosting, setHosting] = useState(false);
  const [turnLeft, setTurnLeft] = useState<number | null>(null);
  /** 金色牌型提示（机主令 v4.9.52）：最近一手牌的中文名，挂在那手牌旁边 3 秒 */
  const [typeFlash, setTypeFlash] = useState<{ memberRowId: string; text: string } | null>(null);
  /** 「打不过」桌面正中大字提示（机主令 v4.9.56：选的牌压不过上家 → 红字闪现） */
  const [beatFlash, setBeatFlash] = useState<string | null>(null);
  const beatFlashTimer = useRef(0);
  const fireFlash = useCallback((text: string): void => {
    setBeatFlash(text);
    window.clearTimeout(beatFlashTimer.current);
    beatFlashTimer.current = window.setTimeout(() => setBeatFlash(null), 1500);
  }, []);
  useEffect(() => () => { window.clearTimeout(beatFlashTimer.current); }, []);
  const flashSeenRef = useRef('');
  const landlordSeenRef = useRef('');
  const hintIdx = useRef(0);

  const members = room.members;
  const myMember = members.find((m) => m.isMe) ?? null;
  const myAi = members.filter((m) => m.kind === 'ai' && m.mine);
  const turnMember = ddz?.turnMemberRowId ? members.find((m) => m.id === ddz.turnMemberRowId) ?? null : null;
  const isMyTurn = !!turnMember && (turnMember.isMe || turnMember.mine);
  const landlord = ddz?.landlordMemberRowId ? members.find((m) => m.id === ddz.landlordMemberRowId) ?? null : null;
  const lastPlay = ddz?.lastPlay ?? null;
  const myHand = room.myHand ?? [];
  const phase = ddz?.phase ?? 'bidding';
  const bidStage: 'call' | 'rob' | 'double' = ddz?.bidStage ?? 'call';
  const bidLog = ddz?.bidLog ?? [];
  const ended = phase === 'ended';

  // ---------- v4.9.66 机主令「让 AI 根据人设记忆上下文来玩斗地主，比如说故意输，或者会玩」 ----------
  // 开局（种子落定）后，归属我的 AI 每位按人设+记忆问一次本局心态（let/hard/normal）；
  // 结果只存内存 ref（随局作废）——放水的 AI 出牌、聊天全按这个心态走。
  const aiStyleRef = useRef<Map<string, { style: DdzPlayStyle; ctxLine: string }>>(new Map());
  // v4.9.70 LLM 出牌配套：机主真名缓存（gameDdzPlay 提示词人设用，开局随心态一起拉一次）
  const ownerNameRef = useRef('');
  // v4.9.70 LLM 出牌在飞去重（同一决策点只允许一发 LLM 在思考，看门狗 0.9s 重拍不叠加）
  const llmInflightRef = useRef(new Set<string>());
  // v4.9.70 LLM 熔断：连续 2 次拿不到合法决策（未配模型/接口挂）→ 本局剩余出牌全走确定性
  const llmFailRef = useRef<{ seed: string; fails: number }>({ seed: '', fails: 0 });
  useEffect(() => {
    if (!ddz || (phase !== 'bidding' && phase !== 'playing')) return;
    const pool = myAi.filter((a) => a.localCharId || a.snapshot);
    if (pool.length === 0) return;
    let alive = true;
    void (async () => {
      const owner = await ownerRealName().catch(() => '');
      if (!alive) return;
      ownerNameRef.current = owner;
      for (const a of pool) {
        const key = `${room.seed}:${a.id}`;
        if (aiStyleRef.current.has(key)) continue;
        aiStyleRef.current.set(key, { style: 'normal', ctxLine: '' }); // 占位防重复拉
        const r = await gameDdzStyle({ id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot }, { ownerName: owner });
        if (!alive) return;
        aiStyleRef.current.set(key, r);
      }
    })().catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.seed, phase === 'ended']);
  const styleOf = useCallback((memberRowId: string): { style: DdzPlayStyle; ctxLine: string } | null => {
    const hit = aiStyleRef.current.get(`${room.seed}:${memberRowId}`);
    return hit?.ctxLine ? hit : null;
  }, [room.seed]);

  // 进牌桌：隐藏状态栏（v4.9.54 横屏全靠 LandscapeStage CSS 旋转——requestFullscreen/
  // screen.orientation.lock 已根修删除：那正是网页「反复横竖屏」「匹配后黑屏几秒」的元凶）；
  // 退出恢复状态栏
  useEffect(() => {
    setImmersive(true);
    return () => {
      setImmersive(false);
    };
  }, []);

  /** 头像/名字跟随全局：我 = 全局档案（名字=微信槽位名>全局昵称——机主令 v4.9.52）；
   *  联机好友 = 槽位链头像 + 备注名；v4.9.62 匹配 AI 路人纯色头像无文字 */
  const resolveMember = useCallback((m: GameMemberView): { name: string; avatar?: string; noText?: boolean } => {
    if (m.isMe) {
      return {
        name: platformName(meProfile, 'wx') || meProfile?.nickname || m.name || '我',
        avatar: (meProfile ? platformAvatar(meProfile, 'wx') || m.avatar : m.avatar) || undefined,
      };
    }
    if (m.kind === 'ai') {
      const c = m.localCharId ? chars.find((x) => x.id === m.localCharId) : undefined;
      return { name: c ? displayNameOf(c) : m.name, avatar: (c?.avatar ?? '') || undefined, noText: !c };
    }
    const f = m.userId ? friends.find((x) => x.userId === m.userId) : undefined;
    if (f) return { name: onlineDisplayName(f, 'wx'), avatar: platformAvatar(f, 'wx') || m.avatar || undefined };
    return { name: m.name, avatar: undefined }; // 陌生人：纯色头像
  }, [chars, friends, meProfile]);

  // 清空选择：手牌变化时。
  // v4.9.56 根修「AI 代打后我再出牌报牌型不合法」：倒计时走完看门狗替我出牌后
  // 手牌变短，旧版只在新局/换阶段清 sel——陈旧下标指到别的牌上 → 下次出牌被判
  // 「不是合法牌型」（机主看到的莫名报错）。现在手牌内容一变就清空选择。
  // v4.9.57 追加：同时清除乐观出牌层（服务端手牌已更新 = 确认/代打，乐观层回落真实房态）。
  const myHandKey = myHand.join(',');
  useEffect(() => {
    setSel([]);
    setOptPlay(null);
  }, [room.id, room.seed, phase, myHandKey]);

  // v4.9.61 机主令「我打出来的牌有时候会回到我的牌里，然后再打出去」根修：
  // 旧版 6 秒盲清乐观层——SSE 丢帧时服务端还没追上，手牌先弹回满（牌「回到手里」），
  // 12s 轮询追上后手牌又变短（牌「再打出去」），来回抽动。现在乐观层只认三种清除：
  // ① 服务端 lastPlay 追上（正是我这手，按牌内容比对）；② histSeq 变化（回合已推进
  // = 我的上报已被消化或被丢弃）；③ 手牌/阶段/房间变化（原有兑底）。6s 时不再盲清，
  // 改为主动拉权威房态（resync）逼出真结局——确认则无缝接管，丢失则一次回落。
  useEffect(() => {
    if (!optPlay) return;
    const lp = ddz?.lastPlay;
    if (lp && lp.memberRowId === (myMember?.id ?? '') && lp.cards.join(',') === [...optPlay.cards].sort((a, b) => a - b).join(',')) {
      setOptPlay(null);
      return;
    }
    if (ddz && ddz.histSeq !== optPlay.seq) {
      setOptPlay(null);
      return;
    }
    const t = window.setTimeout(() => { void resyncRoom(); }, 6000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.histSeq, ddz?.lastPlay?.memberRowId, optPlay, myHandKey]);

  /** v4.9.57 乐观手牌：出牌后立即从手牌里拿掉这手（服务端确认后 myHand 变短自然接管） */
  const shownHand = optPlay ? myHand.filter((c) => !optPlay.cards.includes(c)) : myHand;

  /** AI 视角状态重建（纯函数——参数传入最新房间视图，看门狗代打用） */
  const buildFakeState = useCallback((z: GameRoomView, memberRowId: string, hand: CardId[]): DdzState | null => {
    const d = z.ddz;
    if (!d) return null;
    const seatIdx = z.members.findIndex((m) => m.id === memberRowId);
    if (seatIdx < 0) return null;
    const landlordIdx = d.landlordMemberRowId ? z.members.findIndex((m) => m.id === d.landlordMemberRowId) : -1;
    const lp = d.lastPlay;
    const fake: DdzState = {
      phase: 'playing', seed: d.seed,
      players: z.members.map((m, i) => ({
        key: m.id, name: m.name,
        hand: i === seatIdx ? hand : new Array(d.handLens[i] ?? 0).fill(0) as CardId[],
        playedCount: d.playedCounts[i] ?? 0, bid: d.bids[i] ?? 0, isOut: false,
      })),
      bottom: d.bottom, landlord: landlordIdx, turn: seatIdx,
      lastPlay: lp && lp.cards.length > 0
        ? { by: z.members.findIndex((m) => m.id === lp.memberRowId), shape: classify(lp.cards) ?? null } as DdzState['lastPlay']
        : null,
      passes: d.passes, multiplier: d.multiplier, baseUnit: d.baseUnit, bombCount: d.bombCount,
      history: [], result: null, bidTurn: 0, redeal: d.redeal,
      bidStage: 'call', caller: -1, bidLog: [], doubles: [-1, -1, -1],
    };
    if (fake.lastPlay && fake.lastPlay.by < 0) fake.lastPlay = null;
    if (fake.lastPlay && !fake.lastPlay.shape) fake.lastPlay = null;
    return fake;
  }, []);

  /** v4.9.55 根修「显示出牌按钮但提示还没轮到你」：行动被拒 = 本地房态陈旧（SSE 丢帧/断线），
   *  立即拉权威房态覆盖本地 → 按钮马上按服务端真实回合显隐；另挂 12s 轻量轮询兜底自愈。 */
  const resyncRoom = useCallback(async (): Promise<void> => {
    try {
      const r = await onlineApi.game();
      if (r.room?.id === room.id) useOnline.getState().setGameRoom(r.room);
    } catch { /* 静默：下轮轮询再试 */ }
  }, [room.id]);

  // 12s 轻量轮询兜底：SSE 掉线/丢帧也能自动校准回合与牌面
  useEffect(() => {
    const iv = window.setInterval(() => { void resyncRoom(); }, 12_000);
    return () => window.clearInterval(iv);
  }, [resyncRoom]);

  /** v4.9.70 出牌前硬校验（上桌闸门）：任何来源的候选出牌（启发式 AI / 放水软化 /
   *  未来若接 LLM 出牌）最后都过这一道——牌必须在手里、牌型合法、压得过上家；
   *  不合法一律丢弃，改用「最小合法解」兑底（跟牌压不上就过、首发出最小非炸弹），
   *  保证 AI 永远不会把非法牌送上桌（服务端会拒，但拒了就是看门狗反复重试的卡顿）。 */
  const sanitizeAiMove = useCallback((move: MoveShape | null, hand: CardId[], lastShape: MoveShape | null): MoveShape | null => {
    if (!move) return null;
    // ① 牌全在自己手里；② 牌型合法；③ 上家在桌则必须压得过
    const own = move.cards.every((c) => hand.includes(c));
    const shape = classify(move.cards);
    if (!own || !shape) return null;
    if (lastShape && !beats(shape, lastShape)) return null;
    return shape;
  }, []);

  /** v4.9.70 最小合法解兑底：硬校验拦下非法候选时，从「能合法上桌」的解里挑最小的
   *  （能不压就不压、必须压时出最小能压的）；剩牌能一手打空时收尾优先（直接出完赢牌
   *  ——替代旧链路的“丢弃重试”，永不卡回合。 */
  const fallbackAiMove = useCallback((hand: CardId[], lastShape: MoveShape | null): MoveShape | null => {
    const all = genMoves(hand, lastShape);
    if (all.length === 0) return null; // 真的什么都出不了 → 过
    // 收尾优先：存在「这手打完手牌直接清空」的合法解 → 立刻收尾赢牌（任务令「剩少牌时收尾优先」）
    const winNow = all.find((m) => m.cards.length === hand.length);
    if (winNow) return winNow;
    if (lastShape) return all[0]; // 跟牌：最小能压的
    const nonBomb = all.filter((m) => m.type !== 'bomb' && m.type !== 'rocket');
    return nonBomb[0] ?? all[0]; // 首发：最小非炸弹（不白丢炸弹）
  }, []);

  /** 代行动作（最新视图上决策）：AI 座位代跑 / 我的托管 / 我的倒计时到期代打共用；被拒即拉权威房态自愈。
   *  v4.9.66 机主令「AI 根据人设记忆上下文来玩，比如故意输」：归属我的 AI 是「故意输」
   *  心态时——叫牌一律不叫不抢不加倍；出牌不压机主的牌、不丢炸弹/王炸（嘴上由聊天找借口）。
   *  v4.9.70 根修：① 出牌链路收敛为 决策→硬校验→兑底→上桌，任何候选非法都换最小合法解，
   *  永不把非法牌递给服务端；② 放水软化改从「能压过上家」的解里找最小非炸弹同张数解——
   *  旧版从 genMoves(hand, null)【首发枚举】里找同型，找出来的牌压根压不过上家（校验漏洞），
   *  且 type 匹配与 type 排除自相矛盾导致该分支实际永远过牌（死代码），“手软打得像回事”从未生效；
   *  ③ LLM 出牌接入（Bug1「AI 规则认知差」）：人设 AI 判定「认真打 hard」时先问 LLM——
   *  gameDdzPlay 内部三重硬校验（牌在手里/牌型合法/压得上家），通过才上桌；不合法/超时/
   *  未配模型一律回落确定性算法（decideMoveState→sanitize→最小合法解），同一决策点在飞
   *  去重防看门狗重拍叠加，连续 2 次拿不到合法决策本局熔断直走确定性——保证链路
   *  LLM→校验→兜底→上桌 永不把非法牌递给服务端、永不停摆。 */
  const actFor = useCallback((z: GameRoomView, actorId: string): void => {
    const d = z.ddz;
    if (!d) return;
    const actor = z.members.find((m) => m.id === actorId);
    if (!actor) return;
    const hand = actor.isMe ? (z.myHand ?? []) : (z.myAiHands[actor.id] ?? []);
    // v4.9.66 人设心态（只有「我拥有的 AI 座位」按心态打；我的托管/超时代打不受影响）
    const isLetAi = actor.kind === 'ai' && actor.mine && styleOf(actor.id)?.style === 'let';
    if (d.phase === 'bidding') {
      const act = isLetAi ? 0 : (d.bidStage === 'double' ? decideDouble(hand) : decideBid(hand));
      void onlineApi.gameDdzBid(z.id, actorId, act).catch(() => { void resyncRoom(); });
    } else if (d.phase === 'playing') {
      const fake = buildFakeState(z, actorId, hand);
      const seatIdx = z.members.findIndex((m) => m.id === actorId);
      if (!fake) return;
      const lastShape = fake.lastPlay?.shape ?? null;
      const play = (mv: MoveShape): void => {
        void onlineApi.gameDdzPlay(z.id, actorId, mv.cards).catch(() => { void resyncRoom(); });
      };
      const pass = (): void => {
        void onlineApi.gameDdzPass(z.id, actorId).catch(() => { void resyncRoom(); });
      };
      if (isLetAi) {
        // 故意输：机主（真人我）出的牌一律不压；自己领出只出最小解、绝不丢炸弹/王炸
        const ownerSeat = z.members.findIndex((m) => m.isMe);
        if (fake.lastPlay && fake.lastPlay.by === ownerSeat) {
          pass();
          return;
        }
        // v4.9.70 手软软化根修：炸弹/火箭/四带二这类大杀器手软不丢，改找
        // 「同张数、非炸弹」的能压解里最小的一个（真软而非卡死）——从压不过
        // 上家的首发枚举里找（旧版死代码）改为从压得过的解里找，找不着就过
        let move = decideMoveState(fake, seatIdx);
        if (move && (move.type === 'bomb' || move.type === 'rocket' || move.type === 'four2' || move.type === 'four2pair')) {
          // v4.9.75 tsc 收口：move 是 let 且被闭包捕获，TS 窄化不进 filter 回调——先取常量再进闭包
          const softenLen = move.cards.length;
          const softer = genMoves(hand, lastShape)
            .filter((mv) => mv.type !== 'bomb' && mv.type !== 'rocket' && mv.cards.length === softenLen);
          move = softer[0] ?? null;
        }
        // 放水链终点：软化候选（本身就来自合法枚举）再过一道硬校验；软化失败/被拦
        // 一律过——绝不用「最小合法解兑底」把炸弹又捞回来（兜底池里有炸弹，与放水矛盾）
        if (move) {
          const okMv = sanitizeAiMove(move, hand, lastShape);
          if (okMv) play(okMv);
          else pass();
        } else {
          pass();
        }
        return;
      }
      // v4.9.70 LLM 出牌（hard 心态人设 AI 专用）：熔断未触发才问 LLM；同一决策点在飞只发一发
      const style = styleOf(actorId);
      const llmOk = !!actor.mine && actor.kind === 'ai' && style?.style === 'hard'
        && !(llmFailRef.current.seed === z.seed && llmFailRef.current.fails >= 2);
      const llmKey = `${z.seed}:${d.histSeq ?? 0}:${d.passes}:${actorId}`;
      if (llmOk && llmInflightRef.current.has(llmKey)) return;
      if (llmOk) llmInflightRef.current.add(llmKey);
      const deterministicGo = (): void => {
        let move = decideMoveState(fake, seatIdx);
        // v4.9.70 硬校验：陈旧手牌/极端牌局下启发式偶发产出不在手里的牌——拦截并最小合法兑底
        move = sanitizeAiMove(move, hand, lastShape) ?? fallbackAiMove(hand, lastShape);
        if (move) play(move);
        else pass();
      };
      if (!llmOk) {
        deterministicGo();
        return;
      }
      // LLM→校验→兜底→上桌：gameDdzPlay 返回的牌已过「在手里/合法/压得住」三重校验，
      // 这里再用 sanitizeAiMove 兼一道上桌闸门（双保险）；「过」只在跟牌时合法。
      void (async () => {
        try {
          const landlordIdx = z.members.findIndex((m) => m.id === d.landlordMemberRowId);
          const lastName = d.lastPlay ? z.members.find((m) => m.id === d.lastPlay?.memberRowId)?.name ?? '对手' : '';
          const r = await gameDdzPlay(
            { id: actorId, name: actor.name, localCharId: actor.localCharId, snapshot: actor.snapshot },
            {
              hand,
              myRole: seatIdx === landlordIdx ? '地主' : '农民',
              landlordName: landlordIdx >= 0 ? z.members[landlordIdx]?.name ?? '地主' : '地主',
              seatNames: [z.members[0]?.name ?? '', z.members[1]?.name ?? '', z.members[2]?.name ?? ''],
              seatLens: [d.handLens[0] ?? 0, d.handLens[1] ?? 0, d.handLens[2] ?? 0],
              last: lastShape && fake.lastPlay
                ? {
                  byName: lastName,
                  cardsText: lastShape.cards.map(cardName).join(' '),
                  typeName: ZH_TYPE[lastShape.type] ?? lastShape.type,
                  shape: lastShape,
                }
                : null,
              styleLine: style?.ctxLine,
              ownerName: ownerNameRef.current || undefined,
            },
          );
          if (r) {
            if (r.kind === 'pass') {
              if (lastShape) { pass(); return; } // 跟牌时「过」合法
            } else {
              const okMv = sanitizeAiMove(r.shape, hand, lastShape);
              if (okMv) { play(okMv); return; }
            }
          }
          // LLM 没给出合法决策：计一次失败（换局清零）并回落确定性兜底
          llmFailRef.current = {
            seed: z.seed,
            fails: (llmFailRef.current.seed === z.seed ? llmFailRef.current.fails : 0) + 1,
          };
          deterministicGo();
        } catch {
          llmFailRef.current = {
            seed: z.seed,
            fails: (llmFailRef.current.seed === z.seed ? llmFailRef.current.fails : 0) + 1,
          };
          deterministicGo();
        } finally {
          llmInflightRef.current.delete(llmKey);
        }
      })();
    }
  }, [buildFakeState, resyncRoom, styleOf, sanitizeAiMove, fallbackAiMove]);

  // 看门狗自愈代打：每 ~0.9s 检查最新房态，轮到「我的 AI 座位 / 托管中的我」
  // 就按各自时机代打；同一决策点若请求被拒/丢失 → 周期重试直到局面推进。
  // 我的非托管回合：20.5s 后兑现代打（时间完了让 AI 帮你出——机主令），不干扰手动操作窗口。
  const watchdogRef = useRef(new Map<string, { start: number; acted: number }>());
  useEffect(() => {
    const iv = window.setInterval(() => {
      const z = useOnline.getState().gameRoom;
      if (!z || z.kind !== 'ddz' || z.status !== 'playing' || !z.ddz) return;
      const d = z.ddz;
      if (d.phase !== 'bidding' && d.phase !== 'playing') return;
      const actor = z.members.find((m) => m.id === d.turnMemberRowId);
      if (!actor || !(actor.isMe || actor.mine)) return;
      const now = Date.now();
      const key = `w:${d.seed}:${d.phase}:${d.turnMemberRowId}:${d.histSeq ?? 0}:${d.passes}:${d.bidStage}`;
      let rec = watchdogRef.current.get(key);
      if (!rec) {
        rec = { start: now, acted: 0 };
        watchdogRef.current.set(key, rec);
        if (watchdogRef.current.size > 80) watchdogRef.current.clear();
      }
      const isAi = actor.kind === 'ai';
      const delay = isAi ? 1000 : hosting ? 1200 : 20_500;
      const retry = isAi ? 2600 : hosting ? 2400 : 20_000;
      if (now - rec.start < delay) return;
      if (rec.acted && now - rec.acted < retry) return;
      rec.acted = now;
      actFor(z, actor.id);
    }, 900);
    return () => window.clearInterval(iv);
  }, [hosting, actFor]);

  // 我的回合倒计时（真时钟数据源，纯展示；到期代打由看门狗 20.5s 兑现）
  useEffect(() => {
    const myRowId = myMember?.id;
    const active = !!ddz && !!myRowId && ddz.turnMemberRowId === myRowId && (ddz.phase === 'bidding' || ddz.phase === 'playing');
    if (!active || hosting) { setTurnLeft(null); return; }
    const total = 20_000;
    const t0 = Date.now();
    setTurnLeft(20);
    const iv = window.setInterval(() => {
      setTurnLeft(Math.max(0, (total - (Date.now() - t0)) / 1000));
    }, 250);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.phase, ddz?.turnMemberRowId, ddz?.seed, ddz?.histSeq, hosting, ended]);

  // 金色牌型提示（机主令 v4.9.52）：最新一手牌 → 中文名 → 挂在那手牌旁边 3 秒
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.history[ddz.history.length - 1];
    if (!last || !last.cards || last.cards.length === 0) return;
    const key = `${ddz.seed}:${ddz.histSeq}`;
    if (flashSeenRef.current === key) return;
    flashSeenRef.current = key;
    const zh = ZH_TYPE[last.type];
    if (!zh) return;
    setTypeFlash({ memberRowId: last.memberRowId, text: zh });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.histSeq]);
  useEffect(() => {
    if (!typeFlash) return;
    const t = window.setTimeout(() => setTypeFlash(null), 3000);
    return () => window.clearTimeout(t);
  }, [typeFlash]);
  const seatHint = useCallback((seatId: string): string | null => {
    if (!typeFlash) return null;
    return typeFlash.memberRowId === seatId ? typeFlash.text : null;
  }, [typeFlash]);

  // 牌局事件插话（炸弹/火箭/飞机/长顺/大牌对/报牌——气泡在头像上面）
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.history[ddz.history.length - 1];
    if (!last) return;
    const talker = members.find((m) => m.id === last.memberRowId);
    if (!talker || talker.kind !== 'ai') return;
    const idx = members.indexOf(talker);
    const left = ddz.handLens[idx] ?? 0;
    let kind = '';
    if (last.type === 'rocket') kind = 'rocket';
    else if (last.type === 'bomb') kind = 'bomb';
    else if (last.type === 'plane' || last.type === 'plane1' || last.type === 'plane2') kind = 'plane';
    else if (last.type === 'straight' && last.len >= 7) kind = 'long';
    else if (last.type === 'pair' && last.rank >= 14) kind = 'bigpair';
    let talk = kind ? pickTableTalk(kind) : '';
    if (!talk && left > 0 && left <= 2) talk = pickTableTalk('left2');
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `${last.memberRowId}-${ddz!.histSeq}`, memberRowId: last.memberRowId, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.histSeq]);

  // 叫/抢/加倍表态插话（AI 座位）
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.bidLog[ddz.bidLog.length - 1];
    if (!last) return;
    const talker = members.find((m) => m.id === last.memberRowId);
    if (!talker || talker.kind !== 'ai') return;
    let kind = '';
    if (last.stage === 'call' && last.act === 1) kind = 'call';
    else if (last.stage === 'rob' && last.act === 1) kind = 'rob';
    else if (last.stage === 'double') kind = last.act === 1 ? 'doubleY' : 'doubleN';
    const talk = kind ? pickTableTalk(kind) : '';
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `bid-${ddz!.bidLog!.length}`, memberRowId: last.memberRowId, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.bidLog?.length]);

  // 地主诞生插话（AI 当地主）
  useEffect(() => {
    if (!ddz || phase !== 'bidding' || bidStage !== 'double') return;
    const lord = members.find((m) => m.id === ddz.landlordMemberRowId);
    if (!lord || lord.kind !== 'ai') return;
    const key = `${ddz.seed}:${ddz.landlordMemberRowId}`;
    if (landlordSeenRef.current === key) return;
    landlordSeenRef.current = key;
    const talk = pickTableTalk('landlord');
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { id: `lord-${key}`, memberRowId: lord.id, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.landlordMemberRowId, ddz?.bidStage, phase]);

  useEffect(() => {
    if (tableTalk.length === 0) return;
    const timer = window.setTimeout(() => setTableTalk((t) => t.slice(1)), 3200);
    return () => window.clearTimeout(timer);
  }, [tableTalk]);

  /** v4.9.64 机主令「AI 主动聊天」公共底座：AI 说话（回应真人/主动插话）共用的
   *  房间名册 + 聊天历史 + 牌局实时语境（阵营全图/剩余牌数/最近一手）。
   *  v4.9.61 阵营语境：谁是地主、两个农民是谁、农民一伙 2 打 1、说话的 AI 自己是哪方。 */
  const buildAiCtx = useCallback((sp: GameMemberView): { roster: string; history: GameChatMsg[]; gameContext: string } => {
    const roster = members.map((m) => `${m.name}`).join('、');
    const history: GameChatMsg[] = msgs.slice(-20).map((m) => {
      const p = m.payload as { voice?: string; dur?: number; transcript?: string };
      const text = m.kind === 'voice' ? `[语音 ${Math.round(Number(p?.dur ?? 0))}秒]${p?.transcript ? ' ' + String(p.transcript) : ''}` : m.content;
      return { name: m.senderName, text, from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system' };
    });
    const landlordNameOf = (m: GameMemberView | null): string => (m ? m.name : '');
    const farmersList = members.filter((m) => !landlord || m.id !== landlord.id).map((m) => m.name);
    const spIsLandlord = !!landlord && landlord.id === sp.id;
    const myTeamText = spIsLandlord
      ? `你是地主，单独一队，以一打二对抗农民${farmersList.join('和')}`
      : `你是农民，你和${farmersList.filter((n) => n !== sp.name).join('、')}是同一队（农民一伙，2 打 1），要互相配合压制地主${landlordNameOf(landlord)}`;
    const gameContext = ddz
      ? `当前阶段：${phase === 'bidding' ? (bidStage === 'call' ? '叫地主中' : bidStage === 'rob' ? '抢地主中' : '加倍中') : phase === 'playing' ? '出牌中' : '已结束'}；阵营：地主是${landlordNameOf(landlord) || '（还没定）'}，农民是${farmersList.join('、')}（两个农民一伙，联手打地主这个单独一队的人）；${myTeamText}；各人剩余牌数：${members.map((m, i) => `${m.name} ${ddz.handLens[i] ?? '?'}张`).join('、')}${lastPlay ? `；刚刚${lastPlay.name}出了${lastPlay.cards.map(cardName).join(' ')}` : ''}${ddz.result ? `；对局结束：${ddz.result.winner}号位赢了` : ''}${styleOf(sp.id) ? `；${styleOf(sp.id)!.ctxLine}` : ''}。`
      : '牌局未开始';
    return { roster, history, gameContext };
  }, [members, msgs, ddz, phase, bidStage, landlord, lastPlay, styleOf]);

  /** AI 分句连发（同一条管线：联机落 OnlineMessage；失败静默） */
  const sendAiSegments = useCallback(async (sp: GameMemberView, segs: string[]): Promise<void> => {
    for (let i = 0; i < segs.length; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 480 + Math.random() * 620));
      try {
        const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', segs[i]);
        useOnline.getState().appendMsg(r.message);
      } catch { /* 发送失败静默 */ }
    }
  }, [room.id]);

  /** v4.9.64 机主令「AI 主动聊天：牌局中 AI 按局势插话（刚出了炸弹得意一下）」：
   *  AI 主动开口——LLM 按人设+局势生成（牌局播报作焦点消息），LLM 挂了回落快语池 canned 一句。 */
  const aiProSpeak = useCallback((sp: GameMemberView, focus: string, fallback?: string): void => {
    void (async () => {
      await new Promise((r) => setTimeout(r, 700 + Math.random() * 1300));
      const { roster, history, gameContext } = buildAiCtx(sp);
      let segs: string[] = [];
      try {
        segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '斗地主', gameContext, history, trigger: { name: '牌局播报', text: `（${focus}，按你的人设插一句话，一两句就好）`, from: 'user' }, roster },
        );
      } catch { segs = []; }
      if (segs.length === 0 && fallback) segs = [fallback];
      if (segs.length === 0) return;
      await sendAiSegments(sp, segs.slice(0, 2));
    })();
  }, [buildAiCtx, sendAiSegments]);

  // AI 聊天回复（归属我的 AI 成员；聊天最后一条是真人时触发）
  const chatLast = msgs[msgs.length - 1];
  useEffect(() => {
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const myAiMembers = myAi.filter((a) => a.localCharId || a.snapshot);
    if (myAiMembers.length === 0) return;
    const mentioned = myAiMembers.filter((a) => chatLast.content.includes(`@${a.name}`));
    const speakers = mentioned.length > 0 ? mentioned.slice(0, 1) : (Math.random() < 0.75 ? [myAiMembers[Math.floor(Math.random() * myAiMembers.length)]] : []);
    for (const sp of speakers) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 900 + Math.random() * 1400));
        const { roster, history, gameContext } = buildAiCtx(sp);
        const segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '斗地主', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
        );
        await sendAiSegments(sp, segs);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLast?.id]);

  // v4.9.64 机主令「AI 主动聊天：牌局中 AI 按局势插话」局势机：
  // 我方 AI 出炸弹/王炸 → 得意（0.85）；对手出炸弹 → 我的 AI 反应一句（0.55）；
  // 我方 AI 飞机/长顺 → 炫耀（0.45）；任何人只剩 2 张 → 放话/紧张（0.55）；
  // 对局结束 → 我的 AI 必说一句胜负感言（每局一次）。12 秒冷却防刷屏。
  const proChatRef = useRef<{ lastAt: number; lastKey: string }>({ lastAt: 0, lastKey: '' });
  useEffect(() => {
    if (!ddz) return;
    const myAiPool = myAi.filter((a) => a.localCharId || a.snapshot);
    if (myAiPool.length === 0) return;
    // —— 对局结束：胜负感言（每局只一次） ——
    if (phase === 'ended' && ddz.result) {
      const key = `end-${ddz.seed}-${ddz.histSeq}-${ddz.result.winner}`;
      if (proChatRef.current.lastKey === key) return;
      proChatRef.current.lastKey = key;
      if (Date.now() - proChatRef.current.lastAt < 6_000) return;
      const sp = myAiPool[Math.floor(Math.random() * myAiPool.length)];
      const spIdx = members.indexOf(sp);
      const won = (ddz.result.scores[spIdx] ?? 0) > 0;
      proChatRef.current.lastAt = Date.now();
      aiProSpeak(sp, won ? '本局刚结束，你赢了，嘚瑟一下' : '本局刚结束，你输了，不服气地总结一句', pickTableTalk(won ? 'win' : 'lose'));
      return;
    }
    if (phase !== 'playing') return;
    // —— 出牌推进：按最后一手判局势 ——
    const last = ddz.history[ddz.history.length - 1];
    if (!last) return;
    const key = `p-${ddz.histSeq}`;
    if (proChatRef.current.lastKey === key) return;
    proChatRef.current.lastKey = key;
    const actor = members.find((m) => m.id === last.memberRowId) ?? null;
    if (!actor) return;
    const actorIdx = members.indexOf(actor);
    const actorLeft = ddz.handLens[actorIdx] ?? 0;
    const cardsText = last.cards.map(cardName).join(' ');
    const type = last.type;
    const isBomb = type === 'bomb' || type === 'rocket';
    const actorIsMyAi = actor.kind === 'ai' && actor.mine && (!!actor.localCharId || !!actor.snapshot);
    let speaker: GameMemberView | null = null;
    let focus = '';
    let fallback = '';
    let p = 0;
    if (isBomb && actorIsMyAi) {
      speaker = actor;
      focus = `你刚打出${type === 'rocket' ? '王炸' : '炸弹'}「${cardsText}」，把牌桌都震了，得意地插一句话`;
      fallback = pickTableTalk(type === 'rocket' ? 'rocket' : 'bomb');
      p = 0.85;
    } else if (isBomb) {
      speaker = myAiPool[Math.floor(Math.random() * myAiPool.length)];
      focus = `${actor.name}刚打出${type === 'rocket' ? '王炸' : '炸弹'}「${cardsText}」，你被压了，反应一句（惊叹/心疼/不服都行）`;
      fallback = pickTableTalk('bomb');
      p = 0.55;
    } else if (actorIsMyAi && (type === 'plane' || type === 'plane1' || type === 'plane2' || (type === 'straight' && (last.len ?? 0) >= 7))) {
      speaker = actor;
      focus = `你刚甩出一手漂亮的${ZH_TYPE[type] ?? '大牌'}「${cardsText}」，忍不住炫耀一句`;
      fallback = pickTableTalk('plane');
      p = 0.45;
    } else if (actorIsMyAi && actorLeft > 0 && actorLeft <= 2) {
      speaker = actor;
      focus = `你手里只剩${actorLeft}张牌了，马上就要跑完，放话一句`;
      fallback = pickTableTalk('left2');
      p = 0.55;
    } else if ((actor.isMe || (actor.kind === 'ai' && !actor.mine)) && actorLeft > 0 && actorLeft <= 2) {
      speaker = myAiPool[Math.floor(Math.random() * myAiPool.length)];
      focus = `${actor.name}只剩${actorLeft}张牌了，眼看要被跑了，你赶紧说一句（紧张/干扰/给队友打气）`;
      fallback = pickTableTalk('left2');
      p = 0.55;
    }
    if (!speaker) return;
    if (Date.now() - proChatRef.current.lastAt < 12_000) return; // 冷却：别刷屏
    if (Math.random() > p) return;
    proChatRef.current.lastAt = Date.now();
    aiProSpeak(speaker, focus, fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.histSeq, phase]);

  // 出牌（返回是否被接受——TableView 点击即隐 + 失败回滚；机主令 v4.9.53）
  // v4.9.56 机主令「打不过的应该显示目前的牌打不过」：压不过上家 → 桌面正中大字「打不过」
  // （红色）+ 吐司带牌型（打不过上家的顺子…）；牌型不合法 → 大字「牌型不合法」。
  // v4.9.57 出牌乐观显示：本地校验通过 → 立即 setOptPlay 亮牌（手牌同步变短），
  // 不等网络；服务端拒绝/超时再回滚。
  const doPlay = async (): Promise<boolean> => {
    if (!turnMember || !isMyTurn || busy) return false;
    const cards = sel.map((i) => myHand[i]);
    const shape = classify(cards);
    if (!shape) { onToast('不是合法牌型，重新选一组'); fireFlash('牌型不合法'); return false; }
    if (lastPlay && !beats(shape, classify(lastPlay.cards))) {
      onToast(`打不过上家的${ZH_TYPE[lastPlay.type] ?? '牌'}，换一手或不出`);
      SND.pass();
      fireFlash('打不过');
      return false;
    }
    setSel([]);
    setOptPlay({ cards, seq: ddz?.histSeq ?? 0 }); // 乐观亮牌：桌面立即出现这手牌 + 手牌立即变短
    setBusy(true);
    try {
      await onlineApi.gameDdzPlay(room.id, turnMember.id, cards);
      return true;
    } catch (e) {
      setOptPlay(null);
      onToast((e as Error).message);
      void resyncRoom(); // 陈旧回合被拒 → 拉权威房态，按钮马上跟真相
      return false;
    } finally {
      setBusy(false);
    }
  };

  const doPass = async (): Promise<boolean> => {
    if (!turnMember || !isMyTurn || busy) return false;
    if (!lastPlay) { onToast('自由出牌，必须出'); fireFlash('必须出牌'); return false; }
    setSel([]);
    setBusy(true);
    try {
      await onlineApi.gameDdzPass(room.id, turnMember.id);
      return true;
    } catch (e) {
      onToast((e as Error).message);
      void resyncRoom(); // 陈旧回合被拒 → 拉权威房态，按钮马上跟真相
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** 叫/抢/加倍：返回是否被服务端接受（TableView 据此做「点击立即消失」的乐观隐藏与失败回滚） */
  const doBid = async (act: number): Promise<boolean> => {
    if (!turnMember || !isMyTurn || phase !== 'bidding') return false;
    setBusy(true);
    try {
      await onlineApi.gameDdzBid(room.id, turnMember.id, act);
      return true;
    } catch (e) {
      onToast((e as Error).message);
      void resyncRoom(); // 陈旧回合被拒 → 拉权威房态，按钮马上跟真相
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** 提示：循环给出所有能压过的牌组（每次点换一组）；无解时明说（机主令 v4.9.56） */
  const applyHint = (): void => {
    const shape = lastPlay && lastPlay.cards.length > 0 ? classify(lastPlay.cards) : null;
    const moves = genMoves(myHand, shape);
    if (moves.length === 0) {
      onToast(shape ? '没有大得过上家的牌，只能不出' : '先选一组牌再出');
      return;
    }
    const pick = moves[hintIdx.current % moves.length];
    hintIdx.current = (hintIdx.current + 1) % moves.length;
    setSel(pick.cards.map((c) => myHand.indexOf(c)).filter((i) => i >= 0));
  };

  const leave = async (): Promise<void> => {
    setHosting(false);
    // v4.9.57：先回调退出（打标记+切首页——服务端广播 ended 房的 SSE 回声不再闪现
    // 牌桌/结算面板一帧），再走网络离房
    onExit();
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
  };

  const restart = async (): Promise<void> => {
    try {
      const r = await onlineApi.gameRestart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      watchdogRef.current.clear();
      hintIdx.current = 0;
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  // 赛后记忆 + 事件插话
  const memDone = useRef(false);
  useEffect(() => {
    if (phase !== 'ended' || !ddz?.result || memDone.current) return;
    memDone.current = true;
    const myName = myMember?.name ?? '我';
    for (const m of members) {
      if (m.kind !== 'ai' || !m.mine || !m.localCharId) continue;
      const isWinner = m.id === members[ddz.result.winner]?.id;
      const summary = `和${members.filter((x) => x.id !== m.id).map((x) => x.name).join('、')}打了一局斗地主，${ddz.result.landlordWon ? '地主赢了' : '农民赢了'}，${isWinner ? '我是赢家' : '我输了'}，本局${ddz.multiplier}倍，${myName}是${members[ddz.result.winner]?.id === myMember?.id ? '赢家' : '输家'}。`;
      gameMemoryWrite({ id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot }, { gameName: '斗地主', summary, roomId: room.id });
      // v4.9.126：AI 说话开关关着时快语池为空 → 不往牌桌推空话
      const endTalk = pickTableTalk(isWinner ? 'win' : 'lose');
      if (endTalk) setTableTalk((t) => [...t.slice(-3), { id: `${m.id}-end`, memberRowId: m.id, text: endTalk, at: Date.now() }]);
    }
    // v4.9.76 战绩中心喂点：斗地主一局一档（我的身份/胜负/得分变化/同局玩家）
    if (myMember) {
      const myIdx = members.indexOf(myMember);
      const myDelta = myIdx >= 0 ? ddz.result.scores[myIdx] ?? 0 : 0;
      recordGameResult({
        kind: 'ddz',
        rank: myDelta > 0 ? 1 : 2,
        total: members.length,
        delta: myDelta,
        outcome: myDelta > 0 ? 'win' : 'loss',
        note: `我是${landlord?.id === myMember.id ? '地主' : '农民'}`,
        players: members.filter((x) => x.id !== myMember.id).map((x) => ({ name: resolveMember(x).name, avatar: resolveMember(x).avatar })),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, ddz?.result]);

  /** v4.9.61 机主令「ai发出的信息气泡显示7秒消失」+「我发出来的信息显示在我的头像上面，有气泡」：
   *  每条新消息（AI/真人/我）→ 对应座位头顶气泡，7 秒后自动消失（旧版 AI 气泡永久常驻） */
  const [chatBubbles, setChatBubbles] = useState<{ id: string; memberRowId: string; text: string; at: number }[]>([]);
  const chatSeenRef = useRef('');
  useEffect(() => {
    if (msgs.length === 0) return;
    const last = msgs[msgs.length - 1];
    if (chatSeenRef.current === last.id) return;
    chatSeenRef.current = last.id;
    if (last.kind === 'system') return;
    const p = last.payload as { transcript?: string };
    const text = last.kind === 'voice' && p?.transcript ? String(p.transcript) : last.content;
    if (!text) return;
    const memberRowId = last.senderKind === 'user'
      ? room.members.find((m) => m.kind === 'user' && m.userId === last.senderId)?.id ?? ''
      : last.senderId;
    if (!memberRowId) return;
    setChatBubbles((b) => [...b.slice(-3), { id: last.id, memberRowId, text, at: Date.now() }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs]);
  // 到期清除（1s 扫描；无到期项时返回原引用零重渲染）
  useEffect(() => {
    const iv = window.setInterval(() => {
      const now = Date.now();
      setChatBubbles((b) => (b.some((x) => now - x.at >= 7000) ? b.filter((x) => now - x.at < 7000) : b));
    }, 1000);
    return () => window.clearInterval(iv);
  }, []);
  const chatBubbleFor = (m: GameMemberView): string | null => {
    const list = chatBubbles.filter((x) => x.memberRowId === m.id);
    return list.length > 0 ? list[list.length - 1].text : null;
  };

  /** 最新表态（叫/抢/加倍 → 气泡文案） */
  const actPillFor = (m: GameMemberView): string | null => {
    if (phase !== 'bidding') return null;
    const last = [...bidLog].reverse().find((b) => b.memberRowId === m.id);
    if (!last) return null;
    if (last.act === 1) {
      if (last.stage === 'call') return '叫地主';
      if (last.stage === 'rob') return '抢地主';
      return '加倍';
    }
    if (last.stage === 'call') return '不叫';
    if (last.stage === 'rob') return '不抢';
    return '不加倍';
  };

  // 组装座位视图（[我, 上家(左), 下家(右)]）
  const others = members.filter((m) => !m.isMe);
  const seatList: TableSeat[] = [
    (() => {
      const r = resolveMember(myMember ?? members[0]);
      return {
        id: myMember?.id ?? 'me', name: r.name, avatar: r.avatar,
        isAi: false, isMe: true, isLandlord: landlord?.id === myMember?.id, isTurn: turnMember?.id === myMember?.id,
        handCount: shownHand.length,
        actPill: actPillFor(myMember ?? members[0]),
        // v4.9.57 乐观出牌：网络慢时我出的牌也秒现（服务端确认后无缝接管）
        lastCards: optPlay ? optPlay.cards : (lastPlay && lastPlay.memberRowId === myMember?.id ? lastPlay.cards : null),
        // v4.9.61 机主令「发出来的信息显示在我的头像上面，有气泡」：我发消息 → 我的头像上气泡
        bubble: myMember ? chatBubbleFor(myMember) : null,
        score: ended && ddz?.result ? (ddz.result.scores[members.indexOf(myMember ?? members[0])] ?? 0) : null,
        isHuman: true,
      };
    })(),
    ...others.map((m): TableSeat => {
      const idx = members.indexOf(m);
      const talk = tableTalk.filter((t) => t.memberRowId === m.id).slice(-1)[0];
      const r = resolveMember(m);
      return {
        id: m.id, name: r.name, avatar: r.avatar, noText: r.noText,
        isAi: m.kind === 'ai', isMe: false, isLandlord: landlord?.id === m.id, isTurn: turnMember?.id === m.id,
        handCount: ddz?.handLens[idx] ?? 17,
        actPill: actPillFor(m),
        lastCards: lastPlay && lastPlay.memberRowId === m.id ? lastPlay.cards : null,
        bubble: talk?.text ?? chatBubbleFor(m),
        score: ended && ddz?.result ? (ddz.result.scores[idx] ?? 0) : null,
        isHuman: m.kind === 'user',
      };
    }),
  ];

  const resultRows = ended && ddz?.result ? (
    <div className="space-y-1.5">
      {members.map((m, i) => {
        const sc = ddz?.result?.scores[i] ?? 0;
        const r = resolveMember(m);
        return (
          <div
            key={m.id}
            className={`flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium text-[#0e2a45] ${
              m.id === landlord?.id
                ? 'border-l-[3px] border-[#f0b429] bg-white/80'
                : m.isMe
                  ? 'bg-[#2f6bdf]/10 ring-1 ring-[#2f6bdf]/25'
                  : 'bg-white/75'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <AvatarImg src={r.avatar} name={r.name} size={22} shape="circle" noText={r.noText} />
              {r.name}
              {m.id === landlord?.id && <Crown className="h-3 w-3 text-[#f0b429]" />}
            </span>
            <span className={`rounded-full px-2 py-0.5 font-bold tabular-nums ${sc > 0 ? 'bg-[#e2f5e9] text-[#0f8a3d]' : sc < 0 ? 'bg-[#fdecec] text-[#d6362b]' : 'text-[#3d5a74]'}`}>
              {sc > 0 ? '+' : ''}{sc}
            </span>
          </div>
        );
      })}
    </div>
  ) : null;

  const myWin = ended && ddz?.result ? (ddz.result.scores[members.indexOf(myMember ?? members[0])] ?? 0) > 0 : false;

  // v4.9.61→v4.9.64 演进：旧版输入条挂在旋转舞台外（与设备竖屏键盘同向）→ 机主实测横持打牌时
  // （PhoneRotBox 机身旋转）输入条竖在屏幕右缘（截图实证）。根修：输入条移进旋转舞台底边，
  // 在牌桌坐标系内恒横向——横持打牌时输入条与键盘同向横排，天然一致。
  // v4.9.70 机主反馈「竖持打字键盘方向与屏幕不符」根修（对齐你画我猜口径）：键盘方向永远
  // 跟视口（系统 UI）方向而非输入框的 CSS transform 朝向。横持（视口横向）时舞台与
  // PhoneRotBox 的旋转相抵消，舞台内输入框与视口同向 → 面板留在舞台内（机主已认可）；
  // 竖持（视口竖向，含旋转锁定横躺玩）时舞台自身转了 90°，舞台内输入框与视口垂直，
  // 而键盘仍按视口竖向弹出 → 打字拧着脖子。此时聊天面板改挂到舞台外的机身坐标系
  // （与你画我猜的输入框同一坐标系），输入框与键盘同向竖排——两种握持下打字都与键盘对齐。
  const viewportLandscape = useViewportLandscape();

  /** v4.9.64 机主令「历史聊天记录放在右下角那片区域，不要任何气泡和边框」：
   *  v4.9.69 机主令再进化「输入框和历史记录那里变成信息按钮，点击出现一个面板，上面
   *  显示输入框和历史记录」：右下角纯文本历史 + 底边小输入条退役 → 底边「聊天」胶囊按钮
   *  （未读徽标）→ 点开面板 = 历史气泡流 + 输入条（文字/语音）；头顶 7s 气泡照旧。 */
  const [chatText, setChatText] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const lastReadRef = useRef(0);
  const histBoxRef = useRef<HTMLDivElement | null>(null);
  /** 别人/AI 发的非系统消息（我自己发的不算未读——聊天软件同款口径） */
  const incomingMsgs = msgs.filter((m) => m.kind !== 'system' && !(m.senderKind === 'user' && m.senderId === myUserId));
  const incomingCount = incomingMsgs.length;
  // 进房时的存量消息不算未读
  useEffect(() => {
    if (lastReadRef.current === 0 && incomingCount > 0) lastReadRef.current = incomingCount;
  }, [incomingCount]);
  const unread = chatOpen ? 0 : Math.max(0, incomingCount - lastReadRef.current);
  const openChatPanel = useCallback((): void => {
    const fresh = (useOnline.getState().msgs[convKey] ?? []).filter((m) => m.kind !== 'system' && !(m.senderKind === 'user' && m.senderId === myUserId)).length;
    lastReadRef.current = Math.max(lastReadRef.current, fresh);
    setChatOpen(true);
  }, [convKey, myUserId]);
  const closeChatPanel = useCallback((): void => setChatOpen(false), []);
  // 面板开着来新消息 → 滚到底（聊天软件同款手感）
  useEffect(() => {
    if (chatOpen && histBoxRef.current) histBoxRef.current.scrollTop = histBoxRef.current.scrollHeight;
  }, [chatOpen, incomingCount]);
  const sendChat = useCallback(async (): Promise<void> => {
    const t = chatText.trim();
    if (!t) return;
    setChatText('');
    try {
      const r = await onlineApi.gameChatSend(room.id, 'text', t);
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ }
  }, [chatText, room.id]);
  const onVoiceChat = useCallback(async (voiceDataUrl: string, dur: number, wave: number[], transcript: string): Promise<void> => {
    try {
      const r = await onlineApi.gameChatSend(room.id, 'voice', '', { voice: voiceDataUrl, dur, wave, transcript });
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ }
  }, [room.id]);

  /** 聊天面板本体（v4.9.70 抽成变量：横持挂在旋转舞台内、竖持挂到舞台外机身坐标系——
   *  两处挂点复用同一份 JSX，历史气泡流 + 文字/语音输入条不变）。点背景或 × 关闭。 */
  const chatPanelNode = chatOpen ? (
    <div className="absolute inset-0 z-[62] flex items-end justify-center bg-[#04182e]/45 backdrop-blur-[2px]" onClick={closeChatPanel}>
      <div
        className="flex max-h-[76%] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl bg-[#f4f9ff]/96 shadow-[0_-8px_36px_rgba(9,42,74,0.35)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
        style={{ animation: 'ddzPopIn .22s cubic-bezier(.2,.9,.3,1.2) both' }}
        role="dialog"
        aria-label="牌桌聊天"
      >
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <span className="flex items-center gap-1.5 text-[14px] font-bold text-[#0e2a45]">
            <MessageCircle className="h-4 w-4 text-[#2f6bdf]" />牌桌聊天
          </span>
          <button type="button" aria-label="关闭聊天" onClick={closeChatPanel} className="rounded-full bg-[#12314e]/8 p-1.5 text-[#3d5a74] active:scale-95">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div ref={histBoxRef} className="thin-scrollbar min-h-[130px] flex-1 overflow-y-auto px-4 pb-2">
          {msgs.filter((m) => m.kind !== 'system').length === 0 && (
            <p className="py-6 text-center text-[12px] text-[#7a8496]">还没有人说话——来聊两句？</p>
          )}
          {msgs.filter((m) => m.kind !== 'system').slice(-40).map((m) => {
            const isMine = m.senderKind === 'user' && m.senderId === myUserId;
            const member = m.senderKind === 'user'
              ? room.members.find((x) => x.kind === 'user' && x.userId === m.senderId)
              : room.members.find((x) => x.id === m.senderId);
            const name = member ? resolveMember(member).name : m.senderName;
            const p = m.payload as { voice?: string; transcript?: string };
            const text = m.kind === 'voice'
              ? (p?.voice ? `[语音]${p?.transcript ? ' ' + String(p.transcript) : ''}` : m.content || '[语音消息]')
              : m.content;
            return (
              // v4.9.126 机主令「全部游戏信息历史记录我的信息在左面，别人的在右面」：我的靠左（带头像）、对手靠右
              <div key={m.id} className={`mb-2 flex w-full items-end gap-1.5 ${isMine ? 'justify-start' : 'justify-end'}`} data-testid={isMine ? 'ddz-chat-mine-row' : 'ddz-chat-other-row'}>
                {isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={26} shape="circle" />}
                <span className={`max-w-[76%] whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5 text-[12.5px] leading-snug ${isMine ? 'rounded-bl-[5px] bg-[#2f6bdf] text-white' : 'rounded-br-[5px] bg-white text-[#173a5e] shadow-sm'}`}>
                  {!isMine && <b className="mr-1 text-[10.5px] font-bold text-[#5b7fa6]">{name}</b>}
                  {text || '[语音消息]'}
                </span>
                {!isMine && <AvatarImg src={member ? resolveMember(member).avatar : undefined} name={name} size={26} shape="circle" />}
              </div>
            );
          })}
        </div>
        <div className="border-t border-[#12314e]/8 px-3 py-2.5">
          <ChatInputRow text={chatText} setText={setChatText} onSend={() => void sendChat()} onVoice={onVoiceChat} />
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="relative h-full w-full">
      <LandscapeStage hint="已切换横屏牌桌">
        <div className="relative h-full w-full">
          <TableView
            seats={seatList}
            phase={phase}
            bidStage={bidStage}
            bottom={{ cards: ddz?.bottom ?? [], revealed: true }}
            multiplier={ddz?.multiplier ?? 1}
            baseUnit={ddz?.baseUnit ?? 10}
            myHand={shownHand}
            selected={sel}
            onSelect={(i, mode) => setSel((s) => {
              if (mode === 'toggle') return s.includes(i) ? s.filter((x) => x !== i) : [...s, i];
              if (mode === 'add') return s.includes(i) ? s : [...s, i].sort((a, b) => a - b);
              return s.filter((x) => x !== i);
            })}
            myTurn={isMyTurn && !!turnMember?.isMe}
            busy={busy}
            canPass={!!lastPlay && lastPlay.cards.length > 0}
            onBid={(a) => doBid(a)}
            onPlay={() => doPlay()}
            onPass={() => doPass()}
            onHint={applyHint}
            chatBar={
              <button
                type="button"
                aria-label="牌桌聊天面板"
                onClick={openChatPanel}
                className={`relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold text-[#0e2a45] active:scale-95 ${GLASS} ${GLASS_SHADOW}`}
              >
                <MessageCircle className="h-4 w-4" />聊天
                {unread > 0 && (
                  <span className="absolute -right-1 -top-1 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#e5484d] px-[4px] text-[9.5px] font-black leading-none text-white ring-2 ring-white/85">
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
              </button>
            }
            resultPanel={ended && ddz?.result ? (
              <ResultPanel
                title={myWin ? '胜利！' : '惜败'}
                sub={`${ddz.result.landlordWon ? '地主赢了' : '农民赢了'} · 本局 ${ddz.multiplier || 1} 倍${ddz.bombCount ? ` · 炸弹 ×${ddz.bombCount}` : ''}`}
                myWin={myWin}
                rows={resultRows}
                onRestart={() => void restart()}
                onExit={() => void leave()}
              />
            ) : undefined}
            onExit={() => void leave()}
            roomNo={room.id.slice(-6).toUpperCase()}
            dealKey={`online-${room.id}-${room.seed ?? ''}-${ddz?.redeal ?? 0}`}
            endSound={myWin ? 'win' : 'lose'}
            hosting={hosting}
            onHostToggle={() => setHosting((v) => !v)}
            myClockLeft={turnLeft}
            seatHint={seatHint}
          />
          {/* 「打不过」桌面正中大字（机主令 v4.9.56：现在的牌打不过 → 大红字明示，1.5s 自隐） */}
          {beatFlash && (
            <div className="pointer-events-none absolute inset-0 z-[70] flex items-center justify-center" role="status" aria-live="assertive">
              <span
                className="rounded-2xl bg-[#c8211f]/92 px-9 py-3 text-[30px] font-black tracking-[0.22em] text-white shadow-[0_12px_40px_rgba(120,10,8,0.5)]"
                style={{ animation: 'ddzPopIn .16s cubic-bezier(.2,.9,.3,1.3) both', textShadow: '0 2px 0 #6d0b08' }}
              >
                {beatFlash}
              </span>
            </div>
          )}
          {/* v4.9.69 机主令「点击信息按钮出现一个面板，上面显示输入框和历史记录」→
              v4.9.70 面板挂点按视口方向二选一（见 useViewportLandscape 注释）：
              横持=留在旋转舞台内（与键盘同向，机主已认可的口径）；
              竖持=渲染到舞台外机身坐标系（与 draw-guess 输入框同系，键盘竖向对齐）。 */}
          {viewportLandscape && chatPanelNode}
        </div>
      </LandscapeStage>
      {/* v4.9.70 竖持（视口竖向）时的面板挂点：舞台外、机身坐标系内——绝对定位铺满
          App 区域盖在旋转牌桌之上（舞台 transform 建立独立层叠上下文，内层 z 再高也压不过
          本层），输入框与系统键盘同向（draw-guess 同款体验） */}
      {!viewportLandscape && chatPanelNode}
    </div>
  );
}
