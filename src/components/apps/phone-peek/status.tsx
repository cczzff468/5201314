'use client';

/**
 * v4.9.97 查手机新增「实时状态」App（机主令五板块）；
 * v4.9.98 机主令「把实时状态 App 变成健康 APP + 界面再美化」——更名「健康」并整体
 * 换 Apple Health 风格：systemGray6 灰底 + 白卡去蓝描边 + 五板块专属色（轨迹橙/生理粉/
 * 事件靛/设备青/活动绿，与 Apple 健康分类色同源）；生理页新增异常红色关怀提示；导出
 * computeStatusMetrics / mapPointsOf / openPeekStatusAt / peekStatusSlotNow 供
 * PhonePeekApp 主屏小组件与时段推送复用。原 v4.9.97 五板块：
 *   1. 看看TA在哪里（轨迹）：伪地图今日行动路径 + 步数/移动距离/外出时长 + 停留点安排 +
 *      近三天轨迹概览（最常停留点/最高步数日/生活规律）
 *   2. 看看TA最近怎么样（生理）：睡眠时长（深睡/浅睡/REM/梦境记录）+ 心率/精力/情绪/压力 +
 *      今日摄入/消耗 + 近三天趋势 + HRV/血氧/呼吸/体温/静息心率/水分
 *   3. 看看TA在做什么！（当前事件）：事情内容/时间/位置/详情 + 当前瞬间图片快照（AI 绘制）+
 *      事件相关记录 + 使用手机频率 + 事件影响和当下心声
 *   4. 看看TA的手机设备状态：电量/Wi-Fi/手机状态 + 使用时长/常用APP/APP分布 + 活跃时长/电量变化
 *   5. 看看TA这几天都在干嘛（活动记录）：手机使用轨迹+日常活动，可看当天和近三天
 *
 * 数据口径：人味内容（事件池/梦境/心声/常去点/活动记录/三餐）= status 段 LLM 生成（缺段自动
 * 懒生成，与 browser 段同机制）；数值类（步数/心率/睡眠结构/HRV/电量…）= 联系人 id + 日期
 * 本地哈希稳定生成——当天刷新不乱跳、隔天自然变化、零生成失败面（与屏幕使用时间同口径）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertCircle, BatteryFull, BedDouble, BookOpenCheck, Brain, ChevronLeft, ChevronRight, Clock3,
  Flame, Footprints, GlassWater, HeartPulse, MapPin, Map as MapIcon,
  Moon, Navigation, RefreshCw, Route, Signal, Smartphone, Sparkles, Thermometer,
  TrendingUp, UtensilsCrossed, Wifi, Wind, Zap,
} from 'lucide-react';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import { generateCharacterPhoto, imgGenConfigReady } from '@/lib/imggen';
import { useSettings } from '@/lib/ios/store';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import type { PeekStatus, PeekStatusEvent } from '@/lib/phone-peek';
import type { PeekPageCtx } from './pages';
import { DefaultAvatar } from '@/components/apps/default-avatar';

// ---------------- 通用小工具（各 owner-pages 同款，本地自持一份） ----------------

/** 稳定哈希（同 id 同 salt 恒同值；与 owner-pages 各文件同实现） */
function hashOf(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** 轻量吐司（顶部悬浮黑底胶囊） */
function PeekToast({ msg }: { msg: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-[92px] z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-4 py-1.5 text-[13px] text-white ring-1 ring-white/[0.14] backdrop-blur-xl"
    >
      {msg}
    </div>
  );
}

/** 3 秒吐司状态机 */
function usePeekToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** TA 头像（微信槽位优先，回退信息槽位与全局默认） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

/** 当前时段（与 status 段 events 的 slot 对齐）；v4.9.98 导出供 PhonePeekApp 时段推送共用 */
export function peekStatusSlotNow(): string {
  const h = new Date().getHours();
  if (h < 11) return 'morning';
  if (h < 14) return 'noon';
  if (h < 18) return 'afternoon';
  if (h < 23) return 'evening';
  return 'night';
}
const SLOT_NOW = peekStatusSlotNow;
const SLOT_LABEL: Record<string, string> = {
  morning: '早上', noon: '中午', afternoon: '下午', evening: '晚上', night: '深夜',
};
/** 时段中文名（v4.9.98 导出：时段推送胶囊文案用） */
export function peekStatusSlotLabel(slot: string): string {
  return SLOT_LABEL[slot] ?? '此刻';
}

// ---------------- 数值系统（联系人 id + 日期本地哈希，稳定不跳） ----------------

/** 今天/昨天/前天的日期键（近三天趋势各取各的哈希） */
function dateKeyOf(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** 哈希区间取数（seed 进 id+日期，当天稳定/隔天变化） */
function range(seed: string, salt: number, min: number, max: number, step = 1): number {
  const h = hashOf(seed, salt);
  const v = min + (h % Math.max(1, Math.round((max - min) / step) + 1)) * step;
  return Math.min(max, Math.max(min, v));
}

/** 通用卡片样式（查手机 iOS 蓝白系，深色同适配） */
const CARD =
  'rounded-[16px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_6px_16px_rgba(0,0,0,0.04)] dark:bg-[#1C1C1E]';
const CHIP =
  'rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/70 dark:bg-white/10 dark:text-zinc-300';

/** 全部本地哈希数值（一次算好，五子页共用；v4.9.98 导出供主屏 2x2 小组件复用同一口径） */
export function computeStatusMetrics(id: string, battery: number) {
  const t0 = dateKeyOf(0);
    const t1 = dateKeyOf(1);
    const t2 = dateKeyOf(2);
    // —— 轨迹 ——
    const steps = range(`${id}|${t0}`, 11, 5200, 15800, 20);
    const distKm = Math.round(steps * 0.00072 * 10) / 10;
    const outMin = range(`${id}|${t0}`, 13, 72, 408, 5);
    const steps3 = [steps, range(`${id}|${t1}`, 11, 4800, 15200, 20), range(`${id}|${t2}`, 11, 4400, 14600, 20)];
    // —— 睡眠 ——
    const totalSleep = range(`${id}|${t0}`, 21, 392, 548, 4); // 分钟
    const deepPct = range(`${id}|${t0}`, 22, 18, 26);
    const remPct = range(`${id}|${t0}`, 23, 18, 24);
    const awakePct = Math.min(6, range(`${id}|${t0}`, 24, 2, 6));
    const lightPct = 100 - deepPct - remPct - awakePct;
    const bedH = 22 + (hashOf(`${id}|${t0}`, 25) % 3); // 22~24 点
    const bedM = [5, 15, 26, 35, 42, 50, 58][hashOf(`${id}|${t0}`, 26) % 7];
    // —— 生理 ——
    const hrNow = range(`${id}|${t0}|${SLOT_NOW()}`, 31, 62, 96);
    const hrRest = range(`${id}|${t1}`, 32, 54, 72);
    const energy = range(`${id}|${t0}`, 33, 35, 88);
    const stress = range(`${id}|${t0}`, 34, 12, 68);
    const hrv = range(`${id}|${t1}`, 35, 34, 68);
    const spo2 = range(`${id}|${t0}`, 36, 95, 99);
    const breath = range(`${id}|${t0}`, 37, 12, 18);
    const temp = Math.round((36.2 + (hashOf(`${id}|${t0}`, 38) % 8) * 0.09) * 10) / 10;
    const water = range(`${id}|${t0}`, 39, 900, 2100, 50);
    const inKcal = range(`${id}|${t0}`, 41, 1350, 2450, 10);
    const outKcal = inKcal + range(`${id}|${t0}`, 42, -120, 320, 10);
    const mood3 = [
      range(`${id}|${t0}`, 43, 2, 9),
      range(`${id}|${t1}`, 43, 2, 9),
      range(`${id}|${t2}`, 43, 2, 9),
    ];
    const stress3 = [stress, range(`${id}|${t1}`, 34, 12, 68), range(`${id}|${t2}`, 34, 12, 68)];
    const sleep3 = [totalSleep, range(`${id}|${t1}`, 21, 380, 560, 4), range(`${id}|${t2}`, 21, 380, 560, 4)];
    // —— 设备 ——
    const useMin = range(`${id}|${t0}`, 51, 150, 450, 5);
    const unlocks = range(`${id}|${t0}`, 52, 38, 122);
    const wifiName = ['家里的Wi-Fi', 'TA-5G', '公司前台', '全家200M', '奶茶店免费Wi-Fi', '图书馆免费Wi-Fi'][
      hashOf(`${id}|${t0}`, 53) % 6
    ];
    const firstPickup = range(`${id}|${t0}`, 54, 6, 8) * 60 + [12, 26, 40, 53, 58][hashOf(`${id}|${t0}`, 55) % 5];
    // 8 小时桶活跃分布（7~23点，早晚高中午低的真人作息 ± 哈希抖动）
    const buckets = Array.from({ length: 8 }, (_, i) => {
      const base = [0.9, 0.55, 0.45, 0.6, 0.5, 0.55, 0.7, 1][i];
      return Math.round(base * useMin * (0.75 + ((hashOf(`${id}|${t0}|b${i}`, 61) % 50) / 100)));
    });
    const appsTop = [
      { name: '微信', min: Math.round(useMin * 0.32), color: '#07C160' },
      { name: '小红书', min: Math.round(useMin * 0.16), color: '#FF2442' },
      { name: '王者荣耀', min: Math.round(useMin * 0.12), color: '#F7A42C' },
      { name: '淘宝', min: Math.round(useMin * 0.09), color: '#FF5000' },
      { name: '网易云音乐', min: Math.round(useMin * 0.08), color: '#C20C0C' },
    ];
    // 电量变化（今天 7 点 → 现在的 6 段折线，收敛到 device.battery 真值）
    const battNow = battery > 2 ? battery : 68;
    const battStart = Math.min(100, battNow + range(`${id}|${t0}`, 56, 18, 46));
    const battCurve = Array.from({ length: 6 }, (_, i) =>
      Math.round(battStart + ((battNow - battStart) * i) / 5 + (i === 5 ? 0 : (hashOf(`${id}|${t0}|c${i}`, 57) % 7) - 3)),
    ).map((v) => Math.max(3, Math.min(100, v)));
    return {
      steps, distKm, outMin, steps3,
      totalSleep, deepPct, remPct, awakePct, lightPct, bedH, bedM,
      hrNow, hrRest, energy, stress, hrv, spo2, breath, temp, water, inKcal, outKcal,
      mood3, stress3, sleep3,
      useMin, unlocks, wifiName, firstPickup, buckets, appsTop, battNow, battCurve,
    };
}

type Metrics = ReturnType<typeof computeStatusMetrics>;

/** 组件层薄封装（memo 同口径） */
function useMetrics(contact: ContactRecord, battery: number): Metrics {
  return useMemo(() => computeStatusMetrics(contact.id, battery), [contact.id, battery]);
}

/** 分钟 → 「X小时Y分」 */
function hm(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}小时${m}分` : `${m}分钟`;
}

/** 情绪值（2~9）→ 文案与 emoji */
function moodOf(v: number): { label: string; emoji: string } {
  if (v >= 8) return { label: '元气满满', emoji: '٩(๑>◡<๑)۶' };
  if (v >= 6) return { label: '开心', emoji: '(*´▽`*)' };
  if (v >= 5) return { label: '平静', emoji: '(｡･ω･｡)' };
  if (v >= 4) return { label: '有点想机主', emoji: '(๑•́ ₃ •̀๑)' };
  if (v >= 3) return { label: '淡淡的emo', emoji: '(｡•́︿•̀｡)' };
  return { label: '有点低落', emoji: '(っ- ‸ - ς)' };
}

