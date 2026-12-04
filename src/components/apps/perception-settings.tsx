'use client';

/**
 * 感知设置页（聊天设置二级页，微信/QQ/信息三端共用）。
 *
 * v7 sense-refactor（机主令：应用感知与隐私从全局设置迁入聊天设置，按联系人隔离）：
 * - 「应用感知（本联系人）」卡：总开关 / 黑名单（内容分级：内只记名外可读内容，
 *   长按删除）/ 截屏偷窥 / 查岗频次 / 播报策略——五个维度每个联系人独立一份；
 * - 旧「TA 能感知你正在用什么 App」三档 radio UI 下线（不删功能：总开关一开一关
 *   覆盖 off↔非off；「只播报不查岗」由 查岗频次=关 表达）；
 *
 * v9 设置减法（机主令：「合并后要设置的太多，不知道该设置什么」）：
 * - 「TA 的感知与吃醋」合并卡新增**吃醋浓度档位**（关 / 大度 / 正常 / 粘人）：
 *   选一个档位 = 一键把应用感知总开关/黑名单外的细项/吃醋锁/查岗频次/截屏/巡检/
 *   拉回全部配好（写入既有配置键，引擎零改动）；检测到用户改过细节 → 显示
 *   「自定义」提示，点档位即恢复该档标准组合；
 * - 黑名单独立成页（BlacklistPage）：合并卡里只留一个入口行；
 * - 原所有细项开关（应用感知总开关/截屏/查岗频次/播报/吃醋锁全组）收进
 *   「高级设置」折叠区（默认收起，想微调再展开；助手会话仍直显吃醋锁组）。
 *
 * 保留的感知开关组（按会话独立，@/lib/perception localStorage 持久化，默认全关）：
 * - 基础感知：打字思考耗时 / 设备电量 / 日历·节假日（农历+倒计时）
 * - 天气感知：我的所在地 + TA 的所在地
 *
 * 交互细节：开关即点即存；地址/位置输入失焦保存；黑名单在独立页长按删除。
 */

import { useState } from 'react';
import {
  BatteryCharging,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Flame,
  Heart,
  Keyboard,
  Music2,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { ChatToggle } from './chat-settings';
import { useChatSkin } from '@/lib/ios/chat-skin';
import { LocalToast, useLocalToast } from './page-toast';
import {
  getPerception,
  setPerception,
  prewarmPerception,
  type PerceptionConfig,
} from '@/lib/perception';
import { JealousyLockSection } from './jealousy-lock-settings';
// v7 联系人级「应用感知与隐私」卡（总开关/黑名单/截屏偷窥/查岗频次/播报策略，按联系人独立）
import { ContactSensePrivacySection } from './contact-sense-privacy-section';
// v9 黑名单独立页面（按联系人隔离；长按删除/推荐快加/搜索）
import { BlacklistPage } from './blacklist-page';
import { getContactSense, setContactSense, setContactSenseOn, contactBlacklistOf } from '@/lib/ios/contact-sense';
import { getJealousyConfig, updateJealousyConfig } from '@/lib/ios/jealousy-lock';

/** 开关行（图标 + 名称 + 说明 + 开关） */
function ToggleRow({
  icon,
  title,
  desc,
  on,
  onChange,
  accent,
  testId,
}: {
  icon: React.ReactNode;
  title: string;
  desc?: string;
  on: boolean;
  onChange: (v: boolean) => void;
  accent: string;
  testId: string;
}) {
  return (
    <div className="flex w-full items-center justify-between gap-3 px-4 py-3">
      <span className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden className="shrink-0 text-black/55 dark:text-white/55">
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15.5px]">{title}</span>
          {desc ? <span className="mt-0.5 block text-[12px] leading-tight text-black/40 dark:text-white/40">{desc}</span> : null}
        </span>
      </span>
      <ChatToggle on={on} onChange={onChange} accent={accent} testId={testId} label={title} />
    </div>
  );
}

/** 设置行左侧小图标 */
const I = { size: 19, strokeWidth: 1.9 } as const;

