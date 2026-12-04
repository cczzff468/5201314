'use client';

/**
 * 感知设置页（聊天设置二级页，微信/QQ/信息三端共用）。
 *
 * v7 sense-refactor（机主令：应用感知与隐私从全局设置迁入聊天设置，按联系人隔离）：
 * - 「应用感知（本联系人）」卡：总开关 / 黑名单（内容分级：内只记名外可读内容，
 *   长按删除）/ 截屏偷窥 / 查岗频次 / 播报策略——五个维度每个联系人独立一份；
 * - 旧「TA 能感知你正在用什么 App」三档 radio UI 下线（不删功能：总开关一开一关
 *   覆盖 off↔非off；「只播报不查岗」由 查岗频次=关 表达）；
 * - 保留的感知开关组（按会话独立，@/lib/perception localStorage 持久化，默认全关）：
 *  - 基础感知：打字思考耗时 / 设备电量 / 日历·节假日（农历+倒计时）
 *  - 天气感知：我的所在地 + TA 的所在地
 *  - 看屏幕（VLM）：串流地址或浏览器屏幕分享
 *
 * 交互细节：开关即点即存；地址/位置输入失焦保存；黑名单长按删除（防误触+界面干净）。
 */

import { useState } from 'react';
import {
  BatteryCharging,
  CalendarDays,
  ChevronLeft,
  CloudSun,
  Heart,
  Keyboard,
  Music2,
  Sparkles,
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

        {/* v8 合并卡（机主令：应用感知和 AI 吃醋锁合到一起）：一张卡装下
            ① 应用感知（本联系人）——总开关/黑名单内容分级/截屏读取/查岗频次/播报策略
            ② AI 吃醋锁——总开关/查岗模式/事件直通/安全词/阈值/巡检/拉回
            （联系人会话）；助手会话只有吃醋锁部分 */}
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
                TA 知道你在用什么 App，也会吃醋查岗——每个联系人独立一份
              </span>
            </span>
          </div>

          {senseContactId ? (
            <>
              <ContactSensePrivacySection
                accent={accent}
                dividerCls={dividerCls}
                testPrefix={testPrefix}
                contactId={senseContactId}
                peerName={peerName}
                showToast={showToast}
              />
              <div className={`border-t-2 ${dividerCls}`} />
              {/* 吃醋锁小节标（合并卡内分区） */}
              <div className="flex items-center gap-2 px-4 pb-1 pt-3">
                <span className="flex h-[22px] items-center gap-1 rounded-full bg-black/[0.05] px-2.5 text-[11px] font-medium text-black/45 dark:bg-white/[0.09] dark:text-white/45">
                  <Heart size={12} strokeWidth={2.1} aria-hidden /> AI 吃醋锁
                </span>
              </div>
            </>
          ) : null}

          <JealousyLockSection accent={accent} testPrefix={testPrefix} dividerCls={dividerCls} />
        </div>
      </div>
    </div>
  );
}