/** 压力值 → 分级 */
function stressOf(v: number): { label: string; tone: string } {
  if (v < 28) return { label: '低', tone: 'text-[#07C160]' };
  if (v < 50) return { label: '中等', tone: 'text-[#F7A42C]' };
  return { label: '偏高', tone: 'text-[#FF3B30]' };
}

// ---------------- 事件选取（按当前真实时间取对应时段） ----------------

function pickEvent(status: PeekStatus, slot: string): PeekStatusEvent | null {
  const exact = status.events.find((e) => e.slot === slot);
  if (exact) return exact;
  const order = ['morning', 'noon', 'afternoon', 'evening', 'night'];
  const idx = order.indexOf(slot);
  for (let d = 1; d <= 4; d++) {
    const near = status.events.find((e) => e.slot === order[Math.max(0, idx - d)]);
    if (near) return near;
  }
  return status.events[0] ?? null;
}

// ============================================================================
// 主组件：健康 App（主页 + 五个子页的容器与导航）
// ============================================================================

type StatusTab = 'home' | 'track' | 'health' | 'event' | 'device' | 'activity';
export type { StatusTab };

/**
 * v4.9.98 机主令「TA 主屏加 2x2 轨迹/事件桌面卡片」：主屏小组件点击后直达对应子页——
 * 模块级待开页（PeekStatusPage 挂载时取走一次即清空；openTaApp 每次新挂载，取的是最新值）
 */
let pendingStatusTab: StatusTab | null = null;
export function openPeekStatusAt(tab: StatusTab) {
  pendingStatusTab = tab;
}

