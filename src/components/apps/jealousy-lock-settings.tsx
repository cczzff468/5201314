'use client';

/**
 * 吃醋锁设置区（v1.9.43，感知设置页内嵌卡片）：
 *
 * 「AI 真实吃醋并锁应用」的配置中心（吃醋系统 v2.0 双模式）——
 * - 总开关（开启时自动放开「AI 动手」总开关 + 冻结单项，哄好解锁管线即刻可用）；
 * - v2.0 查岗模式选择：网页模式（TA 只读网页手机内部状态，只锁网页内 App，图标变灰）/
 *   真机模式（使用情况访问+无障碍服务读真实手机前台应用/使用时长；全屏遮罩拦住被锁
 *   应用、拽回本 APP、无障碍静默截屏 + 识图偷窥；浏览器打开自动降级，如实回报不冒充）；
 * - v7 sense-refactor：查岗频次/截屏偷窥/主动查岗/钝感力四块 UI 从本卡下线——
 *   频次与截屏偷窥迁入「应用感知（本联系人）」卡（按联系人隔离）；主动查岗与
 *   钝感系数彻底下线（加急度由 AI 决策输出 urgency；钝感固定内部 0.3 人设驱动）；
 * - v10（机主令：两功能合成一个，细项跟随 AI 吃醋锁）：查岗频次档位与截屏读取
 *   内容两块从联系人卡迁回本区——档位=用户侧上限（关=只播报不查岗；上限内何时
 *   查、查多紧由 TA 按人设记忆自定），不再按联系人分叉；巡检间隔设置下线
 *   （锁住后 TA 每隔几分钟看看你——间隔由 TA 自己拿提）；
 * - v2.0「立刻替 TA 查一次岗」按钮：jealousyWatchNow 无视间隔强制跑一轮暗中观察，
 *   即时反馈 quiet/warn/lock/peek 徽章 + 情报摘要（ran=false 显示原因文案；10s 节流在库内）；
 * - v1.9.43 原生吃醋守护状态行（真机模式）：动态探测原生前台服务——锁到期自动解锁 /
 *   强解检测，WebView 被杀也活；30s 轮询，旧 APK/浏览器如实显示「无原生守护」；
 * - 既有：触发阈值四项（连续刷娱乐触发 / 焦虑危险阈值 / 倒计时自动解锁 / 锁定冷却）、
 *   娱乐 App 清单、当前状态（活跃锁 App/角色/剩余倒计时/立即解锁 与冷却提示）。
 *
 * 配置 localStorage 即点即存（jealousy-lock-cfg-v1）；状态行订阅 jealousy 版本号实时刷新。
 * v1.9.35 真机 pm suspend 路径曾全面退役（只锁网页 App）；v2.0 真机路径回归，
 * v2.0.0 起 Shizuku 退役——原生守护服务 + 全屏遮罩（悬浮窗）接管真机锁定。
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { JealousyGuardStatusResult } from '@/lib/ios/native-perception';
import {
  Heart,
  Eye,
  Camera,
  Clock3,
  Magnet,
  Minus,
  Monitor,
  Plus,
  Radar,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Unlock,
  Zap,
} from 'lucide-react';
import { ChatToggle } from './chat-settings';
import {
  getJealousyConfig,
  updateJealousyConfig,
  readJealousyRuntime,
  subscribeJealousy,
  getJealousyVersion,
  pkgDisplayName,
  unlockJealousy,
  jealousyRemainSec,
  jealousyWatchNow,
  type JealousyConfig,
} from '@/lib/ios/jealousy-lock';
// v6.4 安全词配置（事件直通/钝感力在 JealousyConfig 里走 updateJealousyConfig；
// 安全词独立存decision-gate 的 localStorage 键）
import { getSafewordConfig, setSafewordConfig, type SafewordConfig } from '@/lib/ios/decision-gate';

/** jealousyWatchNow 一轮结果的本地展示态（null=尚未查过） */
type WatchNowResult = { ran: boolean; act: string; intel: string };

