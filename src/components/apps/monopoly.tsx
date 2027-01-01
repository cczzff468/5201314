'use client';

/**
 * 大富翁 App（v4.9.117 机主令「再添加一个大富翁游戏，风格跟骗子酒馆风格一样」）。
 *
 * 机主令布局（手绘稿口径）→ v4.9.118 机主令「地图再大一点，头像和其他的位置都调整一下」改版：
 * - 对手不再分列棋盘两侧四角（挤得棋盘只有 290px），改在棋盘上方横排（头像/名字/钱/地；
 *   人数不限，≤5 位对手一排放得下，更多卡片缩小横向滑动）；
 * - 棋盘占满整行（手机上 390px 见方，比原来大 1/3），我固定在棋盘下方（头像/名字/钱/我的地），
 *   其下是牌局日志条 + 可折叠聊天抽屉（我的消息靠右、其他人靠左，带头像和名字——微信式）；
 * - 匹配陌生人可选人数（2/3/4/5/6 或自定义 2~12，match-size-picker 共用组件），单机补陌生人 AI
 *   与联机匹配都按所选人数成桌；
 * - 中央棋盘 48 格（v4.9.126 机主令「加格子的大地图」：13×13 外环，新增西北组 / 电信局 / 机场 / 公园…）；
 * - AI 按人设记忆上下文说话：头像上方气泡 + 聊天抽屉双呈现（同骗子酒馆）。
 *
 * v4.9.120 机主令「大富翁界面再美化一下」（纯视图层，core 不动）：
 * - 有主的地整格淡染成主人座位色 + 外侧 3px 地契主色条；色组条贴棋盘内侧（真棋盘口径）；
 * - 车站/公用/机会/命运/税/四角各有淡底色；四角短名；起点标「领 200」；
 * - 棋子 7px 白边、到达落子弹跳、行动者金圈脉冲；同格人多自动缩小；站人格子预留棋子区不压字；
 * - 房子/旅馆手绘 SVG；中央木牌标题、骰子 30px 翻滚落桌、双骰提示、地契小卡；
 * - 资产排行金银铜奖牌 + 占比条；钱数变化红闪/绿闪（useCashFlash）；我集齐全套的地标 ★。
 *
 * v4.9.121 机主令「走子逐格移动 + 棋盘冒钱数 + 抵押斜纹减淡 + 顶栏对手数扣破产 + 破产出狱卡 + 手动抵押赎回 + 玩家间交易」：
 * - useMonoWalk：按 core 的 lastMove 记录让棋子一格一格走（直达/坐牢停一下瞬移；快进更快；单次最多 ~1.5s）；
 * - useMonoFlows：core 的 flows 流水 → 棋盘上冒「+200 起点工资」「-14 租金」（相关格 / 棋子处，向上飘散）；
 * - 手动抵押 / 赎回：格子详情卡里（轮到才能操作，服务端 core 权威校验）；同组有抵押地不能建房；
 * - 玩家间交易：自己回合掷骰前发起（TradeSheet 选对手 + 勾地 + 现金步进）→ 对方 TradeOfferCard 接受/拒绝；
 *   AI 收到提议按人设算账答复（aiTradeAccept）；掷骰/回合结束/破产/离场都会让挂着的提议作废。
 *
 * v4.9.122 机主令「可爱风改版」：棋子换头像（TileCell .mono-token，按同格人数缩放叠放）；中央删黑金标题 / 资产排行 /
 *   事件日志，换 TownScene 小城插画；对手栏与我的面板去边框、头像不描边、轮到谁头像后柔光；地名改城市（core MONO_TILES）；
 *   棋盘奶油底 + 圆角胶囊色条 + 地契主圆角色条；.mono-root 作用域把粗黑描边按钮改成软阴影糖果风。
 *
 * 规则（机主 24 篇笔记口径）：掷两骰顺时针走，双骰再掷、三连双骰坐牢；无主地可买（本桌不
 * 拍卖）；踩别人地付租（房/旅馆大涨）；机会/命运卡；经过起点领 200；付不起自动卖房→抵押→
 * 破产出局（资产给债主/银行）；集齐全套同色地才能均匀建房、4 房换旅馆；监狱期间不收租；
 * 最后没破产的赢。
 *
 * 单机与联机共用同一棋盘视图（MonoBoard）：联机服务端权威状态机（monopoly-core.ts，
 * 全信息公开整包下发）；单机本地跑同一套 core 函数。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronLeft, CircleHelp, Coffee, Coins, Dices, FastForward, Flag, Home, Landmark, Lock, RotateCcw, Send, Siren, Skull, Sparkles, Swords, Timer, TrainFront, Trophy, Users, Volume2, VolumeX, X, Zap, type LucideIcon,
} from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { gameSoundAllOn } from '@/lib/games/records';
import { sndConfetti, sndThud, sndWcFlip, sndWcScore, hapticCard, hapticWin } from '@/lib/games/game-audio';
import { soupAiReady } from '@/lib/games/turtlesoup';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { matchSizeMax } from '@/lib/games/game-kinds';
import { pickStrangersFor, THEMED_STRANGER_POOLS, type StrangerProfile } from '@/lib/games/stranger-pool';
import { ConfettiBurst } from './confetti-burst';
import { GameSideChat, SIDE_CHAT_CSS, type SideChatLine } from './game-side-chat';
import { GameMatchOverlay } from './game-match-overlay';
import { MatchSizePicker, useMatchSize } from './match-size-picker';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { GameRoomView } from '@/lib/online/types';
import {
  gameAiChatReply, gameMemoryWrite, gameMonoBuyDecision, gameMonoJailPlan, gameMonoProfile, gameMonoTradeDecision, gameMonoWantsBuild, readGameAiFast, writeGameAiFast,
  type GameAiMemberLite, type MonoProfile,
} from '@/lib/games/game-ai';
import {
  MONO_BOARD_SIZE, MONO_GROUP_TILES, MONO_JAIL_POS, MONO_PHASE_SECONDS, MONO_TILES, monoAutoAdvance, monoAutoMove, monoBuild,
  monoCanBuild, monoCanMortgage, monoCanUnmortgage, monoBuy, monoEndTurn, monoInit, monoLeave, monoLeaveJail, monoMortgage, monoMortgageValue,
  monoNameResolver, monoRanking, monoRentOf, monoRoll, monoTile, monoTileIdx, monoTileValue, monoTradeAnswer, monoTradeCancel, monoTradePropose, monoTradeSideValue,
  monoUnmortgage, monoUnmortgageCost, monoWinner, type MonoCard, type MonoFlow, type MonoState, type MonoTradeOffer,
} from '@/lib/games/monopoly-core';

const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

/** 座位配色（棋子/地契描边/头像描边）：按座位序固定；v4.9.118 匹配人数放开到 12 位 → 补足 12 色 */
const SEAT_COLORS = ['#e74c3c', '#2980b9', '#27ae60', '#f39c12', '#8e44ad', '#16a085', '#e84393', '#2c3e50', '#d35400', '#00a8ff', '#9b59b6', '#7f8c8d'];
const GROUP_COLORS: Record<string, string> = {
  brown: '#8B5E3C', lightblue: '#7FD4F0', pink: '#E86FB1', orange: '#F39C3D',
  red: '#E74C3C', yellow: '#F1C40F', green: '#27AE60', darkblue: '#1F3A93',
  teal: '#1ABC9C', // v4.9.126 新增西北组（西安 / 兰州）
};
/** v4.9.126 大地图：外环格数 = core 的 MONO_BOARD_SIZE；网格边长 = 四角间距 + 1（48 格 → 13×13） */
const GRID = MONO_JAIL_POS + 1;

/** v4.9.126 大地图：48 格 → 13×13 网格坐标（起点在右下角，顺时针：下排向左 → 左列向上 → 上排向右 → 右列向下）；
 *  四角 = 0 起点(右下) / 12 监狱(左下) / 24 免费停车(左上) / 36 进监狱(右上)，按 core 常量算，格子数变了自动跟随 */
const TILE_POS: Array<{ r: number; c: number }> = (() => {
  const pos: Array<{ r: number; c: number }> = [];
  const G = GRID;
  for (let i = 0; i < MONO_BOARD_SIZE; i++) {
    const k = Math.floor(i / MONO_JAIL_POS); // 0~3：第几条边
    const d = i - k * MONO_JAIL_POS;
    if (k === 0) pos.push(d === 0 ? { r: G, c: G } : { r: G, c: G - d });           // 下排：右 → 左
    else if (k === 1) pos.push(d === 0 ? { r: G, c: 1 } : { r: G - d, c: 1 });      // 左列：下 → 上
    else if (k === 2) pos.push(d === 0 ? { r: 1, c: 1 } : { r: 1, c: 1 + d });      // 上排：左 → 右
    else pos.push(d === 0 ? { r: 1, c: G } : { r: 1 + d, c: G });                    // 右列：上 → 下
  }
  return pos;
})();

interface MonoSeatInfo {
  key: string;
  name: string;
  avatar: string | null;
  color: string;
  cash: number;
  pos: number;
  out: boolean;
  jailTurns: number;
  jailCards: number;
  propCount: number;
  netWorth: number;
  isTurn: boolean;
  isMe: boolean;
  isAi: boolean;
}

interface MonoTalk { name: string; text: string; at: number }
interface MonoChatLine { id: string; name: string; text: string; system?: boolean; me?: boolean; avatar?: string | null }

// ===================== 骰子点面（v4.9.118 美化：数字 → 真骰子点面） =====================

const PIP_CELLS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function DieFace({ n, size = 26 }: { n: number; size?: number }) {
  const on = new Set(PIP_CELLS[n] ?? []);
  return (
    <span className="mono-die grid shrink-0 grid-cols-3 grid-rows-3 gap-[1px] rounded-[6px] border-2 border-[#2b2620] bg-white p-[3px] shadow-[1.5px_1.5px_0_rgba(43,38,32,0.55)]" style={{ width: size, height: size }}>
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`rounded-full ${on.has(i) ? 'bg-[#2b2620]' : 'bg-transparent'}`} />
      ))}
    </span>
  );
}

/** 非地皮格的小图标（车站/公用/机会/命运/税/四角）——线稿图标比 5px 文字好认 */
const TILE_ICON: Record<string, { Icon: LucideIcon; color: string }> = {
  station: { Icon: TrainFront, color: '#2c3e50' },
  utility: { Icon: Zap, color: '#16a085' },
  chance: { Icon: CircleHelp, color: '#e67e22' },
  fortune: { Icon: Sparkles, color: '#8e44ad' },
  tax: { Icon: Landmark, color: '#c0392b' },
  go: { Icon: Flag, color: '#27ae60' },
  jail: { Icon: Lock, color: '#5b6b78' },
  gojail: { Icon: Siren, color: '#c0392b' },
  park: { Icon: Coffee, color: '#b45309' },
};

// ===================== 棋盘格（v4.9.120 美化：色组条贴内侧/地契主色条贴外侧 + 整格淡染 + 手绘房子 + 大棋子） =====================

type Edge = 'top' | 'right' | 'bottom' | 'left';
/** 格子所在边（v4.9.126 按四角间距算：下排(0~12) → 左列(12~24) → 上排(24~36) → 右列(36~47)）。
 *  inner=朝棋盘中心的一边（放色组条），outer=朝棋盘外框的一边（放地契主色条）。
 *  四角没有色条，按横向留白少的上下排算（左右只留 1px，放得下「免费停车」） */
function tileEdges(idx: number): { inner: Edge; outer: Edge } {
  const S = MONO_JAIL_POS;
  if (idx <= S) return { inner: 'top', outer: 'bottom' };    // 下排（含起点、监狱两角）
  if (idx <= 2 * S) return { inner: 'right', outer: 'left' }; // 左列
  if (idx <= 3 * S) return { inner: 'bottom', outer: 'top' }; // 上排（含免费停车、入狱两角）
  return { inner: 'left', outer: 'right' };                   // 右列
}
/** 贴某一边的色条定位 */
function edgeBox(edge: Edge, thick: number, inset = 0): React.CSSProperties {
  switch (edge) {
    case 'top': return { top: 0, left: inset, right: inset, height: thick };
    case 'bottom': return { bottom: 0, left: inset, right: inset, height: thick };
    case 'left': return { left: 0, top: inset, bottom: inset, width: thick };
    default: return { right: 0, top: inset, bottom: inset, width: thick };
  }
}
/** 各类格子的淡底色：一眼区分地皮（白）/车站/公用/机会/命运/税/四角 */
/** v4.9.126 毛玻璃风：淡底色带一点透明度，底下棋盘玻璃透出来 */
const TILE_TINT: Record<string, string> = {
  go: 'rgba(212,243,224,0.86)', jail: 'rgba(226,233,243,0.86)', park: 'rgba(250,236,212,0.86)', gojail: 'rgba(250,219,214,0.86)',
  station: 'rgba(222,238,250,0.86)', utility: 'rgba(214,243,236,0.86)', chance: 'rgba(253,232,208,0.86)', fortune: 'rgba(238,226,248,0.86)', tax: 'rgba(250,219,214,0.86)',
};
const TILE_TINT_PROP = 'rgba(255,255,255,0.88)';
/** 窄格里放不下的全名 → 短名（按名字查，挪位不漂移；全名见格子详情卡） */
const TILE_SHORT: Record<string, string> = { '监狱 / 探访': '监狱', '发电厂': '电厂', '自来水厂': '水厂', '进监狱': '入狱', '免费停车': '停车' };

/** 房子/旅馆（手绘线稿小房子，绿色房、红色旅馆——不用 emoji，各平台渲染一致） */
function Houses({ n }: { n: number }) {
  if (n >= 5) {
    return (
      <svg viewBox="0 0 14 10" width="13" height="9" className="shrink-0" aria-label="旅馆">
        <path d="M7 .8 13.4 4.6v4.8H.6V4.6Z" fill="#D64541" stroke="#2b2620" strokeWidth="1" strokeLinejoin="round" />
        <rect x="6" y="6.2" width="2" height="3.2" fill="#fff" />
      </svg>
    );
  }
  return (
    <span className="flex gap-[1px]">
      {Array.from({ length: n }, (_, i) => (
        <svg key={i} viewBox="0 0 10 10" width="6.5" height="6.5" className="shrink-0">
          <path d="M5 .8 9.4 4.6v4.8H.6V4.6Z" fill="#2E9E5B" stroke="#2b2620" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      ))}
    </span>
  );
}


/** v4.9.122 中央装饰：可爱小城（纯 SVG——太阳、云、几栋马卡龙色的小楼、树） */
function useCashFlash(n: number): string {
  const [cls, setCls] = useState('');
  const prev = useRef(n);
  useEffect(() => {
    if (n === prev.current) return;
    const dir = n > prev.current ? 'mono-cash-up' : 'mono-cash-down';
    prev.current = n;
    setCls(dir);
    const t = window.setTimeout(() => setCls(''), 900);
    return () => window.clearTimeout(t);
  }, [n]);
  return cls;
}

