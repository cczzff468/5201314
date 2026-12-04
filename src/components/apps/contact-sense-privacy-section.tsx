'use client';

/**
 * v7 联系人级「应用感知与隐私」卡（感知设置页内，按联系人独立一份）。
 *
 * v9 瘦身（机主令：「要设置的太多了，我都不知道该设置什么」）：
 * - 黑名单整块迁出 → 独立页面 BlacklistPage（合并卡里只留一个入口行，由
 *   perception-settings 渲染）；本组件不再包含黑名单 UI；
 * - 本卡整体装进「高级设置」折叠区（默认收起）——日常只需要在卡顶选一个
 *   「吃醋浓度」档位（perception-settings 里的预设选择器）即可一键配好，
 *   下述细项只在想微调时展开。
 *
 * - 总开关：开=TA 知道你正在用什么 App（聊天里显示「我打开了xx」+注入上下文）；
 *   关=零感知（不播报/不注入/不查岗；全体联系人关 → 采集总闸一并关）；
 * - 截屏读取内容：本联系人可否截屏读取黑名单外 App 的内容（真机模式通道）；
 * - 查岗频次：档位=用户侧约束（联系人级覆盖，'跟随默认'=用吃醋卡里的全局值）；
 *   档位之内何时查、查多紧由 TA 按人设/记忆/上下文自己定（加急度=AI 决策输出）；
 * - 播报策略：「我打开了xx」气泡出话口径；接不接话由 TA 按人设上下文自决。
 */

import { useState } from 'react';
import { Camera, Clock3, Eye, MessageCircleHeart } from 'lucide-react';
import { ChatToggle } from './chat-settings';
import {
  getContactSense,
  setContactSense,
  setContactSenseOn,
  effectivePeekFor,
  reportPolicyOf,
  type ContactWatchTier,
  type ContactReportPolicy,
} from '@/lib/ios/contact-sense';
import { getJealousyConfig } from '@/lib/ios/jealousy-lock';