export function PeekStatusPage({ ctx }: { ctx: PeekPageCtx }) {
  const [toastMsg, showToast] = usePeekToast();
  const [tab, setTab] = useState<StatusTab>(() => {
    const t = pendingStatusTab ?? 'home';
    pendingStatusTab = null;
    return t;
  });
  const status = ctx.pack.status;
  const bootOk = ctx.pack.createdAt > 0;
  const busy = ctx.busySection === 'status';
  const taAvatar = useTaAvatar(ctx.contact);
  const charName = ctx.charName || 'TA';
  const m = useMetrics(ctx.contact, ctx.pack.device.battery);

  /** status 段为空时自动懒生成一次（与 browser 页同机制） */
  const empty = status.events.length === 0 && status.activities.length === 0 && status.spots.length === 0;
  const attempted = useRef(false);
  useEffect(() => {
    if (empty && bootOk && !busy && !attempted.current) {
      attempted.current = true;
      ctx.onRefresh('status');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty, bootOk, busy]);

  const refresh = useCallback(() => {
    ctx.onRefresh('status');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.onRefresh]);

  const nowEvent = useMemo(() => pickEvent(status, SLOT_NOW()), [status]);

  /** 顶栏（主页 = 返回 TA 主屏；子页 = 返回主页；右上角换一批图标） */
  const TopBar = ({ label, testid }: { label: string; testid: string }) => (
    <header
      className="shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90"
      data-testid={testid}
    >
      <div className="flex items-center gap-2 px-4 py-2">
        <button
          type="button"
          aria-label={tab === 'home' ? '返回主屏' : '返回健康'}
          onClick={() => (tab === 'home' ? ctx.onBack() : setTab('home'))}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground transition active:scale-90"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-foreground">{label}</span>
        <button
          type="button"
          aria-label="换一批 TA 的健康数据"
          disabled={busy}
          onClick={refresh}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground transition hover:bg-foreground/10 active:scale-90 disabled:opacity-50"
        >
          <RefreshCw className={`h-[18px] w-[18px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
    </header>
  );

  /** 生成中/空态（status 段还没生成出来时给骨架与提示） */
  const PageBody = () => {
    if (empty) {
      return (
        <div className="px-5 pt-5">
          <div className="flex flex-col items-center gap-3 rounded-[16px] bg-white px-6 py-10 text-center shadow-[0_1px_3px_rgba(0,0,0,0.06),0_6px_16px_rgba(0,0,0,0.04)] dark:bg-[#1C1C1E]">
            <Sparkles className="h-9 w-9 animate-pulse text-[#FF2D55] dark:text-[#FF6482]" strokeWidth={1.6} aria-hidden="true" />
            <p className="text-[15px] font-medium text-foreground/75">
              {busy ? `正在同步 ${charName} 的健康数据…` : bootOk ? `${charName} 的健康数据还没有生成成功` : 'TA 的手机内容还没有生成成功'}
            </p>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              轨迹 · 生理 · 正在做的事 · 手机状态 · 活动记录，生成完都在这儿
            </p>
          </div>
        </div>
      );
    }
    switch (tab) {
      case 'track': return <TrackPage ctx={ctx} m={m} />;
      case 'health': return <HealthPage ctx={ctx} m={m} />;
      case 'event': return <EventPage ctx={ctx} m={m} nowEvent={nowEvent} onToast={showToast} />;
      case 'device': return <DevicePage ctx={ctx} m={m} />;
      case 'activity': return <ActivityPage ctx={ctx} m={m} />;
      default: return (
        <HomePage
          ctx={ctx}
          avatar={taAvatar}
          charName={charName}
          nowEvent={nowEvent}
          m={m}
          onOpen={(t) => setTab(t)}
        />
      );
    }
  };

  const titles: Record<StatusTab, string> = {
    home: '健康',
    track: '看看TA在哪里',
    health: '看看TA最近怎么样',
    event: '看看TA在做什么',
    device: 'TA 的手机设备状态',
    activity: '看看TA这几天都在干嘛',
  };

  return (
    <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]">
      <TopBar label={titles[tab]} testid={`peek-status-topbar-${tab}`} />
      <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(118px,calc(env(safe-area-inset-bottom)+92px))]">
        <PageBody />
      </main>
      {toastMsg && <PeekToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 主页：TA 现在的头部卡 + 五大板块入口
// ============================================================================

function HomePage({
  ctx, avatar, charName, nowEvent, m, onOpen,
}: {
  ctx: PeekPageCtx;
  avatar: string | null;
  charName: string;
  nowEvent: PeekStatusEvent | null;
  m: Metrics;
  onOpen: (t: StatusTab) => void;
}) {
  const status = ctx.pack.status;
  const entries: { tab: StatusTab; label: string; sub: string; icon: typeof Footprints; from: string; to: string }[] = [
    { tab: 'track', label: '看看TA在哪里', sub: `今日 ${m.steps.toLocaleString()} 步 · ${m.distKm} 公里 · 外出 ${hm(m.outMin)}`, icon: Footprints, from: '#FFEDD4', to: '#FF9500' },
    { tab: 'health', label: '看看TA最近怎么样', sub: `心率 ${m.hrNow} · 精力 ${m.energy}% · 昨夜睡了 ${hm(m.totalSleep)}`, icon: HeartPulse, from: '#FFE0EA', to: '#FF2D55' },
    { tab: 'event', label: '看看TA在做什么！', sub: nowEvent ? `${SLOT_LABEL[nowEvent.slot]} · ${nowEvent.what}` : 'TA 此刻在做的事', icon: Zap, from: '#E4E4FB', to: '#5E5CE6' },
    { tab: 'device', label: '看看TA的手机设备状态', sub: `电量 ${m.battNow}% · 已解锁 ${m.unlocks} 次 · 屏幕亮了 ${hm(m.useMin)}`, icon: Smartphone, from: '#DCF1F5', to: '#30B0C7' },
    { tab: 'activity', label: '看看TA这几天都在干嘛', sub: `${status.activities.length} 条近三天活动 · 含手机使用轨迹`, icon: Route, from: '#DFF3E3', to: '#34C759' },
  ];
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4">
      {/* 头部卡：TA 头像 + 当前事件摘要 */}
      <section className={`${CARD} flex items-center gap-3.5`} data-testid="peek-status-home-head">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt={charName} className="h-[54px] w-[54px] shrink-0 rounded-full object-cover ring-2 ring-[#FF2D55]/25" />
        ) : (
          <DefaultAvatar size={54} />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[16px] font-bold leading-tight text-foreground">
            {charName}
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#07C160] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#07C160]" />
            </span>
            <span className="text-[11px] font-medium text-[#07C160]">在线</span>
          </p>
          <p className="mt-1 truncate text-[12.5px] leading-snug text-muted-foreground" data-testid="peek-status-home-now">
            {nowEvent ? `${SLOT_LABEL[nowEvent.slot]}在 ${nowEvent.place} · ${nowEvent.what}` : `现在 · ${SLOT_LABEL[SLOT_NOW()]}`}
          </p>
        </div>
      </section>

      {/* 五大板块入口 */}
      <nav aria-label="健康板块" className="flex flex-col gap-2.5">
        {entries.map((e) => {
          const Icon = e.icon;
          return (
            <button
              key={e.tab}
              type="button"
              onClick={() => onOpen(e.tab)}
              aria-label={e.label}
              data-testid={`peek-status-entry-${e.tab}`}
              className={`${CARD} flex items-center gap-3.5 !p-3.5 text-left transition active:scale-[0.98]`}
            >
              <span
                aria-hidden="true"
                className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[14px]"
                style={{ background: `linear-gradient(135deg, ${e.from}, ${e.to})` }}
              >
                <Icon className="h-[22px] w-[22px] text-white" strokeWidth={2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15.5px] font-semibold leading-tight text-foreground">{e.label}</span>
                <span className="mt-1 block truncate text-[11.5px] leading-tight text-muted-foreground">{e.sub}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" strokeWidth={2.2} aria-hidden="true" />
            </button>
          );
        })}
      </nav>

      {/* 生活规律小结（status.routine） */}
      {status.routine ? (
        <section className={`${CARD} flex gap-3`} data-testid="peek-status-home-routine">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FF2D55]/10 text-[#FF2D55] dark:bg-[#FF6482]/15 dark:text-[#FF6482]">
            <BookOpenCheck className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold text-muted-foreground">TA 最近的生活规律</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-foreground">{status.routine}</p>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** 各子页统一收尾行（底部装饰：桌宠常驻右下角，让被遮区域只剩这行小字） */
function BottomCap({ text = '到底啦 · 点右上角换一批，看 TA 新的一天' }: { text?: string }) {
  return (
    <p className="select-none pb-1 pt-1 text-center text-[11px] tracking-wide text-muted-foreground/60 dark:text-zinc-500" aria-hidden="true">
      — {text} —
    </p>
  );
}

// ============================================================================
// 子页 1：轨迹（看看TA在哪里）
// ============================================================================

/** 伪地图停留点坐标（按联系人 id 稳定散布；v4.9.98 导出供主屏轨迹小组件复用同一口径） */
export function mapPointsOf(status: PeekStatus, id: string) {
  const names = ['家里', ...status.spots.map((s) => s.name).slice(0, 4)];
  /* 固定锚位网格（左上→右上蛇形）+ ±6px 哈希抖动——点与点、标签与标签永不叠压 */
  const ANCHORS = [
    { x: 46, y: 46 },
    { x: 152, y: 84 },
    { x: 254, y: 48 },
    { x: 218, y: 166 },
    { x: 92, y: 196 },
  ];
  const pts = names.slice(0, 5).map((name, i) => ({
    name,
    x: Math.max(24, Math.min(300, ANCHORS[i].x + ((hashOf(`${id}|mx${i}`, 71) % 13) - 6))),
    y: Math.max(26, Math.min(212, ANCHORS[i].y + ((hashOf(`${id}|my${i}`, 72) % 13) - 6))),
    stay: status.spots[i - 1],
  }));
  return pts;
}

function TrackPage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {
  const status = ctx.pack.status;
  const pts = useMemo(() => mapPointsOf(status, ctx.contact.id), [status, ctx.contact.id]);
  const cur = pts[pts.length - 1];
  const maxStepsDay = m.steps3.indexOf(Math.max(...m.steps3));
  const topSpot = status.spots[0];
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4">
      {/* 伪地图：今日行动路径 */}
      <section className="overflow-hidden rounded-[16px] shadow-[0_1px_3px_rgba(0,0,0,0.06),0_8px_20px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.05] dark:ring-white/[0.08]" data-testid="peek-status-track-map">
        <svg viewBox="0 0 340 246" className="block h-auto w-full" role="img" aria-label="TA 的今日行动路径地图">
          {/* 底图：浅街区 + 公园 + 水域 */}
          <rect x="0" y="0" width="340" height="246" fill="#E9EFE7" className="dark:opacity-90" />
          {[28, 92, 156, 214].map((y) => <rect key={`h${y}`} x="0" y={y} width="340" height="14" fill="#F6F8F4" className="dark:opacity-80" />)}
          {[52, 148, 236, 300].map((x) => <rect key={`v${x}`} x={x} y="0" width="12" height="246" fill="#F6F8F4" className="dark:opacity-80" />)}
          <rect x="252" y="40" width="66" height="52" rx="12" fill="#CDE6C8" className="dark:opacity-80" />
          <rect x="30" y="168" width="52" height="44" rx="12" fill="#BEDCF2" className="dark:opacity-80" />
          {/* 行动路径 */}
          <polyline
            points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="#0A84FF"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="1 7"
          />
          {pts.map((p, i) => (
            <g key={p.name + i}>
              <circle cx={p.x} cy={p.y} r={i === pts.length - 1 ? 7 : 5.5} fill={i === pts.length - 1 ? '#FF2D7E' : '#0A84FF'} stroke="#fff" strokeWidth="2" />
              {i < 3 ? (
                <text
                  x={p.x + 9}
                  y={i % 2 === 0 ? p.y - 7 : p.y + 15}
                  fontSize="10"
                  fill="#3A4A5C"
                  stroke="#E9EFE7"
                  strokeWidth="3"
                  strokeLinejoin="round"
                  paintOrder="stroke"
                  className="dark:fill-[#c9d4e2] dark:stroke-[#232b33]"
                >
                  {p.name}
                </text>
              ) : null}
            </g>
          ))}
          {/* 当前位置标签（红点上「TA 在这」白描边小字） */}
          {cur ? (
            <text
              x={Math.min(286, cur.x + 11)}
              y={cur.y - 9}
              fontSize="10"
              fill="#D6335C"
              stroke="#E9EFE7"
              strokeWidth="3"
              strokeLinejoin="round"
              paintOrder="stroke"
              className="dark:fill-[#ff7d9c] dark:stroke-[#232b33]"
            >
              TA 在这
            </text>
          ) : null}
          {/* 当前位置脉冲 */}
          {cur ? (
            <circle cx={cur.x} cy={cur.y} r="12" fill="#FF2D7E" opacity="0.25">
              <animate attributeName="r" values="9;15;9" dur="1.6s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.35;0.05;0.35" dur="1.6s" repeatCount="indefinite" />
            </circle>
          ) : null}
        </svg>
        <div className="flex items-center gap-2 bg-white px-3.5 py-2.5 dark:bg-white/[0.06]">
          <MapPin className="h-4 w-4 shrink-0 text-[#FF2D7E]" strokeWidth={2.2} aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/85 dark:text-zinc-200">
            现在在 <b className="font-semibold">{cur?.name ?? 'TA 的常去地'}</b>
            {ctx.pack.status.spots[0] ? ` · 附近常去：${ctx.pack.status.spots[0].name}` : ''}
          </p>
        </div>
      </section>

      {/* 今日三格：步数 / 移动距离 / 外出时长 */}
      <section className="grid grid-cols-3 gap-2.5" data-testid="peek-status-track-stats">
        {[
          { icon: Footprints, label: '今日步数', val: m.steps.toLocaleString(), unit: '步' },
          { icon: Navigation, label: '移动距离', val: String(m.distKm), unit: '公里' },
          { icon: Clock3, label: '外出时长', val: hm(m.outMin), unit: '' },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className={`${CARD} !p-3 text-center`}>
              <Icon className="mx-auto h-[18px] w-[18px] text-[#FF9500] dark:text-[#FFB340]" strokeWidth={2} aria-hidden="true" />
              <p className="mt-1.5 break-words text-[16px] font-bold tabular-nums leading-tight text-foreground">{s.val}</p>
              <p className="mt-0.5 text-[10.5px] text-muted-foreground">{s.label}{s.unit ? `（${s.unit}）` : ''}</p>
            </div>
          );
        })}
      </section>

      {/* 停留点相关安排 */}
      <section className="px-1">
        <p className="mb-2 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">TA 的停留点安排</p>
        <div className="flex flex-col gap-1.5">
          {status.spots.map((s, i) => (
            <div key={`${s.name}-${i}`} className={`${CARD} !p-3`} data-testid="peek-status-track-spot">
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#FF9500]/10 text-[#FF9500] dark:bg-[#FFB340]/15 dark:text-[#FFB340]">
                  <MapIcon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[14px] font-semibold text-foreground">{s.name}</span>
                    <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-px text-[10px] text-muted-foreground dark:bg-white/10">{s.kind}</span>
                  </span>
                  <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{s.when || '常来'}</span>
                </span>
              </div>
              {s.note ? <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/80 dark:text-zinc-300">{s.note}</p> : null}
            </div>
          ))}
        </div>
      </section>

      {/* 近三天轨迹概览 */}
      <section className="px-1">
        <p className="mb-2 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">近三天轨迹概览</p>
        <div className={`${CARD}`} data-testid="peek-status-track-3days">
          {/* 三天步数柱 */}
          <div className="flex items-end justify-around gap-2 px-2 pt-1">
            {[
              { d: '前天', v: m.steps3[2] },
              { d: '昨天', v: m.steps3[1] },
              { d: '今天', v: m.steps3[0] },
            ].map((x, i) => {
              const max = Math.max(...m.steps3);
              const h = 22 + Math.round((x.v / max) * 68);
              const isMax = maxStepsDay === [2, 1, 0][i];
              return (
                <div key={x.d} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className={`text-[10px] font-medium tabular-nums ${isMax ? 'text-[#FF9500] dark:text-[#FFB340]' : 'text-muted-foreground'}`}>
                    {x.v.toLocaleString()}
                  </span>
                  <span
                    className={`w-[34px] rounded-t-[6px] ${isMax ? 'bg-gradient-to-t from-[#FF9500] to-[#FFB340]' : 'bg-[#F2D5B0] dark:bg-[#6b5230]'}`}
                    style={{ height: h }}
                    aria-hidden="true"
                  />
                  <span className="text-[11px] text-muted-foreground">{x.d}{isMax ? ' · 最高' : ''}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            <p className="text-[12.5px] leading-relaxed text-foreground/85 dark:text-zinc-300">
              <b className="font-semibold">最高步数日</b>：{['今天', '昨天', '前天'][maxStepsDay]}（{Math.max(...m.steps3).toLocaleString()} 步）
              {topSpot ? <> · <b className="font-semibold">最常停留</b>：{topSpot.name}</> : null}
            </p>
            {status.routine ? (
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/80 dark:text-zinc-300">
                <b className="font-semibold">生活规律</b>：{status.routine}
              </p>
            ) : null}
          </div>
        </div>
      </section>
      <BottomCap />
    </div>
  );
}

// ============================================================================
// 子页 2：生理状态（看看TA最近怎么样）
// ============================================================================

/** 分钟 → 时:分 */
function sleepClock(totalMin: number, offsetMin: number): string {
  const abs = ((totalMin + offsetMin) % 1440 + 1440) % 1440; // 跨零点取模（24:26 入睡 + 6.5h → 06:58）
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function HealthPage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {
  const status = ctx.pack.status;
  const mood = moodOf(m.mood3[0]);
  const stress = stressOf(m.stress);
  const bedClock = `${String(m.bedH).padStart(2, '0')}:${String(m.bedM).padStart(2, '0')}`;
  const wakeClock = sleepClock(m.bedH * 60 + m.bedM, m.totalSleep);
  // v4.9.98 机主令「生理页报警：心率/睡眠异常时显示红色关怀提示」——
  // 同一套哈希数值算异常（当天稳定不跳），命中就在页顶叠红色关怀卡（数值本身是戏剧化人设数据，
  // 阈值贴 Apple 健康常识：心率≥88 偏快 / 睡眠≤7h 不足 / 压力≥58 偏高 / 血氧≤95 偏低）
  const careAlerts: { icon: typeof HeartPulse; text: string }[] = [];
  if (m.hrNow >= 88)
    careAlerts.push({ icon: HeartPulse, text: `TA 现在心率 ${m.hrNow} 次/分，有点偏快——是不是在忙、或在想什么心事，发条消息关心一下吧` });
  if (m.totalSleep <= 420)
    careAlerts.push({ icon: Moon, text: `TA 昨晚只睡了 ${hm(m.totalSleep)}，睡眠有点少——今晚记得催 TA 早点休息` });
  if (m.stress >= 58)
    careAlerts.push({ icon: Brain, text: `TA 的压力指数 ${m.stress} 偏高，有点情绪内耗——多陪 TA 聊聊开心的事` });
  if (m.spo2 <= 95)
    careAlerts.push({ icon: Activity, text: `TA 的血氧 ${m.spo2}%，比正常值偏低——提醒 TA 放慢节奏深呼吸放松一下` });
  const sleepParts = [
    { label: '深睡', pct: m.deepPct, color: '#5E5CE6' },
    { label: '浅睡', pct: m.lightPct, color: '#9BA3F2' },
    { label: 'REM', pct: m.remPct, color: '#BF5AF2' },
    { label: '清醒', pct: m.awakePct, color: '#C9CFDA' },
  ];
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4">
      {/* v4.9.98 红色关怀提示（异常命中才出现；点击无操作、只做提醒） */}
      {careAlerts.length > 0 ? (
        <section
          className="rounded-[16px] bg-[#FF3B30]/[0.07] p-4 ring-1 ring-[#FF3B30]/25 dark:bg-[#FF3B30]/[0.12]"
          data-testid="peek-status-health-alert"
          role="alert"
        >
          <p className="flex items-center gap-2 text-[13.5px] font-bold text-[#FF3B30] dark:text-[#FF6961]">
            <AlertCircle className="h-[17px] w-[17px] shrink-0" strokeWidth={2.2} aria-hidden="true" />
            需要关心一下 TA
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {careAlerts.map((a, i) => {
              const AIcon = a.icon;
              return (
                <li key={i} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-foreground/85 dark:text-zinc-300">
                  <AIcon className="mt-[3px] h-3.5 w-3.5 shrink-0 text-[#FF3B30] dark:text-[#FF6961]" strokeWidth={2.2} aria-hidden="true" />
                  <span className="min-w-0 flex-1">{a.text}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {/* 睡眠卡：总时长 + 分段条 + 入睡/醒来 + 梦境记录 */}
      <section className={`${CARD}`} data-testid="peek-status-health-sleep">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#5E5CE6]/10 text-[#5E5CE6]">
            <Moon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-medium text-muted-foreground">昨夜睡眠</p>
            <p className={`text-[20px] font-bold leading-tight tabular-nums ${m.totalSleep <= 420 ? 'text-[#FF3B30] dark:text-[#FF6961]' : 'text-foreground'}`}>{hm(m.totalSleep)}</p>
          </div>
          <p className="shrink-0 text-right text-[11px] leading-tight text-muted-foreground">
            {bedClock} 入睡
            <br />
            {wakeClock} 醒来
          </p>
        </div>
        {/* 分段条 */}
        <div className="mt-3 flex h-[10px] w-full overflow-hidden rounded-full" aria-label="睡眠结构">
          {sleepParts.map((p) => (
            <span key={p.label} style={{ width: `${p.pct}%`, backgroundColor: p.color }} className="h-full" />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
          {sleepParts.map((p) => (
            <span key={p.label} className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} aria-hidden="true" />
              {p.label} {Math.round((m.totalSleep * p.pct) / 100 / 6) / 10}h
            </span>
          ))}
        </div>
        {/* 梦境记录 */}
        {status.dream ? (
          <div className="mt-3 rounded-[12px] bg-black/[0.035] p-3 dark:bg-white/[0.05]">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#5E5CE6] dark:text-[#9BA3F2]">
              <BedDouble className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              TA 记下的梦境
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-foreground/90 dark:text-zinc-200" data-testid="peek-status-health-dream">
              {status.dream}
            </p>
          </div>
        ) : null}
      </section>

      {/* 今日指标四格：心率 / 精力 / 情绪 / 压力 */}
      <section className="grid grid-cols-2 gap-2.5" data-testid="peek-status-health-vitals">
        {[
          { icon: HeartPulse, label: '当前心率', val: `${m.hrNow}`, unit: 'bpm', extra: `静息 ${m.hrRest}`, tone: m.hrNow >= 88 ? 'text-[#FF3B30] dark:text-[#FF6961]' : undefined, hue: '#FF375F' },
          { icon: Zap, label: '精力', val: `${m.energy}`, unit: '%', extra: m.energy >= 60 ? '状态在线' : '有点乏了', hue: '#FF9F0A' },
          { icon: Sparkles, label: '情绪', val: mood.label, unit: '', extra: mood.emoji, hue: '#FF2D55' },
          { icon: Brain, label: '压力', val: stress.label, unit: '', extra: `指数 ${m.stress}`, tone: stress.tone, hue: '#FF9500' },
        ].map((v) => {
          const Icon = v.icon;
          return (
            <div key={v.label} className={`${CARD} !p-3`}>
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span
                  className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[6px]"
                  style={{ backgroundColor: `${v.hue}1A`, color: v.hue }}
                  aria-hidden="true"
                >
                  <Icon className="h-[13px] w-[13px]" strokeWidth={2.2} />
                </span>
                {v.label}
              </p>
              <p className={`mt-1.5 text-[19px] font-bold leading-none ${v.tone ?? 'text-foreground'}`}>
                {v.val}
                {v.unit ? <span className="ml-0.5 text-[11px] font-medium text-muted-foreground">{v.unit}</span> : null}
              </p>
              <p className="mt-1.5 truncate text-[10.5px] text-muted-foreground">{v.extra}</p>
            </div>
          );
        })}
      </section>

      {/* 今日摄入 / 消耗（meals + 热量差） */}
      <section className={`${CARD}`} data-testid="peek-status-health-diet">
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground">
          <UtensilsCrossed className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          今日摄入 · 消耗
        </p>
        <div className="mt-2 flex items-center gap-4">
          <div className="flex-1">
            <p className="text-[19px] font-bold leading-none tabular-nums text-foreground">{m.inKcal.toLocaleString()}</p>
            <p className="mt-1 text-[10.5px] text-muted-foreground">摄入 kcal</p>
          </div>
          <div className="flex-1">
            <p className="text-[19px] font-bold leading-none tabular-nums text-foreground">{m.outKcal.toLocaleString()}</p>
            <p className="mt-1 text-[10.5px] text-muted-foreground">消耗 kcal</p>
          </div>
          <div className="flex-1">
            <p className={`text-[19px] font-bold leading-none tabular-nums ${m.outKcal >= m.inKcal ? 'text-[#07C160]' : 'text-[#F7A42C]'}`}>
              {m.outKcal >= m.inKcal ? '-' : '+'}{Math.abs(m.outKcal - m.inKcal)}
            </p>
            <p className="mt-1 text-[10.5px] text-muted-foreground">{m.outKcal >= m.inKcal ? '热量缺口' : '热量盈余'}</p>
          </div>
        </div>
        <div className="mt-2.5 flex flex-col gap-1">
          {(status.meals.length > 0 ? status.meals : ['还没吃东西', '等会儿再说', '今天胃口一般']).map((meal, i) => (
            <p key={`${meal}-${i}`} className="flex items-center gap-2 text-[12.5px] text-foreground/85 dark:text-zinc-300">
              <span className={CHIP}>{['早餐', '午餐', '晚餐', '加餐'][i] ?? '加餐'}</span>
              <span className="min-w-0 flex-1 truncate">{meal}</span>
            </p>
          ))}
        </div>
      </section>

      {/* 近三天趋势：睡眠 / 情绪 / 压力 */}
      <section className={`${CARD}`} data-testid="peek-status-health-trend">
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground">
          <TrendingUp className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          近三天趋势
        </p>
        <div className="mt-2.5 flex flex-col gap-3">
          {[
            { label: '睡眠', vals: m.sleep3, fmt: (v: number) => `${(v / 60).toFixed(1)}h`, max: 10, color: '#5E5CE6' },
            { label: '情绪', vals: m.mood3, fmt: (v: number) => moodOf(v).label, max: 10, color: '#FF2D7E' },
            { label: '压力', vals: m.stress3, fmt: (v: number) => stressOf(v).label, max: 70, color: '#F7A42C' },
          ].map((row) => (
            <div key={row.label} className="flex items-center gap-2.5">
              <span className="w-[30px] shrink-0 text-[11.5px] font-medium text-muted-foreground">{row.label}</span>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {[2, 1, 0].map((d, i) => {
                  const v = row.vals[d];
                  return (
                    <span key={d} className="min-w-0 flex-1 text-center">
                      <span className="block overflow-hidden rounded-full bg-black/[0.05] dark:bg-white/10" style={{ height: 8 }}>
                        <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (v / row.max) * 100)}%`, backgroundColor: row.color }} />
                      </span>
                      <span className="mt-1 block truncate text-[10px] text-muted-foreground">{row.fmt(v)}{i === 2 ? ' ·今' : ''}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 健康指标六宫格：HRV / 血氧 / 呼吸 / 体温 / 静息心率 / 水分 */}
      <section className="grid grid-cols-3 gap-2.5" data-testid="peek-status-health-metrics">
        {[
          { icon: HeartPulse, label: 'HRV', val: `${m.hrv}`, unit: 'ms', tone: '#FF375F' },
          { icon: Activity, label: '血氧', val: `${m.spo2}`, unit: '%', tone: '#32ADE6' },
          { icon: Wind, label: '呼吸', val: `${m.breath}`, unit: '次/分', tone: '#30B0C7' },
          { icon: Thermometer, label: '体温', val: `${m.temp}`, unit: '°C', tone: '#FF9F0A' },
          { icon: HeartPulse, label: '静息心率', val: `${m.hrRest}`, unit: 'bpm', tone: '#FF2D55' },
          { icon: GlassWater, label: '水分摄入', val: `${(m.water / 1000).toFixed(1)}`, unit: 'L', tone: '#0A84FF' },
        ].map((v) => {
          const Icon = v.icon;
          return (
            <div key={v.label} className={`${CARD} !p-2.5 text-center`}>
              <Icon className="mx-auto h-4 w-4" style={{ color: v.tone }} strokeWidth={2} aria-hidden="true" />
              <p className="mt-1 text-[15px] font-bold leading-none tabular-nums text-foreground">
                {v.val}
                <span className="ml-0.5 text-[9px] font-medium text-muted-foreground">{v.unit}</span>
              </p>
              <p className="mt-1 text-[10px] text-muted-foreground">{v.label}</p>
            </div>
          );
        })}
      </section>
      <BottomCap />
    </div>
  );
}