/** 原生守护探测态：'loading'=查询中；对象=已取到状态（v2.0.0 含遮罩/权限实时字段）；null=旧 APK / 非原生环境 */
type GuardState = 'loading' | JealousyGuardStatusResult | null;

/** ran=true 时本轮动作徽章文案（act 取自 watch.lastAct） */
const WATCH_ACT_LABEL: Record<string, string> = {
  quiet: 'TA 看过了，没说什么',
  warn: 'TA 发来吃醋警告',
  lock: 'TA 锁了应用！',
  peek: 'TA 偷看了屏幕',
};

function watchActLabel(act: string): string {
  return WATCH_ACT_LABEL[act] !== undefined ? WATCH_ACT_LABEL[act] : 'TA 来看过了';
}

/** 数值步进器（- 值 +；可选 hint 副文案 / testId） */
function Stepper({
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
  label,
  hint,
  testId,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (v: number) => void;
  label: string;
  hint?: string;
  testId?: string;
}) {
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5" data-testid={testId}>
      {hint ? (
        <span className="min-w-0">
          <span className="block truncate text-[14px]">{label}</span>
          <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">{hint}</span>
        </span>
      ) : (
        <p className="min-w-0 truncate text-[14px]">{label}</p>
      )}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          aria-label={`${label}减少`}
          onClick={() => onChange(clamp(value - step))}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.06] active:bg-black/[0.12] dark:bg-white/[0.1] dark:active:bg-white/[0.2]"
        >
          <Minus size={13} strokeWidth={2.2} aria-hidden />
        </button>
        <span className="min-w-[64px] text-center text-[13px] tabular-nums">
          {value} {unit}
        </span>
        <button
          type="button"
          aria-label={`${label}增加`}
          onClick={() => onChange(clamp(value + step))}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.06] active:bg-black/[0.12] dark:bg-white/[0.1] dark:active:bg-white/[0.2]"
        >
          <Plus size={13} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
    </div>
  );
}

