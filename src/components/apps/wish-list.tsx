'use client';

/**
 * 愿望清单 App（v4.9.71 新建 · 情侣共享版）。
 *
 * 产品主线（机主原话：「共享愿望清单——一起加愿望、完成打卡点亮、完成度汇成星图」）：
 * - 一起加愿望：快速添加愿望并标记提出人（我提的 / TA 提的）；「让 TA 提一个」从内置 36 条
 *   愿望池按情侣语气随机挑一条记为 TA 提的（不调 LLM，纯本地常量池，已提过的去重）；
 * - 完成打卡点亮：愿望卡点「打卡」→ 星图上对应星星由暗星轮廓「点亮」为金色光星
 *   （点亮 pop 动效 + 爆发光环 + 上行琶音音效），记录完成时间与完成人；再点「撤销」
 *   可撤销误点（误点保护）；点亮后可补写一句完成感想 + 改完成人；
 * - 完成度汇成星图：顶部固定高星空卡——每条完成愿望点亮一颗金色星（位置按 id 哈希
 *   伪随机稳定散布、越新点亮越大越亮），未完成愿望为暗星轮廓；完成度大数字（12/18）
 *   + 完成率 + 顶部双胶囊（左「我和 TA 的星图」/ 右「已点亮 n/n」）+ 底部进度条；
 * - 分类筛选胶囊（全部 / 我提的 / TA提的 / 进行中 / 已完成，带计数）+ 毛玻璃愿望卡列表
 *   （提出人头像位、愿望文本、完成徽+时间、打卡按钮、右上删除小按钮二次确认）；
 * - 顶部统计行：总愿望 / 已完成 / 完成率 三胶囊；底部悬浮「+」胶囊 → 底部弹层添加
 *   （textarea + 提出人切换胶囊「我提的/TA提的」+ 提交）；右上角「玩法」胶囊说明面板
 *   含点亮音效开关；
 * - 排序：未完成在前按创建时间倒序，已完成沉底按点亮时间倒序。
 *
 * 存储：localStorage 'wish-list-v1'（JSON { items }），读写全程 try/catch 兜底，
 * 每条记录逐字段校验归一（normalizeItem），坏数据静默丢弃不炸整表。
 * 我/TA 头像与名字跟随全局档案（不随账号 ID）：我 = 联机 platformAvatar/platformName
 * > 设置资料 profile > 情侣空间档案 meName/meAvatar；TA = 情侣空间档案 taName/taAvatar
 * > 联系人里第一位 AI 角色（listContactsFor 投影 + displayNameOf，同 draw-guess
 * useResolveMember 口径）> 兜底「TA」；监听 couple-state-changed 事件即时跟随情侣空间改名。
 * 音效：本文件极简 WebAudio（tone/SND 写法与 draw-guess 同源，不引 game-audio 依赖），
 * 开关持久化 localStorage 'wl-sound'（默认开）。
 * 星图纯 CSS/SVG（div 星点 + twinkle/starPop 动画，无 canvas/three）；
 * prefers-reduced-motion 时星点动画静止（aria 装饰 + role=img 摘要播报完成度）。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  BadgeCheck, ChevronLeft, Dices, HelpCircle, Heart, ListChecks, PenLine, Percent, Plus,
  Sparkles, Trash2, Undo2, Volume2, VolumeX, X,
} from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { genId } from '@/lib/ios/db';
import { kvGet } from '@/lib/ios/idb-kv';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { COUPLE_STATE_EVENT } from '@/lib/ios/couple-invite';
import { useSettings, useUI } from '@/lib/ios/store';
import { useOnline } from '@/lib/online/store';
import { platformAvatar, platformName } from '@/lib/online/types';
import { displayNameOf, avatarFor, type ContactRecord } from '@/lib/contacts';

// ---------------- 视觉令牌（灰白毛玻璃胶囊风，与 draw-guess 62-68 同源） ----------------
const GLASS = 'border border-white/70 bg-white/60 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/40 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK_BTN = 'bg-gradient-to-b from-[#4a5057] to-[#23272c] text-white shadow-[0_3px_10px_rgba(35,39,44,0.35)] active:scale-95 transition';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
/** 琥珀功能色（星图/完成徽/完成度，非主按钮色） */
const AMBER_TXT = 'text-[#a17207] dark:text-[#ffd35c]';

// ---------------- 数据结构 ----------------

/** 一条愿望（localStorage 'wish-list-v1' 持久化） */
interface WishItem {
  id: string;
  /** 愿望文本（≤60 字） */
  text: string;
  /** 提出人：me=我提的 / ta=TA提的 */
  by: 'me' | 'ta';
  /** 创建时间 */
  createdAt: number;
  /** 完成时间（null=未完成） */
  doneAt: number | null;
  /** 完成人（null=未完成） */
  doneBy: 'me' | 'ta' | null;
  /** 完成感想（≤80 字，可空） */
  note: string;
}

type WishFilter = 'all' | 'me' | 'ta' | 'doing' | 'done';

const STORE_KEY = 'wish-list-v1';

// ---------------- 存取（localStorage 读写 try/catch 兜底；逐字段校验归一） ----------------

/** 单条记录校验归一：坏字段静默回默认值，id/text 缺失整条丢弃 */
function normalizeItem(v: unknown): WishItem | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  const text = typeof r.text === 'string' ? r.text.trim() : '';
  if (!id || !text) return null;
  return {
    id,
    text: text.slice(0, 60),
    by: r.by === 'ta' ? 'ta' : 'me',
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
    doneAt: typeof r.doneAt === 'number' && Number.isFinite(r.doneAt) ? r.doneAt : null,
    doneBy: r.doneBy === 'me' || r.doneBy === 'ta' ? r.doneBy : null,
    note: typeof r.note === 'string' ? r.note.slice(0, 80) : '',
  };
}

function loadItems(): WishItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const obj: unknown = JSON.parse(raw);
    // 兼容历史裸数组与 { items } 两种形状
    const list = Array.isArray(obj) ? obj : (obj && typeof obj === 'object' ? (obj as { items?: unknown }).items : null);
    if (!Array.isArray(list)) return [];
    return list.map(normalizeItem).filter((x): x is WishItem => x !== null);
  } catch {
    return [];
  }
}

function saveItems(items: WishItem[]): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify({ items }));
  } catch {
    /* 存储满/隐私模式：静默，下次会话重新保存 */
  }
}