// ============================================================================
// 子页 3：当前事件（看看TA在做什么！）
// ============================================================================

/** 事件瞬间快照（AI 绘制 + kv 缓存；未配置/失败 = 相机胶卷渐变占位卡） */
const peekStatusShotKey = (cid: string, slot: string) => `phone-peek-status-shot-v1:${cid}:${slot}`;

function StatusSnapshot({ ctx, nowEvent, onToast }: { ctx: PeekPageCtx; nowEvent: PeekStatusEvent; onToast: (s: string) => void }) {
  const imgCfg = useSettings((s) => s.imgGenConfig);
  const [src, setSrc] = useState<string | null>(() => kvGet<string | null>(peekStatusShotKey(ctx.contact.id, nowEvent.slot)) ?? null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (src || loading || started.current) return;
    if (!imgCfg.enabled || !imgGenConfigReady(imgCfg)) return;
    started.current = true;
    setLoading(true);
    (async () => {
      try {
        const r = await generateCharacterPhoto({
          cfg: imgCfg,
          contactId: ctx.contact.id,
          desc: `${nowEvent.detail || nowEvent.what}，手机视角抓拍的生活瞬间，真实自然`,
          charName: ctx.charName || 'TA',
        });
        setSrc(r.src);
        kvSet(peekStatusShotKey(ctx.contact.id, nowEvent.slot), r.src);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, imgCfg]);

  return (
    <div
      className="relative aspect-video w-full overflow-hidden rounded-[16px] bg-gradient-to-br from-[#2A3750] via-[#3B4A6B] to-[#1E2740] shadow-[0_10px_30px_rgba(0,0,0,0.25)]"
      data-testid="peek-status-event-shot"
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`${nowEvent.what}的瞬间快照`} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center" onClick={() => !loading && !failed && onToast('配置好 AI 绘图接口后，这里会画出 TA 此刻的画面')}>
          <span className="grid h-11 w-11 place-items-center rounded-full bg-white/10 ring-1 ring-white/20">
            {loading ? (
              <RefreshCw className="h-5 w-5 animate-spin text-white/85" aria-hidden="true" />
            ) : (
              <Sparkles className="h-5 w-5 text-white/85" strokeWidth={1.8} aria-hidden="true" />
            )}
          </span>
          <p className="text-[12px] leading-relaxed text-white/80">
            {loading ? '正在画 TA 此刻的画面…' : failed ? '这张快照没画出来' : 'TA 此刻的瞬间快照'}
          </p>
        </div>
      )}
      <span className="absolute left-2.5 top-2.5 z-10 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-md">
        <Sparkles className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
        此刻快照
      </span>
    </div>
  );
}