/** v7 联系人级「应用感知与隐私」高级细项（五个维度按联系人独立；黑名单已迁独立页） */
export function ContactSensePrivacySection({
  accent,
  dividerCls,
  testPrefix,
  contactId,
  peerName,
  showToast,
}: {
  accent: string;
  dividerCls: string;
  testPrefix: string;
  contactId: string;
  peerName?: string;
  showToast: (msg: string) => void;
}) {
  const gCfg = getJealousyConfig();
  const [on, setOn] = useState<boolean>(() => getContactSense(contactId).sense !== 'off');
  const [peekOn, setPeekOn] = useState<boolean>(() => effectivePeekFor(contactId, gCfg.peekEnabled));
  const [watchSel, setWatchSel] = useState<ContactWatchTier>(() => getContactSense(contactId).watchTier ?? 'inherit');
  const [watchMinVal, setWatchMinVal] = useState<number>(() => getContactSense(contactId).watchMin ?? 15);
  const [reportSel, setReportSel] = useState<ContactReportPolicy>(() => reportPolicyOf(contactId));

  const who = peerName ? `TA（${peerName}）` : 'TA';

  const toggleOn = (v: boolean) => {
    setContactSenseOn(contactId, v);
    setOn(v);
    showToast(v ? '应用感知已开启（本联系人）' : '应用感知已关闭（本联系人）');
  };

  const tier = ([['inherit', '跟随默认'], ['off', '关'], ['10', '每10分'], ['20', '每20分'], ['30', '每30分'], ['60', '每小时'], ['custom', '自定义']] as const).map(
    (x) => x as [ContactWatchTier, string],
  );
  const policies = ([['merged', '智能合并'], ['all', '每次都播'], ['off', '不播报']] as const).map(
    (x) => x as [ContactReportPolicy, string],
  );
  const chipCls = (selected: boolean) =>
    `min-h-[36px] rounded-full border px-3 text-[12.5px] transition-colors ${
      selected
        ? 'border-[#ff5c8a] bg-[#fff0f4] text-[#c2255c] dark:border-[#ff5c8a]/70 dark:bg-[#ff5c8a]/[0.14] dark:text-[#ffb3c8]'
        : 'border-black/[0.12] text-black/60 active:bg-black/[0.04] dark:border-white/[0.16] dark:text-white/60 dark:active:bg-white/[0.08]'
    }`;

  return (
    // v9：本组件整体位于「高级设置」折叠区内，不再自带外层卡片/黑名单块。
    <div data-testid={`${testPrefix}-contact-sense-card`}>
      {/* 小节标：应用感知（本联系人） */}
      <div className="flex items-center gap-2 px-4 pb-1 pt-3">
        <span className="flex h-[22px] items-center gap-1 rounded-full bg-black/[0.05] px-2.5 text-[11px] font-medium text-black/45 dark:bg-white/[0.09] dark:text-white/45">
          <Eye size={12} strokeWidth={2.1} aria-hidden /> 应用感知 · 本联系人
        </span>
      </div>

      {/* 总开关 */}
      <div className="flex w-full items-center justify-between gap-3 px-4 py-3">
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] transition-colors ${
              on ? 'bg-[#ff5c8a]/[0.12] text-[#e0447c] dark:text-[#ff9dbb]' : 'bg-black/[0.05] text-black/40 dark:bg-white/[0.08] dark:text-white/40'
            }`}
          >
            <Eye size={17} strokeWidth={2} />
          </span>
          <span className="min-w-0">
            <span className="block text-[15.5px]">应用感知</span>
            <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
              {who}知道你正在用什么 App——聊天里显示「我打开了xx」
            </span>
          </span>
        </span>
        <ChatToggle on={on} onChange={toggleOn} accent={accent} testId={`${testPrefix}-contact-sense-on`} label="应用感知" />
      </div>

      {on ? (
        <>
          <div className={`border-t ${dividerCls}`} />

          {/* 截屏读取内容（联系人级） */}
          <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                <Camera size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px]">截屏读取内容</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  {who}可截屏黑名单外 App 的屏幕取证质问（真机模式）
                </span>
              </span>
            </span>
            <ChatToggle
              on={peekOn}
              onChange={(v) => {
                setContactSense(contactId, { peek: v });
                setPeekOn(v);
              }}
              accent="#ff5c8a"
              testId={`${testPrefix}-contact-peek-toggle`}
              label="截屏读取内容"
            />
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* 查岗频次（联系人级覆盖） */}
          <div className="w-full px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                <Clock3 size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px]">查岗频次</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  档位=上限；何时查、查多紧由 {who} 按人设记忆自己定（关=只播报不查岗）
                </span>
              </span>
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="查岗频次（本联系人）">
              {tier.map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={watchSel === t}
                  data-testid={`${testPrefix}-contact-watch-tier-${t}`}
                  onClick={() => {
                    setContactSense(contactId, { watchTier: t });
                    setWatchSel(t);
                  }}
                  className={chipCls(watchSel === t)}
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
                  onChange={(e) => {
                    const v = Math.max(5, Math.min(120, Number(e.target.value) || 15));
                    setWatchMinVal(v);
                    setContactSense(contactId, { watchMin: v });
                  }}
                  className="h-9 w-20 rounded-lg bg-black/5 px-3 text-center text-[13.5px] outline-none focus:bg-black/10 dark:bg-white/10 dark:focus:bg-white/15"
                />
                <span className="text-[12.5px] text-black/45 dark:text-white/45">分钟</span>
              </div>
            ) : null}
          </div>

          <div className={`border-t ${dividerCls}`} />

          {/* 播报策略 */}
          <div className="w-full px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                <MessageCircleHeart size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px]">播报策略</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  「我打开了xx」提示怎么出；出不出话说由 {who} 自己决定
                </span>
              </span>
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="播报策略（本联系人）">
              {policies.map(([p, label]) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={reportSel === p}
                  data-testid={`${testPrefix}-contact-report-${p}`}
                  onClick={() => {
                    setContactSense(contactId, { reportPolicy: p });
                    setReportSel(p);
                  }}
                  className={chipCls(reportSel === p)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-2 px-1 pb-1 text-[11px] leading-snug text-black/35 dark:text-white/35">
              黑名单（内容分级）已移至独立页面——名单内 App 只记「打开了什么」，绝不读内容。
            </p>
          </div>
        </>
      ) : (
        <div className={`border-t ${dividerCls} px-4 py-3`}>
          <p className="text-[11.5px] leading-relaxed text-black/40 dark:text-white/40">
            关闭后对 {who} 零感知——不播报、不注入、不查岗；打开什么 App TA 一无所知。
          </p>
        </div>
      )}
    </div>
  );
}