// ---------------- 内置愿望池（36 条情侣语气，TA 提一个时随机；已提过的自动去重） ----------------
const TA_POOL: string[] = [
  '一起去看一次日出，天没亮就出发的那种',
  '去海边看一次日落，踩着浪花走完整条海岸线',
  '养一只属于我们的猫，名字一起取',
  '去你上学的城市，把你走过的路再走一遍',
  '一起拼完一千片拼图，最后一块留给你按下去',
  '一起存钱去看一次极光',
  '一起做一顿饭，糊锅了也不许笑',
  '拍一组情侣写真，挑最傻的那张挂在家里',
  '一起看一次跨年烟花',
  '学会唱一首你最喜欢的歌，唱给你听',
  '互相写一封信，封存起来五年后一起拆',
  '一起坐一次摩天轮，在最高点许个愿',
  '去露营一次，躺着数一整晚的星星',
  '一起淋一次雨，回家喝一碗姜汤',
  '养一盆植物，给它取个只有我们懂的名字',
  '交换一周日记，看看彼此眼里的日常',
  '一起逛一次凌晨的早市，吃刚出锅的早餐',
  '去一次游乐园，玩到闭园才肯走',
  '学做一道你家乡的菜，做到你说正宗为止',
  '下雪天牵手散一次步，把两个人的脚印排成一行',
  '一起剪一段年度视频，以后每年拍一部',
  '一起放一次风筝，看谁放得更高',
  '在天台看一次晚霞，什么话都不说也可以',
  '随机挑一个城市，来一场说走就走',
  '拍一组大头贴，贴满冰箱门',
  '给你过一次只有我们两个人的生日',
  '一起存一个说走就走的旅行基金',
  '陪对方做一次体检，报告互相交换看',
  '互相当一天专属司机，去哪都听对方的',
  '一起完成一次十公里徒步，走到哪算哪',
  '教对方一项自己最拿手的技能',
  '给对方写一封「吵架的时候才能拆开」的信',
  '一起翻一次对方的童年相册',
  '在演唱会现场合唱一首属于我们的歌',
  '一起挑一对对戒',
  '给十年后的我们录一段视频',
];

// ---------------- 工具 ----------------