function EventPage({ ctx, m, nowEvent, onToast }: { ctx: PeekPageCtx; m: Metrics; nowEvent: PeekStatusEvent | null; onToast: (s: string) => void }) {
  const status = ctx.pack.status;
  const todayActs = status.activities.filter((a) => a.day === 0);
  if (!nowEvent) {
    return (
      <div className="px-5 pt-5">
        <p className={`${CARD} text-center text-[13px] text-muted-foreground`}>TA 现在在做什么还没生成出来，点右上角换一批</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4" data-testid="peek-status-event">
      {/* 瞬间快照 */}
      <StatusSnapshot ctx={ctx} nowEvent={nowEvent} onToast={onToast} />

      {/* 事件大卡：what / 时间位置 / 详情 */}
      <section className={`${CARD}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={CHIP}>{SLOT_LABEL[nowEvent.slot]}</span>
          <span className="flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/75 dark:bg-white/10 dark:text-zinc-300">
            <MapPin className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
            {nowEvent.place}
          </span>
        </div>
        <h2 className="mt-2 text-[19px] font-bold leading-snug text-foreground" data-testid="peek-status-event-what">
          {nowEvent.what}
        </h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-foreground/90 dark:text-zinc-200">{nowEvent.detail}</p>
        {nowEvent.impact ? (
          <p className="mt-2.5 rounded-[12px] bg-[#FFF4E0] px-3 py-2 text-[12.5px] leading-relaxed text-[#9A6B1F] dark:bg-[#F7A42C]/15 dark:text-[#F0C583]" data-testid="peek-status-event-impact">
            影响：{nowEvent.impact}
          </p>
        ) : null}
      </section>

      {/* 当下的心声（TA 第一人称引语卡） */}
      {nowEvent.mind ? (
        <section className="rounded-[16px] rounded-tl-[4px] bg-[#5E5CE6]/[0.10] p-4 dark:bg-[#5E5CE6]/15" data-testid="peek-status-event-mind">
          <p className="text-[11px] font-semibold text-[#5E5CE6] dark:text-[#9BA3F2]">TA 当下的心声</p>
          <p className="mt-1.5 text-[14.5px] font-medium leading-relaxed text-foreground">“{nowEvent.mind}”</p>
        </section>
      ) : null}

      {/* 使用手机频率 */}
      <section className={`${CARD} flex items-center gap-3`} data-testid="peek-status-event-phone">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#07C160]/[0.12] text-[#07C160]">
          <Smartphone className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight text-foreground">使用手机频率</p>
          <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">
            {nowEvent.phone || '偶尔看一下'} · 今天已解锁 {m.unlocks} 次
          </p>
        </div>
        <div className="flex shrink-0 items-end gap-[3px]" aria-hidden="true">
          {[0, 1, 2, 3].map((k) => (
            <span
              key={k}
              className="w-[3px] rounded-full bg-[#07C160]/80"
              style={{ height: 5 + ((m.unlocks + k * 7) % 9), opacity: 0.45 + k * 0.15 }}
            />
          ))}
        </div>
      </section>

      {/* 事件相关记录：今天的活动时间轴 */}
      {todayActs.length > 0 ? (
        <section className="px-1">
          <p className="mb-2 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">今天的记录</p>
          <div className={`${CARD} !p-3.5`}>
            <ol className="relative flex flex-col gap-3 pl-4">
              <span className="absolute left-[3px] top-1.5 bottom-1.5 w-px bg-black/[0.10] dark:bg-white/[0.14]" aria-hidden="true" />
              {todayActs.map((a, i) => (
                <li key={`${a.when}-${i}`} className="relative">
                  <span className="absolute -left-4 top-[5px] h-[7px] w-[7px] rounded-full bg-[#5E5CE6] ring-2 ring-white dark:ring-[#0D0D0F]" aria-hidden="true" />
                  <p className="flex items-baseline gap-2">
                    <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">{a.when}</span>
                    <span className="min-w-0 flex-1 text-[13px] leading-snug text-foreground">{a.what}</span>
                  </p>
                  {a.place ? <p className="mt-0.5 pl-1 text-[11px] text-muted-foreground">📍 {a.place}</p> : null}
                </li>
              ))}
            </ol>
          </div>
        </section>
      ) : null}
    </div>
  );
}

// ============================================================================
// 子页 4：手机设备状态
// ============================================================================

function DevicePage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {
  const device = ctx.pack.device;
  const firstH = Math.floor(m.firstPickup / 60);
  const firstM = m.firstPickup % 60;
  const battColor = m.battNow <= 20 ? '#FF3B30' : m.battNow <= 50 ? '#F7A42C' : '#07C160';
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4" data-testid="peek-status-device">
      {/* 电量大卡 + 电量变化折线 */}
      <section className={`${CARD}`}>
        <div className="flex items-center gap-3.5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px]" style={{ backgroundColor: `${battColor}1F`, color: battColor }}>
            <BatteryFull className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[24px] font-bold leading-none tabular-nums text-foreground">
              {m.battNow}
              <span className="ml-0.5 text-[14px] font-semibold text-muted-foreground">%</span>
            </p>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              {device.model || 'TA 的手机'} · {m.battNow <= 20 ? '该充电了' : '电量还够用'}
            </p>
          </div>
          <div className="shrink-0 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-foreground/75 dark:bg-white/10 dark:text-zinc-300">
            今天 {m.battCurve[0]}% → 现在
          </div>
        </div>
        {/* 电量变化折线（7点 → 现在 6 段） */}
        <div className="mt-3">
          <svg viewBox="0 0 300 64" className="block h-14 w-full" role="img" aria-label="今日电量变化">
            <defs>
              <linearGradient id="battFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#30B0C7" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#30B0C7" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {(() => {
              const pts = m.battCurve.map((v, i) => `${12 + (i * 276) / 5},${56 - (v / 100) * 46}`);
              return (
                <>
                  <polygon points={`12,56 ${pts.join(' ')} 288,56`} fill="url(#battFill)" />
                  <polyline points={pts.join(' ')} fill="none" stroke="#30B0C7" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  {m.battCurve.map((v, i) => (
                    <circle key={i} cx={12 + (i * 276) / 5} cy={56 - (v / 100) * 46} r={i === 5 ? 4 : 2.6} fill="#30B0C7" stroke="#fff" strokeWidth="1.5" />
                  ))}
                </>
              );
            })()}
          </svg>
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>07:00</span>
            <span>现在</span>
          </div>
        </div>
      </section>

      {/* Wi-Fi / 信号 / 存储 三行 */}
      <section className={`${CARD} !p-3.5`} data-testid="peek-status-device-net">
        {[
          { icon: Wifi, label: 'Wi-Fi', val: m.wifiName, ok: true },
          { icon: Signal, label: '蜂窝信号', val: `${device.carrier || '中国移动'} · 良好`, ok: true },
          { icon: Smartphone, label: '存储空间', val: device.storage || '还有不少富余', ok: true },
        ].map((r) => {
          const Icon = r.icon;
          return (
            <div key={r.label} className="flex items-center gap-3 border-b border-black/[0.05] py-2.5 last:border-0 dark:border-white/[0.07]">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#30B0C7]/10 text-[#30B0C7] dark:bg-[#30B0C7]/20 dark:text-[#7BD8E8]">
                <Icon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 text-[13px] font-medium text-foreground">{r.label}</span>
              <span className="min-w-0 truncate text-right text-[12.5px] text-muted-foreground">{r.val}</span>
            </div>
          );
        })}
      </section>

      {/* 使用时长 + 活跃时段 8 桶 */}
      <section className={`${CARD}`} data-testid="peek-status-device-usage">
        <div className="flex items-center gap-2.5">
          <Clock3 className="h-4 w-4 shrink-0 text-[#30B0C7] dark:text-[#7BD8E8]" strokeWidth={2} aria-hidden="true" />
          <p className="min-w-0 flex-1 text-[13px] font-semibold text-foreground">
            今日亮屏 {hm(m.useMin)}
          </p>
          <p className="shrink-0 text-[11px] text-muted-foreground">
            {String(firstH).padStart(2, '0')}:{String(firstM).padStart(2, '0')} 第一次拿起
          </p>
        </div>
        <div className="mt-2.5 flex h-[52px] items-end gap-[5px]" aria-label="活跃时段分布">
          {m.buckets.map((v, i) => {
            const max = Math.max(...m.buckets);
            const h = 8 + Math.round((v / max) * 44);
            const hour = 7 + i * 2;
            return (
              <div key={i} className="flex flex-1 flex-col items-center gap-1">
                <span
                  className={`w-full rounded-t-[4px] ${i === m.buckets.indexOf(max) ? 'bg-gradient-to-t from-[#30B0C7] to-[#7BD8E8]' : 'bg-[#C5E8F0] dark:bg-[#265a68]'}`}
                  style={{ height: h }}
                  aria-hidden="true"
                />
                <span className="text-[9px] text-muted-foreground">{hour}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 常用 App（分钟数 + 份额条） */}
      <section className="px-1">
        <p className="mb-2 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">常用 App · 使用分布</p>
        <div className="flex flex-col gap-1.5">
          {m.appsTop.map((a) => {
            const pct = Math.round((a.min / m.useMin) * 100);
            return (
              <div key={a.name} className={`${CARD} !p-3`} data-testid="peek-status-device-app">
                <div className="flex items-center gap-2.5">
                  <span className="h-[26px] w-[26px] shrink-0 rounded-[7px]" style={{ backgroundColor: a.color }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-[13.5px] font-medium text-foreground">{a.name}</span>
                  <span className="shrink-0 text-[12px] font-medium tabular-nums text-muted-foreground">{a.min} 分钟</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{pct}%</span>
                </div>
                <div className="mt-2 h-[6px] w-full overflow-hidden rounded-full bg-black/[0.05] dark:bg-white/10">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: a.color }} />
                </div>
              </div>
            );
          })}
          <p className="mt-1.5 text-center text-[11px] text-muted-foreground">
            其余 App 合计 {Math.max(0, m.useMin - m.appsTop.reduce((acc, x) => acc + x.min, 0))} 分钟 · 已解锁 {m.unlocks} 次
          </p>
        </div>
      </section>
      <BottomCap />
    </div>
  );
}

// ============================================================================
// 子页 5：活动记录（看看TA这几天都在干嘛）—— 手机使用轨迹 + 日常活动，当天/近三天
// ============================================================================

function ActivityPage({ ctx, m }: { ctx: PeekPageCtx; m: Metrics }) {
  const status = ctx.pack.status;
  const [day, setDay] = useState<0 | 1 | 2>(0);
  const acts = useMemo(() => {
    const list = status.activities.filter((a) => a.day === day);
    return list;
  }, [status.activities, day]);
  const dayLabels: { d: 0 | 1 | 2; label: string }[] = [
    { d: 0, label: '今天' },
    { d: 1, label: '昨天' },
    { d: 2, label: '前天' },
  ];
  return (
    <div className="flex flex-col gap-3.5 px-5 pt-4" data-testid="peek-status-activity">
      {/* 三天切换（iOS 分段胶囊） */}
      <div className="flex justify-center">
        <div className="flex w-full max-w-[300px] rounded-full bg-black/[0.055] p-[3px] dark:bg-white/[0.08]" role="tablist" aria-label="活动记录按天切换">
          {dayLabels.map((x) => (
            <button
              key={x.label}
              type="button"
              role="tab"
              aria-selected={day === x.d}
              onClick={() => setDay(x.d)}
              data-testid={`peek-status-activity-tab-${x.d}`}
              className={`flex-1 rounded-full py-[6px] text-[13px] font-semibold leading-none transition ${
                day === x.d ? 'bg-white text-black/85 shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:text-white' : 'text-black/40 dark:text-white/45'
              }`}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>

      {/* 当天手机使用小结 */}
      <section className={`${CARD} flex items-center gap-3.5 !p-3.5`} data-testid="peek-status-activity-summary">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#34C759]/10 text-[#34C759] dark:bg-[#30D158]/15 dark:text-[#30D158]">
          <Flame className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight text-foreground">
            {dayLabels.find((x) => x.d === day)?.label}的手机使用轨迹
          </p>
          <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
            亮屏 {hm(day === 0 ? m.useMin : Math.round(m.useMin * (day === 1 ? 0.9 : 0.82)))} · 解锁{' '}
            {day === 0 ? m.unlocks : Math.round(m.unlocks * (day === 1 ? 0.88 : 0.76))} 次
            {day === 0 ? ' · 微信占了大头' : ''}
          </p>
        </div>
      </section>

      {/* 日常活动时间轴 */}
      {acts.length > 0 ? (
        <section className="px-1">
          <p className="mb-2 text-[13px] font-semibold tracking-wide text-foreground/85 dark:text-zinc-200">日常活动</p>
          <div className={`${CARD} !p-3.5`}>
            <ol className="relative flex flex-col gap-3.5 pl-5">
              <span className="absolute left-[4px] top-2 bottom-2 w-px bg-black/[0.10] dark:bg-white/[0.14]" aria-hidden="true" />
              {acts.map((a, i) => (
                <li key={`${a.when}-${i}`} className="relative" data-testid="peek-status-activity-item">
                  <span className="absolute -left-5 top-[5px] h-[9px] w-[9px] rounded-full bg-[#34C759] ring-2 ring-white dark:ring-[#0D0D0F]" aria-hidden="true" />
                  <p className="flex items-baseline gap-2">
                    <span className="shrink-0 text-[11px] font-semibold tabular-nums text-[#34C759] dark:text-[#30D158]">{a.when}</span>
                    <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-foreground">{a.what}</span>
                  </p>
                  {a.place ? (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <MapPin className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                      {a.place}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          </div>
        </section>
      ) : (
        <p className={`${CARD} text-center text-[13px] text-muted-foreground`}>
          {dayLabels.find((x) => x.d === day)?.label}的活动还没生成出来，点右上角换一批
        </p>
      )}
      <BottomCap text="前天再往前的事，得换一批才能翻到" />
    </div>
  );
}