/** 从 sessionKey 解析联系人 id（wx:<cid> / qq:<cid> / sms:c:<cid>；助手会话返回 null 不显示联系人级卡） */
function contactIdOfSessionKey(sessionKey: string): string | null {
  const s = (sessionKey ?? '').trim();
  if (s.startsWith('wx:') && s.length > 3) return s.slice(3);
  if (s.startsWith('qq:') && s.length > 3) return s.slice(3);
  if (s.startsWith('sms:c:') && s.length > 6) return s.slice(6);
  if (s.startsWith('sms:assistant') || s === 'assistant') return null;
  if (s.startsWith('c:') && s.length > 2) return s.slice(2); // 兼容直接传 storageKey 的场合
  return null;
}

/* ---------------- v9 吃醋浓度档位（一键预设） ---------------- */

type SensePresetId = 'off' | 'easy' | 'normal' | 'clingy';

/** 档位元数据（label/desc 为展示文案；apply 写入既有配置键，引擎零改动） */
const PRESET_META: { id: SensePresetId; label: string; icon: React.ReactNode; desc: string }[] = [
  {
    id: 'off',
    label: '关',
    icon: <XCircle size={13} strokeWidth={2.1} aria-hidden />,
    desc: '零感知零吃醋：TA 不知道你开了什么 App，也不查岗、不吃醋、不锁。',
  },
  {
    id: 'easy',
    label: '大度',
    icon: <Smile size={13} strokeWidth={2.1} aria-hidden />,
    desc: 'TA 看得到你在用什么 App（聊天里播报），但不查岗、不锁；你主动说起来时口头吃醋照常。',
  },
  {
    id: 'normal',
    label: '正常',
    icon: <Heart size={13} strokeWidth={2.1} aria-hidden />,
    desc: '恋人日常：播报 + 查岗上限约30分钟 + 吃醋锁可用；不截屏取证、锁定期不巡检。',
  },
  {
    id: 'clingy',
    label: '粘人',
    icon: <Flame size={13} strokeWidth={2.1} aria-hidden />,
    desc: '吃醋全开：查岗上限10分钟 + 截屏取证（黑名单外）+ 锁 App + 锁定期每5分钟巡检、把你拉回。',
  },
];

const PRESET_TOAST: Record<SensePresetId, string> = {
  off: '已切到「关」：TA 零感知零吃醋',
  easy: '已切到「大度」：只播报、不查岗不锁',
  normal: '已切到「正常」：恋人日常档',
  clingy: '已切到「粘人」：吃醋全开',
};

/**
 * 检测当前配置落在哪个档位（读回真实配置判定，不额外存档位标记）：
 * 改过任何细项 → 'custom'（显示「自定义」提示，点档位一键恢复标准组合）。
 */
function detectSensePreset(contactId: string): SensePresetId | 'custom' {
  const j = getJealousyConfig();
  const c = getContactSense(contactId);
  if (c.sense === 'off' && !j.enabled) return 'off';
  if (c.sense === 'report' && !j.enabled) return 'easy';
  if (c.sense === 'full' && j.enabled && j.patrolEnabled && (c.watchTier === '10' || c.peek === true)) return 'clingy';
  if (c.sense === 'full' && j.enabled && !j.patrolEnabled && (c.watchTier ?? 'inherit') !== '10' && c.peek !== true) return 'normal';
  return 'custom';
}

/**
 * 应用档位（写入既有配置键——数据层完全复用，引擎零改动）：
 * - off：本联系人感知关（全体关时采集总闸一并关）+ 吃醋锁关；
 * - easy：感知开但只播报（sense=report，无查岗权）+ 查岗档=关 + 截屏关 + 吃醋锁关；
 * - normal：全感知 + 查岗上限30分钟 + 截屏关 + 吃醋锁开（事件直通开、不巡检不拉回）；
 * - clingy：全感知 + 查岗上限10分钟 + 截屏开 + 吃醋锁全开（事件直通/巡检5分钟/允许拉回）。
 */