/** 稳定哈希（FNV-1a）：星点位置/闪烁节奏的唯一确定性来源（同 id 永远同一颗星） */
function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 星点伪随机位置：左半区顶部留胶囊位、左下角留完成度大数字位 */
function starPosOf(id: string): { left: number; top: number } {
  const h = hashOf(id);
  const left = 5 + (h % 900) / 10; // 5% ~ 94.9%
  const maxY = left < 46 ? 58 : 76;
  const top = 15 + ((h >>> 9) % 1000) / 1000 * (maxY - 15);
  return { left, top };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 创建时间：3月12日（跨年带年份） */
function fmtDate(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${sameYear ? '' : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 点亮时间：3月12日 14:32（跨年带年份） */
function fmtWhen(ms: number): string {
  const d = new Date(ms);
  return `${fmtDate(ms)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function cutText(s: string, max: number): string {
  const t = (s ?? '').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 情侣空间全局档案（kv 内存镜像同步读，开机前已注水；监听 couple-state-changed 即时跟随） */
interface CoupleProfile {
  meName: string;
  meAvatar: string | null;
  taName: string;
  taAvatar: string | null;
}

function readCoupleProfile(): CoupleProfile {
  const empty: CoupleProfile = { meName: '', meAvatar: null, taName: '', taAvatar: null };
  try {
    const s = kvGet<Partial<CoupleProfile>>('couple-space:state');
    if (!s || typeof s !== 'object') return empty;
    return {
      meName: typeof s.meName === 'string' ? s.meName.trim() : '',
      meAvatar: typeof s.meAvatar === 'string' ? s.meAvatar : null,
      taName: typeof s.taName === 'string' ? s.taName.trim() : '',
      taAvatar: typeof s.taAvatar === 'string' ? s.taAvatar : null,
    };
  } catch {
    return empty;
  }
}

// ---------------- 音效（极简 WebAudio，tone/SND 写法照抄 draw-guess 84-114，不引 game-audio） ----------------
let ac: AudioContext | null = null;
let sndOn = (): boolean => true;
function ensureWlAudio(): void {
  try { sndOn = () => window.localStorage.getItem('wl-sound') !== '0'; } catch { /* 忽略 */ }
  try {
    if (!ac) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) ac = new Ctor();
    }
    if (ac && ac.state === 'suspended') void ac.resume().catch(() => undefined);
  } catch { /* 忽略 */ }
}
function tone(freqs: number[], dur: number, gain = 0.08, type: OscillatorType = 'triangle', gap = 0): void {
  if (!ac || !sndOn()) return;
  try {
    const t0 = ac.currentTime;
    freqs.forEach((f, i) => {
      const osc = ac!.createOscillator();
      const g = ac!.createGain();
      osc.type = type;
      osc.frequency.value = f;
      const at = t0 + i * (dur + gap);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(gain, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur * 0.9);
      osc.connect(g); g.connect(ac!.destination);
      osc.start(at); osc.stop(at + dur + 0.05);
    });
  } catch { /* 忽略 */ }
}
/** 打卡点亮：上行琶音（C5-E5-G5-C6） */
const SND_LIT = (): void => tone([523, 659, 784, 1047], 0.13, 0.09, 'triangle', 0.045);
const SND_ADD = (): void => tone([523, 784], 0.11, 0.07);
const SND_UNDO = (): void => tone([600, 420], 0.13, 0.06);
const SND_DEL = (): void => tone([330, 247], 0.16, 0.07, 'sawtooth');
/** TA 提一个：轻快上行（D-G-B-G 高八度感） */
const SND_TA = (): void => tone([392, 494, 587, 784], 0.12, 0.08, 'triangle', 0.05);

function readSound(): boolean {
  try { return window.localStorage.getItem('wl-sound') !== '0'; } catch { return true; }
}

// ---------------- 星形（纯 SVG 五角星：亮=填充+光晕 / 暗=描边轮廓） ----------------
function FiveStar({ lit }: { lit: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true" focusable="false"
      style={lit ? { filter: 'drop-shadow(0 0 5px rgba(255,211,92,0.85))' } : undefined}>
      <path
        d="M12 2.6l2.9 5.9 6.5.94-4.7 4.58 1.11 6.47L12 17.44l-5.81 3.05 1.11-6.47-4.7-4.58 6.5-.94L12 2.6z"
        fill={lit ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={lit ? 1.4 : 1.6}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 头像位：有图显图，无图灰剪影（全系统默认头像） */
function AvatarChip({ src, name, size = 34 }: { src?: string; name: string; size?: number }) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        aria-label={name}
        className="shrink-0 rounded-full object-cover ring-1 ring-black/5 dark:ring-white/10"
        style={{ width: size, height: size }}
        draggable={false}
      />
    );
  }
  return <DefaultAvatar size={size} />;
}

// ---------------- 愿望卡 ----------------
function WishCard({
  item, meName, meAvatar, taName, taAvatar, style,
  onCheckIn, onUndo, onDelete, onEditNote,
}: {
  item: WishItem;
  meName: string; meAvatar: string;
  taName: string; taAvatar: string;
  /** 列表入场动画（错峰 wlCardIn，由父层按序号注入） */
  style?: CSSProperties;
  onCheckIn: (id: string) => void;
  onUndo: (id: string) => void;
  onDelete: (id: string) => void;
  onEditNote: (id: string) => void;
}) {
  const doneAt = item.doneAt;
  const done = doneAt != null;
  const proposer = item.by === 'me' ? meName : taName;
  const proposerAvatar = item.by === 'me' ? meAvatar : taAvatar;
  const doneBy = item.doneBy === 'ta' ? taName : meName;

  return (
    <div
      style={style}
      className={`relative rounded-[20px] p-3.5 shadow-[0_2px_10px_rgba(60,66,74,0.06)] ${done ? 'ring-1 ring-[#f0b429]/45' : ''} ${GLASS}`}
    >
      {/* 右上删除小按钮（二次确认在弹窗） */}
      <button
        type="button"
        onClick={() => onDelete(item.id)}
        aria-label={`删除愿望：${cutText(item.text, 20)}`}
        className="absolute right-2 top-2 flex h-[26px] w-[26px] items-center justify-center rounded-full text-[#9aa0a6]/70 transition active:scale-90 hover:bg-black/5 hover:text-[#e5484d] dark:hover:bg-white/10"
      >
        <Trash2 className="h-[13px] w-[13px]" />
      </button>
      <div className="flex items-start gap-2.5 pr-9">
        <AvatarChip src={proposerAvatar} name={proposer} />
        <div className="min-w-0 flex-1">
          <p className={`text-[14.5px] font-bold leading-snug break-words ${done ? AMBER_TXT : INK}`}>{item.text}</p>
          <p className={`mt-0.5 text-[11px] ${INK_SOFT}`}>{cutText(proposer, 8)}提的 · {fmtDate(item.createdAt)}</p>
          {doneAt != null && (
            <>
              <div className={`mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#f0b429]/15 px-2 py-[3px] text-[10.5px] font-bold ${AMBER_TXT}`}>
                <BadgeCheck className="h-3 w-3 shrink-0" />
                {cutText(doneBy, 8)}点亮 · {fmtWhen(doneAt)}
              </div>
              {item.note ? (
                <button
                  type="button"
                  onClick={() => onEditNote(item.id)}
                  aria-label="编辑完成感想"
                  className="mt-1.5 flex w-full items-start gap-1.5 rounded-xl bg-black/[.035] px-2.5 py-1.5 text-left transition active:scale-[0.98] dark:bg-white/[.06]"
                >
                  <PenLine className={`mt-[2px] h-3 w-3 shrink-0 ${AMBER_TXT}`} />
                  <span className={`text-[12px] italic break-words ${INK_SOFT}`}>「{item.note}」</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onEditNote(item.id)}
                  aria-label="写一句完成感想"
                  className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[10.5px] font-semibold transition active:scale-95 ${AMBER_TXT}`}
                >
                  <PenLine className="h-3 w-3" />写一句感想
                </button>
              )}
            </>
          )}
        </div>
        {/* 打卡 / 撤销（误点保护：点亮后再点一下即撤销） */}
        <div className="flex shrink-0 items-center self-center pl-1">
          {done ? (
            <button
              type="button"
              onClick={() => onUndo(item.id)}
              aria-label="撤销点亮"
              className={`flex items-center gap-1 rounded-full px-3 py-[7px] text-[12.5px] font-bold ${GLASS_SOFT} ${INK_SOFT} active:scale-95 transition`}
            >
              <Undo2 className="h-3.5 w-3.5" />撤销
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onCheckIn(item.id)}
              aria-label={`打卡点亮：${cutText(item.text, 20)}`}
              className={`flex items-center gap-1 rounded-full px-3.5 py-[7px] text-[12.5px] font-bold ${INK_BTN}`}
            >
              <BadgeCheck className="h-3.5 w-3.5" />打卡
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------- 星图（纯 CSS/SVG：div 星点 + twinkle 动画，无 canvas） ----------------

/** 装饰尘埃星点（模块级固定常量，位置稳定不闪跳） */
const DUST = Array.from({ length: 22 }, (_, i) => {
  const h = hashOf(`wl-dust-${i}`);
  return {
    left: (h % 940) / 10,
    top: ((h >>> 8) % 880) / 10,
    size: 1.5 + ((h >>> 4) % 12) / 10,
    dur: 1.8 + ((h >>> 6) % 22) / 10,
    delay: ((h >>> 10) % 90) / 100,
  };
});

/** 星图最多渲染颗数（超出取已点亮优先 + 最新未点亮，控 DOM 规模） */
const MAX_STARS = 56;

function StarMap({
  items, doneCount, total, rate, starTitle, litId,
}: {
  items: WishItem[];
  doneCount: number;
  total: number;
  rate: number;
  starTitle: string;
  litId: string | null;
}) {
  const stars = useMemo(() => {
    // 已点亮在前（最新点亮在前）→ 越新的星越大越亮；未完成为暗星轮廓
    const done = items.filter((w) => w.doneAt != null).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    const undone = items.filter((w) => w.doneAt == null).sort((a, b) => b.createdAt - a.createdAt);
    return [...done, ...undone].slice(0, MAX_STARS).map((w, i) => {
      const { left, top } = starPosOf(w.id);
      const h = hashOf(w.id);
      const lit = w.doneAt != null;
      return {
        id: w.id,
        lit,
        left,
        top,
        // 大小随完成时间递增：最新点亮 24px，逐颗递减，下限 11px；暗星 8~10px
        size: lit ? Math.max(11, 24 - i * 0.55) : 8 + ((h >>> 3) % 3),
        dur: 2 + ((h >>> 4) % 20) / 10,
        delay: ((h >>> 7) % 100) / 100 * 1.6,
      };
    });
  }, [items]);

  return (
    <div
      className="relative mx-3 h-[200px] shrink-0 overflow-hidden rounded-[24px] shadow-[0_12px_32px_rgba(25,30,40,0.22)] ring-1 ring-black/10 dark:ring-white/10"
      role="img"
      aria-label={`愿望星图：共 ${total} 条愿望，已点亮 ${doneCount} 条，完成度 ${rate}%`}
      style={{ background: 'linear-gradient(180deg, #1a1d24 0%, #12141a 55%, #0a0c10 100%)' }}
    >
      {/* 星云柔光（暖金 + 中性灰紫，装饰） */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-10 -top-16 h-44 w-52 rounded-full opacity-60"
        style={{ background: 'radial-gradient(closest-side, rgba(240,180,41,0.16), transparent)' }} />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 -right-10 h-48 w-48 rounded-full opacity-70"
        style={{ background: 'radial-gradient(closest-side, rgba(170,160,178,0.12), transparent)' }} />
      {/* 尘埃星点 */}
      {DUST.map((d, i) => (
        <span
          key={`dust-${i}`}
          aria-hidden="true"
          className="wl-anim pointer-events-none absolute rounded-full bg-white/80"
          style={{
            left: `${d.left}%`, top: `${d.top}%`, width: d.size, height: d.size,
            animation: `wlTwinkle ${d.dur}s ease-in-out ${d.delay}s infinite`,
          }}
        />
      ))}
      {/* 愿望星：key 带 lit 态，暗→亮翻转时重挂载触发 starPop 点亮动效 */}
      {stars.map((s) => (
        <div
          key={`${s.id}-${s.lit ? 'lit' : 'dim'}`}
          aria-hidden="true"
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size }}
        >
          <div
            className={`wl-anim h-full w-full ${s.lit ? 'text-[#ffd35c]' : 'text-white/25'}`}
            style={{
              animation: s.lit
                ? `wlStarPop .5s cubic-bezier(.34,1.56,.64,1) both, wlTwinkle ${s.dur}s ease-in-out ${s.delay + 0.5}s infinite`
                : `wlTwinkle ${s.dur}s ease-in-out ${s.delay}s infinite`,
            }}
          >
            <FiveStar lit={s.lit} />
          </div>
          {/* 刚点亮的爆发光环 */}
          {litId === s.id && s.lit && (
            <span aria-hidden="true" className="wl-burst pointer-events-none absolute left-1/2 top-1/2 h-11 w-11 rounded-full border-2 border-[#ffd35c]/80"
              style={{ animation: 'wlBurst .85s cubic-bezier(.2,.7,.3,1) forwards' }} />
          )}
        </div>
      ))}
      {/* 顶部胶囊：左=我们的星图 / 右=已点亮计数 */}
      <div className="absolute left-3 top-3 flex max-w-[62%] items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 backdrop-blur-md">
        <Heart className="h-3 w-3 shrink-0 text-[#ffd35c]" fill="currentColor" strokeWidth={0} />
        <span className="truncate text-[10.5px] font-bold text-white/85">{starTitle}</span>
      </div>
      <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-[#f0b429]/20 px-2.5 py-1 backdrop-blur-md">
        <Sparkles className="h-3 w-3 shrink-0 text-[#ffd35c]" />
        <span className="text-[10.5px] font-bold tabular-nums text-[#ffd35c]">已点亮 {doneCount} / {total}</span>
      </div>
      {/* 完成度大数字 */}
      <div className="absolute bottom-3.5 left-3.5">
        <div className="flex items-baseline gap-0.5 leading-none">
          <span className="text-[24px] font-black tabular-nums text-white/95">{doneCount}</span>
          <span className="text-[14px] font-bold tabular-nums text-white/45">/{total}</span>
        </div>
        <div className="mt-1 text-[10.5px] font-bold tracking-wide text-[#ffd35c]/90">完成度 {rate}%</div>
      </div>
      {/* 底部进度条 */}
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
        <div className="h-full rounded-r-full bg-gradient-to-r from-[#f0b429] to-[#ffd35c] transition-[width] duration-500"
          style={{ width: `${rate}%` }} />
      </div>
    </div>
  );
}

// ---------------- 添加弹层（底部 Sheet：textarea + 提出人切换 + 让 TA 提一个 + 提交） ----------------
function AddSheet({
  meName, meAvatar, taName, taAvatar, onAdd, onPropose, onClose,
}: {
  meName: string; meAvatar: string;
  taName: string; taAvatar: string;
  onAdd: (text: string, by: 'me' | 'ta') => boolean;
  onPropose: () => boolean;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [by, setBy] = useState<'me' | 'ta'>('me');
  const canSubmit = text.trim().length > 0;

  const submit = (): void => {
    if (!canSubmit) return;
    if (onAdd(text, by)) onClose();
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <button type="button" aria-label="关闭添加面板" onClick={onClose}
        className="absolute inset-0 bg-black/45" style={{ animation: 'wlFade .2s ease-out both' }} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="许一个愿望"
        className="relative rounded-t-[22px] border-t border-white/60 bg-[#fbfcfd] px-4 pb-[30px] pt-2.5 shadow-[0_-12px_40px_rgba(20,24,30,0.25)] dark:border-white/10 dark:bg-[#171a1f]"
        style={{ animation: 'wlSheetUp .28s cubic-bezier(.32,.72,.35,1) both' }}
      >
        <div className="relative flex justify-center pt-1">
          <div className="h-1 w-9 rounded-full bg-black/15 dark:bg-white/20" />
          <button type="button" onClick={onClose} aria-label="关闭"
            className="absolute right-0 top-0 flex h-7 w-7 items-center justify-center rounded-full bg-black/[.05] transition active:scale-95 dark:bg-white/10">
            <X className="h-4 w-4 text-[#5b6167] dark:text-[#a8adb2]" />
          </button>
        </div>
        <div className="flex items-end justify-between px-0.5 pt-3">
          <span className={`text-[16px] font-black ${INK}`}>许一个愿望</span>
          <span className={`text-[11px] font-semibold tabular-nums ${INK_SOFT}`}>{text.length}/60</span>
        </div>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 60))}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
          maxLength={60}
          rows={2}
          placeholder={`想和${taName}一起做什么？比如：一起去看海`}
          aria-label="愿望内容"
          className="mt-2.5 min-h-[64px] resize-none rounded-2xl border-black/10 bg-white/85 text-[15px] leading-relaxed shadow-none outline-none focus-visible:ring-2 focus-visible:ring-[#f0b429]/40 dark:border-white/10 dark:bg-white/[.07]"
        />
        {/* 提出人切换胶囊 */}
        <div className="mt-3 flex items-center gap-2">
          <span className={`shrink-0 text-[12px] font-bold ${INK_SOFT}`}>谁提的</span>
          <button
            type="button"
            aria-pressed={by === 'me'}
            onClick={() => setBy('me')}
            className={`flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-3.5 text-[12.5px] font-bold transition ${by === 'me' ? INK_BTN : `${GLASS_SOFT} ${INK}`}`}
          >
            <AvatarChip src={meAvatar} name={meName} size={20} />
            <span className="max-w-[80px] truncate">我提的</span>
          </button>
          <button
            type="button"
            aria-pressed={by === 'ta'}
            onClick={() => setBy('ta')}
            className={`flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-3.5 text-[12.5px] font-bold transition ${by === 'ta' ? INK_BTN : `${GLASS_SOFT} ${INK}`}`}
          >
            <AvatarChip src={taAvatar} name={taName} size={20} />
            <span className="max-w-[80px] truncate">{cutText(taName, 6)}提的</span>
          </button>
        </div>
        {/* 让 TA 提一个（内置愿望池，不调 LLM） */}
        <button
          type="button"
          onClick={() => { if (onPropose()) onClose(); }}
          className={`mt-3 flex w-full items-center justify-center gap-1.5 rounded-full py-2.5 text-[12.5px] font-bold ${GLASS_SOFT} ${INK} active:scale-[.98] transition`}
        >
          <Dices className="h-4 w-4 shrink-0 text-[#b07f10] dark:text-[#ffd35c]" />
          没灵感？让 {cutText(taName, 6)} 顺手提一个
        </button>
        <button
          type="button"
          disabled={!canSubmit}
          onClick={submit}
          aria-label="加入愿望清单"
          className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-full py-3 text-[14.5px] font-black disabled:opacity-45 ${INK_BTN}`}
        >
          <Plus className="h-4 w-4" strokeWidth={2.6} />加入愿望清单
        </button>
      </div>
    </div>
  );
}

// ---------------- 点亮记录弹层（完成人 + 一句感想） ----------------
function NoteSheet({
  item, meName, meAvatar, taName, taAvatar, onSave, onClose,
}: {
  item: WishItem;
  meName: string; meAvatar: string;
  taName: string; taAvatar: string;
  onSave: (id: string, note: string, doneBy: 'me' | 'ta') => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState(item.note);
  const [by, setBy] = useState<'me' | 'ta'>(item.doneBy ?? 'me');

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <button type="button" aria-label="关闭点亮记录" onClick={onClose}
        className="absolute inset-0 bg-black/45" style={{ animation: 'wlFade .2s ease-out both' }} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="点亮记录"
        className="relative rounded-t-[22px] border-t border-white/60 bg-[#fbfcfd] px-4 pb-[30px] pt-2.5 shadow-[0_-12px_40px_rgba(20,24,30,0.25)] dark:border-white/10 dark:bg-[#171a1f]"
        style={{ animation: 'wlSheetUp .28s cubic-bezier(.32,.72,.35,1) both' }}
      >
        <div className="relative flex justify-center pt-1">
          <div className="h-1 w-9 rounded-full bg-black/15 dark:bg-white/20" />
          <button type="button" onClick={onClose} aria-label="关闭"
            className="absolute right-0 top-0 flex h-7 w-7 items-center justify-center rounded-full bg-black/[.05] transition active:scale-95 dark:bg-white/10">
            <X className="h-4 w-4 text-[#5b6167] dark:text-[#a8adb2]" />
          </button>
        </div>
        <div className="px-0.5 pt-3">
          <span className={`text-[16px] font-black ${INK}`}>点亮记录</span>
          <p className={`mt-1 text-[12.5px] font-semibold leading-snug ${AMBER_TXT}`}>「{cutText(item.text, 26)}」</p>
        </div>
        {/* 完成人 */}
        <div className="mt-3 flex items-center gap-2">
          <span className={`shrink-0 text-[12px] font-bold ${INK_SOFT}`}>谁点亮</span>
          <button
            type="button"
            aria-pressed={by === 'me'}
            onClick={() => setBy('me')}
            className={`flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-3.5 text-[12.5px] font-bold transition ${by === 'me' ? INK_BTN : `${GLASS_SOFT} ${INK}`}`}
          >
            <AvatarChip src={meAvatar} name={meName} size={20} />
            <span className="max-w-[80px] truncate">我</span>
          </button>
          <button
            type="button"
            aria-pressed={by === 'ta'}
            onClick={() => setBy('ta')}
            className={`flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-3.5 text-[12.5px] font-bold transition ${by === 'ta' ? INK_BTN : `${GLASS_SOFT} ${INK}`}`}
          >
            <AvatarChip src={taAvatar} name={taName} size={20} />
            <span className="max-w-[80px] truncate">{cutText(taName, 8)}</span>
          </button>
        </div>
        {/* 感想 */}
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 80))}
          maxLength={80}
          rows={2}
          placeholder="写一句这一刻的感受（可选）"
          aria-label="完成感想"
          className="mt-2.5 min-h-[58px] resize-none rounded-2xl border-black/10 bg-white/85 text-[15px] leading-relaxed shadow-none outline-none focus-visible:ring-2 focus-visible:ring-[#f0b429]/40 dark:border-white/10 dark:bg-white/[.07]"
        />
        <div className="mt-3 flex gap-2.5">
          <button type="button" onClick={onClose}
            className={`flex-1 rounded-full py-2.5 text-[13.5px] font-bold ${GLASS_SOFT} ${INK} active:scale-[.98] transition`}>
            取消
          </button>
          <button
            type="button"
            onClick={() => onSave(item.id, note, by)}
            className={`flex-1 rounded-full py-2.5 text-[13.5px] font-black ${INK_BTN}`}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 删除二次确认（居中小弹窗） ----------------
function ConfirmDialog({ text, onCancel, onConfirm }: { text: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="absolute inset-0 z-[55] flex items-center justify-center px-8">
      <button type="button" aria-label="取消删除" onClick={onCancel}
        className="absolute inset-0 bg-black/45" style={{ animation: 'wlFade .18s ease-out both' }} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="删除愿望确认"
        className="relative w-full max-w-[300px] rounded-[22px] bg-[#fbfcfd] p-5 shadow-2xl dark:bg-[#171a1f]"
        style={{ animation: 'wlPopIn .2s ease-out both' }}
      >
        <p className={`text-[15.5px] font-bold ${INK}`}>删除这条愿望？</p>
        <p className={`mt-1.5 text-[12.5px] leading-relaxed ${INK_SOFT}`}>
          「{cutText(text, 24)}」会从清单和星图上一并移除，无法恢复。
        </p>
        <div className="mt-4 flex gap-2.5">
          <button type="button" onClick={onCancel}
            className={`flex-1 rounded-full py-2.5 text-[13.5px] font-bold ${GLASS_SOFT} ${INK} active:scale-[.98] transition`}>
            取消
          </button>
          <button type="button" onClick={onConfirm}
            className="flex-1 rounded-full bg-[#e5484d] py-2.5 text-[13.5px] font-bold text-white shadow-[0_3px_10px_rgba(229,72,77,0.35)] active:scale-95 transition">
            删除
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 玩法说明面板（右上角胶囊进入；含点亮音效开关） ----------------
function HowToPanel({ soundOn, onSoundChange, onClose }: {
  soundOn: boolean;
  onSoundChange: (on: boolean) => void;
  onClose: () => void;
}) {
  const steps: { icon: typeof Plus; title: string; desc: string }[] = [
    { icon: Plus, title: '一起加愿望', desc: '写下想一起完成的事，标记是你提的还是 TA 提的；两个人一起把清单越填越满。' },
    { icon: Dices, title: '让 TA 提一个', desc: '没灵感的时候，让 TA 从愿望池里顺手提一个——都是情侣间最常许的愿望，池子会自动跳过你们已经提过的。' },
    { icon: BadgeCheck, title: '打卡点亮', desc: '愿望实现的那天，点「打卡」把它点亮：星图上会亮起一颗星，附带上行琶音；点错了再点一下「撤销」就好。' },
    { icon: Sparkles, title: '完成度汇成星图', desc: '每颗星对应一条愿望，最近点亮的更大更亮；未完成的是暗星轮廓。完成度大数字与进度条实时更新。' },
    { icon: PenLine, title: '写一句感想', desc: '点亮之后可以补一句完成感想、记下是谁点亮的，让每颗星都有当时的心情。' },
    { icon: Trash2, title: '删除', desc: '卡片右上角可以删除愿望，需要二次确认；删除后对应的星也会从星图上熄灭。' },
  ];
  return (
    <div
      className="absolute inset-0 z-40 flex flex-col bg-gradient-to-b from-[#f6f7f9] via-[#eef0f3] to-[#e7eaee] dark:from-[#14161a] dark:via-[#101216] dark:to-[#0d0f12]"
      style={{ animation: 'wlFade .18s ease-out both' }}
    >
      <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-[54px]">
        <span className={`text-[22px] font-black ${INK}`}>玩法说明</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭玩法说明"
          className={`flex h-9 w-9 items-center justify-center rounded-full ${GLASS_SOFT} ${INK} active:scale-95 transition`}
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-10">
        <div className="flex flex-col gap-2.5">
          {steps.map((s) => (
            <div key={s.title} className={`flex items-start gap-3 rounded-[20px] p-4 ${GLASS}`}>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f0b429]/15">
                <s.icon className="h-4.5 w-4.5 text-[#b07f10] dark:text-[#ffd35c]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className={`text-[14px] font-bold ${INK}`}>{s.title}</p>
                <p className={`mt-1 text-[12px] leading-relaxed ${INK_SOFT}`}>{s.desc}</p>
              </div>
            </div>
          ))}
          {/* 点亮音效开关（持久化 localStorage 'wl-sound'） */}
          <div className={`flex items-center justify-between rounded-[20px] p-4 ${GLASS}`}>
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f0b429]/15">
                {soundOn
                  ? <Volume2 className="h-4.5 w-4.5 text-[#b07f10] dark:text-[#ffd35c]" />
                  : <VolumeX className="h-4.5 w-4.5 text-[#9aa0a6]" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className={`text-[14px] font-bold ${INK}`}>点亮音效</p>
                <p className={`mt-1 text-[12px] leading-relaxed ${INK_SOFT}`}>打卡点亮时播放一段上行琶音（本机开关，默认开）</p>
              </div>
            </div>
            <Switch checked={soundOn} onCheckedChange={onSoundChange} aria-label="点亮音效开关" />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- 主界面 ----------------
export default function WishListApp() {
  const [items, setItems] = useState<WishItem[]>(() => loadItems());
  const [filter, setFilter] = useState<WishFilter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [howtoOpen, setHowtoOpen] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [litFx, setLitFx] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState<boolean>(() => readSound());
  const [toast, setToast] = useState('');

  // ---- 身份解析：我/TA 名字头像跟随全局档案 ----
  const meOnline = useOnline((s) => s.me);
  const profile = useSettings((s) => s.profile);
  // 情侣空间档案（kv 内存镜像同步读 + couple-state-changed 事件即时跟随）
  const [couple, setCouple] = useState<CoupleProfile>(readCoupleProfile);
  const [taContact, setTaContact] = useState<ContactRecord | null>(null);

  useEffect(() => {
    let alive = true;
    listContactsFor('wx')
      .then((list) => { if (alive) setTaContact(list.find((c) => c.kind === 'char') ?? null); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const reread = (): void => setCouple(readCoupleProfile());
    window.addEventListener(COUPLE_STATE_EVENT, reread);
    return () => window.removeEventListener(COUPLE_STATE_EVENT, reread);
  }, []);

  // 我：联机 platformAvatar（draw-guess useResolveMember 口径）> 设置资料 > 情侣空间档案 > 兜底「我」
  const meName = useMemo(() => (
    (meOnline ? platformName(meOnline, 'wx') || meOnline.nickname || '' : '')
    || profile.name.trim() || couple.meName || '我'
  ), [meOnline, profile, couple]);
  const meAvatar = useMemo(() => (
    (meOnline ? platformAvatar(meOnline, 'wx') || meOnline.avatar || '' : '')
    || profile.avatar || couple.meAvatar || ''
  ), [meOnline, profile, couple]);
  // TA：情侣空间档案 > 联系人第一位 AI 角色 > 兜底「TA」
  const taName = useMemo(() => (
    couple.taName || (taContact ? displayNameOf(taContact) : '') || 'TA'
  ), [couple, taContact]);
  const taAvatar = useMemo(() => (
    couple.taAvatar || (taContact ? avatarFor(taContact, 'wx') : '') || ''
  ), [couple, taContact]);

  /** 星图左上胶囊标题：两人名字跟随全局，都未设置时回落「我们俩的星图」 */
  const starTitle = useMemo(() => (
    (meName !== '我' || taName !== 'TA') ? `${cutText(meName, 8)} 和 ${cutText(taName, 8)} 的星图` : '我们俩的星图'
  ), [meName, taName]);

  // ---- 持久化（读写 try/catch 兜底在 saveItems 内） ----
  useEffect(() => { saveItems(items); }, [items]);

  // ---- 吐司 ----
  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback((m: string): void => {
    setToast(m);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2200);
  }, []);
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current); }, []);

  // ---- 统计/筛选/排序 ----
  const doneCount = useMemo(() => items.filter((w) => w.doneAt != null).length, [items]);
  const rate = items.length > 0 ? Math.round((doneCount / items.length) * 100) : 0;
  const counts = useMemo(() => ({
    all: items.length,
    me: items.filter((w) => w.by === 'me').length,
    ta: items.filter((w) => w.by === 'ta').length,
    doing: items.length - doneCount,
    done: doneCount,
  }), [items, doneCount]);
  /** 排序：未完成在前（创建时间倒序）；已完成沉底（点亮时间倒序） */
  const sorted = useMemo(() => [...items].sort((a, b) => {
    const ad = a.doneAt != null;
    const bd = b.doneAt != null;
    if (ad !== bd) return ad ? 1 : -1;
    if (ad) return (b.doneAt ?? 0) - (a.doneAt ?? 0);
    return b.createdAt - a.createdAt;
  }), [items]);
  const visible = useMemo(() => {
    if (filter === 'me') return sorted.filter((w) => w.by === 'me');
    if (filter === 'ta') return sorted.filter((w) => w.by === 'ta');
    if (filter === 'done') return sorted.filter((w) => w.doneAt != null);
    if (filter === 'doing') return sorted.filter((w) => w.doneAt == null);
    return sorted;
  }, [sorted, filter]);
  const confirmItem = confirmId ? items.find((w) => w.id === confirmId) ?? null : null;
  const noteItem = noteId ? items.find((w) => w.id === noteId) ?? null : null;

  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);

  // ---- 动作 ----
  /** 添加愿望（文本去重：同文本已存在则提示不入库） */
  const addWish = useCallback((raw: string, by: 'me' | 'ta'): boolean => {
    const t = raw.trim().slice(0, 60);
    if (!t) return false;
    if (items.some((w) => w.text === t)) {
      showToast('这条愿望已经在清单里啦');
      return false;
    }
    const item: WishItem = { id: genId(), text: t, by, createdAt: Date.now(), doneAt: null, doneBy: null, note: '' };
    setItems((prev) => [item, ...prev]);
    ensureWlAudio();
    SND_ADD();
    showToast(by === 'me' ? '愿望已加入清单' : `${cutText(taName, 8)} 的愿望已记下`);
    return true;
  }, [items, showToast, taName]);

  /** 让 TA 提一个：内置愿望池随机挑一条（跳过已提过的），记为 TA 提的 */
  const proposeFromTa = useCallback((): boolean => {
    const existing = new Set(items.map((w) => w.text));
    const cands = TA_POOL.filter((p) => !existing.has(p));
    if (cands.length === 0) {
      showToast('愿望池的愿望都被你们提完啦');
      return false;
    }
    const pick = cands[Math.floor(Math.random() * cands.length)];
    const item: WishItem = { id: genId(), text: pick, by: 'ta', createdAt: Date.now(), doneAt: null, doneBy: null, note: '' };
    setItems((prev) => [item, ...prev]);
    ensureWlAudio();
    SND_TA();
    showToast(`${cutText(taName, 8)} 提了一个愿望：${pick}`);
    return true;
  }, [items, showToast, taName]);

  /** 打卡点亮：记录完成时间/完成人 + 星图爆发光环 + 上行琶音 + 轻震动 */
  const checkIn = useCallback((id: string): void => {
    ensureWlAudio();
    SND_LIT();
    try {
      if ('vibrate' in navigator) navigator.vibrate(12);
    } catch { /* 不支持震动则忽略 */ }
    setItems((prev) => prev.map((w) => (w.id === id && w.doneAt == null
      ? { ...w, doneAt: Date.now(), doneBy: 'me' }
      : w)));
    setLitFx(id);
    window.setTimeout(() => setLitFx((cur) => (cur === id ? null : cur)), 1200);
    showToast('点亮一颗星');
  }, [showToast]);

  /** 撤销点亮（误点保护）：清完成时间/完成人/感想，星图对应星回暗轮廓 */
  const undoDone = useCallback((id: string): void => {
    ensureWlAudio();
    SND_UNDO();
    setItems((prev) => prev.map((w) => (w.id === id && w.doneAt != null
      ? { ...w, doneAt: null, doneBy: null, note: '' }
      : w)));
    showToast('已撤销，星星先收回星图');
  }, [showToast]);

  /** 保存点亮记录（完成人 + 一句感想） */
  const saveNote = useCallback((id: string, note: string, doneBy: 'me' | 'ta'): void => {
    setItems((prev) => prev.map((w) => (w.id === id && w.doneAt != null
      ? { ...w, note: note.trim().slice(0, 80), doneBy }
      : w)));
    setNoteId(null);
    showToast('点亮记录已保存');
  }, [showToast]);

  /** 删除（ConfirmDialog 二次确认后执行） */
  const removeWish = useCallback((id: string): void => {
    ensureWlAudio();
    SND_DEL();
    setItems((prev) => prev.filter((w) => w.id !== id));
    setConfirmId(null);
    showToast('愿望已删除');
  }, [showToast]);

  const changeSound = useCallback((on: boolean): void => {
    setSoundOn(on);
    try { window.localStorage.setItem('wl-sound', on ? '1' : '0'); } catch { /* 忽略 */ }
    if (on) { ensureWlAudio(); tone([523, 784], 0.1, 0.06); }
  }, []);

  const filters: { key: WishFilter; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: counts.all },
    { key: 'me', label: '我提的', count: counts.me },
    { key: 'ta', label: 'TA提的', count: counts.ta },
    { key: 'done', label: '已完成', count: counts.done },
    { key: 'doing', label: '进行中', count: counts.doing },
  ];

  return (
    <IOSScreen>
      <div className="relative flex min-h-full w-full flex-col bg-gradient-to-b from-[#f6f7f9] via-[#eef0f3] to-[#e7eaee] dark:from-[#14161a] dark:via-[#101216] dark:to-[#0d0f12]">
        {/* 顶栏：标题（点按回主屏）+ 右上「玩法」胶囊 */}
        <div className="flex shrink-0 items-end justify-between px-4 pb-2.5 pt-[54px]">
          <button type="button" onClick={backHome} aria-label="愿望清单，点按返回主界面"
            className="flex items-center gap-1 text-left transition active:opacity-60">
            <ChevronLeft className="h-6 w-6 shrink-0 text-[#5b6167]/70 dark:text-[#a8adb2]/70" strokeWidth={2.4} />
            <span className="flex flex-col">
              <span className={`text-[25px] font-black leading-[1.12] tracking-wide ${INK}`}>愿望清单</span>
              <span className="mt-0.5 text-[11px] font-bold tracking-wide text-[#8a9096] dark:text-[#8f959b]">情侣共享 · 一起点亮星图</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => setHowtoOpen(true)}
            aria-label="打开玩法说明"
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-bold ${GLASS_SOFT} ${INK_SOFT} active:scale-95 transition`}
          >
            <HelpCircle className="h-3.5 w-3.5" />玩法
          </button>
        </div>

        {/* 星图区：完成度汇成星图 */}
        <StarMap items={items} doneCount={doneCount} total={items.length} rate={rate} starTitle={starTitle} litId={litFx} />

        {/* 顶部统计行 */}
        <div className="mt-3 grid shrink-0 grid-cols-3 gap-2.5 px-3">
          <div className={`flex flex-col rounded-[18px] px-3.5 py-2.5 ${GLASS}`}>
            <span className={`flex items-center gap-1 text-[10.5px] font-bold ${INK_SOFT}`}>
              <ListChecks className="h-3 w-3 shrink-0" />总愿望
            </span>
            <span className={`mt-1 text-[20px] font-black leading-none tabular-nums ${INK}`}>{items.length}</span>
          </div>
          <div className={`flex flex-col rounded-[18px] px-3.5 py-2.5 ${GLASS}`}>
            <span className={`flex items-center gap-1 text-[10.5px] font-bold ${INK_SOFT}`}>
              <BadgeCheck className="h-3 w-3 shrink-0" />已完成
            </span>
            <span className={`mt-1 text-[20px] font-black leading-none tabular-nums ${AMBER_TXT}`}>{doneCount}</span>
          </div>
          <div className={`flex flex-col rounded-[18px] px-3.5 py-2.5 ${GLASS}`}>
            <span className={`flex items-center gap-1 text-[10.5px] font-bold ${INK_SOFT}`}>
              <Percent className="h-3 w-3 shrink-0" />完成率
            </span>
            <span className={`mt-1 text-[20px] font-black leading-none tabular-nums ${INK}`}>{rate}%</span>
          </div>
        </div>

        {/* 分类筛选胶囊行 */}
        <div className="no-scrollbar mt-3 flex shrink-0 items-center gap-2 overflow-x-auto px-3 pb-0.5">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-[7px] text-[12.5px] font-bold transition ${
                filter === f.key ? INK_BTN : `${GLASS_SOFT} ${INK}`
              }`}
            >
              {f.label}
              <span className={`text-[11px] font-semibold tabular-nums ${filter === f.key ? 'text-white/70' : 'text-[#9aa0a6]'}`}>
                {f.count}
              </span>
            </button>
          ))}
        </div>

        {/* 愿望卡列表（自定义滚动条见组件内样式标签） */}
        <div className="wl-list mt-2.5 min-h-0 flex-1 overflow-y-auto px-3 pb-24">
          {visible.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {visible.map((w, i) => (
                <WishCard
                  key={w.id}
                  item={w}
                  meName={meName}
                  meAvatar={meAvatar}
                  taName={taName}
                  taAvatar={taAvatar}
                  onCheckIn={checkIn}
                  onUndo={undoDone}
                  onDelete={setConfirmId}
                  onEditNote={setNoteId}
                  style={{ animation: `wlCardIn .3s ease-out ${Math.min(i, 8) * 0.03}s both` }}
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            /* 空清单引导：许个愿 / 让 TA 先提一个 */
            <div className="flex flex-col items-center gap-3.5 pt-14 text-center">
              <div className="h-12 w-12 opacity-40">
                <FiveStar lit={false} />
              </div>
              <div>
                <p className={`text-[15px] font-bold ${INK}`}>清单还空着</p>
                <p className={`mt-1 text-[12px] ${INK_SOFT}`}>写下第一件想和{taName}一起完成的事</p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setAddOpen(true)}
                  aria-label="许第一个愿望"
                  className={`flex items-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-bold ${INK_BTN}`}
                >
                  <Plus className="h-4 w-4" strokeWidth={2.6} />许个愿
                </button>
                <button
                  type="button"
                  onClick={() => { ensureWlAudio(); proposeFromTa(); }}
                  className={`flex items-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-bold ${GLASS_SOFT} ${INK} active:scale-95 transition`}
                >
                  <Dices className="h-4 w-4 text-[#b07f10] dark:text-[#ffd35c]" />让 {cutText(taName, 6)} 先提一个
                </button>
              </div>
            </div>
          ) : (
            <div className="pt-14 text-center">
              <p className={`text-[13px] font-semibold ${INK_SOFT}`}>这个筛选下还没有愿望</p>
            </div>
          )}
        </div>

        {/* 底部悬浮「+」胶囊 */}
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          aria-label="添加愿望"
          className={`absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-5 py-3 text-[13.5px] font-bold shadow-[0_8px_24px_rgba(35,39,44,0.35)] ${INK_BTN}`}
        >
          <Plus className="h-4 w-4" strokeWidth={2.6} />许个愿
        </button>

        {/* 弹层们 */}
        {addOpen && (
          <AddSheet
            meName={meName}
            meAvatar={meAvatar}
            taName={taName}
            taAvatar={taAvatar}
            onAdd={addWish}
            onPropose={proposeFromTa}
            onClose={() => setAddOpen(false)}
          />
        )}
        {noteItem && noteItem.doneAt != null && (
          <NoteSheet
            item={noteItem}
            meName={meName}
            meAvatar={meAvatar}
            taName={taName}
            taAvatar={taAvatar}
            onSave={saveNote}
            onClose={() => setNoteId(null)}
          />
        )}
        {confirmItem && (
          <ConfirmDialog
            text={confirmItem.text}
            onCancel={() => setConfirmId(null)}
            onConfirm={() => removeWish(confirmItem.id)}
          />
        )}
        {howtoOpen && (
          <HowToPanel
            soundOn={soundOn}
            onSoundChange={changeSound}
            onClose={() => setHowtoOpen(false)}
          />
        )}

        {/* 吐司 */}
        {toast && (
          <div
            role="status"
            className="pointer-events-none absolute left-1/2 top-[104px] z-[70] -translate-x-1/2 rounded-full bg-[#22262b]/92 px-4 py-2 text-[12.5px] font-semibold text-white shadow-lg backdrop-blur"
            style={{ animation: 'wlPopIn .18s ease-out both' }}
          >
            {toast}
          </div>
        )}

        {/* 本组件关键帧 + 列表自定义滚动条 + reduced-motion 静态化（注入方式同 draw-guess） */}
        <style>{`
          @keyframes wlPopIn { from { opacity: 0; transform: translateY(6px) scale(.96); } }
          @keyframes wlFade { from { opacity: 0; } }
          @keyframes wlSheetUp { from { transform: translateY(100%); } }
          @keyframes wlCardIn { from { opacity: 0; transform: translateY(8px); } }
          @keyframes wlTwinkle { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.86); } }
          @keyframes wlStarPop { 0% { transform: scale(0) rotate(-60deg); opacity: 0; } 62% { transform: scale(1.32) rotate(6deg); opacity: 1; } 100% { transform: scale(1) rotate(0deg); opacity: 1; } }
          @keyframes wlBurst { from { transform: translate(-50%,-50%) scale(.35); opacity: .95; } to { transform: translate(-50%,-50%) scale(2.4); opacity: 0; } }
          .wl-list::-webkit-scrollbar { width: 4px; }
          .wl-list::-webkit-scrollbar-thumb { background: rgba(130,138,146,.4); border-radius: 4px; }
          .wl-list::-webkit-scrollbar-track { background: transparent; }
          @media (prefers-reduced-motion: reduce) {
            .wl-anim, .wl-burst { animation: none !important; opacity: 1 !important; transform: none !important; }
          }
        `}</style>
      </div>
    </IOSScreen>
  );
}