function TileCell({
  idx, props, players, onTap, seatColorOf, avatarOf, nameOf, hot, buildable,
}: {
  idx: number;
  props: Record<string, { owner: string; houses: number; mortgaged: boolean }>;
  players: Array<{ key: string; pos: number; turn?: boolean }>;
  onTap: (idx: number) => void;
  seatColorOf: (key: string) => string;
  /** v4.9.122 棋子 / 地契主徽标用头像（没有头像 → 座位色圆 + 名字首字） */
  avatarOf: (key: string) => string | null;
  nameOf: (key: string) => string;
  /** 正在决定买不买的地（脉冲高亮） */
  hot?: boolean;
  /** v4.9.125 现在可以建房的地（金色闪烁，配合「可以建房」按钮） */
  buildable?: boolean;
}) {
  const def = monoTile(idx);
  const p = props[String(idx)];
  const here = players.filter((x) => x.pos === idx);
  const pos = TILE_POS[idx];
  const groupColor = def.group ? GROUP_COLORS[def.group] : null;
  const ownerColor = p?.owner ? seatColorOf(p.owner) : null;
  const icon = TILE_ICON[def.kind];
  const Icon = icon?.Icon;
  const { inner, outer } = tileEdges(idx);
  const corner = idx % MONO_JAIL_POS === 0;
  const houses = p?.houses ?? 0;
  const label = TILE_SHORT[def.name] ?? def.name;
  const side = inner === 'left' || inner === 'right';
  // 内容区让开内侧的色组胶囊（5px）和外侧的地契主徽标（3px，没主时也预留，买入时内容不跳）
  const pad: Record<Edge, number> = { top: 1.5, right: 1.5, bottom: 1.5, left: 1.5 };
  pad[inner] = corner ? 3 : side ? 7 : 6;
  pad[outer] = 3;
  const occupied = here.length > 0;
  const showIcon = !!icon && !occupied;
  // 头像棋子（v4.9.125 机主令「棋子头像变成圆形」）：同格不再叠放，每颗都是完整的圆；1-2 人排一行，≥3 人排两行
  const rows = here.length >= 3 ? 2 : 1;
  const perRow = Math.ceil(here.length / rows);
  const tok = here.length === 0 ? 16 : perRow >= 4 ? 7 : perRow === 3 ? 9 : perRow === 2 ? 12 : 15;
  if (occupied) pad.bottom = rows * tok + (rows - 1) + 3;
  const redText = def.kind === 'chance' || def.kind === 'fortune' || def.kind === 'tax';
  return (
    <button
      type="button"
      onClick={() => onTap(idx)}
      data-testid={`mono-tile-${idx}`}
      aria-label={def.name}
      className={`relative flex flex-col items-center justify-center overflow-hidden rounded-[5px] border border-white/90 text-center shadow-[0_1px_2px_rgba(43,38,32,0.14)] transition active:scale-95 ${hot ? 'mono-hot' : ''} ${buildable ? 'mono-buildable' : ''}`}
      style={{
        gridRow: pos.r, gridColumn: pos.c,
        padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px`,
        background: TILE_TINT[def.kind] ?? TILE_TINT_PROP,
      }}
    >
      {/* 有主的地：整格淡染成主人的座位色 */}
      {ownerColor && <span className="absolute inset-0" style={{ background: ownerColor, opacity: 0.2 }} />}
      {/* 色组胶囊：贴棋盘内侧，圆角 */}
      {groupColor && <span className="absolute rounded-full" style={{ ...edgeBox(inner, 5, 2), ...(inner === 'top' ? { top: 1.5 } : inner === 'bottom' ? { bottom: 1.5 } : inner === 'left' ? { left: 1.5 } : { right: 1.5 }), background: groupColor }} />}
      {/* 地契主：外侧一条圆角色条（座位色）；格子太小放头像徽标会压字，头像只用在棋子上 */}
      {ownerColor && <span className="absolute rounded-full" style={{ ...edgeBox(outer, 3.5, 2), ...(outer === 'top' ? { top: 1.5 } : outer === 'bottom' ? { bottom: 1.5 } : outer === 'left' ? { left: 1.5 } : { right: 1.5 }), background: ownerColor }} />}
      {p?.mortgaged && <span className="mono-mortgaged absolute inset-0" />}
      <span className="relative z-[1] flex w-full flex-col items-center">
        {showIcon && <Icon className={`${corner ? 'h-[11px] w-[11px]' : 'h-[9px] w-[9px]'} shrink-0`} style={{ color: icon.color }} strokeWidth={2.6} />}
        <span className={`${showIcon ? 'mt-[1px]' : ''} w-full truncate font-black leading-[1.05] ${corner ? 'text-[6.5px] text-[#2b2620]' : side ? 'text-[6px]' : 'text-[7px]'} ${redText ? 'text-[#A0522D]' : 'text-[#2b2620]'}`}>
          {label}
        </span>
        {houses > 0 ? (
          <Houses n={houses} />
        ) : !occupied && def.kind === 'go' ? (
          <span className="text-[5.5px] font-black leading-[1.1] text-[#1e8e4a]">领 200</span>
        ) : !occupied && def.price != null ? (
          <span className="text-[5.5px] font-bold leading-[1.1] text-[#2b2620]/55">¥{def.price}</span>
        ) : null}
      </span>
      {/* 头像棋子：整颗圆形、互不遮挡；正在行动的人外圈金色脉冲 */}
      {here.length > 0 && (
        <span className={`absolute inset-x-0 z-[2] flex flex-col items-center justify-end gap-[1px] px-[1px] ${outer === 'bottom' ? 'bottom-[3px]' : 'bottom-[1.5px]'}`}>
          {Array.from({ length: rows }, (_, r) => (
            <span key={r} className="flex items-center gap-[1px]">
              {here.slice(r * perRow, (r + 1) * perRow).map((h) => {
                const av = avatarOf(h.key);
                return (
                  <span
                    key={h.key}
                    className={`mono-token ${h.turn ? 'mono-token-live' : ''}`}
                    data-seat={h.key}
                    data-testid="mono-token"
                    style={{ width: tok, height: tok, background: av ? '#fff' : seatColorOf(h.key) }}
                  >
                    {av ? <img src={av} alt="" className="h-full w-full rounded-full object-cover" /> : <span className="font-black leading-none text-white" style={{ fontSize: Math.max(5, Math.round(tok * 0.55)) }}>{(nameOf(h.key) || '友').slice(0, 1)}</span>}
                  </span>
                );
              })}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

// ===================== 对手栏（v4.9.118 横排；v4.9.122 机主令「头像名字不要边框」：去掉卡片盒子，头像不描边，轮到谁头像后面一团柔光） =====================

function RailSeat({ seat, talk, now, compact, layout = 'col' }: { seat: MonoSeatInfo; talk?: MonoTalk; now: number; compact: boolean; layout?: 'col' | 'row' }) {
  const showTalk = !!talk && now - talk.at < 6500;
  const av = compact ? 'h-7 w-7' : 'h-9 w-9';
  const cashCls = useCashFlash(seat.cash);
  // v4.9.124 机主令「头像名字放在四个角的角落」：四角用横排小卡（头像 + 名字 / 钱）
  if (layout === 'row') {
    return (
      <div className={`mono-glass relative flex shrink-0 items-center gap-1 rounded-full py-[2px] pl-[2px] pr-1.5 ${seat.isTurn && !seat.out ? 'mono-glass-gold' : ''} ${seat.out ? 'opacity-45' : ''}`} style={{ paddingTop: showTalk ? 20 : 2 }} data-seat-key={seat.key} data-testid="mono-seat">
        {showTalk && (
          <div className="mono-bubble absolute left-1 top-0 z-30 max-w-[120px] truncate whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#F0DDB0] bg-white px-2 py-[3px] text-[9px] font-black text-[#2b2620] shadow-[0_2px_6px_rgba(43,38,32,0.15)]">{talk!.text.slice(0, 14)}</div>
        )}
        <span className="relative shrink-0">
          {seat.isTurn && !seat.out && <span className="mono-halo absolute inset-[-4px] rounded-full bg-[#F5C86E]" />}
          {seat.avatar ? <img src={seat.avatar} alt="" className="h-6 w-6 relative rounded-full object-cover" /> : <span className="relative grid h-6 w-6 place-items-center rounded-full text-[10px] font-black text-white" style={{ background: seat.color }}>{(seat.name || '友').slice(0, 1)}</span>}
          {seat.out && <span className="absolute -bottom-1 -right-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-[#c0392b] text-white ring-1 ring-white"><Skull className="h-2 w-2" strokeWidth={2.4} /></span>}
        </span>
        <span className="min-w-0">
          <span className="flex max-w-[76px] items-center gap-[3px]">
            <span className="h-[5px] w-[5px] shrink-0 rounded-full" style={{ background: seat.color }} />
            <span className="truncate text-[9.5px] font-black leading-[1.15]">{seat.name}</span>
          </span>
          <span className="flex items-center gap-[2px] text-[8.5px] font-black leading-[1.2] text-[#A0522D]"><Coins className="h-2.5 w-2.5" strokeWidth={2.6} /><span className={`inline-block tabular-nums ${cashCls}`}>{seat.cash}</span><span className="text-[#2b2620]/55">地×{seat.propCount}</span></span>
        </span>
      </div>
    );
  }
  return (
    <div className={`relative flex shrink-0 flex-col items-center ${seat.out ? 'opacity-45' : ''}`} style={{ width: compact ? 50 : 66, paddingTop: 22 }} data-seat-key={seat.key} data-testid="mono-seat">
      {showTalk && (
        <div className="mono-bubble absolute left-1/2 top-0 z-30 -translate-x-1/2 whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#F0DDB0] bg-white px-2 py-[3px] text-[9.5px] font-black text-[#2b2620] shadow-[0_2px_6px_rgba(43,38,32,0.15)]">
          {talk!.text.slice(0, 14)}
        </div>
      )}
      <span className="relative">
        {seat.isTurn && !seat.out && <span className="mono-halo absolute inset-[-5px] rounded-full bg-[#F5C86E]" />}
        {seat.avatar ? (
          <img src={seat.avatar} alt="" className={`${av} relative rounded-full object-cover`} />
        ) : (
          <span className={`relative grid ${av} place-items-center rounded-full text-[12px] font-black text-white`} style={{ background: seat.color }}>{(seat.name || '友').slice(0, 1)}</span>
        )}
        {seat.out && <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-[#c0392b] text-white ring-1 ring-white"><Skull className="h-2.5 w-2.5" strokeWidth={2.4} /></span>}
      </span>
      <span className="mt-[4px] flex w-full items-center justify-center gap-[3px]">
        <span className="h-[5px] w-[5px] shrink-0 rounded-full" style={{ background: seat.color }} />
        <span className="min-w-0 truncate text-[9px] font-black leading-[1.15]">{seat.name}</span>
      </span>
      <span className="flex items-center gap-[1px] text-[8.5px] font-black leading-[1.2] text-[#A0522D]"><Coins className="h-2.5 w-2.5" strokeWidth={2.6} /><span className={`inline-block tabular-nums ${cashCls}`}>{seat.cash}</span></span>
      <span className="flex items-center gap-[2px] text-[7.5px] font-black leading-[1.2] text-[#2b2620]/60">
        <Landmark className="h-2.5 w-2.5" strokeWidth={2.6} />地×{seat.propCount}{seat.jailTurns > 0 ? ' · 蹲牢' : ''}
      </span>
    </div>
  );
}

// ===================== 聊天：v4.9.124 改为右下角信息按钮 + 右侧抽屉（game-side-chat.tsx 共用） =====================

// ===================== 共用棋盘视图（单机/联机） =====================

interface MonoBoardProps {
  st: {
    round: number;
    phase: 'turn' | 'buy' | 'over';
    turnRowId: string;
    order: string[];
    players: Record<string, { cash: number; pos: number; out: boolean; jailTurns: number; jailCards: number; netWorth?: number; propCount?: number }>;
    props: Record<string, { owner: string; houses: number; mortgaged: boolean }>;
    dice: [number, number] | null;
    lastCard: { id: string; text: string } | null;
    lastEvent: string;
    buyTile: number | null;
    log: Array<{ seq: number; text: string; at: number }>;
    /** v4.9.121 钱数流水 / 最近走子 / 挂着的交易（老房间可能缺） */
    flows?: MonoFlow[];
    lastMove?: { seq: number; rowId: string; from: number; to: number; walk: boolean } | null;
    trade?: MonoTradeOffer | null;
  };
  seats: MonoSeatInfo[];          // 全员（按座位序）
  me: MonoSeatInfo;
  deadlineMs: number;
  myTurn: boolean;
  busy?: boolean;
  talks: Record<string, MonoTalk>;
  /** 聊天抽屉（机主令布局：底部抽屉=聊天；单机/联机各自喂消息与输入） */
  drawer: React.ReactNode;
  /** 音效开关（顶栏） */
  sound: boolean;
  onToggleSound: () => void;
  /** v4.9.119 快进开关（顶栏）：AI 回合等待缩短、AI 不冒话（LLM 调用短路走兜底） */
  fast: boolean;
  onToggleFast: () => void;
  onBack: () => void;
  onRoll: () => void;
  onBuy: (want: boolean) => void;
  onBuild: (tile: number) => void;
  onJail: (how: 'pay' | 'card') => void;
  /** v4.9.121 手动抵押 / 赎回（格子详情卡里） */
  onMortgage: (tile: number, how: 'mortgage' | 'unmortgage') => void;
  /** v4.9.121 玩家间交易：发起 / 答复 / 收回 */
  onTrade: (to: string, give: { cash: number; tiles: number[] }, get: { cash: number; tiles: number[] }) => void;
  onTradeAnswer: (accept: boolean) => void;
  onTradeCancel: () => void;
}

// ===================== v4.9.121 走子逐格动画 + 钱数浮动数字 =====================

/** 钱数流水的中文标签（冒在棋盘上的数字后面） */
const FLOW_LABEL: Record<string, string> = {
  go: '起点工资', rent: '租金', tax: '税', card: '', repair: '检修', buy: '买地', build: '建房', jail: '保释',
  sellhouse: '卖房', mortgage: '抵押', unmortgage: '赎回', trade: '交易', bankrupt: '破产资产',
};

/**
 * 棋子显示位置：状态里的 pos 是终点，这里让它一格一格走过去（走子记录 lastMove.walk=false 的
 * 直达/坐牢则停一下瞬移）。返回 seatKey → 显示中的格子；TileCell 用它画棋子。
 * 快进模式步子更快；一次最多走 ~1.5 秒（步数多就加快）。
 */
function useMonoWalk(st: MonoBoardProps['st'], seatKeys: string[], fast: boolean): Record<string, number> {
  const target: Record<string, number> = {};
  for (const k of seatKeys) {
    const pl = st.players[k];
    if (pl && !pl.out) target[k] = pl.pos;
  }
  const targetRef = useRef(target);
  targetRef.current = target;
  const [pos, setPos] = useState<Record<string, number>>(() => ({ ...target }));
  const posRef = useRef(pos);
  posRef.current = pos;
  const timers = useRef<Record<string, number>>({});
  useEffect(() => {
    const mv = st.lastMove ?? null;
    for (const [k, to] of Object.entries(target)) {
      const cur = posRef.current[k];
      if (cur === undefined || cur === to || timers.current[k]) continue;
      const mine = !!mv && mv.rowId === k && mv.to === to;
      const walk = mine ? mv.walk : (to - cur + MONO_BOARD_SIZE) % MONO_BOARD_SIZE <= 12;
      if (!walk) {
        // 直达（坐牢）：停一下再瞬移
        timers.current[k] = window.setTimeout(() => {
          delete timers.current[k];
          if (targetRef.current[k] !== to) return;
          const next = { ...posRef.current, [k]: to };
          posRef.current = next;
          setPos(next);
        }, fast ? 60 : 260);
        continue;
      }
      const steps = (to - cur + MONO_BOARD_SIZE) % MONO_BOARD_SIZE || MONO_BOARD_SIZE;
      const stepMs = fast ? 50 : Math.max(70, Math.min(150, 1500 / steps));
      const step = (): void => {
        const tgt = targetRef.current[k];
        if (tgt === undefined) { delete timers.current[k]; return; }
        const c = posRef.current[k];
        if (c === tgt) { delete timers.current[k]; return; }
        const next = { ...posRef.current, [k]: (c + 1) % MONO_BOARD_SIZE };
        posRef.current = next;
        setPos(next);
        timers.current[k] = window.setTimeout(step, stepMs);
      };
      timers.current[k] = window.setTimeout(step, stepMs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, fast]);
  useEffect(() => () => { for (const id of Object.values(timers.current)) window.clearTimeout(id); }, []);
  return pos;
}

interface MonoFloat { key: string; tile: number; text: string; delta: number; side: number }

/** 新到的钱数流水 → 浮动数字（1.6 秒后消失）；冒在流水相关格 / 玩家棋子所在格 */
function useMonoFlows(flows: MonoFlow[] | undefined, posOf: (key: string) => number | undefined): MonoFloat[] {
  const [floats, setFloats] = useState<MonoFloat[]>([]);
  const floatTimers = useRef<number[]>([]);
  const seen = useRef(0);
  const perTile = useRef<Record<number, number>>({});
  const list = flows ?? [];
  const lastSeq = list.length ? list[list.length - 1].seq : 0;
  useEffect(() => {
    if (lastSeq <= seen.current) return;
    const fresh = list.filter((f) => f.seq > seen.current);
    seen.current = lastSeq;
    if (fresh.length === 0) return;
    const add: MonoFloat[] = fresh.map((f) => {
      const tile = f.tile ?? posOf(f.rowId) ?? 0;
      const n = perTile.current[tile] ?? 0;
      perTile.current[tile] = n + 1;
      const label = FLOW_LABEL[f.kind] ?? '';
      return { key: `f${f.seq}`, tile, delta: f.delta, side: n % 2, text: `${f.delta >= 0 ? '+' : '-'}${Math.abs(f.delta)}${label ? ' ' + label : ''}` };
    });
    setFloats((old) => [...old, ...add]);
    // 不做 effect 清理：下一批流水到来时不能把上一批的消失计时清掉
    const t = window.setTimeout(() => setFloats((old) => old.filter((x) => !add.some((a) => a.key === x.key))), 1700);
    floatTimers.current.push(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSeq]);
  useEffect(() => () => { for (const id of floatTimers.current) window.clearTimeout(id); }, []);
  return floats;
}

function MonoBoard(p: MonoBoardProps) {
  const [now, setNow] = useState(Date.now());
  // v4.9.119 格子详情卡（点格子弹小卡片）
  const [tileInfo, setTileInfo] = useState<number | null>(null);
  // v4.9.123 中央索引环：点区域格弹这块同色地的总览
  const [groupInfo, setGroupInfo] = useState<string | null>(null);
  // v4.9.125 机主令「建房入口显性化」：轮到我且还没掷骰时，能盖房的地 →「可以建房」按钮 + 格子金色闪烁 + 盖房面板
  const [buildOpen, setBuildOpen] = useState(false);
  useEffect(() => {
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, []);
  const leftSec = p.deadlineMs > 0 ? Math.max(0, Math.ceil((p.deadlineMs - now) / 1000)) : 0;
  const turnSeat = p.seats.find((s) => s.key === p.st.turnRowId) ?? null;
  const turnName = turnSeat?.name ?? '';
  const buyDef = p.st.buyTile != null ? monoTile(p.st.buyTile) : null;
  const meJailed = p.me.jailTurns > 0 && p.st.phase === 'turn' && p.myTurn;
  const opponents = p.seats.filter((s) => !s.isMe);
  // v4.9.124 机主令「头像名字让他放在四个角的角落」：对手按座位序依次分到 棋盘左上 / 右上 / 右下 / 左下
  // （每角最多 3 张横排小卡，12 人桌也放得下；不再有横向滑动的座位栏）
  const corners: MonoSeatInfo[][] = [[], [], [], []];
  opponents.forEach((s, i) => corners[i % 4].push(s));
  const cornerBox = (idx: number, pos: string) => (
    <div className={`pointer-events-none flex w-[48%] flex-wrap gap-1 ${pos.includes('r') ? 'justify-end' : 'justify-start'}`} data-testid="mono-corner">
      {corners[idx].map((s) => <div key={s.key} className="pointer-events-auto"><RailSeat seat={s} talk={p.talks[s.key]} now={now} compact layout="row" /></div>)}
    </div>
  );
  // 资产榜（棋盘中央留白处放前 3 + 我的位次；净值本地现算 cash + 地契原价/半价 + 房成本）
  const aliveCount = p.seats.filter((s) => !s.out).length;
  const myProps = Object.entries(p.st.props).filter(([, v]) => v.owner === p.me.key && !v.mortgaged);
  const myMortgaged = Object.values(p.st.props).filter((v) => v.owner === p.me.key && v.mortgaged).length;
  const buildable = p.st.phase === 'turn' && p.myTurn ? Object.keys(p.st.props).map(Number).filter((idx) => monoCanBuildPublic(p.st, p.me.key, idx).ok) : [];
  const seatColorOf = useCallback((key: string): string => (p.seats.find((s) => s.key === key)?.color ?? '#666'), [p.seats]);
  const myTalk = p.talks[p.me.key];
  const showMyTalk = !!myTalk && now - myTalk.at < 6500;
  const myCashCls = useCashFlash(p.me.cash);
  // v4.9.121 棋子逐格走（显示位置可能落后于状态里的终点）；钱数流水冒在棋盘上
  const walkPos = useMonoWalk(p.st, p.seats.map((s) => s.key), p.fast);
  const floats = useMonoFlows(p.st.flows, (k) => walkPos[k]);
  const aliveOpponents = opponents.filter((s) => !s.out).length;
  const outOpponents = opponents.length - aliveOpponents;
  const trade = p.st.trade ?? null;
  const tradeToMe = !!trade && trade.to === p.me.key;
  const tradeMine = !!trade && trade.from === p.me.key;
  const [tradeOpen, setTradeOpen] = useState(false);
  const seatName = (key: string): string => p.seats.find((s) => s.key === key)?.name ?? '牌友';
  // v4.9.126 资产榜：没破产的按净值（现金 + 地契原价/半价 + 房成本，与 core monoNetWorth 同口径）取前 3
  const richTop = useMemo(() => {
    const worth = (s: MonoSeatInfo): number => {
      let w = s.cash;
      for (const [k, v] of Object.entries(p.st.props)) {
        if (v.owner !== s.key) continue;
        const d = monoTile(Number(k));
        w += v.mortgaged ? Math.floor((d.price ?? 0) / 2) : d.price ?? 0;
        if (d.houseCost) w += v.houses * d.houseCost;
      }
      return w;
    };
    return p.seats.filter((s) => !s.out).map((s) => ({ ...s, netWorth: worth(s) })).sort((a, b) => b.netWorth - a.netWorth).slice(0, 3);
  }, [p.seats, p.st.props]);

  return (
    <div className="idm-paper mono-root relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-2 pb-1 pt-[54px]">
        <button type="button" data-testid="mono-back" onClick={p.onBack} aria-label="返回" className="mono-glass grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[14px] font-black leading-[1.1]">大富翁 · 第 {p.st.round} 轮</p>
          <p className="text-[9px] font-bold leading-[1.1] text-[#2b2620]/45" data-testid="mono-alive">{aliveCount} 人在桌 · {aliveOpponents} 位对手{outOpponents > 0 ? `（${outOpponents} 已破产）` : ''}</p>
        </div>
        <button type="button" aria-label={p.sound ? '关闭音效' : '开启音效'} data-testid="mono-sound" onClick={p.onToggleSound} className="mono-glass grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-95">
          {p.sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
        </button>
        {/* v4.9.119 快进：大桌 AI 回合不再干等（缩短等待 + AI 不冒话），全游戏共用一个开关 */}
        <button
          type="button"
          aria-label={p.fast ? '关闭快进' : '开启快进'}
          aria-pressed={p.fast}
          data-testid="mono-fast"
          onClick={p.onToggleFast}
          className={`mono-glass grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-95 ${p.fast ? 'mono-glass-gold' : ''}`}
        >
          <FastForward className="h-4 w-4" strokeWidth={2.4} />
        </button>
        {p.deadlineMs > 0 ? (
          <span className={`mono-glass flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-black tabular-nums ${leftSec <= 10 ? 'mono-glass-red' : ''}`}>
            <Timer className={`h-3.5 w-3.5 ${leftSec <= 10 ? 'text-white' : 'text-[#A0522D]'}`} strokeWidth={2.4} />{leftSec}s
          </span>
        ) : (
          // 单机非我回合没有截止时刻（AI 即时行动）：灰胶囊「等待」而不是红色 0s
          <span className="mono-glass flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-black text-[#2b2620]/45">
            <Timer className="h-3.5 w-3.5" strokeWidth={2.4} />等待
          </span>
        )}
      </div>

      {/* 棋盘 + 四角对手 + 我（v4.9.125 机主令「棋盘再大一点、我的头像名字往下移」：左右只留 2px，棋盘加高到 1.16 倍（格子 36×42，像真棋盘的竖长格；
          再高会压到全局语音助手的皮肤层），下方两角座位 + 我的面板沉到操作区上方；短屏可滚动不裁切） */}
      <div className="no-scrollbar mx-auto flex min-h-0 w-full max-w-[520px] flex-1 flex-col overflow-y-auto px-0.5">
        <div className="flex items-end justify-between gap-[3%] pt-0.5" data-testid="mono-rail">
          {opponents.length === 0 && <p className="w-full py-1 text-center text-[10.5px] font-bold text-[#2b2620]/40">（没有对手）</p>}
          {cornerBox(0, 'tl')}{cornerBox(1, 'tr')}
        </div>
        <div
          className="mono-board relative mt-0.5 grid w-full rounded-xl p-[3px]"
          style={{ gridTemplateColumns: `repeat(${GRID},1fr)`, gridTemplateRows: `repeat(${GRID},1fr)`, gap: '1.5px', flex: '1 1 auto', minHeight: 'calc(100vw - 10px)', maxHeight: 'calc((100vw - 4px) * 1.26)' }}
          data-testid="mono-board"
        >
          {MONO_TILES.map((t) => (
            <TileCell key={t.idx} idx={t.idx} props={p.st.props} players={p.seats.filter((s) => !s.out && walkPos[s.key] !== undefined).map((s) => ({ key: s.key, pos: walkPos[s.key], turn: s.key === p.st.turnRowId && p.st.phase !== 'over' }))} onTap={(i) => setTileInfo(i)} seatColorOf={seatColorOf} avatarOf={(k) => p.seats.find((s) => s.key === k)?.avatar ?? null} nameOf={(k) => p.seats.find((s) => s.key === k)?.name ?? ''} hot={p.st.buyTile === t.idx} buildable={buildable.includes(t.idx)} />
          ))}
          {/* v4.9.121 钱数浮动数字（+200 起点工资 / -14 租金 …）：落在相关格上，向上飘散 */}
          {floats.map((f) => (
            <span
              key={f.key}
              className="mono-float pointer-events-none z-[6] flex items-center justify-center"
              style={{ gridRow: TILE_POS[f.tile].r, gridColumn: TILE_POS[f.tile].c, marginLeft: f.side % 2 === 1 ? 18 : 0 }}
              data-testid="mono-float"
            >
              <span className={`whitespace-nowrap rounded-full border-2 border-[#2b2620] px-1.5 py-[1px] text-[9.5px] font-black shadow-[1.5px_1.5px_0_rgba(43,38,32,0.5)] ${f.delta >= 0 ? 'bg-[#DFF5E4] text-[#1e8e4a]' : 'bg-[#FDE3E0] text-[#c0392b]'}`}>{f.text}</span>
            </span>
          ))}
          {/* v4.9.123 中央索引环（机主令「棋盘中间再添加几个，只留一小块空隙显示骰子」）：
              v4.9.126 大地图：外圈 48 格；贴着外圈留半格宽的小巷，里面一圈 7×7：四角=四角镜像、车站 / 公用 / 税 / 9 个同色区域总览；
              最中间 5×5：当前玩家 + 骰子 + 资产榜前 3 + 买地提示（机主令「棋盘可以上下变大一点」后留白够了，资产榜搬回中央） */}
          <div
            className="mono-inner absolute grid"
            style={{ inset: `calc(3px + (100% - 6px) * 1.5 / ${GRID})`, gridTemplateColumns: 'repeat(7,1fr)', gridTemplateRows: 'repeat(7,1fr)', gap: 1.5 }}
            data-testid="mono-inner"
          >
            {INNER_CELLS.map((def) => (
              <InnerCell
                key={`${def.r}-${def.c}`}
                def={def}
                st={p.st}
                seats={p.seats}
                style={{ gridRow: def.r, gridColumn: def.c }}
                onTap={() => (def.group ? setGroupInfo(def.group) : setTileInfo(def.tile ?? 0))}
              />
            ))}
            <div className="mono-center relative flex flex-col items-center justify-center overflow-hidden rounded-lg px-1.5 py-1.5 text-center" style={{ gridRow: '3 / 6', gridColumn: '3 / 6' }} data-testid="mono-center">
              {/* v4.9.124 机主令「骰子后面的背景白色，骰子放中间」：白底，骰子在区域正中 */}
              <span className="flex max-w-full items-center gap-1 rounded-full bg-white/85 py-[1px] pl-[2px] pr-2 shadow-[0_1px_3px_rgba(43,38,32,0.12)]">
                {turnSeat && (
                  turnSeat.avatar
                    ? <img src={turnSeat.avatar} alt="" className="h-[16px] w-[16px] shrink-0 rounded-full object-cover" />
                    : <span className="grid h-[16px] w-[16px] shrink-0 place-items-center rounded-full text-[8px] font-black text-white" style={{ background: turnSeat.color }}>{(turnSeat.name || '友').slice(0, 1)}</span>
                )}
                <span className="truncate text-[9px] font-black">{p.st.phase === 'buy' ? '买不买？' : p.st.phase === 'over' ? '对局结束' : `轮到 ${turnName}`}</span>
              </span>
              <span className="flex flex-1 flex-wrap items-center justify-center gap-1">
                {p.st.dice ? (
                  // key 跟着点数走：每次掷出新的点数都重新落桌（翻滚弹入）
                  <span key={`d${p.st.dice[0]}-${p.st.dice[1]}`} className="flex items-center gap-1">
                    <DieFace n={p.st.dice[0]} size={38} />
                    <span className="text-[12px] font-black text-[#2b2620]/40">+</span>
                    <DieFace n={p.st.dice[1]} size={38} />
                    <span className="ml-0.5 rounded-full bg-[#F5C86E]/60 px-1.5 py-[1px] text-[10px] font-black text-[#5b4212]">= {p.st.dice[0] + p.st.dice[1]}</span>
                  </span>
                ) : (
                  <span className="grid h-12 w-12 place-items-center rounded-full bg-[#F5C86E]/45"><Dices className="h-7 w-7 text-[#A0522D]" strokeWidth={2.2} /></span>
                )}
                {p.st.dice && p.st.dice[0] === p.st.dice[1] && <span className="mono-pop rounded-full border border-[#2b2620]/20 bg-[#95EC69] px-1.5 py-[1px] text-[8px] font-black text-[#2b2620]">双骰 · 再掷一次</span>}
              </span>
              {/* v4.9.126 资产榜：净值前 3（金银铜牌 + 头像 + 钱数），大地图后中央 5×5 放得下 */}
              {/* 三行竖排：名次牌 + 头像 + 名字 + 资产（我的一行淡金底） */}
              <div className="mt-1 flex w-full max-w-[92%] flex-col gap-[2px]" data-testid="mono-rank-strip">
                <span className="text-[7px] font-black tracking-[0.2em] text-[#A0522D]/60">资产榜</span>
                {richTop.map((s, i) => (
                  <span key={s.key} className={`flex min-w-0 items-center gap-1 rounded-full py-[1.5px] pl-1 pr-2 ${s.isMe ? 'bg-[#FFF1CC]' : 'bg-white/80'}`} data-testid="mono-rank-chip" data-rank={i + 1} title={`${s.name} 资产 ${s.netWorth}`}>
                    <span className="grid h-[12px] w-[12px] shrink-0 place-items-center rounded-full text-[8px] font-black text-white" style={{ background: ['#D4A72A', '#9AA5B1', '#B8763B'][i] }}>{i + 1}</span>
                    {s.avatar ? <img src={s.avatar} alt="" className="h-[14px] w-[14px] shrink-0 rounded-full object-cover" /> : <span className="grid h-[14px] w-[14px] shrink-0 place-items-center rounded-full text-[7px] font-black text-white" style={{ background: s.color }}>{(s.name || '友').slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1 truncate text-left text-[8.5px] font-black leading-none">{s.name}{s.isMe ? '·我' : ''}</span>
                    <span className="shrink-0 text-[8.5px] font-black leading-none text-[#A0522D] tabular-nums">{s.netWorth}</span>
                  </span>
                ))}
              </div>
              {buyDef && (
                // 地契小卡：左侧色组条
                <p className="mt-0.5 flex max-w-full items-center gap-1 rounded-full border-2 border-[#F0DDB0] bg-[#FFF6DC] py-[1px] pl-1 pr-2 text-[9px] font-black text-[#A0522D]">
                  {buyDef.group && <span className="h-3 w-1.5 shrink-0 rounded-[2px]" style={{ background: GROUP_COLORS[buyDef.group] }} />}
                  <span className="truncate">{buyDef.name}<span className="text-[#2b2620]/60"> ¥{buyDef.price}</span></span>
                </p>
              )}
              {p.st.lastCard && <p className="mono-town-card mt-[3px] w-full truncate rounded-full bg-[#F5C86E]/70 px-2 py-[2px] text-[7.5px] font-black leading-snug text-[#5b4212]">🎴 {p.st.lastCard.text}</p>}
            </div>
          </div>
        </div>
        {/* 下方两角的座位 + 我的面板一起沉底（v4.9.125）：棋盘高度上限 1.16 倍，让下排格子停在全局语音助手皮肤层（y≈604 起）之上 */}
        <div className="mt-auto flex flex-col">
        <div className="flex items-start justify-between gap-[3%] pb-0.5 pt-0.5">
          {cornerBox(3, 'bl')}{cornerBox(2, 'br')}
        </div>

        {/* 我（头像/名字/钱/我的地；v4.9.122 去边框） */}
        <div className={`mono-glass relative mt-1.5 flex items-center gap-2 rounded-2xl px-2.5 py-1.5 ${p.me.isTurn && !p.me.out ? 'mono-glass-gold' : 'mono-glass-strong'}`} data-testid="mono-me">
          {showMyTalk && (
            <div className="mono-bubble absolute -top-[26px] left-6 z-30 max-w-[140px] whitespace-nowrap rounded-xl rounded-bl-[3px] border-2 border-[#F0DDB0] bg-[#95EC69] px-2 py-[3px] text-[9.5px] font-black shadow-[0_2px_6px_rgba(43,38,32,0.15)]">
              {myTalk.text.slice(0, 20)}
            </div>
          )}
          {p.me.avatar ? <img src={p.me.avatar} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[13px] font-black text-white" style={{ background: p.me.color }}>我</span>}
<div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[11.5px] font-black leading-[1.2]">
              {p.me.name}{p.me.jailTurns > 0 ? ' · 蹲牢中' : ''}{p.me.out ? ' · 已破产' : ''}
              <span className="flex items-center gap-0.5 text-[#A0522D]"><Coins className="h-3 w-3" strokeWidth={2.6} /><span className={`inline-block tabular-nums ${myCashCls}`}>{p.me.cash}</span></span>
              {p.me.jailCards > 0 && <span className="rounded-full bg-[#8A6BB8]/15 px-1.5 py-[1px] text-[8.5px] font-black text-[#6C4EA0]">出狱卡×{p.me.jailCards}</span>}
              <span className="text-[9px] font-black text-[#2b2620]/50">地×{myProps.length}{myMortgaged > 0 ? ` · 抵押×${myMortgaged}` : ''}</span>
            </p>
            <div className="no-scrollbar mt-[2px] flex gap-1 overflow-x-auto">
              {myProps.length === 0 && <span className="text-[9px] font-bold text-[#2b2620]/35">还没有地——买了地在这里盖房收租</span>}
              {myProps.map(([k, v]) => {
                const idx = Number(k);
                const def = monoTile(idx);
                const can = p.st.phase === 'turn' && p.myTurn && monoCanBuildPublic(p.st, p.me.key, idx).ok;
                // 集齐全套同色地（都没抵押）：标 ★，可以建房了
                const full = !!def.group && (MONO_GROUP_TILES[def.group] ?? []).every((x) => { const q = p.st.props[String(x)]; return q?.owner === p.me.key && !q.mortgaged; });
                return (
                  <span key={k} className={`flex shrink-0 items-center gap-[1px] rounded-md border px-1 py-[1px] text-[8.5px] font-black ${can ? 'border-[#2b2620] bg-white' : 'border-[#2b2620]/15 bg-white/70 text-[#2b2620]/70'}`} style={{ boxShadow: def.group ? `inset 0 -2px 0 ${GROUP_COLORS[def.group]}` : undefined }}>
                    {full && <span className="text-[#F5A623]">★</span>}{def.name}{v.houses === 5 ? '🏨' : v.houses > 0 ? `🏠${v.houses}` : ''}
                    {can && <button type="button" onClick={() => p.onBuild(idx)} className="ml-[1px] grid h-3.5 w-3.5 place-items-center rounded bg-[#F5C86E] text-[10px] font-black leading-none active:scale-90" data-testid={`mono-build-${idx}`}>+</button>}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
        {/* v4.9.125 机主令删掉底部日志条：牌局事件改为进右侧聊天抽屉（系统行）；这里只留一条给读屏的实时播报 */}
        <span className="sr-only" aria-live="polite" data-testid="mono-last-event">{p.st.log.length ? p.st.log[p.st.log.length - 1].text : p.st.lastEvent}</span>
        </div>
      </div>

      {/* 聊天抽屉（机主令布局：底部抽屉=聊天；v4.9.118 可折叠给棋盘让位） */}
      {p.drawer}
      {tileInfo != null && (
        <TileSheet idx={tileInfo} st={p.st} seats={p.seats} me={p.me} myTurn={p.myTurn} onMortgage={p.onMortgage} onClose={() => setTileInfo(null)} />
      )}
      {groupInfo && <GroupSheet group={groupInfo} st={p.st} seats={p.seats} onClose={() => setGroupInfo(null)} />}
      {buildOpen && buildable.length > 0 && <BuildSheet st={p.st} tiles={buildable} onBuild={(idx) => { setBuildOpen(false); p.onBuild(idx); }} onClose={() => setBuildOpen(false)} />}
      {/* v4.9.121 玩家间交易：对方发来的提议（接受 / 拒绝）；我发起交易的面板 */}
      {tradeToMe && trade && (
        <TradeOfferCard trade={trade} st={p.st} seats={p.seats} onAnswer={p.onTradeAnswer} />
      )}
      {tradeOpen && !tradeMine && (
        <TradeSheet st={p.st} seats={p.seats} me={p.me} onClose={() => setTradeOpen(false)} onSend={(to, give, get) => { setTradeOpen(false); p.onTrade(to, give, get); }} />
      )}
      {/* 操作区 */}
      {/* v4.9.124 右下角留给「信息」按钮（右侧聊天抽屉的入口） */}
      <div className="shrink-0 pb-[max(10px,env(safe-area-inset-bottom))] pl-3 pr-16 pt-1.5">
        {p.st.phase === 'buy' && p.myTurn && buyDef && (
          <div className="flex gap-2" data-testid="mono-buy-row">
            <button
              type="button"
              data-testid="mono-buy-yes"
              disabled={p.me.cash < (buyDef.price ?? 0) || p.busy}
              onClick={() => { hapticCard(); p.onBuy(true); }}
              className="flex-[1.3] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              买下「{buyDef.name}」¥{buyDef.price}
            </button>
            <button
              type="button"
              data-testid="mono-buy-no"
              disabled={p.busy}
              onClick={() => p.onBuy(false)}
              className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-white py-2.5 text-[13.5px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              不买
            </button>
          </div>
        )}
        {p.st.phase === 'turn' && p.myTurn && !meJailed && tradeMine && trade && (
          // v4.9.121 我发起的交易在等对方答复：掷骰会让交易作废，所以先不给掷骰钮
          <div className="flex items-center gap-2" data-testid="mono-trade-wait">
            <span className="min-w-0 flex-1 truncate rounded-full border-2 border-[#C9A96A]/70 bg-white/85 px-3 py-2 text-[12px] font-black text-[#A0522D]">等 {seatName(trade.to)} 答复交易…</span>
            <button type="button" data-testid="mono-trade-cancel" onClick={p.onTradeCancel} className="shrink-0 rounded-full border-[2.5px] border-[#2b2620] bg-white px-4 py-2 text-[12.5px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">收回</button>
          </div>
        )}
        {p.st.phase === 'turn' && p.myTurn && !meJailed && !tradeMine && (
          <div className="flex gap-2">
            {buildable.length > 0 && (
              <button
                type="button"
                data-testid="mono-build-open"
                aria-label={`可以建房，${buildable.length} 块地可盖`}
                onClick={() => { hapticCard(); setBuildOpen(true); }}
                className="mono-pulse relative grid shrink-0 place-items-center rounded-full border-[2.5px] border-[#2b2620] bg-white px-3 shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none"
              >
                <Home className="h-[18px] w-[18px] text-[#A0522D]" strokeWidth={2.4} />
                <span className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#F5A623] px-1 text-[10px] font-black text-white ring-2 ring-white">{buildable.length}</span>
              </button>
            )}
            {aliveOpponents > 0 && (
              <button
                type="button"
                data-testid="mono-trade-open"
                onClick={() => { hapticCard(); setTradeOpen(true); }}
                className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-white py-3 text-[13.5px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none"
              >
                <Swords className="mr-1 inline h-4 w-4" strokeWidth={2.3} />交易
              </button>
            )}
            <button
              type="button"
              data-testid="mono-roll"
              disabled={p.busy}
              onClick={() => { hapticCard(); p.onRoll(); }}
              className="mono-pulse flex-[2] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              <Dices className="mr-1.5 inline h-4.5 w-4.5" strokeWidth={2.3} />掷骰子出发
            </button>
          </div>
        )}
        {meJailed && (
          <div className="flex gap-2">
            {p.me.jailCards > 0 && (
              <button type="button" data-testid="mono-jail-card" disabled={p.busy} onClick={() => p.onJail('card')} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#EFE7F8] py-2.5 text-[12.5px] font-black text-[#6C4EA0] shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">
                用出狱卡
              </button>
            )}
            <button type="button" data-testid="mono-jail-pay" disabled={p.busy} onClick={() => p.onJail('pay')} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-white py-2.5 text-[12.5px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">
              交 50 出狱
            </button>
            <button
              type="button"
              data-testid="mono-roll"
              disabled={p.busy}
              onClick={() => { hapticCard(); p.onRoll(); }}
              className="flex-[1.3] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none"
            >
              掷双骰出狱（第 {Math.min(3, p.me.jailTurns)}/3 轮）
            </button>
          </div>
        )}
        {!p.myTurn && p.st.phase !== 'over' && (
          <p className="py-2 text-center text-[12px] font-bold text-[#2b2620]/50">等 {turnName} 行动…</p>
        )}
      </div>
    </div>
  );
}

// ===================== 格子详情卡（v4.9.119 机主令「点格子现在只有一句吐司，改成弹小卡片：地契主/租金表/建房费/抵押价」） =====================

const TILE_KIND_LABEL: Record<string, string> = { go: '起点', prop: '地皮', station: '车站', utility: '公用', chance: '机会', fortune: '命运', tax: '税', jail: '监狱', gojail: '入狱', park: '休息' };
const TILE_NOTE: Record<string, string> = {
  go: '经过或停在起点领 200 工资',
  chance: '停在这里抽一张机会卡，立即执行',
  fortune: '停在这里抽一张命运卡，立即执行',
  tax: '停在这里按标价交税给银行',
  jail: '「只是探访」：路过没事。蹲牢期间不收租；三选一出去：掷双骰 / 交 50 / 用出狱卡，蹲满三轮强制交 50',
  gojail: '停在这里直接进监狱，不经过起点（不发工资）',
  park: '免费停车，单纯休息，什么也不发生',
};

function TileSheet({ idx, st, seats, me, myTurn, onMortgage, onClose }: {
  idx: number; st: MonoBoardProps['st']; seats: MonoSeatInfo[]; me: MonoSeatInfo; myTurn: boolean;
  onMortgage: (tile: number, how: 'mortgage' | 'unmortgage') => void; onClose: () => void;
}) {
  const def = monoTile(idx);
  const seatOf = (key: string): MonoSeatInfo | undefined => seats.find((x) => x.key === key);
  const nameOf = (key: string): string => { const seat = seatOf(key); return seat ? seat.name : key; };
  const p = st.props[String(idx)];
  const owner = p?.owner ? p.owner : '';
  const price = def.price ?? 0;
  const mortgage = monoMortgageValue(idx);
  const unmortgage = monoUnmortgageCost(idx);
  const mine = !!owner && owner === me.key;
  // v4.9.121 我的地：详情卡里直接抵押 / 赎回（轮到才能操作，原因写在按钮下）
  const canMort = monoCanMortgage(st as MonoState, me.key, idx);
  const canUnmort = monoCanUnmortgage(st as MonoState, me.key, idx);
  const groupColor = def.group ? GROUP_COLORS[def.group] : null;
  const groupTiles = def.group ? MONO_GROUP_TILES[def.group] ?? [] : [];
  const ownsAll = !!owner && groupTiles.length > 0 && groupTiles.every((x) => st.props[String(x)]?.owner === owner);
  const houses = p?.houses ?? 0;
  const curRent = owner && def.kind !== 'utility' ? monoRentOf(st as MonoState, idx, 7) : null;
  const ownStations = Object.entries(st.props).filter(([k, v]) => v.owner === owner && !v.mortgaged && monoTile(Number(k)).kind === 'station').length;
  const ownUtilities = Object.entries(st.props).filter(([k, v]) => v.owner === owner && !v.mortgaged && monoTile(Number(k)).kind === 'utility').length;
  const here = Object.entries(st.players).filter(([, pl]) => pl.pos === idx && !pl.out).map(([k]) => k);
  return (
    <div className="absolute inset-0 z-[60] flex items-end justify-center bg-black/40" onClick={onClose}>
      <div
        className="mono-sheet-in no-scrollbar max-h-[78%] w-full max-w-[440px] overflow-y-auto rounded-t-3xl border-t-[3px] border-[#2b2620] bg-[#FAF7EE] px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-6px_20px_rgba(43,38,32,0.25)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`${def.name} 格子详情`}
        data-testid="mono-tile-sheet"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#2b2620]/20" />
        <div className="flex items-start gap-2.5">
          {groupColor && <span className="mt-1 h-10 w-3 shrink-0 rounded-sm border border-[#2b2620]/30" style={{ background: groupColor }} />}
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-black leading-tight">
              {def.name}
              <span className="ml-1.5 text-[10.5px] font-black text-[#A0522D]">{TILE_KIND_LABEL[def.kind] ?? ''} · {idx} 号格</span>
            </p>
            {price > 0 && <p className="mt-0.5 text-[11px] font-bold text-[#2b2620]/55">标价 ¥{price}</p>}
          </div>
          <button type="button" aria-label="关闭" onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-[#2b2620]/20 bg-white active:scale-95">
            <X className="h-4 w-4" strokeWidth={2.6} />
          </button>
        </div>

        {/* 地契主 */}
        {price > 0 && (owner ? (
          <div className="mt-2 flex items-center gap-2 rounded-xl border-2 border-[#C9A96A]/60 bg-white/80 px-2.5 py-1.5" data-testid="mono-sheet-owner">
            {seatOf(owner)?.avatar ? <img src={seatOf(owner)!.avatar ?? ''} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${seatOf(owner)?.color ?? '#666'}` }} /> : <span className="h-5 w-5 shrink-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${seatOf(owner)?.color ?? '#666'}`, background: seatOf(owner)?.color ?? '#666' }} />}
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-black">{nameOf(owner)}</span>
            {p?.mortgaged ? (
              <span className="rounded-full bg-[#2b2620]/10 px-2 py-[1px] text-[10px] font-black text-[#2b2620]/60">已抵押</span>
            ) : houses > 0 ? (
              <span className="rounded-full bg-[#c0392b]/10 px-2 py-[1px] text-[10px] font-black text-[#c0392b]">{houses === 5 ? '旅馆 🏨' : `🏠 ×${houses}`}</span>
            ) : null}
            {curRent != null && <span className="rounded-full bg-[#A0522D]/10 px-2 py-[1px] text-[10.5px] font-black text-[#A0522D]">现租 ¥{curRent}</span>}
            {/* v4.9.121 我的地：抵押 / 赎回 */}
            {mine && price > 0 && (p?.mortgaged ? (
              <button type="button" data-testid="mono-unmortgage" disabled={!canUnmort.ok} onClick={() => onMortgage(idx, 'unmortgage')} className="shrink-0 rounded-full border-2 border-[#2b2620] bg-[#DFF5E4] px-2.5 py-[3px] text-[10.5px] font-black text-[#1e8e4a] transition active:scale-95 disabled:opacity-45">{myTurn ? `赎回 ¥${unmortgage}` : '赎回'}</button>
            ) : (
              <button type="button" data-testid="mono-mortgage" disabled={!canMort.ok} onClick={() => onMortgage(idx, 'mortgage')} className="shrink-0 rounded-full border-2 border-[#2b2620] bg-[#FDE3E0] px-2.5 py-[3px] text-[10.5px] font-black text-[#c0392b] transition active:scale-95 disabled:opacity-45">{myTurn ? `抵押 ¥${mortgage}` : '抵押'}</button>
            ))}
          </div>
        ) : (
          <p className="mt-2 rounded-xl border-2 border-dashed border-[#C9A96A]/70 px-2.5 py-1.5 text-[11.5px] font-black text-[#2b2620]/50">无主地——停在上面可以按标价买下（本桌不拍卖）</p>
        ))}
        {mine && price > 0 && (p?.mortgaged ? (
          <p className="mt-1 text-[10px] font-bold text-[#2b2620]/50" data-testid="mono-mortgage-hint">{canUnmort.ok ? `赎回付抵押价 +10%（¥${unmortgage}），恢复收租和建房资格` : myTurn ? canUnmort.err : '轮到你时可以赎回（抵押价 +10%）'}</p>
        ) : (
          <p className="mt-1 text-[10px] font-bold text-[#2b2620]/50" data-testid="mono-mortgage-hint">{canMort.ok ? `抵押拿回 ¥${mortgage}：地还是你的，但停收租、同组不能建房` : myTurn ? canMort.err : '轮到你时可以抵押（拿回标价一半）'}</p>
        ))}

        {/* 地皮租金表 */}
        {def.kind === 'prop' && def.rent && (
          <div className="mt-2.5">
            <p className="text-[11px] font-black text-[#2b2620]/70">租金{ownsAll ? '（已集齐全套：无房租 ×2）' : '（集齐全套同色地：无房租 ×2）'}</p>
            <div className="mt-1 grid grid-cols-3 gap-1">
              {def.rent.map((r, i) => {
                const cur = owner && houses === i;
                return (
                  <span key={i} className={`rounded-lg border px-1 py-1 text-center ${cur ? 'border-[#2b2620] bg-[#F5C86E]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                    <span className="block text-[9.5px] font-black leading-tight text-[#2b2620]/70">{i === 5 ? '旅馆' : i === 0 ? '无房' : `${i} 栋房`}</span>
                    <span className="block text-[12px] font-black tabular-nums text-[#2b2620]">¥{r}</span>
                  </span>
                );
              })}
            </div>
            <p className="mt-1.5 text-[10.5px] font-bold leading-relaxed text-[#2b2620]/55">建房 ¥{def.houseCost}/栋（要集齐全套同色地，盖得均匀；4 栋换 1 旅馆）· 抵押可得 ¥{mortgage}，赎回付 ¥{unmortgage}（抵押价 +10%；付不起时会自动抵押）</p>
          </div>
        )}
        {/* 车站 / 公用 */}
        {def.kind === 'station' && (
          <div className="mt-2.5">
            <p className="text-[11px] font-black text-[#2b2620]/70">租金按持有的车站数</p>
            <div className="mt-1 grid grid-cols-4 gap-1">
              {[25, 50, 100, 200].map((r, i) => (
                <span key={r} className={`rounded-lg border px-1 py-1 text-center ${owner && ownStations === i + 1 ? 'border-[#2b2620] bg-[#F5C86E]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                  <span className="block text-[9.5px] font-black leading-tight text-[#2b2620]/70">{i + 1} 站</span>
                  <span className="block text-[12px] font-black tabular-nums text-[#2b2620]">¥{r}</span>
                </span>
              ))}
            </div>
          </div>
        )}
        {def.kind === 'utility' && (
          <div className="mt-2.5 rounded-xl border-2 border-[#C9A96A]/60 bg-white/80 px-2.5 py-1.5 text-[11.5px] font-bold leading-relaxed text-[#2b2620]/75">
            租金 = 骰点总和 × 4；同时有两处公用（电力公司 + 自来水厂）→ × 10{owner ? `（地契主持有 ${ownUtilities} 处公用）` : ''}
          </div>
        )}
        {TILE_NOTE[def.kind] && (
          <p className="mt-2.5 rounded-xl bg-[#F5E6C4] px-2.5 py-1.5 text-[11.5px] font-bold leading-relaxed text-[#4A4234]">{TILE_NOTE[def.kind]}</p>
        )}
        {here.length > 0 && (
          <p className="mt-2 text-[11px] font-bold text-[#2b2620]/60">在这格：{here.map((k) => nameOf(k)).join('、')}</p>
        )}
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">知道了</button>
      </div>
    </div>
  );
}

// ===================== v4.9.123 棋盘中央索引环（机主令「棋盘中间再添加几个，只留一小块空隙显示骰子」） =====================

/** 颜色组 → 区域名（索引环 8 个区域格按外圈所在边排布：下 江苏/浙江，左 西南/华中，上 华北/东北，右 一线/港澳） */
const GROUP_REGION: Record<string, string> = { brown: '江苏', lightblue: '浙江', teal: '西北', pink: '西南', orange: '华中', red: '华北', yellow: '东北', green: '一线', darkblue: '港澳' };
/** 索引环 7×7（v4.9.126 大地图：外环 13×13 后内环跟着放大）：四角 = 外圈四角的镜像，其余 20 格 =
 *  5 座车站 + 3 家公用 + 9 个同色区域总览 + 3 张税（按外圈所在边就近排布，点开看城市和主人）；中间 5×5 留给骰子 / 买地提示 / 资产榜。
 *  格号按名字查（monoTileIdx），core 挪位不漂移 */
const T = monoTileIdx;
const INNER_CELLS: Array<{ r: number; c: number; group?: string; tile?: number }> = [
  // 上排（左→右）：免费停车角镜像 / 华北 / 南站 / 东北 / 自来水厂 / 电信局 / 进监狱角镜像
  { r: 1, c: 1, tile: T('免费停车') }, { r: 1, c: 2, group: 'red' }, { r: 1, c: 3, tile: T('南站') }, { r: 1, c: 4, group: 'yellow' }, { r: 1, c: 5, tile: T('自来水厂') }, { r: 1, c: 6, tile: T('电信局') }, { r: 1, c: 7, tile: T('进监狱') },
  // 左列（上→下）：旅游税 / 华中 / 西站 / 发电厂 / 西南
  { r: 2, c: 1, tile: T('旅游税') }, { r: 3, c: 1, group: 'orange' }, { r: 4, c: 1, tile: T('西站') }, { r: 5, c: 1, tile: T('发电厂') }, { r: 6, c: 1, group: 'pink' },
  // 右列（上→下）：一线 / 北站 / 奢侈税 / 港澳 / 机场（公园就近点外圈那格）
  { r: 2, c: 7, group: 'green' }, { r: 3, c: 7, tile: T('北站') }, { r: 4, c: 7, tile: T('奢侈税') }, { r: 5, c: 7, group: 'darkblue' }, { r: 6, c: 7, tile: T('机场') },
  // 下排（左→右）：监狱角镜像 / 西北 / 浙江 / 东站 / 所得税 / 江苏 / 起点角镜像
  { r: 7, c: 1, tile: T('监狱 / 探访') }, { r: 7, c: 2, group: 'teal' }, { r: 7, c: 3, group: 'lightblue' }, { r: 7, c: 4, tile: T('东站') }, { r: 7, c: 5, tile: T('所得税') }, { r: 7, c: 6, group: 'brown' }, { r: 7, c: 7, tile: T('起点') },
];

/** 浅色底上用深字、深色底上用白字 */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#2b2620';
  const n = parseInt(m[1], 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? '#2b2620' : '#ffffff';
}

function InnerCell({ def, st, seats, onTap, style }: { def: (typeof INNER_CELLS)[number]; st: MonoBoardProps['st']; seats: MonoSeatInfo[]; onTap: () => void; style: CSSProperties }) {
  const seatOf = (k: string | undefined): MonoSeatInfo | null => (k ? seats.find((s) => s.key === k) ?? null : null);
  if (def.group) {
    const tiles = MONO_GROUP_TILES[def.group] ?? [];
    const color = GROUP_COLORS[def.group] ?? '#999';
    const region = GROUP_REGION[def.group] ?? def.group;
    return (
      <button
        type="button"
        onClick={onTap}
        data-testid="mono-inner-region"
        aria-label={`${region}区域`}
        style={style}
        className="mono-inner-cell flex flex-col overflow-hidden rounded-[6px] border border-white/90 bg-white/95 shadow-[0_1px_2px_rgba(43,38,32,0.14)] transition active:scale-95"
      >
        <span className="flex h-[11px] shrink-0 items-center justify-center" style={{ background: color }}>
          <span className="text-[8px] font-black leading-none" style={{ color: inkOn(color) }}>{region}</span>
        </span>
        <span className="flex min-h-0 flex-1 flex-col justify-center gap-[1px] px-[4px] py-[2px]">
          {tiles.map((t) => {
            const seat = seatOf(st.props[String(t)]?.owner);
            return (
              <span key={t} className="flex items-center gap-[2px] text-[7px] font-black leading-[1.15] text-[#2b2620]" data-testid="mono-inner-city">
                <span className="min-w-0 truncate">{monoTile(t).name}</span>
                <span className="ml-auto h-[7px] w-[7px] shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(43,38,32,0.15)]" style={{ background: seat?.color ?? 'rgba(43,38,32,0.10)' }} />
              </span>
            );
          })}
        </span>
      </button>
    );
  }
  const idx = def.tile ?? 0;
  const info = monoTile(idx);
  const icon = TILE_ICON[info.kind];
  const Icon = icon?.Icon;
  const corner = idx % MONO_JAIL_POS === 0;
  const owner = seatOf(st.props[String(idx)]?.owner);
  const label = TILE_SHORT[info.name] ?? info.name;
  return (
    <button
      type="button"
      onClick={onTap}
      data-testid="mono-inner-mirror"
      aria-label={label}
      className={`mono-inner-cell relative flex flex-col items-center justify-center overflow-hidden rounded-[6px] border border-white/90 text-center shadow-[0_1px_2px_rgba(43,38,32,0.14)] transition active:scale-95 ${corner ? 'mono-inner-corner' : ''}`}
      style={{ ...style, background: TILE_TINT[info.kind] ?? '#fff' }}
    >
      {Icon && <Icon className="h-[14px] w-[14px] shrink-0" style={{ color: icon.color }} strokeWidth={2.4} />}
      <span className="mt-[2px] w-full truncate px-[2px] text-[8px] font-black leading-[1.1] text-[#2b2620]">{label}</span>
      {info.kind === 'station' && (
        <span className="mt-[1px] flex items-center gap-[2px] text-[6.5px] font-black leading-none text-[#2b2620]/60">
          <span className="h-[6px] w-[6px] rounded-full border border-white" style={{ background: owner?.color ?? 'rgba(43,38,32,0.10)' }} />{owner ? owner.name : '无主'}
        </span>
      )}
    </button>
  );
}

/** 区域总览卡：这块同色地有哪些城市、各是谁的、有没有人快集齐 */
/** v4.9.125 机主令「建房入口显性化」：点「可以建房」弹出——列出现在能盖的地，一键盖 */
function BuildSheet({ st, tiles, onBuild, onClose }: { st: MonoBoardProps['st']; tiles: number[]; onBuild: (idx: number) => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-[45] flex items-end justify-center" role="dialog" aria-label="可以建房" data-testid="mono-build-sheet">
      <button type="button" aria-label="关闭" className="absolute inset-0 cursor-default bg-black/30" onClick={onClose} />
      <div className="mono-pop relative mb-[max(12px,env(safe-area-inset-bottom))] w-[92%] rounded-3xl border-[3px] border-[#2b2620] bg-[#FAF7EE] p-3 shadow-[4px_4px_0_rgba(43,38,32,0.4)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-[15px] font-black leading-tight">可以建房 <span className="ml-1 text-[10.5px] font-bold text-[#2b2620]/50">集齐同色地啦，盖房后租金翻倍</span></p>
          <button type="button" aria-label="关闭" data-testid="mono-build-close" onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white ring-1 ring-[#2b2620]/15"><X className="h-4 w-4" strokeWidth={2.6} /></button>
        </div>
        <div className="mt-2 flex flex-col gap-1.5">
          {tiles.map((idx) => {
            const def = monoTile(idx);
            const n = st.props[String(idx)]?.houses ?? 0;
            return (
              <div key={idx} className="flex items-center gap-2 rounded-2xl border-2 border-[#2b2620]/12 bg-white px-2.5 py-2" data-testid={`mono-build-item-${idx}`}>
                <span className="h-7 w-1.5 shrink-0 rounded-[3px]" style={{ background: def.group ? GROUP_COLORS[def.group] : '#ccc' }} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-black leading-tight">{def.name}</p>
                  <p className="text-[10px] font-bold text-[#2b2620]/55">{n === 0 ? '现在是空地' : n >= 5 ? '已是旅馆' : `已有 ${n} 栋房`} → {n >= 4 ? '升级成旅馆' : `盖第 ${n + 1} 栋房`}</p>
                </div>
                <button type="button" data-testid={`mono-build-now-${idx}`} disabled={n >= 5} onClick={() => onBuild(idx)} className="shrink-0 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] px-3 py-1.5 text-[12px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none disabled:opacity-40">
                  {n >= 5 ? '已满' : `盖一间 ¥${def.houseCost}`}
                </button>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-center text-[10px] font-bold text-[#2b2620]/45">同一组要均匀盖：哪栋房少先盖哪栋</p>
      </div>
    </div>
  );
}

function GroupSheet({ group, st, seats, onClose }: { group: string; st: MonoBoardProps['st']; seats: MonoSeatInfo[]; onClose: () => void }) {
  const tiles = MONO_GROUP_TILES[group] ?? [];
  const region = GROUP_REGION[group] ?? group;
  const color = GROUP_COLORS[group] ?? '#999';
  const nameOf = (k: string): string => seats.find((s) => s.key === k)?.name ?? '牌友';
  const ownerCount: Record<string, number> = {};
  for (const t of tiles) { const o = st.props[String(t)]?.owner; if (o) ownerCount[o] = (ownerCount[o] ?? 0) + 1; }
  const leader = Object.entries(ownerCount).sort((a, b) => b[1] - a[1])[0];
  return (
    <div className="absolute inset-0 z-[60] flex items-end justify-center bg-black/35" onClick={onClose}>
      <div className="mono-sheet-in no-scrollbar max-h-[70%] w-full max-w-[440px] overflow-y-auto rounded-t-3xl border-t-2 border-[#F0DDB0] bg-[#FAF7EE] px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-6px_20px_rgba(43,38,32,0.2)]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${region}区域`} data-testid="mono-group-sheet">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#2b2620]/20" />
        <div className="flex items-start gap-2.5">
          <span className="mt-1 h-10 w-3 shrink-0 rounded-full" style={{ background: color }} />
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-black leading-tight">{region}<span className="ml-1.5 text-[10.5px] font-black text-[#A0522D]">同色区域 · {tiles.length} 块地</span></p>
            <p className="mt-0.5 text-[11px] font-bold text-[#2b2620]/55">集齐这一色的全部城市才能建房；没房时整套租金翻倍</p>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-[#2b2620]/20 bg-white active:scale-95"><X className="h-4 w-4" strokeWidth={2.6} /></button>
        </div>
        <div className="mt-2 space-y-1.5">
          {tiles.map((t) => {
            const def = monoTile(t);
            const p = st.props[String(t)];
            const seat = p?.owner ? seats.find((s) => s.key === p.owner) : null;
            return (
              <div key={t} className="flex items-center gap-2 rounded-xl border-2 border-[#F0DDB0] bg-white/85 px-2.5 py-1.5" data-testid="mono-group-row">
                <span className="h-7 w-2 shrink-0 rounded-full" style={{ background: color }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-black leading-tight">{def.name}</span>
                  <span className="block text-[10px] font-bold text-[#2b2620]/50">标价 ¥{def.price}{p?.houses ? ` · ${p.houses === 5 ? '旅馆' : `${p.houses} 栋房`}` : ''}{p?.mortgaged ? ' · 已抵押' : ''}</span>
                </span>
                {seat ? (
                  <span className="flex shrink-0 items-center gap-1 text-[11px] font-black">
                    {seat.avatar ? <img src={seat.avatar} alt="" className="h-5 w-5 rounded-full object-cover" /> : <span className="h-5 w-5 rounded-full" style={{ background: seat.color }} />}
                    {seat.name}
                  </span>
                ) : (
                  <span className="shrink-0 rounded-full bg-[#2b2620]/8 px-2 py-[1px] text-[10px] font-black text-[#2b2620]/50">无主</span>
                )}
              </div>
            );
          })}
        </div>
        {leader && (
          <p className="mt-2 text-[11px] font-black text-[#A0522D]" data-testid="mono-group-leader">{nameOf(leader[0])} 已拿下 {leader[1]}/{tiles.length}{leader[1] === tiles.length ? '，已集齐！' : tiles.length - leader[1] === 1 ? '，只差一块' : ''}</p>
        )}
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-full border-2 border-[#E3B04B] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[0_3px_0_#E3B04B] transition active:scale-95">知道了</button>
      </div>
    </div>
  );
}

// ===================== v4.9.121 玩家间交易：交易面板 / 收到提议卡 =====================

/** 这笔交易对 who 的影响：得到的地能不能凑齐一套、给出的地会不会拆掉一套（AI 谈判 + 提示用） */
export function monoTradeEffects(st: MonoBoardProps['st'] | MonoState, who: string, gets: number[], gives: number[]): { getCompletesSet: boolean; giveBreaksSet: boolean } {
  const before = new Set(Object.entries(st.props).filter(([, v]) => v.owner === who).map(([k]) => Number(k)));
  const after = new Set(before);
  for (const t of gives) after.delete(t);
  for (const t of gets) after.add(t);
  const complete = (g: string, set: Set<number>): boolean => (MONO_GROUP_TILES[g] ?? []).every((t) => set.has(t));
  const groupsIn = (tiles: number[]): string[] => [...new Set(tiles.map((t) => monoTile(t).group).filter((g): g is string => !!g))];
  return {
    getCompletesSet: groupsIn(gets).some((g) => !complete(g, before) && complete(g, after)),
    giveBreaksSet: groupsIn(gives).some((g) => complete(g, before) && !complete(g, after)),
  };
}

/** AI 答不答应一笔交易（单机 / 联机共用）：按人设算账——到手价值 vs 给出价值、能否凑套 / 拆套、接完现金 */
function aiTradeAccept(st: MonoBoardProps['st'] | MonoState, prof: MonoProfile, tr: MonoTradeOffer): boolean {
  const giveValue = monoTradeSideValue(st as MonoState, tr.get);
  const getValue = monoTradeSideValue(st as MonoState, tr.give);
  const fx = monoTradeEffects(st, tr.to, tr.give.tiles, tr.get.tiles);
  return gameMonoTradeDecision(prof, {
    giveValue, getValue, getCompletesSet: fx.getCompletesSet, giveBreaksSet: fx.giveBreaksSet,
    myCashAfter: (st.players[tr.to]?.cash ?? 0) - tr.get.cash + tr.give.cash,
  });
}

/** 交易里能选的地：名下、没房、可买（有房的地要先卖房——本桌不支持手动卖房，所以直接不能选） */
function tradableTilesOf(st: MonoBoardProps['st'], owner: string): number[] {
  return Object.entries(st.props)
    .filter(([k, v]) => v.owner === owner && v.houses === 0 && monoTile(Number(k)).price != null)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);
}

/** 地块小胶囊（交易面板用）：色组色条 + 名字 + 标价/抵押；selected=已勾选 */
function TradeTileChip({ tile, st, selected, onToggle, disabled }: { tile: number; st: MonoBoardProps['st']; selected: boolean; onToggle: () => void; disabled?: boolean }) {
  const def = monoTile(tile);
  const p = st.props[String(tile)];
  const color = def.group ? GROUP_COLORS[def.group] : def.kind === 'station' ? '#5b7a9d' : '#16a085';
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={selected}
      className={`flex shrink-0 items-center gap-1 rounded-lg border-2 px-1.5 py-[3px] text-[10.5px] font-black transition active:scale-95 disabled:opacity-40 ${selected ? 'border-[#2b2620] bg-[#F5C86E]' : 'border-[#2b2620]/25 bg-white'}`}
    >
      <span className="h-3.5 w-1.5 shrink-0 rounded-sm" style={{ background: color }} />
      {def.name}
      {p?.mortgaged ? <span className="text-[9px] text-[#c0392b]">抵押</span> : <span className="text-[9px] font-bold text-[#2b2620]/50">¥{def.price}</span>}
    </button>
  );
}

function CashStepper({ label, value, max, color, onChange, testId }: { label: string; value: number; max: number; color: string; onChange: (v: number) => void; testId: string }) {
  const btn = 'grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 border-[#2b2620]/70 bg-white text-[13px] font-black leading-none transition active:scale-90 disabled:opacity-35';
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[10px] font-black" style={{ color }}>{label}</span>
      <button type="button" aria-label="减少现金" className={btn} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 50))}>−</button>
      <span className="min-w-[44px] text-center text-[12px] font-black tabular-nums" data-testid={testId}>¥{value}</span>
      <button type="button" aria-label="增加现金" className={btn} disabled={value + 50 > max} onClick={() => onChange(Math.min(max, value + 50))}>+</button>
      <span className="text-[9px] font-bold text-[#2b2620]/40">上限 {max}</span>
    </div>
  );
}

/** 发起交易面板：选对手 → 勾我要给的（现金 + 地）和我要的（现金 + 地）→ 发起 */
function TradeSheet({ st, seats, me, onClose, onSend }: {
  st: MonoBoardProps['st']; seats: MonoSeatInfo[]; me: MonoSeatInfo;
  onClose: () => void; onSend: (to: string, give: { cash: number; tiles: number[] }, get: { cash: number; tiles: number[] }) => void;
}) {
  const others = seats.filter((s) => !s.isMe && !s.out);
  const [to, setTo] = useState(others[0]?.key ?? '');
  const [giveTiles, setGiveTiles] = useState<number[]>([]);
  const [getTiles, setGetTiles] = useState<number[]>([]);
  const [giveCash, setGiveCash] = useState(0);
  const [getCash, setGetCash] = useState(0);
  const other = others.find((s) => s.key === to) ?? null;
  const mineTradable = tradableTilesOf(st, me.key);
  const otherTradable = tradableTilesOf(st, to);
  const giveValue = giveCash + giveTiles.reduce((s, t) => s + monoTileValue(st as MonoState, t), 0);
  const getValue = getCash + getTiles.reduce((s, t) => s + monoTileValue(st as MonoState, t), 0);
  const valid = !!other && (giveCash > 0 || getCash > 0 || giveTiles.length > 0 || getTiles.length > 0) && giveCash <= me.cash && getCash <= (other.cash ?? 0);
  const toggle = (arr: number[], set: (a: number[]) => void, t: number): void => set(arr.includes(t) ? arr.filter((x) => x !== t) : [...arr, t]);
  const hint = !other ? '桌上没有可交易的对手'
    : !valid && (giveCash > me.cash || getCash > other.cash) ? '现金超过上限'
      : giveValue === 0 && getValue === 0 ? '两边至少要选一样东西'
        : getValue > giveValue ? `你要的比你给出的多 ¥${getValue - giveValue}，对方可能不干`
          : giveValue > getValue ? `你让利 ¥${giveValue - getValue}，对方更容易答应` : '等价交换';
  return (
    <div className="absolute inset-0 z-[70] flex items-end justify-center bg-black/40" onClick={onClose}>
      <div
        className="mono-sheet-in no-scrollbar max-h-[86%] w-full max-w-[440px] overflow-y-auto rounded-t-3xl border-t-[3px] border-[#2b2620] bg-[#FAF7EE] px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-6px_20px_rgba(43,38,32,0.25)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="发起交易"
        data-testid="mono-trade-sheet"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[#2b2620]/20" />
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[17px] font-black leading-tight">和谁交易？</p>
            <p className="mt-0.5 text-[10.5px] font-bold text-[#2b2620]/50">只能在自己回合、掷骰前发起；对方答复前不能掷骰；有房的地要先卖房（本桌不能手动卖房）</p>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-[#2b2620]/20 bg-white active:scale-95"><X className="h-4 w-4" strokeWidth={2.6} /></button>
        </div>
        {/* 对手 */}
        <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto">
          {others.map((s) => (
            <button key={s.key} type="button" data-testid={`mono-trade-partner-${s.key}`} onClick={() => { setTo(s.key); setGetTiles([]); setGetCash(0); }}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border-2 py-[3px] pl-[3px] pr-2.5 transition active:scale-95 ${to === s.key ? 'border-[#2b2620] bg-[#F5E6C4]' : 'border-[#2b2620]/20 bg-white'}`}>
              {s.avatar ? <img src={s.avatar} alt="" className="h-6 w-6 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${s.color}` }} /> : <span className="grid h-6 w-6 place-items-center rounded-full bg-[#C6D97E] text-[10px] font-black" style={{ boxShadow: `0 0 0 2px ${s.color}` }}>{(s.name || '友').slice(0, 1)}</span>}
              <span className="text-left"><span className="block text-[11px] font-black leading-none">{s.name}</span><span className="block text-[9px] font-bold leading-tight text-[#A0522D]">¥{s.cash} · 地×{s.propCount}</span></span>
            </button>
          ))}
        </div>
        {/* 两栏 */}
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <div className="rounded-xl border-2 border-[#C9A96A]/60 bg-white/80 p-2" data-testid="mono-trade-give">
            <p className="text-[11.5px] font-black" style={{ color: me.color }}>我给出</p>
            <div className="mt-1.5"><CashStepper label="" value={giveCash} max={me.cash} color={me.color} onChange={setGiveCash} testId="mono-trade-give-cash" /></div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {mineTradable.length === 0 && <span className="text-[10px] font-bold text-[#2b2620]/35">你没有可以交易的地（有房的不行）</span>}
              {mineTradable.map((t) => <TradeTileChip key={t} tile={t} st={st} selected={giveTiles.includes(t)} onToggle={() => toggle(giveTiles, setGiveTiles, t)} />)}
            </div>
          </div>
          <div className="rounded-xl border-2 border-[#C9A96A]/60 bg-white/80 p-2" data-testid="mono-trade-get">
            <p className="text-[11.5px] font-black" style={{ color: other?.color ?? '#A0522D' }}>我要 {other?.name ?? ''}</p>
            <div className="mt-1.5"><CashStepper label="" value={getCash} max={other?.cash ?? 0} color={other?.color ?? '#A0522D'} onChange={setGetCash} testId="mono-trade-get-cash" /></div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {otherTradable.length === 0 && <span className="text-[10px] font-bold text-[#2b2620]/35">对方没有可以交易的地</span>}
              {otherTradable.map((t) => <TradeTileChip key={t} tile={t} st={st} selected={getTiles.includes(t)} onToggle={() => toggle(getTiles, setGetTiles, t)} />)}
            </div>
          </div>
        </div>
        <p className="mt-2 text-center text-[11px] font-black text-[#A0522D]" data-testid="mono-trade-hint">我给出 ¥{giveValue} ⇄ 我到手 ¥{getValue} · {hint}</p>
        <div className="mt-3 flex gap-2.5">
          <button type="button" onClick={onClose} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">取消</button>
          <button type="button" data-testid="mono-trade-send" disabled={!valid} onClick={() => { hapticCard(); onSend(to, { cash: giveCash, tiles: giveTiles }, { cash: getCash, tiles: getTiles }); }} className="flex-[1.4] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40">发起交易</button>
        </div>
      </div>
    </div>
  );
}

/** 对方发来的交易提议：接受 / 拒绝 */
function TradeOfferCard({ trade, st, seats, onAnswer }: { trade: MonoTradeOffer; st: MonoBoardProps['st']; seats: MonoSeatInfo[]; onAnswer: (accept: boolean) => void }) {
  const from = seats.find((s) => s.key === trade.from);
  const nameOf = (k: string): string => seats.find((s) => s.key === k)?.name ?? '牌友';
  const list = (part: { cash: number; tiles: number[] }): string[] => [...(part.cash > 0 ? [`¥${part.cash}`] : []), ...part.tiles.map((t) => `「${monoTile(t).name}」${st.props[String(t)]?.mortgaged ? '(抵押)' : ''}`)];
  const mine = list(trade.give);
  const theirs = list(trade.get);
  const fx = monoTradeEffects(st, trade.to, trade.give.tiles, trade.get.tiles);
  return (
    <div className="absolute inset-0 z-[80] flex items-center justify-center bg-black/45 px-6" onClick={() => onAnswer(false)}>
      <div className="mono-pop w-full max-w-[360px] rounded-3xl border-[3px] border-[#2b2620] bg-[#FAF7EE] p-4 shadow-[4px_4px_0_rgba(43,38,32,0.4)]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="交易提议" data-testid="mono-trade-offer">
        <div className="flex items-center gap-2">
          {from?.avatar ? <img src={from.avatar} alt="" className="h-9 w-9 rounded-full object-cover" style={{ boxShadow: `0 0 0 2px ${from.color}` }} /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black" style={{ boxShadow: `0 0 0 2px ${from?.color ?? '#666'}` }}>{(nameOf(trade.from) || '友').slice(0, 1)}</span>}
          <p className="text-[15px] font-black leading-tight">{nameOf(trade.from)} 想和你交易</p>
        </div>
        <div className="mt-3 space-y-1.5">
          <div className="rounded-xl border-2 border-[#1e8e4a]/50 bg-[#DFF5E4] px-2.5 py-1.5">
            <p className="text-[10px] font-black text-[#1e8e4a]">你得到</p>
            <p className="text-[12.5px] font-black leading-snug">{mine.length ? mine.join('、') : '什么都不给'}</p>
            {fx.getCompletesSet && <p className="mt-0.5 text-[10px] font-black text-[#1e8e4a]">★ 能帮你凑齐全套同色地</p>}
          </div>
          <div className="rounded-xl border-2 border-[#c0392b]/40 bg-[#FDE3E0] px-2.5 py-1.5">
            <p className="text-[10px] font-black text-[#c0392b]">你给出</p>
            <p className="text-[12.5px] font-black leading-snug">{theirs.length ? theirs.join('、') : '什么都不给'}</p>
            {fx.giveBreaksSet && <p className="mt-0.5 text-[10px] font-black text-[#c0392b]">⚠ 会拆掉你的一套同色地</p>}
          </div>
        </div>
        <div className="mt-3 flex gap-2.5">
          <button type="button" data-testid="mono-trade-decline" onClick={() => onAnswer(false)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-95 active:shadow-none">拒绝</button>
          <button type="button" data-testid="mono-trade-accept" onClick={() => { hapticWin(); onAnswer(true); }} className="flex-[1.3] rounded-full border-[2.5px] border-[#2b2620] bg-[#F5C86E] py-2.5 text-[13.5px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">接受交易</button>
        </div>
      </div>
    </div>
  );
}

/** monoCanBuild 的视图侧同口径判断（联机本地预检用；服务端才是权威） */
function monoCanBuildPublic(
  st: { props: Record<string, { owner: string; houses: number; mortgaged: boolean }> },
  rowId: string,
  tile: number,
): { ok: boolean } {
  const def = monoTile(tile);
  if (def.kind !== 'prop' || !def.group || !def.houseCost) return { ok: false };
  const p = st.props[String(tile)];
  if (!p || p.owner !== rowId || p.mortgaged || p.houses >= 5) return { ok: false };
  const group = MONO_GROUP_TILES[def.group] ?? [tile];
  if (!group.every((x) => st.props[String(x)]?.owner === rowId)) return { ok: false };
  // v4.9.121 同组有抵押地不能建房（先赎回）
  if (group.some((x) => st.props[String(x)]?.mortgaged)) return { ok: false };
  const minH = Math.min(...group.map((x) => st.props[String(x)]?.houses ?? 0));
  if (p.houses > minH) return { ok: false };
  return { ok: true };
}

/**
 * v4.9.125 机主令删掉底部日志条：牌局事件改以「系统行」进右侧聊天抽屉，和聊天按到达顺序排在一起。
 */
function useChatWithLog(lines: MonoChatLine[], log: ReadonlyArray<{ seq: number; text: string }>): MonoChatLine[] {
  const [out, setOut] = useState<MonoChatLine[]>([]);
  const seenChat = useRef(new Set<string>());
  const lastSeq = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    const add: MonoChatLine[] = [];
    const logs: MonoChatLine[] = [];
    for (const l of log) if (l.seq > lastSeq.current) { lastSeq.current = l.seq; logs.push({ id: `log-${l.seq}`, name: '', text: l.text, system: true }); }
    // 进场时日志里可能已有很多条：只带最近 3 条
    if (first.current && logs.length > 3) logs.splice(0, logs.length - 3);
    add.push(...logs);
    for (const l of lines) if (!seenChat.current.has(l.id)) { seenChat.current.add(l.id); add.push(l); }
    first.current = false;
    if (add.length > 0) setOut((o) => [...o, ...add].slice(-120));
  }, [lines, log]);
  return out;
}

/**
 * 大富翁分场景说话（v4.9.125 机主令「联机大富翁的 AI 冒话」）：看钱数流水决定「说什么场景」。
 * skipLocal：单机在买地 / 盖地的行动处已经直接说了，流水里跳过。
 */
function monoTalkScene(
  st: { players: Record<string, { cash: number }>; props: Record<string, { owner: string }> },
  f: MonoFlow,
  nameOf: (k: string) => string,
  tileName: (i: number) => string,
): { hint: string; weight: number; skipLocal?: boolean } | null {
  const cash = st.players[f.rowId]?.cash ?? 0;
  const tile = f.tile != null ? `「${tileName(f.tile)}」` : '';
  switch (f.kind) {
    case 'rent': {
      const owner = f.tile != null ? st.props[String(f.tile)]?.owner : undefined;
      return f.delta < 0
        ? { hint: `你刚踩到 ${owner ? nameOf(owner) : '别人'} 的 ${tile}，付了 ${-f.delta} 租金（剩 ${cash}）——吐槽房东 / 心疼一下（符合人设，一句话）`, weight: 0.75 }
        : { hint: `你刚收到 ${f.delta} 租金（现 ${cash}）——收租得意一下（符合人设，一句话）`, weight: 0.7 };
    }
    case 'buy': return { hint: `你刚花 ${-f.delta} 买下 ${tile}（剩 ${cash}）——宣言一下这块地以后要多赚（符合人设，一句话）`, weight: 0.6, skipLocal: true };
    case 'build': return { hint: `你刚在 ${tile} 盖了一栋房（花 ${-f.delta}）——得意一下（符合人设，一句话）`, weight: 0.6, skipLocal: true };
    case 'tax': return { hint: `你刚交了 ${-f.delta} 税——心疼一下（符合人设，一句话）`, weight: 0.5 };
    case 'card': return f.delta < 0 ? { hint: `你抽到一张卡，被扣了 ${-f.delta}——倒霉地感叹一下（符合人设，一句话）`, weight: 0.5 } : { hint: `你抽到一张卡，得了 ${f.delta}——走运地开心一下（符合人设，一句话）`, weight: 0.4 };
    case 'repair': return { hint: `你要付 ${-f.delta} 维修费——心疼一下（符合人设，一句话）`, weight: 0.5 };
    case 'bankrupt': return f.delta < 0 ? { hint: '你付不起钱，破产出局了——跟大家告别一下（符合人设，一句话）', weight: 0.9 } : { hint: '对手付不起钱破产了，TA 的资产归了你——得意一下（符合人设，一句话）', weight: 0.8 };
    case 'jail': return { hint: `你花了 ${-f.delta} 出狱——轻松一下（符合人设，一句话）`, weight: 0.5 };
    case 'mortgage': return { hint: `你手头紧，抵押了地换回 ${-f.delta}——苦笑一下（符合人设，一句话）`, weight: 0.5 };
    case 'unmortgage': return { hint: '你刚赎回了抵押的地——踏实一下（符合人设，一句话）', weight: 0.4 };
    case 'trade': return { hint: '你刚完成了一笔土地 / 现金交易——评价一下这笔买卖（符合人设，一句话）', weight: 0.5 };
    case 'go': return { hint: `你经过起点领了 ${f.delta} 工资——开心一下（符合人设，一句话）`, weight: 0.12 };
    default: return null;
  }
}

// ===================== 主 App =====================

/** 单机补陌生人 AI 的专属池：大富翁地产商 8 位（v4.9.119 与服务端共用 lib/games/stranger-pool 主题池） */
const STRANGER_POOL: StrangerProfile[] = THEMED_STRANGER_POOLS.monopoly ?? [];

export default function MonopolyApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  // v4.9.118 匹配陌生人人数（含我；联机匹配 + 单机补陌生人 AI 共用，按游戏记在本地）
  const [matchSize, setMatchSize] = useMatchSize('monopoly');
  // before=点匹配时 store 里的房间 id：浮层只在「房间 id 变了」（匹配成局落地）时才关，
  // 之前残留的已结束旧房不会让浮层刚打开就被关掉
  const [matchState, setMatchState] = useState<{ open: boolean; players: number; at: number; size: number; before: string | null } | null>(null);
  // v4.9.119 矮屏适配（机主令「667 高的手机棋盘区要滚动，可在高度不足时默认折叠聊天抽屉」）：
  // 视口高 < 760 默认收起聊天（点标题条展开），棋盘/掷骰钮一屏可见（单机/联机各自持有抽屉开合状态）
  // v4.9.119 快进（全游戏共用，localStorage game-fast）：AI 回合等待缩短 + AI 不冒话（LLM 短路走兜底）
  const [fast, setFast] = useState(false);
  useEffect(() => { setFast(readGameAiFast()); }, []);
  const monoToggleFast = useCallback(() => {
    setFast((v) => { const n = !v; writeGameAiFast(n); return n; });
  }, []);
  const aiReady = useMemo(() => soupAiReady(), [phase]);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 1900); }, []);

  useEffect(() => { setSound(localStorage.getItem('mono-sound') !== '0'); }, []);
  useEffect(() => {
    if (phase !== 'setup') return;
    void (async () => {
      try {
        const all = await listContacts();
        setCandidates(all.filter((c) => c.kind === 'char').slice(0, 12));
      } catch { /* 空 */ }
    })();
  }, [phase]);

  // ================= 联机 =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const [roomBusy, setRoomBusy] = useState(false);
  const [inviteSheet, setInviteSheet] = useState(false);
  const [aiSheet, setAiSheet] = useState(false);
  const monoRoom = gameRoom?.kind === 'monopoly' ? gameRoom : null;
  // 匹配成局（SSE 'matched' 落地 store）→ 关浮层
  useEffect(() => { if (matchState && gameRoom?.id && gameRoom.id !== matchState.before) setMatchState(null); }, [gameRoom?.id, matchState]);
  const mono = (monoRoom?.mono ?? null) as NonNullable<GameRoomView['mono']> | null;
  const monoChatRaw = useOnline((s) => (monoRoom ? s.msgs[`k:${monoRoom.id}`] ?? null : null));
  const monoChat = monoChatRaw ?? [];
  // 右侧聊天抽屉里的行（v4.9.125 机主令删掉底部日志条：牌局日志以系统行并入抽屉）
  const onlineChatLines: MonoChatLine[] = monoChat.map((m) => ({
    id: m.id, name: m.senderName || '牌友', text: m.content,
    system: m.kind === 'system' || m.senderKind === 'system',
    me: m.senderId === monoRoom?.members.find((x) => x.isMe)?.id,
    avatar: m.senderId ? monoRoom?.members.find((x) => x.id === m.senderId)?.avatar ?? null : null,
  }));
  const drawerLines = useChatWithLog(onlineChatLines, mono?.log ?? []);
  const [talks, setTalks] = useState<Record<string, MonoTalk>>({});
  const [onlineChatInput, setOnlineChatInput] = useState('');

  const monoRoomAction = useCallback(async (act: string, payload: Record<string, unknown> = {}) => {
    if (!monoRoom || roomBusy) return;
    setRoomBusy(true);
    try {
      const r = (await onlineApi.gameCall(act, { roomId: monoRoom.id, ...payload })) as { room?: GameRoomView };
      if (r?.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '操作失败');
    } finally {
      setRoomBusy(false);
    }
  }, [monoRoom, roomBusy, showToast]);

  const monoCreateRoom = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameCreate('monopoly');
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '建房失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  /** v4.9.118 匹配陌生人：按所选人数 matchSize 入队（同人数的玩家才成一桌；15s 凑不满按人数补 AI） */
  const monoMatch = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameMatch('monopoly', matchSize);
      if (r.room) { useOnline.getState().setGameRoom(r.room); showToast('匹配成功，开桌！'); }
      else setMatchState({ open: true, players: r.players ?? 1, at: Date.now(), size: r.size ?? matchSize, before: useOnline.getState().gameRoom?.id ?? null });
    } catch (e) {
      showToast((e as Error).message || '匹配失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast, matchSize]);
  const monoCancelMatch = useCallback(async () => {
    await onlineApi.gameCancelMatch('monopoly').catch(() => undefined);
    setMatchState(null);
  }, []);
  const monoToggleSound = useCallback(() => {
    setSound((v) => { const n = !v; try { localStorage.setItem('mono-sound', n ? '1' : '0'); } catch { /* 忽略 */ } return n; });
  }, []);

  // 断线自愈：15s 轮询 + 回到页面立刻拉权威房态
  const resyncRef = useRef(false);
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing') return;
    const resync = (): void => {
      if (resyncRef.current) return;
      resyncRef.current = true;
      void onlineApi.game()
        .then((r) => { if (r.room?.id === monoRoom.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined)
        .finally(() => { resyncRef.current = false; });
    };
    const iv = window.setInterval(resync, 15_000);
    const onVis = (): void => { if (document.visibilityState === 'visible') resync(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVis); };
  }, [monoRoom?.id, monoRoom?.status]);

  // 聊天消息 → 头像气泡
  const chatSeenRef = useRef(new Set<string>());
  useEffect(() => {
    if (!monoRoom) return;
    for (const m of monoChat.slice(-8)) {
      if (chatSeenRef.current.has(m.id)) continue;
      chatSeenRef.current.add(m.id);
      if (m.senderKind === 'ai' && m.senderId) {
        setTalks((t) => ({ ...t, [m.senderId]: { name: m.senderName, text: m.content, at: Date.now() } }));
      }
    }
  }, [monoRoom, monoChat]);

  // AI 归属代跑（出狱/建房/买地/掷骰）+ 看门狗
  const aiRanRef = useRef('');
  const watchRef = useRef('');
  const profileCache = useRef<Record<string, MonoProfile>>({});
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing' || !mono) return;
    const myAi = monoRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    const ai = myAi.find((a) => a.id === mono.turnRowId);
    if (ai) {
      const key = `${monoRoom.id}:${mono.turnSeq}:${mono.phase}`;
      if (aiRanRef.current !== key) {
        aiRanRef.current = key;
        const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
        const profOf = async (): Promise<MonoProfile> => {
          if (profileCache.current[ai.id]) return profileCache.current[ai.id];
          const p = await gameMonoProfile(member).catch(() => ({ style: 'normal' as const, label: '常规' }));
          profileCache.current[ai.id] = p;
          return p;
        };
        void (async () => {
          await sleep(fast ? 150 : 1000 + Math.random() * 900);
          const ps = mono.players[ai.id];
          if (!ps || ps.out) return;
          // 1) 出狱决策
          if (mono.phase === 'turn' && ps.jailTurns > 0) {
            const prof = await profOf();
            const plan = gameMonoJailPlan(prof, ps.jailTurns, ps.jailCards);
            if (plan !== 'roll') {
              await onlineApi.gameMonoJail(monoRoom.id, ai.id, plan).catch(() => undefined);
              await sleep(fast ? 80 : 600);
            }
          }
          // 2) 建房（挑一组里房最少的一块，只建一栋——服务端校验均匀）
          if (mono.phase === 'turn') {
            const prof = await profOf();
            if (gameMonoWantsBuild(prof, ps.cash, 200)) {
              for (const [k, pr] of Object.entries(mono.props)) {
                if (pr.owner !== ai.id || pr.houses >= 5 || pr.mortgaged) continue;
                const t = monoTile(Number(k));
                if (t.kind !== 'prop' || !t.group || !t.houseCost) continue;
                const group = MONO_GROUP_TILES[t.group] ?? [];
                const full = group.every((x) => mono.props[String(x)]?.owner === ai.id);
                const minH = Math.min(...group.map((x) => mono.props[String(x)]?.houses ?? 0));
                if (full && pr.houses <= minH && ps.cash >= t.houseCost) {
                  await onlineApi.gameMonoBuild(monoRoom.id, ai.id, Number(k)).catch(() => undefined);
                  await sleep(fast ? 100 : 700);
                  break;
                }
              }
            }
          }
          // 3) 买地 / 掷骰
          if (mono.phase === 'buy') {
            const t = monoTile(mono.buyTile ?? 0);
            const group = t.group ? MONO_GROUP_TILES[t.group] ?? [] : [];
            const groupOwned = group.filter((x) => mono.props[String(x)]?.owner === ai.id).length;
            const groupBlocked = group.some((x) => { const o = mono.props[String(x)]?.owner; return !!o && o !== ai.id; });
            const prof = await profOf();
            const want = gameMonoBuyDecision(prof, { price: t.price ?? 0, cash: ps.cash, groupOwned, groupTotal: group.length, groupBlocked });
            await onlineApi.gameMonoBuy(monoRoom.id, ai.id, want).catch(() => undefined);
          } else if (mono.phase === 'turn') {
            await onlineApi.gameMonoRoll(monoRoom.id, ai.id).catch(() => undefined);
          }
        })();
      }
    }
    // 看门狗（谁的浏览器先到点谁点；服务端权威 phaseAt 校验）
    const limit = MONO_PHASE_SECONDS[mono.phase] ?? 45;
    const leftMs = mono.phaseAt + limit * 1000 - Date.now();
    const wKey = `${monoRoom.id}:${mono.turnSeq}:${mono.phase}`;
    if (leftMs <= 0 && watchRef.current !== wKey) {
      watchRef.current = wKey;
      void onlineApi.gameMonoTimeup(monoRoom.id).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monoRoom, mono, fast]);

  // v4.9.121 我的 AI 座位收到交易提议 → 按人设算账答复（AI 归属谁的浏览器谁代答）
  const tradeKeyRef = useRef('');
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing' || !mono?.trade) return;
    const tr = mono.trade;
    const ai = monoRoom.members.find((m) => m.kind === 'ai' && m.mine && m.id === tr.to);
    if (!ai) return;
    const key = `${monoRoom.id}:${tr.id}`;
    if (tradeKeyRef.current === key) return;
    tradeKeyRef.current = key;
    const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
    void (async () => {
      await sleep(fast ? 120 : 900 + Math.random() * 700);
      if (!profileCache.current[ai.id]) profileCache.current[ai.id] = await gameMonoProfile(member).catch(() => ({ style: 'normal' as const, label: '常规' }));
      const accept = aiTradeAccept(mono, profileCache.current[ai.id], tr);
      await onlineApi.gameCall('monoTradeAnswer', { roomId: monoRoom.id, memberRowId: ai.id, accept }).catch(() => undefined);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monoRoom, mono?.trade, fast]);

  // 事件 → 我的 AI 按人设冒话（v4.9.125 分场景：看钱数流水——付租 / 收租 / 买地 / 盖房 / 交税 / 抽卡 / 破产 / 抵押 / 交易；快进时 LLM 短路直接返回空=不冒话）
  const aiFlowSeq = useRef<number | null>(null);
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'playing' || !mono) return;
    const flows = mono.flows ?? [];
    if (flows.length === 0) return;
    const f = flows[flows.length - 1];
    if (aiFlowSeq.current === null) { aiFlowSeq.current = f.seq; return; } // 进场时已有的流水不说话
    if (f.seq === aiFlowSeq.current) return;
    aiFlowSeq.current = f.seq;
    const myAi = monoRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0) return;
    const ai = myAi.find((m) => m.id === f.rowId);
    if (!ai) return;
    const scene = monoTalkScene(mono, f, (k) => monoRoom.members.find((m) => m.id === k)?.name ?? '对手', (i) => monoTile(i).name);
    if (!scene) return;
    if (Math.random() > (fast ? 0.12 : scene.weight)) return;
    const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
    void (async () => {
      const segs = await gameAiChatReply(member, {
        gameName: '大富翁',
        gameContext: `大富翁牌局最新事件：${mono.lastEvent}（我现金 ${mono.players[ai.id]?.cash ?? '?'}）。【此刻】${scene.hint}`,
        history: monoChat.slice(-16).map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' })),
        trigger: { name: '系统', text: mono.lastEvent, from: 'system' },
        roster: monoRoom.members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : '真人'}）`).join('、'),
      }, { replyCount: 1 }).catch(() => [] as string[]);
      if (segs.length > 0) {
        const res = await onlineApi.gameChatSendAi(monoRoom.id, ai.id, 'text', segs[0].slice(0, 40)).catch(() => null);
        if (res) useOnline.getState().appendMsg(res.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monoRoom, mono]);

  // 联机记档（一次性）
  const onlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!monoRoom || monoRoom.status !== 'ended') return;
    if (onlineRecordedRef.current === monoRoom.id) return;
    onlineRecordedRef.current = monoRoom.id;
    try {
      const result = (monoRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; netWorth?: number; props?: number; cash?: number }>; winnerName?: string };
      const myMember = monoRoom.members.find((m) => m.isMe);
      const mine = result.ranking?.find((x) => myMember && x.memberId === myMember.id);
      recordGameResult({
        kind: 'monopoly',
        rank: mine?.rank ?? 2,
        total: monoRoom.members.length,
        delta: (mine?.rank ?? 2) === 1 ? 10 + monoRoom.members.length * 3 : 2,
        outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: monoRoom.members.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: `联机 · 第 ${mine?.rank ?? '?'} 名 · 资产 ${mine?.netWorth ?? 0} · 地皮 ${mine?.props ?? 0} 块`,
      });
      // v4.9.124 机主令「也要记入记忆」：AI 牌友（有联系人的）把这局记进记忆库，下次聊天能想起来
      for (const m of monoRoom.members) {
        if (m.kind !== 'ai' || !m.localCharId) continue;
        const r = result.ranking?.find((x) => x.memberId === m.id);
        gameMemoryWrite({ id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot }, {
          gameName: '大富翁', ownerName: profile.name ?? undefined, roomId: monoRoom.id,
          summary: `这局大富翁我第 ${r?.rank ?? '?'} 名（资产 ${r?.netWorth ?? 0}、地皮 ${r?.props ?? 0} 块），赢家是 ${result.winnerName ?? '?'}`,
        });
      }
    } catch { /* 记档不影响结算 */ }
  }, [monoRoom, profile.name]);

  // ================= 联机房·等待大厅 =================
  if (monoRoom && monoRoom.status === 'waiting') {
    const seats = [...monoRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = monoRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    const canAdd = seats.length < matchSizeMax('monopoly');
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: monoRoom.id }).catch(() => undefined); }} aria-label="退出联机房" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">大富翁 · 联机房</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">2-{matchSizeMax('monopoly')} 人桌 · 孤家寡人自动补 AI</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Landmark className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-2 flex flex-col gap-2">
            {seats.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/70 bg-white/85 px-4 py-3">
                {m.avatar ? <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-black">{m.name}{m.isMe ? '（我）' : ''}</p>
                  <p className="text-[10px] font-bold text-[#2b2620]/45">{m.kind === 'ai' ? 'AI 牌友 · 按人设玩钱' : '同桌'}</p>
                </div>
                {m.userId === monoRoom.hostUserId && <span className="rounded-full bg-[#F5C86E] px-2 py-0.5 text-[10px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">房主</span>}
                {m.kind === 'ai' && iAmHost && (
                  <button type="button" onClick={() => { void monoRoomAction('removeMember', { memberRowId: m.id }); }} className="rounded-full border-2 border-[#2b2620]/20 px-2 py-0.5 text-[10px] font-black text-[#2b2620]/50 active:scale-95">请离桌</button>
                )}
              </div>
            ))}
          </div>
          <div className="relative mt-4 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法 · 五步看懂</span>
            <ol className="mt-1 flex flex-col gap-1 text-[12px] font-bold leading-relaxed text-[#4A4234]">
              <li>[一] 起步：每人 1500，掷两颗骰子顺时针走，经过起点领 200</li>
              <li>[二] 买地：停在无主地皮可以按标价买下（不买不拍卖）</li>
              <li>[三] 收租：踩别人地要付租金；房子/旅馆越多租越贵</li>
              <li>[四] 建房：集齐全套同色地才能盖房，要盖得均匀；4 栋换 1 旅馆</li>
              <li>[五] 破产：付不起自动卖房→抵押，还不行就出局；撑到最后就是赢家</li>
              <li className="text-[#A0522D]">双骰再掷一次；三连双骰直接坐牢（蹲牢不收租）</li>
            </ol>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => setInviteSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97]">
              <Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />邀请好友
            </button>
            <button type="button" disabled={!iAmHost || !canAdd || roomBusy} onClick={() => setAiSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97] disabled:opacity-40">
              <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />拉 AI 牌友
            </button>
          </div>
          {iAmHost ? (
            <button type="button" data-testid="mono-online-start" disabled={roomBusy} onClick={() => { hapticCard(); void onlineApi.gameStart(monoRoom.id, matchSize).then((r) => { if (r.room) useOnline.getState().setGameRoom(r.room); }).catch((e: Error) => showToast(e.message || '开局失败')); }} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
              <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />开始对局（{seats.length} 人在桌{seats.length < matchSize ? ` · 补到 ${matchSize} 人桌` : ''}）
            </button>
          ) : (
            <p className="mt-3 text-center text-[12px] font-bold text-[#2b2620]/50">等房主开局…</p>
          )}
          {toast && <Toast text={toast} />}
        </div>
        {inviteSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setInviteSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">邀请好友进房</p>
              <div className="mt-3 flex flex-col gap-2">
                {(useOnline.getState().friends ?? []).map((f) => (
                  <button key={f.userId} type="button" onClick={() => { void onlineApi.gameInvite(monoRoom.id, f.userId).then(() => showToast(`已邀请 ${f.nickname || '好友'}`)).catch(() => showToast('邀请失败')); setInviteSheet(false); }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {f.avatar ? <img src={f.avatar} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(f.nickname || '友').slice(0, 1)}</span>}
                    <span className="flex-1 truncate text-[13.5px] font-black">{f.nickname || f.userId.slice(-6)}</span>
                    <Send className="h-4 w-4 text-[#C88A18]" strokeWidth={2.3} />
                  </button>
                ))}
                {(useOnline.getState().friends ?? []).length === 0 && <p className="py-6 text-center text-[12px] font-bold text-[#2b2620]/45">还没有联机好友——去联机大厅加好友后再来</p>}
              </div>
            </div>
          </div>
        )}
        {aiSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setAiSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">拉 AI 牌友上桌（按人设玩钱）</p>
              <div className="mt-3 flex flex-col gap-2">
                {candidates.map((c) => (
                  <button key={c.id} type="button" disabled={roomBusy} onClick={() => {
                    hapticCard();
                    void onlineApi.gameAddAi(monoRoom.id, {
                      name: displayNameOf(c, 'wx') || c.name,
                      avatar: avatarFor(c, 'wx'),
                      persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                      customRules: c.customRules, relation: c.relation, occupation: c.occupation,
                      gender: c.gender, age: c.age, region: c.region, nickname: c.nickname,
                      localCharId: c.id,
                    }).then(() => showToast('AI 牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {avatarFor(c, 'wx') ? <img src={avatarFor(c, 'wx') ?? ''} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                      <span className="block truncate text-[10.5px] font-bold text-[#2b2620]/45">{c.persona?.slice(0, 26) ?? ''}</span>
                    </span>
                    <span className="rounded-full bg-[#F5C86E] px-2.5 py-1 text-[11px] font-black text-[#5b4212]">上桌</span>
                  </button>
                ))}
                {candidates.length === 0 && (
                  <button type="button" onClick={() => {
                    void onlineApi.gameAddAi(monoRoom.id, { name: STRANGER_POOL[Math.floor(Math.random() * STRANGER_POOL.length)].name, persona: STRANGER_POOL[Math.floor(Math.random() * STRANGER_POOL.length)].persona }).then(() => showToast('陌生人牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="mt-1 w-full rounded-2xl border-2 border-dashed border-[#C9A96A] bg-white/70 py-3 text-[13px] font-black">
                    没有联系人角色——拉一位陌生人牌友上桌
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ================= 联机房·对局 =================
  if (monoRoom && monoRoom.status === 'playing' && mono) {
    const members = [...monoRoom.members].sort((a, b) => a.seat - b.seat);
    const myMember = members.find((m) => m.isMe) ?? null;
    const seatColorOfKey = (key: string): string => {
      const idx = members.findIndex((m) => m.id === key);
      return SEAT_COLORS[Math.max(0, idx) % SEAT_COLORS.length];
    };
    const seatOf = (m: { id: string; name: string; avatar: string; isMe: boolean; kind: string }): MonoSeatInfo => ({
      key: m.id, name: m.isMe ? (profile.name?.trim() || m.name || '你') : m.name, avatar: m.isMe && profile.avatar ? profile.avatar : (m.avatar || null), color: seatColorOfKey(m.id), isMe: m.isMe, isAi: m.kind === 'ai',
      cash: mono.players[m.id]?.cash ?? 0, pos: mono.players[m.id]?.pos ?? 0, out: mono.players[m.id]?.out ?? false,
      jailTurns: mono.players[m.id]?.jailTurns ?? 0, jailCards: mono.players[m.id]?.jailCards ?? 0,
      propCount: mono.players[m.id]?.propCount ?? 0, netWorth: mono.players[m.id]?.netWorth ?? 0,
      isTurn: mono.turnRowId === m.id && !mono.players[m.id]?.out,
    });
    const seats = members.map(seatOf);
    const meSeat = myMember ? seatOf(myMember) : { key: 'me', name: '你', avatar: profile.avatar, isMe: true, isAi: false, color: SEAT_COLORS[0], cash: 0, pos: 0, out: false, jailTurns: 0, jailCards: 0, propCount: 0, netWorth: 0, isTurn: false } as MonoSeatInfo;
    const myTurnNow = !!myMember && mono.turnRowId === myMember.id && !mono.players[myMember.id]?.out;
    const avatarById = new Map(members.map((m) => [m.id, m.avatar]));
    const chatLines = onlineChatLines;
    return (
      <MonoBoard
        st={mono}
        seats={seats}
        me={meSeat}
        deadlineMs={mono.phaseAt + (MONO_PHASE_SECONDS[mono.phase] ?? 45) * 1000}
        myTurn={myTurnNow}
        busy={roomBusy}
        talks={talks}
        sound={sound}
        onToggleSound={monoToggleSound}
        fast={fast}
        onToggleFast={monoToggleFast}
        drawer={(
          <GameSideChat
            lines={drawerLines as SideChatLine[]}
            input={onlineChatInput}
            onInput={setOnlineChatInput}
            theme="paper"
            testidPrefix="mono"
            placeholder="牌桌聊天…"
            fabBottom={14}
            onSend={() => {
              if (!onlineChatInput.trim() || !myMember) return;
              const text = onlineChatInput.trim().slice(0, 60);
              void onlineApi.gameChatSend(monoRoom.id, 'text', text).then((r) => {
                useOnline.getState().appendMsg(r.message);
                setTalks((t) => ({ ...t, [myMember.id]: { name: profile.name?.trim() || '你', text: text.slice(0, 20), at: Date.now() } }));
                setOnlineChatInput('');
              }).catch(() => undefined);
            }}
          />
        )}
        onBack={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: monoRoom.id }).catch(() => undefined); }}
        onRoll={() => { sndThud(gate); void monoRoomAction('monoRoll', { memberRowId: myMember?.id }); }}
        onBuy={(want) => { if (want) sndWcScore(gate); void monoRoomAction('monoBuy', { memberRowId: myMember?.id, want }); }}
        onBuild={(tile) => { sndWcFlip(gate); void monoRoomAction('monoBuild', { memberRowId: myMember?.id, tile }); }}
        onJail={(how) => void monoRoomAction('monoJail', { memberRowId: myMember?.id, how })}
        onMortgage={(tile, how) => void monoRoomAction(how === 'mortgage' ? 'monoMortgage' : 'monoUnmortgage', { memberRowId: myMember?.id, tile })}
        onTrade={(to, give, get) => void monoRoomAction('monoTrade', { memberRowId: myMember?.id, to, giveCash: give.cash, giveTiles: give.tiles, getCash: get.cash, getTiles: get.tiles })}
        onTradeAnswer={(accept) => void monoRoomAction('monoTradeAnswer', { memberRowId: myMember?.id, accept })}
        onTradeCancel={() => void monoRoomAction('monoTradeCancel', { memberRowId: myMember?.id })}
      />
    );
  }

  // ================= 联机房·结算 =================
  if (monoRoom && monoRoom.status === 'ended') {
    const result = (monoRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number; netWorth?: number; props?: number; cash?: number }>; winnerName?: string };
    const myMember = monoRoom.members.find((m) => m.isMe);
    const myRank = result.ranking?.find((x) => myMember && x.memberId === myMember.id)?.rank ?? 0;
    return (
      <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
        <ConfettiBurst burst={myRank === 1 ? 1 : 0} />
        <div className="wc-in w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><Landmark className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
            <div>
              <p className="text-[16px] font-black">{myRank === 1 ? '你没破产，笑到最后！' : '你破产离场…'}</p>
              <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">最后的赢家：{result.winnerName || '?'}</p>
            </div>
          </div>
          <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F5E6C4] p-3.5 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
            <p className="text-[12px] font-black text-[#5b4212]">名次（按破产先后）</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {(result.ranking ?? []).map((r) => (
                <div key={r.memberId} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2" data-testid="mono-online-rank-row">
                  <span className="text-[13.5px] font-black">{r.rank}. {r.name}{myMember && r.memberId === myMember.id ? '（我）' : ''}</span>
                  <span className="text-[10.5px] font-black text-[#A0522D]">资产 {r.netWorth ?? 0} · 地皮 {r.props ?? 0}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => { hapticCard(); void monoRoomAction('restart'); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
              <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
            </button>
            <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: monoRoom.id }).catch(() => undefined); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">退出</button>
          </div>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 单机（局内） =================
  return (
    <LocalGame
      phase={phase}
      setPhase={setPhase}
      candidates={candidates}
      picked={picked}
      setPicked={setPicked}
      profile={profile}
      aiReady={aiReady}
      gate={gate}
      showToast={showToast}
      toast={toast}
      sound={sound}
      setSound={setSound}
      closeApp={closeApp}
      onCreateRoom={() => { hapticCard(); void monoCreateRoom(); }}
      onMatch={() => { hapticCard(); void monoMatch(); }}
      roomBusy={roomBusy}
      matchSize={matchSize}
      onMatchSize={setMatchSize}
      fast={fast}
      onToggleFast={monoToggleFast}
      overlay={matchState?.open ? (
        <GameMatchOverlay
          gameName="大富翁"
          players={matchState.players}
          startedAt={matchState.at}
          target={matchState.size}
          kind="monopoly"
          myAvatar={profile.avatar || undefined}
          myName={profile.name || undefined}
          onCancel={() => void monoCancelMatch()}
        />
      ) : null}
    />
  );
}

// ===================== 单机对局 =====================

interface LocalGameProps {
  phase: 'setup' | 'play';
  setPhase: (p: 'setup' | 'play') => void;
  candidates: ContactRecord[];
  picked: string[];
  setPicked: (v: string[]) => void;
  profile: { name?: string | null; avatar?: string | null };
  aiReady: boolean;
  gate: () => boolean;
  showToast: (m: string) => void;
  toast: string;
  sound: boolean;
  setSound: (v: boolean) => void;
  closeApp: () => void;
  onCreateRoom: () => void;
  onMatch: () => void;
  roomBusy: boolean;
  /** v4.9.118 匹配陌生人人数（含我）：联机匹配 + 单机补陌生人 AI 共用 */
  matchSize: number;
  onMatchSize: (n: number) => void;
  /** v4.9.119 快进（全游戏共用开关）：AI 回合等待缩短 + AI 不冒话 */
  fast: boolean;
  onToggleFast: () => void;
  /** 覆盖层（匹配等待浮层），渲染在开局页根节点里 */
  overlay?: React.ReactNode;
}

interface LocalPlayer { id: string; name: string; avatar: string | null; contact?: ContactRecord }

function LocalGame(p: LocalGameProps) {
  const { phase, setPhase, candidates, picked, setPicked, profile, aiReady, gate, showToast, toast, sound, setSound, closeApp, onCreateRoom, onMatch, roomBusy, matchSize, onMatchSize, fast, onToggleFast, overlay } = p;
  const maxOpponents = matchSizeMax('monopoly') - 1;
  const [players, setPlayers] = useState<LocalPlayer[]>([]);
  const [st, setSt] = useState<MonoState | null>(null);
  const [burst, setBurst] = useState(0);
  const [talks, setTalks] = useState<Record<string, MonoTalk>>({});
  const [chat, setChat] = useState<MonoChatLine[]>([]);
  // v4.9.125 删掉底部日志条：牌局日志以系统行并入右侧聊天抽屉
  const localDrawerLines = useChatWithLog(chat, st?.log ?? []);
  const [chatInput, setChatInput] = useState('');
  // v4.9.119 矮屏默认折叠聊天抽屉（视口高 < 760）
  const [end, setEnd] = useState<{ win: boolean } | null>(null);
  const [deadline, setDeadline] = useState(0);
  const busyRef = useRef(false);
  const stRef = useRef<MonoState | null>(null);
  stRef.current = st;
  const profileCache = useRef<Record<string, MonoProfile>>({});

  const nameMap = useCallback((): Record<string, string> => {
    const m: Record<string, string> = { me: profile.name?.trim() || '你' };
    for (const pl of players) m[pl.id] = pl.name;
    return m;
  }, [players, profile.name]);

  /** 拷贝一份状态跑 core 函数（core 原地改） */
  const apply = useCallback((fn: (s: MonoState) => void): void => {
    const cur = stRef.current;
    if (!cur) return;
    const s = JSON.parse(JSON.stringify(cur)) as MonoState;
    monoNameResolver((id) => nameMap()[id] ?? id);
    fn(s);
    stRef.current = s;
    setSt(s);
  }, [nameMap]);

  const settleIfOver = useCallback((): boolean => {
    const s = stRef.current;
    if (!s) return false;
    const winner = monoWinner(s);
    if (!winner) return false;
    setEnd({ win: winner === 'me' });
    setBurst((b) => b + 1);
    if (winner === 'me') { sndConfetti(gate); hapticWin(); } else { sndThud(gate); }
    try {
      const ranking = monoRanking(s, (id) => nameMap()[id] ?? id);
      const mine = ranking.find((r) => r.rowId === 'me');
      recordGameResult({
        kind: 'monopoly',
        rank: mine?.rank ?? 2,
        total: players.length,
        delta: mine?.rank === 1 ? 10 + players.length * 3 : 2,
        outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: players.filter((x) => x.id !== 'me').map((x) => ({ name: x.name, avatar: x.avatar || undefined })),
        note: `单机 · 第 ${mine?.rank ?? '?'} 名 · 资产 ${mine?.netWorth ?? 0} · 地皮 ${mine?.props ?? 0} 块`,
      });
      // v4.9.124 记入记忆：联系人扮演的 AI 牌友记住这局
      for (const pl of players) {
        if (pl.id === 'me' || !pl.contact) continue;
        const r = ranking.find((x) => x.rowId === pl.id);
        gameMemoryWrite({ id: pl.id, name: pl.name, localCharId: pl.contact.id, snapshot: { persona: pl.contact.persona, background: pl.contact.background, expressStyle: pl.contact.expressStyle, occupation: pl.contact.occupation, gender: pl.contact.gender, age: pl.contact.age, region: pl.contact.region, relation: pl.contact.relation, nickname: pl.contact.nickname } }, {
          gameName: '大富翁', ownerName: profile.name ?? undefined, roomId: null,
          summary: `这局大富翁我第 ${r?.rank ?? '?'} 名（资产 ${r?.netWorth ?? 0}、地皮 ${r?.props ?? 0} 块），赢家是 ${nameMap()[winner] ?? '?'}`,
        });
      }
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [players, nameMap, gate, profile.name]);

  /** 开局：matchStrangers=按所选人数 size 补陌生人 AI 到 size 人桌（含我；挑好的 AI 牌友优先上桌，
   *  先用大富翁专属 4 位路人，不够再从通用路人池补——v4.9.118 人数放开后 12 人桌也补得齐）。
   * v4.9.126 机主令「单机『再来一局』会缩桌」：记住这一桌是怎么凑的（人数 + 补进来的路人），再来一局原桌重开 */
  const lastTableRef = useRef<{ size: number; names: string[]; strangers: StrangerProfile[] } | null>(null);
  const startGame = useCallback((matchStrangers: boolean, size = matchSize, reuse = false) => {
    const aiPlayers: LocalPlayer[] = picked
      .map((cid) => candidates.find((c) => c.id === cid))
      .filter((c): c is ContactRecord => !!c)
      .map((c) => ({ id: `ai-${c.id}`, name: displayNameOf(c, 'wx') || c.name, avatar: avatarFor(c, 'wx'), contact: c }));
    if (matchStrangers) {
      // v4.9.119：先抽大富翁主题池（地产商 8 位）再回落通用池（16 位）——12 人桌也不出编号名
      const want = Math.max(1, Math.min(matchSizeMax('monopoly'), Math.round(size) || matchSize) - 1);
      // v4.9.126 机主令「单机『再来一局』会缩桌」：reuse=true 时沿用上一局补进来的同一批路人——人数不变、对手不变
      const names = aiPlayers.map((x) => x.name);
      const prev = reuse ? lastTableRef.current : null;
      const strangers = prev && prev.size === size && prev.names.every((n) => names.includes(n)) ? prev.strangers : pickStrangersFor('monopoly', want - aiPlayers.length, names);
      lastTableRef.current = { size, names, strangers };
      for (const st0 of strangers) {
        aiPlayers.push({ id: `ai-s-${aiPlayers.length}-${st0.name}`, name: st0.name, avatar: null, contact: { id: `stranger-${st0.name}`, kind: 'char', name: st0.name, persona: st0.persona, expressStyle: st0.expressStyle, occupation: st0.occupation } as unknown as ContactRecord });
      }
    } else {
      lastTableRef.current = null;
    }
    const me: LocalPlayer = { id: 'me', name: profile.name?.trim() || '你', avatar: profile.avatar ?? null };
    const ps = [me, ...aiPlayers];
    if (ps.length < 2) { showToast(`至少要一位对手（AI 牌友或匹配陌生人 AI 开 ${size} 人桌）`); return; }
    setPlayers(ps);
    const map: Record<string, string> = {};
    for (const pl of ps) map[pl.id] = pl.name;
    monoNameResolver((id) => map[id] ?? id);
    const init = monoInit(ps.map((x) => x.id));
    stRef.current = init;
    setSt(init);
    setTalks({});
    setChat([]);
    setEnd(null);
    setDeadline(0);
    busyRef.current = false;
    profileCache.current = {};
    setPhase('play');
  }, [picked, candidates, profile.name, profile.avatar, setPhase, showToast, matchSize]);

  const toggleSound = useCallback(() => {
    const n = !sound;
    setSound(n);
    try { localStorage.setItem('mono-sound', n ? '1' : '0'); } catch { /* 忽略 */ }
  }, [sound, setSound]);

  /** AI 按人设冒话（单机走 callSoupLlm 人设提示词；LLM 挂了=沉默） */
  // v4.9.124 机主令「AI 需要根据人设记忆上下文和游戏内容来」：单机也走 gameAiChatReply（人设 + 记忆召回 + 牌局事件 + 牌桌聊天记录）
  const chatRef = useRef<MonoChatLine[]>([]);
  chatRef.current = chat;
  const aiSay = useCallback(async (pl: LocalPlayer, event: string, hint?: string): Promise<string> => {
    if (!aiReady || !pl.contact) return '';
    try {
      const member: GameAiMemberLite = {
        id: pl.id, name: pl.name, localCharId: pl.contact.id,
        snapshot: { persona: pl.contact.persona, background: pl.contact.background, expressStyle: pl.contact.expressStyle, occupation: pl.contact.occupation, gender: pl.contact.gender, age: pl.contact.age, region: pl.contact.region, relation: pl.contact.relation, nickname: pl.contact.nickname },
      };
      const segs = await gameAiChatReply(member, {
        gameName: '大富翁',
        gameContext: `大富翁牌局最新事件：${event}（我现金 ${stRef.current?.players[pl.id]?.cash ?? '?'}）${hint ? `。【此刻】${hint}` : ''}`,
        history: chatRef.current.filter((m) => !m.system).slice(-16).map((m) => ({ name: m.name, text: m.text, from: (m.me ? 'user' : 'ai') as 'ai' | 'user' | 'system' })),
        trigger: { name: '系统', text: event, from: 'system' as const },
        roster: players.map((x) => `${x.name}（${x.id === 'me' ? '机主' : 'AI牌友'}）`).join('、'),
      }, { replyCount: 1 });
      return segs[0] ? segs[0].slice(0, 24) : '';
    } catch { /* 沉默 */ }
    return '';
  }, [aiReady, players]);

  const say = useCallback((pl: LocalPlayer, text: string): void => {
    setTalks((t) => ({ ...t, [pl.id]: { name: pl.name, text, at: Date.now() } }));
    setChat((c) => [...c, { id: `l${Date.now()}`, name: pl.name, text, avatar: pl.avatar }]);
  }, []);

  // 钱数流水 → AI 分场景冒话（v4.9.125：付租 / 收租 / 交税 / 抽卡 / 破产 / 抵押 / 交易…；买地 / 盖房在行动处已经直接说）
  const localFlowSeq = useRef(0);
  useEffect(() => {
    if (!st || fast) return;
    const flows = st.flows ?? [];
    if (flows.length === 0) return;
    const f = flows[flows.length - 1];
    if (f.seq === localFlowSeq.current) return;
    localFlowSeq.current = f.seq;
    const pl = players.find((x) => x.id === f.rowId);
    if (!pl) return;
    const scene = monoTalkScene(st, f, (k) => nameMap()[k] ?? '对手', (i) => monoTile(i).name);
    if (!scene || scene.skipLocal) return;
    if (Math.random() > scene.weight) return;
    void (async () => { const line = await aiSay(pl, stRef.current?.lastEvent ?? '', scene.hint); if (line) say(pl, line); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, fast, players]);

  // ---- AI 回合驱动 ----
  useEffect(() => {
    if (phase !== 'play' || !st || end || st.phase === 'over') return;
    const cur = players.find((x) => x.id === st.turnRowId);
    if (!cur || cur.id === 'me' || st.players[cur.id]?.out) return;
    if (busyRef.current) return;
    busyRef.current = true;
    void (async () => {
      await sleep(fast ? 150 : 900 + Math.random() * 900);
      const s = stRef.current;
      if (!s || s.turnRowId !== cur.id) { busyRef.current = false; return; }
      const member: GameAiMemberLite = { id: cur.id, name: cur.name, localCharId: cur.contact?.id ?? null, snapshot: (cur.contact ?? {}) as Record<string, unknown> };
      if (!profileCache.current[cur.id]) {
        profileCache.current[cur.id] = await gameMonoProfile(member).catch(() => ({ style: 'normal' as const, label: '常规' }));
      }
      const prof = profileCache.current[cur.id];
      const ps = s.players[cur.id];
      if (ps.jailTurns > 0 && s.phase === 'turn') {
        const plan = gameMonoJailPlan(prof, ps.jailTurns, ps.jailCards);
        if (plan !== 'roll') { apply((x) => { void monoLeaveJail(x, cur.id, plan); }); await sleep(fast ? 80 : 500); }
      }
      const s2 = stRef.current;
      if (!s2) { busyRef.current = false; return; }
      if (s2.phase === 'turn' && gameMonoWantsBuild(prof, s2.players[cur.id].cash, 200)) {
        for (const [k, pr] of Object.entries(s2.props)) {
          if (pr.owner !== cur.id || pr.houses >= 5 || pr.mortgaged) continue;
          const t = monoTile(Number(k));
          if (t.kind !== 'prop' || !t.group || !t.houseCost) continue;
          const group = MONO_GROUP_TILES[t.group] ?? [];
          const full = group.every((x) => s2.props[String(x)]?.owner === cur.id);
          const minH = Math.min(...group.map((x) => s2.props[String(x)]?.houses ?? 0));
          if (full && pr.houses <= minH && s2.players[cur.id].cash >= t.houseCost) {
            apply((x) => { void monoBuild(x, cur.id, Number(k)); });
            if (!fast) {
              const line = await aiSay(cur, `我在「${t.name}」盖了第 ${pr.houses + 1} 栋房（花 ${t.houseCost}）`);
              if (line) say(cur, line);
            }
            await sleep(fast ? 100 : 700);
            break;
          }
        }
      }
      const s3 = stRef.current;
      if (!s3) { busyRef.current = false; return; }
      if (s3.phase === 'buy' && s3.turnRowId === cur.id) {
        const t = monoTile(s3.buyTile ?? 0);
        const group = t.group ? MONO_GROUP_TILES[t.group] ?? [] : [];
        const groupOwned = group.filter((x) => s3.props[String(x)]?.owner === cur.id).length;
        const groupBlocked = group.some((x) => { const o = s3.props[String(x)]?.owner; return !!o && o !== cur.id; });
        const want = gameMonoBuyDecision(prof, { price: t.price ?? 0, cash: s3.players[cur.id].cash, groupOwned, groupTotal: group.length, groupBlocked });
        apply((x) => { void monoBuy(x, cur.id, want); });
        if (want && !fast) {
          const line = await aiSay(cur, `我花 ${t.price} 买下了「${t.name}」`);
          if (line) say(cur, line);
        }
      } else if (s3.phase === 'turn' && s3.turnRowId === cur.id) {
        apply((x) => { void monoRoll(x, cur.id); });
        sndThud(gate);
        const ev = stRef.current?.lastEvent ?? '';
        if (!fast && Math.random() < 0.4) {
          const line = await aiSay(cur, ev || '我掷了骰子');
          if (line) say(cur, line);
        }
      }
      const s4 = stRef.current;
      if (s4 && s4.phase !== 'buy' && s4.turnRowId === cur.id) {
        apply((x) => { void monoAutoAdvance(x); });
      }
      busyRef.current = false;
      if (settleIfOver()) return;
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st, end, players, fast]);

  // ---- v4.9.121 AI 答复交易提议（找我的由我点按钮；找 AI 的按人设算账，稍等一下再答） ----
  const tradeKeyRef = useRef('');
  useEffect(() => {
    if (phase !== 'play' || !st?.trade || end) return;
    const tr = st.trade;
    if (tr.to === 'me') return;
    const key = `${tr.id}:${tr.from}:${tr.to}`;
    if (tradeKeyRef.current === key) return;
    tradeKeyRef.current = key;
    const cur = players.find((x) => x.id === tr.to);
    if (!cur) return;
    void (async () => {
      await sleep(fast ? 120 : 900 + Math.random() * 700);
      const s = stRef.current;
      if (!s || !s.trade || s.trade.id !== tr.id) return;
      const member: GameAiMemberLite = { id: cur.id, name: cur.name, localCharId: cur.contact?.id ?? null, snapshot: (cur.contact ?? {}) as Record<string, unknown> };
      if (!profileCache.current[cur.id]) profileCache.current[cur.id] = await gameMonoProfile(member).catch(() => ({ style: 'normal' as const, label: '常规' }));
      const accept = aiTradeAccept(s, profileCache.current[cur.id], tr);
      apply((x) => { void monoTradeAnswer(x, tr.to, accept); });
      if (!fast) {
        const line = await aiSay(cur, accept ? `我答应了 ${nameMap()[tr.from] ?? 'TA'} 的交易` : `我拒绝了 ${nameMap()[tr.from] ?? 'TA'} 的交易提议`);
        if (line) say(cur, line);
      }
      settleIfOver();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st?.trade, end, players, fast]);

  // ---- 我的环节计时（turn 45s / buy 20s；超时系统代掷/代不买） ----
  useEffect(() => {
    if (phase !== 'play' || !st || end || st.phase === 'over') { setDeadline(0); return; }
    const myTurn = st.turnRowId === 'me' && !st.players.me?.out;
    if (myTurn) setDeadline(st.phaseAt + (MONO_PHASE_SECONDS[st.phase] ?? 45) * 1000);
    else setDeadline(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, st?.turnSeq, st?.phase, st?.turnRowId, end]);

  useEffect(() => {
    if (!deadline) return;
    const iv = window.setInterval(() => {
      if (Date.now() < deadline - 250) return;
      window.clearInterval(iv);
      const s = stRef.current;
      if (s && s.turnRowId === 'me' && !s.players.me?.out) {
        apply((x) => {
          const moved = monoAutoMove(x);
          void monoAutoAdvance(x);
          void moved;
        });
        setChat((c) => [...c, { id: `t${Date.now()}`, name: '系统', text: '时间到——系统替你走了这步', system: true }]);
      }
      setDeadline(0);
    }, 500);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline]);

  /** 我发牌桌聊天 → 随机一位活着的 AI 按人设回一句 */
  const sendChat = useCallback(() => {
    if (!chatInput.trim()) return;
    const text = chatInput.trim().slice(0, 60);
    setChat((c) => [...c, { id: `m${Date.now()}`, name: '你', text, me: true, avatar: profile.avatar ?? null }]);
    setTalks((t) => ({ ...t, me: { name: '你', text: text.slice(0, 20), at: Date.now() } }));
    setChatInput('');
    const alive = players.filter((x) => x.id !== 'me' && !stRef.current?.players[x.id]?.out);
    if (alive.length === 0) return;
    if (fast) return;
    const ai = alive[Math.floor(Math.random() * alive.length)];
    void (async () => {
      await sleep(700 + Math.random() * 700);
      const line = await aiSay(ai, `牌桌上机主对大家说：「${text}」`);
      if (line) say(ai, line);
    })();
  }, [chatInput, players, profile.avatar, aiSay, say, fast]);

  // ================= 开局页 =================
  if (phase === 'setup') {
    const toggle = (cid: string): void => {
      setPicked(picked.includes(cid) ? picked.filter((x) => x !== cid) : picked.length >= maxOpponents ? picked : [...picked, cid]);
    };
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="大富翁，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">大富翁</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">掷骰 · 买地 · 收租 · 谁先破产？</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Landmark className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 联机入口 */}
          <div className="relative mt-2 rounded-2xl border-2 border-[#e67e22]/70 bg-[#FDF0E3] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#e67e22] px-3 py-[2px] text-[11px] font-black text-white ring-1 ring-[#2b2620]">联机对战</span>
            <p className="mt-1 text-[11.5px] font-bold leading-relaxed text-[#4A4234]">拉好友同桌 / 拉自己的 AI 角色按人设玩钱 / 匹配陌生人（按所选人数成桌，15 秒凑不满自动补 AI 开局）。只有你一个人也直接开局。</p>
            {/* v4.9.118 人数选择（联机匹配 + 下方单机「匹配陌生人 AI」共用） */}
            <MatchSizePicker kind="monopoly" tone="paper" value={matchSize} onChange={onMatchSize} className="mt-2.5 rounded-xl border border-dashed border-[#e67e22]/60 bg-white/60 px-2.5 py-2" />
            <div className="mt-2.5 flex gap-2">
              <button type="button" data-testid="mono-online-create" disabled={roomBusy} onClick={onCreateRoom} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Swords className="mr-1 inline h-3.5 w-3.5 text-[#e67e22]" strokeWidth={2.3} />创建联机房
              </button>
              <button type="button" data-testid="mono-online-match" disabled={roomBusy} onClick={onMatch} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />匹配陌生人
              </button>
            </div>
          </div>

          {/* 玩法卡 */}
          <div className="relative mt-3.5 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">🎲 五步看懂</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>[一] 起步：每人 1500，掷两颗骰子顺时针走，经过起点领 200</li>
              <li>[二] 买地：停在无主地皮可按标价买下（本桌不买不拍卖）</li>
              <li>[三] 收租：踩别人的地付租金，房子/旅馆越多越贵</li>
              <li>[四] 建房：集齐全套同色地才能盖房，要盖得均匀；4 栋换 1 旅馆</li>
              <li>[五] 破产：付不起自动卖房→抵押，仍不够就出局；撑到最后赢</li>
              <li>🎲 双骰再掷一次；三连双骰直接坐牢（蹲牢不收租）</li>
            </ol>
          </div>

          {/* AI 牌友 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">邀请 AI 牌友（1-{maxOpponents} 位 · 按人设玩钱）</p>
          <div className="grid grid-cols-2 gap-2">
            {candidates.map((c) => {
              const on = picked.includes(c.id);
              const av = avatarFor(c, 'wx');
              return (
                <button key={c.id} type="button" onClick={() => toggle(c.id)} className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left transition active:scale-[0.98] ${on ? 'border-[#2b2620] bg-white shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                  {av ? <img src={av} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 text-[11px] font-black ${on ? 'border-[#2b2620] bg-[#F5C86E] text-[#2b2620]' : 'border-[#2b2620]/25 text-transparent'}`}>{on ? '✓' : '+'}</span>
                </button>
              );
            })}
          </div>
          {candidates.length === 0 && <p className="py-4 text-center text-[11.5px] font-bold text-[#2b2620]/45">没有 AI 角色联系人也没关系——上方选好人数，直接点下方「匹配陌生人 AI」开局</p>}

          <button type="button" data-testid="mono-match" onClick={() => startGame(true)} className="mt-4 w-full rounded-full border-2 border-[#2b2620] bg-white py-3 text-[15px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none">
            <Users className="mr-1.5 inline h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />匹配陌生人 AI（{Math.max(matchSize, picked.length + 1)} 人桌）
          </button>
          <button type="button" data-testid="mono-start" onClick={() => startGame(false)} disabled={picked.length === 0} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
            <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />和挑好的牌友开局（{picked.length + 1} 人桌）
          </button>
        </div>
        {toast && <Toast text={toast} />}
        {overlay}
      </div>
    );
  }

  // ================= 单机牌局 =================
  if (!st || players.length === 0) return null;
  const nameOfLocal = (id: string): string => nameMap()[id] ?? id;
  const seatOfLocal = (pl: LocalPlayer, i: number): MonoSeatInfo => ({
    key: pl.id, name: pl.id === 'me' ? (profile.name?.trim() || '你') : pl.name, avatar: pl.id === 'me' ? (profile.avatar ?? pl.avatar) : pl.avatar, color: SEAT_COLORS[i % SEAT_COLORS.length], isMe: pl.id === 'me', isAi: pl.id !== 'me',
    cash: st.players[pl.id]?.cash ?? 0, pos: st.players[pl.id]?.pos ?? 0, out: st.players[pl.id]?.out ?? false,
    jailTurns: st.players[pl.id]?.jailTurns ?? 0, jailCards: st.players[pl.id]?.jailCards ?? 0,
    propCount: Object.values(st.props).filter((x) => x.owner === pl.id && !x.mortgaged).length,
    netWorth: 0,
    isTurn: st.turnRowId === pl.id && !st.players[pl.id]?.out,
  });
  const seats = players.map(seatOfLocal);
  const meSeat = seatOfLocal(players[0], 0);

  return (
    <>
      <MonoBoard
        st={st}
        seats={seats}
        me={meSeat}
        deadlineMs={deadline}
        myTurn={st.turnRowId === 'me' && !st.players.me?.out}
        talks={talks}
        sound={sound}
        onToggleSound={toggleSound}
        fast={fast}
        onToggleFast={onToggleFast}
        drawer={<GameSideChat lines={localDrawerLines as SideChatLine[]} input={chatInput} onInput={setChatInput} onSend={sendChat} theme="paper" testidPrefix="mono" placeholder="牌桌聊天…" fabBottom={14} />}
        onBack={() => { setPhase('setup'); setEnd(null); stRef.current = null; setSt(null); }}
        onRoll={() => { sndThud(gate); apply((x) => { void monoRoll(x, 'me'); void monoAutoAdvance(x); }); if (!settleIfOver()) { const ev = stRef.current?.lastEvent ?? ''; void ev; } }}
        onBuy={(want) => { if (want) sndWcScore(gate); apply((x) => { void monoBuy(x, 'me', want); void monoAutoAdvance(x); }); }}
        onBuild={(tile) => { sndWcFlip(gate); apply((x) => { const r = monoBuild(x, 'me', tile); if (!r.ok) showToast(r.err); }); }}
        onJail={(how) => apply((x) => { const r = monoLeaveJail(x, 'me', how); if (!r.ok) showToast(r.err); })}
        onMortgage={(tile, how) => { if (how === 'mortgage') sndWcScore(gate); apply((x) => { const r = how === 'mortgage' ? monoMortgage(x, 'me', tile) : monoUnmortgage(x, 'me', tile); if (!r.ok) showToast(r.err); }); }}
        onTrade={(to, give, get) => apply((x) => { const r = monoTradePropose(x, 'me', to, give, get); if (!r.ok) showToast(r.err); })}
        onTradeAnswer={(accept) => { if (accept) sndWcScore(gate); apply((x) => { void monoTradeAnswer(x, 'me', accept); }); }}
        onTradeCancel={() => apply((x) => { void monoTradeCancel(x, 'me'); })}
      />
      {/* 结算 */}
      {end && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="wc-in w-full max-w-[360px]">
            <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><Landmark className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
              <div>
                <p className="text-[16px] font-black">{end.win ? '你没破产，笑到最后！' : '你破产离场…'}</p>
                <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">共 {st.round} 轮</p>
              </div>
            </div>
            <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F5E6C4] p-3.5 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <p className="text-[12px] font-black text-[#5b4212]">名次（按破产先后）</p>
              <div className="mt-2 flex flex-col gap-1.5">
                {monoRanking(st, nameOfLocal).map((r) => (
                  <div key={r.rowId} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2" data-testid="mono-local-rank-row">
                    <span className="text-[13.5px] font-black">{r.rank}. {r.name}{r.rowId === 'me' ? '（我）' : ''}</span>
                    <span className="text-[10.5px] font-black text-[#A0522D]">资产 {r.netWorth} · 地皮 {r.props}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 flex gap-2.5">
              <button type="button" data-testid="mono-replay" onClick={() => { const lt = lastTableRef.current; startGame(!!lt, lt?.size ?? matchSize, true); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
                <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局{lastTableRef.current ? `（${picked.length + 1 + lastTableRef.current.strangers.length} 人原桌）` : ''}
              </button>
              <button type="button" onClick={() => { setPhase('setup'); setEnd(null); stRef.current = null; setSt(null); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回开局页</button>
            </div>
          </div>
        </div>
      )}
      {toast && <Toast text={toast} />}
      <style>{monoCss}</style>
    </>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full border-2 border-[#2b2620] bg-white px-4 py-2 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)]">
      {text}
    </div>
  );
}

const monoCss = `
${SIDE_CHAT_CSS}
@keyframes mono-bubble-kf { 0% { transform: translateY(4px) scale(0.85); opacity: 0; } 12% { transform: translateY(0) scale(1); opacity: 1; } 88% { opacity: 1; } 100% { opacity: 0; } }
@keyframes mono-turn-kf { 0%, 100% { box-shadow: 0 0 0 0 rgba(245,198,110,0.75); } 50% { box-shadow: 0 0 0 7px rgba(245,198,110,0); } }
@keyframes mono-pulse-kf { 0%, 100% { box-shadow: 3px 3px 0 rgba(43,38,32,0.85), 0 0 0 0 rgba(245,198,110,0.7); } 50% { box-shadow: 3px 3px 0 rgba(43,38,32,0.85), 0 0 0 10px rgba(245,198,110,0); } }
@keyframes mono-in-kf { from { transform: translateY(10px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
/* v4.9.120 美化：正在买的地用外描金边脉冲（整格淡染层会盖住 inset 阴影，改 outline 画在最上层） */
@keyframes mono-hot-kf { 0%, 100% { outline-color: #F5C86E; } 50% { outline-color: #e67e22; } }
@keyframes mono-sheet-kf { from { transform: translateY(28px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
/* 骰子落桌：翻滚一圈弹入 */
@keyframes mono-die-kf { 0% { transform: rotate(-300deg) scale(0.5); opacity: 0; } 55% { transform: rotate(12deg) scale(1.12); opacity: 1; } 78% { transform: rotate(-5deg) scale(0.96); } 100% { transform: rotate(0) scale(1); } }
/* 棋子到达新格：从上方落下压扁再回弹 */
@keyframes mono-token-kf { 0% { transform: translateY(-10px) scale(1.4); } 55% { transform: translateY(0) scale(0.85); } 100% { transform: none; } }
@keyframes mono-token-live-kf { 0%, 100% { box-shadow: 0 0 0 1.5px #fff, 0 1px 2px rgba(43,38,32,0.35), 0 0 0 2px rgba(245,198,110,0.95); } 50% { box-shadow: 0 0 0 1.5px #fff, 0 1px 2px rgba(43,38,32,0.35), 0 0 0 6px rgba(245,198,110,0); } }
@keyframes mono-cash-up-kf { 0% { transform: scale(1); color: #A0522D; } 30% { transform: scale(1.35); color: #1e8e4a; } 100% { transform: scale(1); color: #A0522D; } }
@keyframes mono-cash-down-kf { 0% { transform: translateX(0); color: #A0522D; } 20% { transform: translateX(-2px); color: #c0392b; } 40% { transform: translateX(2px); color: #c0392b; } 60% { transform: translateX(-1.5px); color: #c0392b; } 80% { transform: translateX(1px); color: #c0392b; } 100% { transform: translateX(0); color: #A0522D; } }
@keyframes mono-pop-kf { 0% { transform: scale(0.6); opacity: 0; } 60% { transform: scale(1.15); opacity: 1; } 100% { transform: scale(1); } }
.wc-in { animation: mono-in-kf 0.35s ease-out both; }
.mono-bubble { animation: mono-bubble-kf 6.5s ease-out both; }
.mono-turn { animation: mono-turn-kf 1.2s ease-in-out infinite; }
.mono-pulse { animation: mono-pulse-kf 1.15s ease-in-out infinite; }
/* v4.9.118 棋盘美化：木纹暖底 + 正在买的地脉冲 + 骰子落桌 + 抵押斜纹；v4.9.120 木纹加深 + 内圈金线 + 外框硬阴影 */
.mono-board { background: repeating-linear-gradient(90deg, #E3CD92 0 6px, #EFDCAE 6px 13px, #E8D39B 13px 19px), #F5E6C4; box-shadow: 4px 4px 0 rgba(43,38,32,0.3), inset 0 0 0 1.5px rgba(201,169,106,0.95); }
.mono-hot { animation: mono-hot-kf 0.9s ease-in-out infinite; z-index: 2; outline: 2.5px solid #F5C86E; outline-offset: -2.5px; }
.mono-die { animation: mono-die-kf 0.5s cubic-bezier(.2,.9,.3,1.15) both; }
.mono-sheet-in { animation: mono-sheet-kf 0.22s ease-out both; }
.mono-mortgaged { background: repeating-linear-gradient(135deg, rgba(43,38,32,0.06) 0 4px, rgba(43,38,32,0.17) 4px 8px); }
/* v4.9.121 钱数浮动数字：从格子里冒出来向上飘散 */
@keyframes mono-float-kf { 0% { transform: translateY(6px) scale(0.7); opacity: 0; } 18% { transform: translateY(-4px) scale(1.05); opacity: 1; } 70% { opacity: 1; } 100% { transform: translateY(-30px) scale(1); opacity: 0; } }
.mono-float { animation: mono-float-kf 1.7s ease-out both; }
/* 中央：暖光 + 细点纹理 */
.mono-center { background: #FFFFFF; }
.mono-token { border-radius: 9999px; box-shadow: 0 0 0 1.5px #fff, 0 0 0 2.5px rgba(43,38,32,0.85); animation: mono-token-kf 0.26s cubic-bezier(.2,.9,.3,1.2) both; }
.mono-token-live { animation: mono-token-kf 0.26s cubic-bezier(.2,.9,.3,1.2) both, mono-token-live-kf 1s ease-in-out 0.3s infinite; }
.mono-cash-up { animation: mono-cash-up-kf 0.9s ease-out both; }
.mono-cash-down { animation: mono-cash-down-kf 0.8s ease-out both; }
.mono-pop { animation: mono-pop-kf 0.35s cubic-bezier(.2,.9,.3,1.2) both; }

/* ===== v4.9.122 可爱风：去掉重黑描边，按钮改软阴影 + 糖果底边；棋盘换奶油底；头像棋子 ===== */
.mono-root .border-\\[\\#2b2620\\] { border-color: rgba(43,38,32,0.14); }
.mono-root .mono-die { border-color: #2b2620; }
.mono-root button[class*="bg-[#F5C86E]"] { border-color: #E3B04B; border-width: 2px; box-shadow: 0 3px 0 #E3B04B, 0 4px 10px rgba(227,176,75,0.35); }
.mono-root button[class*="bg-[#F5C86E]"]:active { box-shadow: 0 1px 0 #E3B04B, 0 2px 6px rgba(227,176,75,0.3); }
.mono-root button.bg-white[class*="shadow-["] { border-color: rgba(43,38,32,0.12); box-shadow: 0 2px 0 #E9E1D2, 0 3px 8px rgba(43,38,32,0.08); }
.mono-root button[class*="bg-[#EFE7F8]"] { border-color: rgba(43,38,32,0.12); box-shadow: 0 2px 0 #D9CDEE, 0 3px 8px rgba(43,38,32,0.08); }
.mono-root .mono-board { background: #FBEFD3; border-color: #F0CF8E; box-shadow: 0 6px 16px rgba(43,38,32,0.12), inset 0 0 0 1.5px rgba(255,255,255,0.75); }
.mono-root .mono-center { background: #FFFFFF; box-shadow: inset 0 0 0 3px #FFF6DC, inset 0 0 18px rgba(201,169,106,0.18); }
.mono-root .mono-mortgaged { background: repeating-linear-gradient(135deg, rgba(120,100,80,0.07) 0 4px, rgba(120,100,80,0.17) 4px 8px); }
.mono-token { display: grid; place-items: center; overflow: hidden; border-radius: 9999px; box-shadow: 0 0 0 1.5px #fff, 0 1px 2px rgba(43,38,32,0.35); }
.mono-halo { filter: blur(2px); animation: mono-halo-kf 1.2s ease-in-out infinite; }
/* v4.9.125 可以建房的格子：金色描边呼吸闪烁 */
.mono-buildable { animation: mono-buildable-kf 1.2s ease-in-out infinite; }
@keyframes mono-buildable-kf { 0%,100% { box-shadow: 0 0 0 0 rgba(245,166,35,0), 0 1px 2px rgba(43,38,32,0.14); } 50% { box-shadow: 0 0 0 3px rgba(245,166,35,0.9), 0 1px 2px rgba(43,38,32,0.14); } }
@keyframes mono-halo-kf { 0%, 100% { transform: scale(0.9); opacity: 0.5; } 50% { transform: scale(1.12); opacity: 0.95; } }

/* ===== v4.9.126 机主令「大富翁界面再美化一下，毛玻璃风格、毛玻璃胶囊风格」+「棋盘可以上下变大一点」 ===== */
/* 底：奶油 → 天蓝 → 蜜桃 的柔光渐变 + 两团晕染——玻璃要有东西可磨才好看 */
.idm-paper.mono-root, .dark .idm-paper.mono-root, html.dark .idm-paper.mono-root {
  background-color: #F7F2E9;
  background-image:
    radial-gradient(58% 40% at 10% 6%, rgba(255, 212, 160, 0.62) 0%, rgba(255, 212, 160, 0) 70%),
    radial-gradient(54% 38% at 94% 24%, rgba(160, 208, 255, 0.60) 0%, rgba(160, 208, 255, 0) 70%),
    radial-gradient(60% 34% at 50% 102%, rgba(255, 238, 206, 0.75) 0%, rgba(255, 238, 206, 0) 72%),
    linear-gradient(180deg, #FCF7EE 0%, #EFF5FC 56%, #FBEFE6 100%);
}
/* 毛玻璃胶囊：顶栏圆钮 / 计时胶囊 / 对手小卡 / 我的面板 */
.mono-root .mono-glass { background: rgba(255,255,255,0.52); border: 1px solid rgba(255,255,255,0.86); box-shadow: inset 0 1px 0 rgba(255,255,255,0.92), 0 6px 16px rgba(70,52,30,0.10); -webkit-backdrop-filter: blur(16px) saturate(1.6); backdrop-filter: blur(16px) saturate(1.6); }
.mono-root .mono-glass-strong { background: rgba(255,255,255,0.74); }
.mono-root .mono-glass-gold { background: linear-gradient(180deg, rgba(255,232,160,0.94) 0%, rgba(250,214,120,0.86) 100%); border-color: rgba(255,255,255,0.92); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 16px rgba(196,146,40,0.22); }
.mono-root .mono-glass-red { background: linear-gradient(180deg, rgba(255,120,120,0.94) 0%, rgba(240,80,80,0.9) 100%); border-color: rgba(255,255,255,0.9); color: #fff; box-shadow: inset 0 1px 0 rgba(255,255,255,0.6), 0 6px 16px rgba(192,57,43,0.25); }
/* 棋盘：一整块磨砂玻璃，格子浮在上面 */
.mono-root .mono-board { background: rgba(255,253,248,0.60); border: 1.5px solid rgba(255,255,255,0.88); box-shadow: 0 22px 44px rgba(80,60,40,0.16), inset 0 1px 0 rgba(255,255,255,0.95); -webkit-backdrop-filter: blur(18px) saturate(1.5); backdrop-filter: blur(18px) saturate(1.5); }
.mono-root button[data-testid^="mono-tile-"] { border-color: rgba(255,255,255,0.95); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(43,38,32,0.10); }
.mono-root .mono-center { background: rgba(255,255,255,0.80); border-color: rgba(255,255,255,0.9); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 2px 8px rgba(70,52,30,0.08); }
.mono-root .mono-inner-cell { border-color: rgba(255,255,255,0.95); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(43,38,32,0.10); }
/* 操作区按钮：毛玻璃胶囊（金 / 白 / 紫），不再有硬底边 */
.mono-root button[class*="bg-[#F5C86E]"] { background: linear-gradient(180deg, rgba(255,232,160,0.94) 0%, rgba(250,214,120,0.88) 100%); border: 1.5px solid rgba(255,255,255,0.92); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 14px rgba(196,146,40,0.24); -webkit-backdrop-filter: blur(14px) saturate(1.6); backdrop-filter: blur(14px) saturate(1.6); }
.mono-root button[class*="bg-[#F5C86E]"]:active { box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 2px 6px rgba(196,146,40,0.2); }
.mono-root button.bg-white[class*="shadow-["] { background: rgba(255,255,255,0.60); border: 1.5px solid rgba(255,255,255,0.9); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 14px rgba(43,38,32,0.10); -webkit-backdrop-filter: blur(14px) saturate(1.6); backdrop-filter: blur(14px) saturate(1.6); }
.mono-root button[class*="bg-[#EFE7F8]"] { background: rgba(239,231,248,0.78); border: 1.5px solid rgba(255,255,255,0.9); box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 6px 14px rgba(43,38,32,0.10); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
/* 掷骰钮脉冲：硬阴影 → 金色光环 */
@keyframes mono-pulse-kf { 0%, 100% { box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 0 0 0 rgba(245,198,110,0.75), 0 6px 14px rgba(196,146,40,0.24); } 50% { box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 0 0 10px rgba(245,198,110,0), 0 6px 14px rgba(196,146,40,0.24); } }
`;
