'use client';

/**
 * v7 联系人级「应用感知与隐私」卡（感知设置页内，按联系人独立一份）。
 *
 * v10 设置合成（机主令：两个功能合成一个，细项跟随 AI 吃醋锁）：
 * - 截屏读取内容、查岗频次两块从本卡下线——统一搬到「AI 吃醋锁」区
 *   （jealousy-lock-settings）：截屏开关=吃醋锁 peekEnabled、查岗频次=吃醋锁
 *   watchTier，各只有一处可设，不再按联系人分叉（两功能合成一个）；
 * - 本卡只保留：总开关（开=TA 知道你正在用什么 App）+ 播报策略（「我打开了xx」
 *   气泡出话口径）——v9 的「高级设置折叠」同时取消（机主令：高级设置不要收缩）。
 *
 * - 总开关：开=TA 知道你正在用什么 App（聊天里显示「我打开了xx」+注入上下文）；
 *   关=零感知（不播报/不注入/不查岗；全体联系人关 → 采集总闸一并关）；
 * - 播报策略：all（每次都播）/ merged（默认：同 App 3 分钟去重+30 秒风暴收口）/
 *   off（不播）；出不出话说由 TA 按人设上下文自决。
 */

import { useState } from 'react';
import { Eye, MessageCircleHeart } from 'lucide-react';
import { ChatToggle } from './chat-settings';
import {
  getContactSense,
  setContactSense,
  setContactSenseOn,
  reportPolicyOf,
  type ContactReportPolicy,
} from '@/lib/ios/contact-sense';

/** v10 联系人级「应用感知」（总开关 + 播报策略；黑名单在独立页，截屏/查岗频次在吃醋锁区） */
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
  const [on, setOn] = useState<boolean>(() => getContactSense(contactId).sense !== 'off');
  const [reportSel, setReportSel] = useState<ContactReportPolicy>(() => reportPolicyOf(contactId));

  const who = peerName ? `TA（${peerName}）` : 'TA';

  const toggleOn = (v: boolean) => {
    setContactSenseOn(contactId, v);
    setOn(v);
    showToast(v ? '应用感知已开启（本联系人）' : '应用感知已关闭（本联系人）');
  };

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
              黑名单（内容分级）在独立页面管理——名单内 App 只记「打开了什么」，绝不读内容；截屏取证与查岗频次在下方「AI 吃醋锁」统一设置。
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