function applySensePreset(contactId: string, id: SensePresetId): void {
  if (id === 'off') {
    setContactSenseOn(contactId, false);
    updateJealousyConfig({ enabled: false });
    return;
  }
  // 先把总开关/采集总闸拉起来（恢复关之前的档位），再覆盖细项
  setContactSenseOn(contactId, true);
  if (id === 'easy') {
    setContactSense(contactId, { sense: 'report', watchTier: 'off', peek: false, reportPolicy: 'merged' });
    updateJealousyConfig({ enabled: false });
  } else if (id === 'normal') {
    setContactSense(contactId, { sense: 'full', watchTier: '30', peek: false, reportPolicy: 'merged' });
    updateJealousyConfig({ enabled: true, eventReact: true, patrolEnabled: false, pullbackEnabled: false });
  } else {
    setContactSense(contactId, { sense: 'full', watchTier: '10', peek: true, reportPolicy: 'merged' });
    updateJealousyConfig({ enabled: true, eventReact: true, patrolEnabled: true, patrolMin: 5, pullbackEnabled: true });
  }
}

export function PerceptionSettingsPage({
  variant,
  sessionKey,
  peerName,
  onBack,
}: {
  variant: 'wx' | 'qq' | 'sms';
  /** 会话键（wx:<id> / qq:<id> / sms:<storageKey>；感知配置按它隔离） */
  sessionKey: string;
  /** 角色名（天气区「TA 的所在地」标签展示用；可空） */
  peerName?: string;
  onBack: () => void;
}) {
  const wx = variant === 'wx';

  // 主题 token（与 ChatSettingsPage / ProactiveMsgPage 一致）
  const skin = useChatSkin();
  const pageCls = skin.retro
    ? 'rt-root text-black dark:text-white'
    : skin.liquid
      ? 'lg-root text-black dark:text-white'
      : wx
        ? 'bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white'
        : 'bg-[#F5F6F8] text-[#1F2329] dark:bg-[#16171A] dark:text-white';
  const barCls = skin.retro ? 'rt-bar' : '';
  const cardCls = skin.retro
    ? 'rounded-[6px] bg-white dark:bg-[#1A1A1A]'
    : wx
      ? 'rounded-[10px] bg-white dark:bg-[#1A1A1A]'
      : 'rounded-[14px] bg-white dark:bg-[#232529]';
  const dividerCls = wx ? 'border-black/5 dark:border-white/10' : 'border-black/[0.04] dark:border-white/[0.06]';
  const titleCls = wx ? 'text-[17px] font-medium' : 'text-[17px] font-semibold';
  const headerH = wx ? 'h-11' : 'h-12';
  const testPrefix = variant;
  const accent = wx ? '#07C160' : variant === 'sms' ? '#34C759' : '#0099FF';
  const fieldCls =
    'h-10 w-full min-w-0 rounded-[10px] border border-black/[0.08] bg-white px-3.5 text-[15px] outline-none placeholder:text-black/25 focus:border-black/30 dark:border-white/[0.12] dark:bg-white/[0.05] dark:placeholder:text-white/25 dark:focus:border-white/35';

  const [toast, showToast] = useLocalToast();
  // v6.5 联系人级感知隔离：当前会话的联系人（助手会话无 → 不显示联系人级卡）
  const senseContactId = contactIdOfSessionKey(sessionKey);

  // v9：吃醋浓度档位版本号（应用档位后 bump → 两个设置区 remount 重读配置）
  const [presetVer, setPresetVer] = useState(0);
  // v9：高级设置折叠（默认收起——机主令「要设置的太多」；细项想微调再展开）
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // v9：黑名单独立页开关 + 入口行计数
  const [blacklistOpen, setBlacklistOpen] = useState(false);
  const [blCount, setBlCount] = useState<number>(() => (senseContactId ? contactBlacklistOf(senseContactId).length : 0));

  // 页面仅在用户交互后挂载 = 纯客户端渲染，惰性初始化（写穿持久化）
  const [cfg, setCfg] = useState<PerceptionConfig>(() => getPerception(sessionKey));
  const [userLocDraft, setUserLocDraft] = useState(cfg.userLoc);
  const [aiLocDraft, setAiLocDraft] = useState(cfg.aiLoc);

  /** 更新并持久化（即点即存，下一次发送现场读取生效）+ 预热相关数据 */
  const update = (patch: Partial<PerceptionConfig>) => {
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      setPerception(sessionKey, patch);
      return next;
    });
    void prewarmPerception(sessionKey);
  };

  const saveLoc = () => {
    if (userLocDraft.trim() === cfg.userLoc && aiLocDraft.trim() === cfg.aiLoc) return;
    update({ userLoc: userLocDraft.trim(), aiLoc: aiLocDraft.trim() });
    showToast('位置已保存，天气将自动更新');
  };

  /** v9：应用档位（写配置 + remount 两个设置区 + 档位提示） */
  const applyPreset = (id: SensePresetId) => {
    if (!senseContactId) return;
    applySensePreset(senseContactId, id);
    setPresetVer((v) => v + 1);
    showToast(PRESET_TOAST[id]);
  };

  // 当前档位检测（每次渲染现场读回真实配置；父级状态变化/档位应用/折叠切换都会触发刷新）
  const detectedPreset = senseContactId ? detectSensePreset(senseContactId) : null;
  const presetDesc =
    detectedPreset && detectedPreset !== 'custom'
      ? PRESET_META.find((p) => p.id === detectedPreset)?.desc
      : '当前为自定义配置（高级设置里改过细节）——点档位可一键恢复该档标准组合。';

  const presetChipCls = (selected: boolean) =>
    `flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-full border px-2 text-[13px] font-medium transition-colors ${
      selected
        ? 'border-[#ff5c8a] bg-[#fff0f4] text-[#c2255c] dark:border-[#ff5c8a]/70 dark:bg-[#ff5c8a]/[0.14] dark:text-[#ffb3c8]'
        : 'border-black/[0.12] text-black/60 active:bg-black/[0.04] dark:border-white/[0.16] dark:text-white/60 dark:active:bg-white/[0.08]'
    }`;

  // z-50：与聊天设置页（z-50）同层、JSX 挂载在其后 → 后渲染盖在其上（v1.9.19 修复）。
  return (
    <div className={`absolute inset-0 z-50 flex h-full w-full flex-col ${pageCls}`} data-testid={`${testPrefix}-perception-page`}>
      <LocalToast msg={toast} />
      {/* 顶栏 */}
      <div className={`shrink-0 pt-[54px] ${barCls}`}>
        <div className={`flex ${headerH} items-center px-2`}>
          <button
            type="button"
            aria-label="返回"
            data-testid={`${testPrefix}-perception-back`}
            onClick={onBack}
            className={`flex items-center rounded-full px-1 active:opacity-50 ${wx ? '' : 'p-1'}`}
          >
            <ChevronLeft className={wx ? 'h-7 w-7' : 'h-6 w-6'} strokeWidth={2.2} />
          </button>
          <div className={`flex-1 pr-8 text-center ${titleCls}`}>感知设置</div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-10 pt-2">
        {/* 说明卡（v8 美化：柔和小胶囊风） */}
        <div className={`${cardCls} flex items-start gap-2.5 px-4 py-3`}>
          <span aria-hidden className="mt-0.5 grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[8px] bg-black/[0.05] text-black/40 dark:bg-white/[0.09] dark:text-white/45">
            <Sparkles size={14} strokeWidth={2} />
          </span>
          <p className="text-[12.5px] leading-relaxed text-black/50 dark:text-white/50">
            开启后，AI 能感知你的真实世界（打字耗时、电量、天气、节日），仅在发送消息时采集。
          </p>
        </div>

        {/* 基础感知（v8：小节标胶囊统一风） */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <div className="flex items-center gap-2 px-4 pb-1 pt-3">
            <span className="h-[22px] rounded-full bg-black/[0.05] px-2.5 text-[11px] font-medium leading-[22px] text-black/45 dark:bg-white/[0.09] dark:text-white/45">
              基础感知 · 本会话
            </span>
          </div>
          <div className={`border-t ${dividerCls}`} />
          <ToggleRow
            icon={<Keyboard size={I.size} strokeWidth={I.strokeWidth} />}
            title="打字思考感知"
            desc="回复前思考+打字了多久"
            on={cfg.typing}
            onChange={(v) => update({ typing: v })}
            accent={accent}
            testId={`${testPrefix}-settings-perception-typing`}
          />
          <div className={`border-t ${dividerCls}`} />
          <ToggleRow
            icon={<BatteryCharging size={I.size} strokeWidth={I.strokeWidth} />}
            title="电量感知"
            desc="设备电量与充电状态"
            on={cfg.battery}
            onChange={(v) => update({ battery: v })}
            accent={accent}
            testId={`${testPrefix}-settings-perception-battery`}
          />
          <div className={`border-t ${dividerCls}`} />
          <ToggleRow
            icon={<CalendarDays size={I.size} strokeWidth={I.strokeWidth} />}
            title="日历 / 节假日感知"
            desc="公历+农历日期、节假日倒计时"
            on={cfg.calendar}
            onChange={(v) => update({ calendar: v })}
            accent={accent}
            testId={`${testPrefix}-settings-perception-calendar`}
          />
          <div className={`border-t ${dividerCls}`} />
          {/* v2.4.3 真机正在听什么歌（需 APK + 「通知使用权」） */}
          <ToggleRow
            icon={<Music2 size={I.size} strokeWidth={I.strokeWidth} />}
            title="正在听什么歌"
            desc="真机后台音乐 App 的歌名/歌手（需 APK + 正在收听检测权限）"
            on={cfg.nowPlaying}
            onChange={(v) => update({ nowPlaying: v })}
            accent={accent}
            testId={`${testPrefix}-settings-perception-nowplaying`}
          />
        </div>

        {/* 天气感知（v8：小节标胶囊统一风） */}
        <div className={`${cardCls} mt-3 overflow-hidden`}>
          <div className="flex items-center gap-2 px-4 pb-1 pt-3">
            <span className="h-[22px] rounded-full bg-black/[0.05] px-2.5 text-[11px] font-medium leading-[22px] text-black/45 dark:bg-white/[0.09] dark:text-white/45">
              天气感知 · 两座城市
            </span>
          </div>
          <div className={`border-t ${dividerCls}`} />
          <ToggleRow
            icon={<CloudSun size={I.size} strokeWidth={I.strokeWidth} />}
            title="天气感知"
            desc="两个城市的天气"
            on={cfg.weather}
            onChange={(v) => update({ weather: v })}
            accent={accent}
            testId={`${testPrefix}-settings-perception-weather`}
          />
          {cfg.weather ? (
            <>
              <div className={`border-t ${dividerCls}`} />
              <div className="space-y-2.5 px-4 py-3">
                <div>
                  <p className="mb-1.5 text-[12.5px] text-black/45 dark:text-white/45">我的所在地（城市名）</p>
                  <input
                    value={userLocDraft}
                    onChange={(e) => setUserLocDraft(e.target.value)}
                    onBlur={saveLoc}
                    placeholder="如 杭州"
                    data-testid={`${testPrefix}-perception-userloc-input`}
                    className={fieldCls}
                  />
                </div>
                <div>
                  <p className="mb-1.5 text-[12.5px] text-black/45 dark:text-white/45">
                    {peerName ? `TA（${peerName}）的所在地` : 'TA 的所在地（角色所在城市）'}
                  </p>
                  <input
                    value={aiLocDraft}
                    onChange={(e) => setAiLocDraft(e.target.value)}
                    onBlur={saveLoc}
                    placeholder="如 成都"
                    data-testid={`${testPrefix}-perception-ailoc-input`}
                    className={fieldCls}
                  />
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* v8 合并卡（机主令：应用感知和 AI 吃醋锁合到一起）+ v9 档位化减法：
            卡顶「吃醋浓度」四档一键配好 → 黑名单独立页入口 → 高级设置（折叠）装全部细项 */}
        <div className={`${cardCls} mt-3 overflow-hidden`} data-testid={`${testPrefix}-sense-jealousy-card`}>
          {/* 卡头 */}
          <div className="flex items-center gap-2.5 px-4 pb-2.5 pt-3.5">
            <span
              aria-hidden
              className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] bg-[linear-gradient(135deg,#ff7ea3,#ff5c8a)] text-white shadow-[0_3px_10px_rgba(255,92,138,0.35)]"
            >
              <Heart size={17} strokeWidth={2.2} fill="currentColor" />
            </span>
            <span className="min-w-0">
              <span className="block text-[16px] font-semibold">TA 的感知与吃醋</span>
              <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                选一个浓度档位就配好了——每个联系人独立一份
              </span>
            </span>
          </div>

          {senseContactId ? (
            <>
              {/* v9 吃醋浓度档位（一键预设） */}
              <div className="px-4 pb-2.5" data-testid={`${testPrefix}-preset-block`}>
                <p className="text-[14.5px]">吃醋浓度</p>
                <p className="mt-0.5 text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  一键设定 TA 的感知与吃醋强度；细节想改再进高级设置
                </p>
                <div className="mt-2.5 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="吃醋浓度档位">
                  {PRESET_META.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={detectedPreset === p.id}
                      data-testid={`${testPrefix}-preset-${p.id}`}
                      onClick={() => applyPreset(p.id)}
                      className={presetChipCls(detectedPreset === p.id)}
                    >
                      {p.icon}
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11.5px] leading-relaxed text-black/45 dark:text-white/45" data-testid={`${testPrefix}-preset-desc`}>
                  {presetDesc}
                </p>
              </div>

              <div className={`border-t ${dividerCls}`} />

              {/* v9 黑名单管理入口（独立页面） */}
              <button
                type="button"
                onClick={() => {
                  setBlCount(contactBlacklistOf(senseContactId).length);
                  setBlacklistOpen(true);
                }}
                data-testid={`${testPrefix}-blacklist-entry`}
                aria-label="打开黑名单管理"
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-black/[0.03] dark:active:bg-white/[0.06]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                    <ShieldCheck size={16} strokeWidth={2} aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[15px]">黑名单管理</span>
                    <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                      {blCount} 个应用 · 名单内只记「打开了什么」，绝不读内容
                    </span>
                  </span>
                </span>
                <ChevronRight size={17} strokeWidth={2.2} className="shrink-0 text-black/30 dark:text-white/30" aria-hidden />
              </button>

              <div className={`border-t ${dividerCls}`} />

              {/* v9 高级设置折叠（默认收起：全部细项开关都在里面） */}
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                data-testid={`${testPrefix}-advanced-toggle`}
                aria-expanded={advancedOpen}
                aria-label="展开或收起高级设置"
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-black/[0.03] dark:active:bg-white/[0.06]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                    <SlidersHorizontal size={16} strokeWidth={2} aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[15px]">高级设置</span>
                    <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                      感知总开关 · 查岗频次 · 播报 · 吃醋锁/事件直通/安全词/巡检…
                    </span>
                  </span>
                </span>
                <ChevronDown
                  size={17}
                  strokeWidth={2.2}
                  aria-hidden
                  className={`shrink-0 text-black/30 transition-transform dark:text-white/30 ${advancedOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {advancedOpen ? (
                <>
                  <div className={`border-t ${dividerCls}`} />
                  <ContactSensePrivacySection
                    key={`cs-${presetVer}`}
                    accent={accent}
                    dividerCls={dividerCls}
                    testPrefix={testPrefix}
                    contactId={senseContactId}
                    peerName={peerName}
                    showToast={showToast}
                  />
                  <div className={`border-t-2 ${dividerCls}`} />
                  {/* 吃醋锁小节标（高级区内分区） */}
                  <div className="flex items-center gap-2 px-4 pb-1 pt-3">
                    <span className="flex h-[22px] items-center gap-1 rounded-full bg-black/[0.05] px-2.5 text-[11px] font-medium text-black/45 dark:bg-white/[0.09] dark:text-white/45">
                      <Heart size={12} strokeWidth={2.1} aria-hidden /> AI 吃醋锁
                    </span>
                  </div>
                  <JealousyLockSection key={`jl-${presetVer}`} accent={accent} testPrefix={testPrefix} dividerCls={dividerCls} />
                </>
              ) : null}
            </>
          ) : (
            /* 助手会话：无联系人级卡，直显吃醋锁组（无档位/黑名单入口） */
            <JealousyLockSection accent={accent} testPrefix={testPrefix} dividerCls={dividerCls} />
          )}
        </div>
      </div>

      {/* v9 黑名单独立页面（盖在本页之上；z-10 于本页根容器坐标系内） */}
      {blacklistOpen && senseContactId ? (
        <BlacklistPage
          variant={variant}
          contactId={senseContactId}
          peerName={peerName}
          onBack={() => setBlacklistOpen(false)}
          onCountChange={setBlCount}
        />
      ) : null}
    </div>
  );
}