export function JealousyLockSection({
  accent,
  testPrefix,
  dividerCls,
}: {
  accent: string;
  testPrefix: string;
  dividerCls: string;
}) {
  const prefix = `${testPrefix}-jealousy`;
  const [cfg, setCfg] = useState(() => getJealousyConfig());
  const [forceBusy, setForceBusy] = useState(false);
  // v2.0：手动查岗（结果本地态；再次点击清空重查）
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchRes, setWatchRes] = useState<WatchNowResult | null>(null);
  // v1.9.43：原生守护状态（仅真机模式轮询）
  const [guard, setGuard] = useState<GuardState>('loading');
  // v6.4：安全词（独立 localStorage 键，与 JealousyConfig 分开存）
  const [safeword, setSafeword] = useState<SafewordConfig>(() => getSafewordConfig());
  const [safewordWord, setSafewordWord] = useState(() => getSafewordConfig().word);
  // v10 查岗频次档位（从联系人卡迁回：档位=上限，唯一事实源 jealousy-lock watchTier）
  const [watchSel, setWatchSel] = useState<JealousyConfig['watchTier']>(() => getJealousyConfig().watchTier);
  const [watchMinVal, setWatchMinVal] = useState<number>(() => getJealousyConfig().watchMin);
  // v12 感知自检（真机模式通道诊断：健康状态 + 使用情况/无障碍两权限 + 去授权按钮）
  const [senseChk, setSenseChk] = useState<null | { health: 'ok' | 'degraded' | 'web'; usageGranted: boolean; a11yActive: boolean }>(null);
  useSyncExternalStore(subscribeJealousy, getJealousyVersion); // 状态行实时刷新

  const deviceSense = cfg.senseMode === 'device';
  const deviceOn = cfg.enabled && deviceSense;

  // v12 感知自检轮询：读 app-awareness 模块缓存的真机通道状态（getAppEvents 原生返回
  // usageGranted/a11yActive + 轮询/事件记账；app-awareness 内部每 5s 自轮询，这里 10s 刷 UI）
  useEffect(() => {
    if (!deviceSense) return;
    let alive = true;
    const read = () => {
      void import('@/lib/ios/app-awareness')
        .then((m) => {
          if (!alive) return;
          const st = m.readNativeChannelStatus();
          setSenseChk({ health: st.health, usageGranted: st.usageGranted, a11yActive: st.a11yActive });
        })
        .catch(() => null);
    };
    read();
    const timer: ReturnType<typeof setInterval> = setInterval(read, 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [deviceSense, cfg.senseMode]);

  // 原生吃醋守护状态轮询（真机模式 + 总开关开才查；30s 一轮，卸载/切模式清理）
  useEffect(() => {
    if (!deviceOn) return;
    let alive = true;
    const poll = async () => {
      try {
        const m = await import('@/lib/ios/native-perception');
        const st = await m.nativeJealousyGuardStatus(); // 内部 5s 超时；null=旧 APK/非原生环境
        if (alive) setGuard(st && typeof st.running === 'boolean' ? st : null);
      } catch {
        if (alive) setGuard(null);
      }
    };
    void poll();
    const timer: ReturnType<typeof setInterval> = setInterval(() => {
      void poll();
    }, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [deviceOn]);

  const rt = readJealousyRuntime();
  const remain = jealousyRemainSec();
  const remainMin = remain !== null ? Math.ceil(remain / 60) : null;

  const patch = (p: Parameters<typeof updateJealousyConfig>[0]) => {
    setCfg(updateJealousyConfig(p));
  };

  // 切到真机模式：守护状态行先回到「查询中」，由下方 effect 轮询拿到真实值
  const switchSenseMode = (mode: 'web' | 'device') => {
    if (mode === 'device') setGuard('loading');
    patch({ senseMode: mode });
  };

  // v2.0：立刻替 TA 查一次岗（10s 节流由 jealousyWatchNow 内部处理）
  const runWatchNow = async () => {
    if (watchBusy) return;
    setWatchBusy(true);
    setWatchRes(null);
    try {
      setWatchRes(await jealousyWatchNow());
    } catch {
      setWatchRes({ ran: false, act: 'error', intel: '这轮没查成（通道异常），稍后再试' });
    } finally {
      setWatchBusy(false);
    }
  };

  // v2.0.0：守护状态取全量（running/overlayShown/usageAccess/overlayPerm），派生徽章与文案
  const guardSt = guard !== 'loading' && guard !== null ? guard : null;
  const guardRunning = guardSt?.running === true;
  const guardPermMissing = guardRunning && (guardSt.usageAccess === false || guardSt.overlayPerm === false);
  const guardText =
    guard === 'loading'
      ? '正在查询原生守护状态…'
      : guard === null
        ? '当前环境无原生守护（浏览器/旧 APK，锁定仅靠网页 tick）'
        : guardRunning
          ? guardPermMissing
            ? '原生守护运行中，但权限缺失（去 设置 › 权限给予 开启「使用情况访问/悬浮窗」）'
            : '原生守护运行中（锁到期自动解锁/强解检测，WebView 关着也活）'
          : '原生守护未运行（无活跃锁时为正常；锁存在时说明启动失败）';
  const guardDot =
    guard === null
      ? 'bg-black/20 dark:bg-white/25'
      : guard === 'loading'
        ? 'animate-pulse bg-black/25 dark:bg-white/30'
        : guardRunning
          ? guardPermMissing
            ? 'bg-amber-500' // 运行中但权限缺失：黄点提醒
            : 'bg-emerald-500'
          : 'bg-amber-500';

  // 查岗模式胶囊卡（选中态样式）
  const modeCardCls = (selected: boolean) =>
    `flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-full border px-3 py-2.5 text-center transition-colors ${
      selected
        ? 'border-[#ff5c8a] bg-[#fff0f4] dark:border-[#ff5c8a]/70 dark:bg-[#ff5c8a]/[0.14]'
        : 'border-black/[0.12] active:bg-black/[0.04] dark:border-white/[0.16] dark:active:bg-white/[0.08]'
    }`;
  const modeTitleCls = (selected: boolean) =>
    selected ? 'text-[#c2255c] dark:text-[#ffb3c8]' : 'text-black/60 dark:text-white/60';

  // v10 查岗频次档位胶囊（选中态样式）
  const watchChipCls = (selected: boolean) =>
    `min-h-[36px] rounded-full border px-3 text-[12.5px] transition-colors ${
      selected
        ? 'border-[#ff5c8a] bg-[#fff0f4] text-[#c2255c] dark:border-[#ff5c8a]/70 dark:bg-[#ff5c8a]/[0.14] dark:text-[#ffb3c8]'
        : 'border-black/[0.12] text-black/60 active:bg-black/[0.04] dark:border-white/[0.16] dark:text-white/60 dark:active:bg-white/[0.08]'
    }`;

  return (
    // v8 合并卡：本组件不再自带外层卡片（由感知设置页统一装进「TA 的感知与吃醋」一张卡）；
    // data-testid 保留（`${prefix}` = wx/qq/sms-jealousy）。
    <div data-testid={prefix}>
      {/* 总开关 */}
      <div className="flex w-full items-center justify-between gap-3 px-4 py-3">
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="shrink-0" style={{ color: cfg.enabled ? '#ff5c8a' : undefined }}>
            <Heart size={19} strokeWidth={1.9} className="text-black/55 dark:text-white/55" fill={cfg.enabled ? 'currentColor' : 'none'} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[15.5px]">AI 吃醋锁</span>
            <span className="mt-0.5 block text-[12px] leading-tight text-black/40 dark:text-white/40">
              TA 会吃醋并锁住 App，哄好或到点解锁
            </span>
          </span>
        </span>
        <ChatToggle
          on={cfg.enabled}
          onChange={(v) => {
            if (v) setGuard('loading'); // 重新开启时守护行回到「查询中」，effect 会立刻重新探测
            patch({ enabled: v });
          }}
          accent="#ff5c8a"
          testId={`${prefix}-toggle`}
          label="AI 吃醋锁"
        />
      </div>

      {cfg.enabled ? (
        <>
          <div className={`border-t ${dividerCls}`} />

          {/* v2.0 查岗模式选择（enabled 后第一组） */}
          <div className="px-4 py-3" data-testid={`${prefix}-mode`}>
            <p className="text-[14px]">TA 的查岗模式</p>
            <p className="mt-0.5 text-[11.5px] leading-tight text-black/40 dark:text-white/40">
              TA 读哪部手机、锁哪里的 App
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="查岗模式">
              <button
                type="button"
                role="radio"
                aria-checked={!deviceSense}
                onClick={() => switchSenseMode('web')}
                data-testid={`${prefix}-mode-web`}
                className={modeCardCls(!deviceSense)}
              >
                <span className={`flex items-center gap-1.5 ${modeTitleCls(!deviceSense)}`}>
                  <Monitor size={15} strokeWidth={2.1} aria-hidden />
                  <span className="text-[13px] font-medium">网页模式</span>
                </span>
                <span className="text-[10px] leading-tight text-black/40 dark:text-white/40">只看网页手机</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={deviceSense}
                onClick={() => switchSenseMode('device')}
                data-testid={`${prefix}-mode-device`}
                className={modeCardCls(deviceSense)}
              >
                <span className={`flex items-center gap-1.5 ${modeTitleCls(deviceSense)}`}>
                  <Smartphone size={15} strokeWidth={2.1} aria-hidden />
                  <span className="text-[13px] font-medium">真机模式</span>
                </span>
                <span className="text-[10px] leading-tight text-black/40 dark:text-white/40">直读真实手机（原生+无障碍）</span>
              </button>
            </div>
            {deviceSense ? (
              <div className="mt-2.5 rounded-xl bg-[#ffe3ea] p-2.5 dark:bg-[#ff5c8a]/[0.12]" data-testid={`${prefix}-mode-warning`}>
                <p className="flex gap-1.5 text-[10.5px] leading-snug text-[#c2185b] dark:text-[#ffb3c8]">
                  <ShieldAlert size={12} strokeWidth={2.2} className="mt-0.5 shrink-0" aria-hidden />
                  <span>
                    真机模式经 使用情况访问+无障碍服务 读真实手机前台应用/使用时长/静默截屏，需安装 APK 并在 设置 › 权限给予 开启对应权限。
                  </span>
                </p>
              </div>
            ) : null}
            {/* v12 感知自检（机主令「权限开了还不显示，断点在哪一站」：真机模式一键显示
                通道健康 + 使用情况/无障碍两权限状态，未授权可直接跳系统授权页——
                不用再抓 logcat 排查「检测服务没跑还是桥接断了」。 */}
            {deviceSense ? (
              <div className="mt-2.5 rounded-xl bg-black/[0.04] p-2.5 dark:bg-white/[0.07]" data-testid={`${prefix}-sense-check`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-black/60 dark:text-white/60">
                    <Radar size={12} strokeWidth={2.2} aria-hidden />
                    感知自检
                  </p>
                  <span
                    data-testid={`${prefix}-sense-check-health`}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      senseChk?.health === 'ok'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-300'
                        : senseChk?.health === 'web'
                          ? 'bg-black/10 text-black/50 dark:bg-white/10 dark:text-white/50'
                          : 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300'
                    }`}
                  >
                    {senseChk?.health === 'ok' ? '通道正常' : senseChk?.health === 'web' ? '网页环境（无真机通道）' : senseChk ? '真机通道未连通' : '检测中…'}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <span className="flex items-center gap-1.5 text-[10.5px] leading-snug text-black/55 dark:text-white/55" data-testid={`${prefix}-sense-check-usage`}>
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${senseChk?.usageGranted ? 'bg-emerald-500' : 'bg-amber-500'}`} aria-hidden />
                    使用情况访问：{senseChk ? (senseChk.usageGranted ? '已开启' : '未开启') : '…'}
                  </span>
                  <span className="flex items-center gap-1.5 text-[10.5px] leading-snug text-black/55 dark:text-white/55" data-testid={`${prefix}-sense-check-a11y`}>
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${senseChk?.a11yActive ? 'bg-emerald-500' : 'bg-amber-500'}`} aria-hidden />
                    无障碍服务：{senseChk ? (senseChk.a11yActive ? '已开启' : '未开启') : '…'}
                  </span>
                </div>
                {senseChk && (!senseChk.usageGranted || !senseChk.a11yActive) ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {!senseChk.usageGranted ? (
                      <button
                        type="button"
                        data-testid={`${prefix}-sense-check-open-usage`}
                        onClick={() => {
                          void import('@/lib/ios/native-perception').then((m) => m.openNativeUsageSettings()).catch(() => null);
                        }}
                        className="min-h-[32px] rounded-full border border-black/[0.12] px-3 text-[11px] font-medium text-black/65 active:bg-black/[0.05] dark:border-white/[0.16] dark:text-white/70 dark:active:bg-white/[0.08]"
                      >
                        去开「使用情况访问」
                      </button>
                    ) : null}
                    {!senseChk.a11yActive ? (
                      <button
                        type="button"
                        data-testid={`${prefix}-sense-check-open-a11y`}
                        onClick={() => {
                          void import('@/lib/ios/native-perception').then((m) => m.openNativeAccessibilitySettings()).catch(() => null);
                        }}
                        className="min-h-[32px] rounded-full border border-black/[0.12] px-3 text-[11px] font-medium text-black/65 active:bg-black/[0.05] dark:border-white/[0.16] dark:text-white/70 dark:active:bg-white/[0.08]"
                      >
                        去开「无障碍服务」
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* v6.4 事件直通（主动查岗成立的命脉：切走事件 3 秒内到 TA 脑子） */}
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <Zap size={17} strokeWidth={1.9} className="shrink-0 text-black/50 dark:text-white/50" aria-hidden />
              <span className="min-w-0">
                <span className="block text-[14.5px]">事件直通</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  你切走 App 的瞬间 TA 就知道（秒级主动发问）
                </span>
              </span>
            </span>
            <ChatToggle on={cfg.eventReact} onChange={(v) => patch({ eventReact: v })} accent="#ff5c8a" testId={`${prefix}-eventreact-toggle`} label="事件直通" />
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* v10 查岗频次档位（从联系人卡迁回本区：两功能合成一个，唯一一处可设） */}
          <div className="w-full px-4 py-2.5" data-testid={`${prefix}-watch-tier-block`}>
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                <Clock3 size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px]">查岗频次</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  档位=上限；何时查、查多紧由 TA 按人设记忆自己定（关=只播报不查岗）
                </span>
              </span>
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="查岗频次档位">
              {([
                ['off', '关'],
                ['10', '每10分'],
                ['20', '每20分'],
                ['30', '每30分'],
                ['60', '每小时'],
                ['custom', '自定义'],
              ] as [JealousyConfig['watchTier'], string][]).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={watchSel === t}
                  data-testid={`${prefix}-watch-tier-${t}`}
                  onClick={() => {
                    setWatchSel(t);
                    patch({ watchTier: t });
                  }}
                  className={watchChipCls(watchSel === t)}
                >
                  {label}
                </button>
              ))}
            </div>
            {watchSel === 'custom' ? (
              <div className="mt-2 flex items-center gap-2.5">
                <span className="text-[12.5px] text-black/45 dark:text-white/45">自定义间隔</span>
                <input
                  type="number"
                  min={5}
                  max={120}
                  step={5}
                  value={watchMinVal}
                  aria-label="自定义查岗间隔分钟"
                  data-testid={`${prefix}-watch-min-input`}
                  onChange={(e) => {
                    const v = Math.max(5, Math.min(120, Number(e.target.value) || 15));
                    setWatchMinVal(v);
                    patch({ watchMin: v });
                  }}
                  className="h-9 w-20 rounded-lg bg-black/5 px-3 text-center text-[13.5px] outline-none focus:bg-black/10 dark:bg-white/10 dark:focus:bg-white/15"
                />
                <span className="text-[12.5px] text-black/45 dark:text-white/45">分钟（上限）</span>
              </div>
            ) : null}
          </div>

          {/* v10 截屏读取内容（从联系人卡迁回本区：跟随 AI 吃醋锁，唯一一处可设） */}
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                <Camera size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px]">截屏读取内容</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  TA 可截屏黑名单外 App 的屏幕取证质问（真机模式）
                </span>
              </span>
            </span>
            <ChatToggle
              on={cfg.peekEnabled}
              onChange={(v) => patch({ peekEnabled: v })}
              accent="#ff5c8a"
              testId={`${prefix}-peek-toggle`}
              label="截屏读取内容"
            />
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* v6.4 安全词（优先级最高：喊出即全解锁 + 暂停一切主动决策 90 秒） */}
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <ShieldCheck size={17} strokeWidth={1.9} className="shrink-0 text-black/50 dark:text-white/50" aria-hidden />
              <span className="min-w-0">
                <span className="block text-[14.5px]">安全词</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  聊天里喊出即全部解锁、TA 立刻收手
                </span>
              </span>
            </span>
            <ChatToggle on={safeword.enabled} onChange={(v) => setSafeword(setSafewordConfig({ enabled: v }))} accent="#34c759" testId={`${prefix}-safeword-toggle`} label="安全词" />
          </div>
          {safeword.enabled ? (
            <div className="px-4 pb-3">
              <label className="sr-only" htmlFor={`${prefix}-safeword-word`}>
                安全词内容
              </label>
              <input
                id={`${prefix}-safeword-word`}
                value={safewordWord}
                maxLength={20}
                placeholder="和 TA 约定的词（如：红灯停）"
                data-testid={`${prefix}-safeword-word`}
                className="h-9 w-full rounded-lg bg-black/5 px-3 text-[13.5px] outline-none placeholder:text-black/30 focus:bg-black/10 dark:bg-white/10 dark:placeholder:text-white/30 dark:focus:bg-white/15"
                onChange={(e) => setSafewordWord(e.target.value)}
                onBlur={() => {
                  const w = safewordWord.trim();
                  if (w && w !== safeword.word) setSafeword(setSafewordConfig({ word: w }));
                  else setSafewordWord(safeword.word);
                }}
              />
              <p className="mt-1.5 text-[11px] leading-tight text-black/35 dark:text-white/35">
                在任何聊天里说出这个词（作为独立词）：TA 立刻解锁全部应用、停止查岗/吃醋 90 秒，并知道这是你们约定的紧急停止信号。
              </p>
            </div>
          ) : null}

          <div className={`border-t ${dividerCls}`} />

          {/* 阈值配置（v7：截屏偷窥与查岗频次已迁入「应用感知（本联系人）」卡） */}
          <Stepper label="连续刷娱乐触发" value={cfg.entertainMin} min={5} max={180} step={5} unit="分钟" onChange={(v) => patch({ entertainMin: v })} />
          <Stepper label="焦虑危险阈值" value={cfg.anxietyThreshold} min={50} max={100} step={5} unit="/100" onChange={(v) => patch({ anxietyThreshold: v })} />

          <div className={`border-t ${dividerCls}`} />


          {/* v1.9.28 锁定期间主动巡检——v11 机主令「开关删除」：锁定期巡检恒开
              （锁住后 TA 每隔几分钟看看你在干嘛，间隔由 TA 按人设自己拿捏），
              本区块只留说明行，不再提供开关。 */}
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5" data-testid={`${prefix}-patrol-block`}>
            <span className="flex min-w-0 items-center gap-2.5">
              <Eye size={17} strokeWidth={1.9} className="shrink-0 text-black/50 dark:text-white/50" aria-hidden />
              <span className="min-w-0">
                <span className="block text-[14.5px]">锁定期间主动巡检</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  锁住后 TA 每隔几分钟看看你在干嘛（常开）
                </span>
              </span>
            </span>
            <span className="shrink-0 rounded-full bg-[#ff5c8a]/12 px-2.5 py-1 text-[11px] font-medium text-[#c2255b] dark:bg-[#ff5c8a]/20 dark:text-[#ffb3c8]">
              常开
            </span>
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* v1.9.28 拉回 */}
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <Magnet size={17} strokeWidth={1.9} className="shrink-0 text-black/50 dark:text-white/50" aria-hidden />
              <span className="min-w-0">
                <span className="block text-[14.5px]">允许 TA 把我拉回来</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  巡检时把你从别的应用拽回聊天页
                </span>
              </span>
            </span>
            <ChatToggle on={cfg.pullbackEnabled} onChange={(v) => patch({ pullbackEnabled: v })} accent="#ff5c8a" testId={`${prefix}-pullback-toggle`} label="允许拉回" />
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* v2.0 立刻替 TA 查一次岗 */}
          <div className="px-4 py-3" data-testid={`${prefix}-watch-now-block`}>
            <button
              type="button"
              onClick={() => void runWatchNow()}
              disabled={watchBusy}
              data-testid={`${prefix}-watch-now`}
              className="flex min-h-[44px] items-center gap-2 rounded-full bg-[#ff5c8a] px-4 py-2.5 text-[13.5px] font-medium text-white active:opacity-70 disabled:opacity-50"
            >
              <Radar size={15} strokeWidth={2.2} className={watchBusy ? 'animate-spin' : undefined} aria-hidden />
              {watchBusy ? '正在替 TA 看…' : '立刻替 TA 查一次岗'}
            </button>
            {watchRes ? (
              <div className="mt-2.5" data-testid={`${prefix}-watch-now-result`}>
                {watchRes.ran ? (
                  <>
                    <span
                      className="inline-flex items-center gap-1 rounded-full bg-[#ff5c8a]/15 px-2.5 py-1 text-[11px] font-medium text-[#c2255c] dark:bg-[#ff5c8a]/25 dark:text-[#ffb3c8]"
                      data-testid={`${prefix}-watch-now-act`}
                    >
                      {watchActLabel(watchRes.act)}
                    </span>
                    {watchRes.intel.split('\n')[0].trim() ? (
                      <p className="mt-1.5 truncate text-[11.5px] leading-snug text-black/45 dark:text-white/45" title={watchRes.intel} data-testid={`${prefix}-watch-now-intel`}>
                        {watchRes.intel.split('\n')[0]}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="truncate text-[11.5px] leading-snug text-black/45 dark:text-white/45" title={watchRes.intel} data-testid={`${prefix}-watch-now-intel`}>
                    {watchRes.act === 'throttled'
                      ? '刚替 TA 查过一轮，稍候几秒再来'
                      : watchRes.intel.split('\n')[0].trim() || '这一轮没查出什么动静'}
                  </p>
                )}
              </div>
            ) : null}
          </div>

          {rt.lock ? (
            <>
              <div className={`border-t ${dividerCls}`} />
              <div className="px-4 py-3" data-testid={`${prefix}-status`}>
                <div className="rounded-xl bg-[#fff0f4] p-3 dark:bg-[#ff5c8a]/[0.08]">
                  <p className="text-[13px] leading-relaxed">
                    <span className="font-medium">{rt.lock.charName}</span>已锁住
                    <span className="font-medium">{pkgDisplayName(rt.lock.pkg)}</span>
                    {remainMin !== null && remainMin > 0 ? `，${remainMin} 分钟后解锁` : '，即将解锁'}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-snug text-black/45 dark:text-white/45">“{rt.lock.reason}”</p>
                  {rt.patrol && rt.patrol.count > 0 ? (
                    <p className="mt-1.5 text-[11px] leading-snug text-[#c2255c] dark:text-[#ffb3c8]" data-testid={`${prefix}-patrol-status`}>
                      已替 TA 巡检 {rt.patrol.count} 次{rt.patrol.pullbackCount > 0 ? `、拉回过你 ${rt.patrol.pullbackCount} 次` : ''}；最近发现：{rt.patrol.lastIntel.split('\n')[0]}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setForceBusy(true);
                      void unlockJealousy('forced').finally(() => setForceBusy(false));
                    }}
                    disabled={forceBusy}
                    data-testid={`${prefix}-unlock-now`}
                    className="mt-2.5 flex items-center gap-1.5 rounded-full bg-[#ff5c8a] px-3.5 py-1.5 text-[12.5px] font-medium text-white active:opacity-70 disabled:opacity-50"
                  >
                    <Unlock size={12} strokeWidth={2.2} aria-hidden />
                    {forceBusy ? '正在解开…' : '立即解锁'}
                  </button>
                </div>
              </div>
            </>
          ) : null}

          {/* v1.9.43 原生吃醋守护状态行（仅真机模式） */}
          {deviceSense ? (
            <>
              <div className={`border-t ${dividerCls}`} />
              <div className="px-4 py-2.5" data-testid={`${prefix}-guard-status`}>
                <p className="flex flex-wrap items-center gap-2 text-[14px]">
                  <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${guardDot}`} />
                  原生吃醋守护（前台服务）
                  {guardRunning && guardSt.overlayShown ? (
                    <span
                      className="rounded-full bg-[#ff5c8a]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#c2255c] dark:bg-[#ff5c8a]/25 dark:text-[#ffb3c8]"
                      data-testid={`${prefix}-guard-overlay`}
                    >
                      全屏拦截中
                    </span>
                  ) : null}
                  {guardPermMissing ? (
                    <span
                      className="rounded-full bg-[#FF9500]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#C25000] dark:text-[#FF9F0A]"
                      data-testid={`${prefix}-guard-perm-missing`}
                    >
                      权限缺失
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-black/45 dark:text-white/45" data-testid={`${prefix}-guard-status-text`}>
                  {guardText}
                </p>
              </div>
            </>
          ) : null}

          <div className={`border-t ${dividerCls}`} />
          <div className="flex items-start gap-1.5 px-4 py-2.5">
            <ShieldAlert size={12} strokeWidth={2} className="mt-0.5 shrink-0 text-black/30 dark:text-white/30" aria-hidden />
            <p className="text-[10.5px] leading-snug text-black/35 dark:text-white/35">
              {deviceSense
                ? '真机模式：把真实手机里被锁的 App 用全屏遮罩拦住（打开就被 TA 的吃醋锁定盖住，直到倒计时结束或哄好 TA），还能无障碍静默截屏取证、把你拉回。锁多久由 TA 自定。需 APK + 悬浮窗权限。'
                : '网页模式：锁这台手机里的应用，图标变灰点不开。锁多久由 TA 自定。'}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
