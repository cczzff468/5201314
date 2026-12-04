'use client';

/**
 * v7 联系人级「应用感知与隐私」卡（感知设置页内，按联系人独立一份）。
 *
 * 机主令原文：「应用感知与隐私界面不要放在设置里面，这个要按照联系人隔离，
 * 放在聊天设置里面……每个联系人独立一份：总开关/黑名单/截屏偷窥/查岗频次/播报策略」。
 *
 * - 总开关：开=TA 知道你正在用什么 App（聊天里显示「我打开了xx」+注入上下文）；
 *   关=零感知（不播报/不注入/不查岗；全体联系人关 → 采集总闸一并关）；
 * - 黑名单（内容分级）：黑名单内 App 只记录「打开了什么应用」，绝不读取应用内的
 *   内容；黑名单外 App 可以截屏读取内容。长按删除（防误触+界面干净，无删除图标）；
 * - 截屏偷窥：本联系人可否截屏读取黑名单外 App 的内容（真机模式通道）；
 * - 查岗频次：档位=用户侧约束（联系人级覆盖，'跟随默认'=用吃醋卡里的全局值）；
 *   档位之内何时查、查多紧由 TA 按人设/记忆/上下文自己定（加急度=AI 决策输出）；
 * - 播报策略：「我打开了xx」气泡出话口径；接不接话由 TA 按人设上下文自决。
 */

import { useRef, useState } from 'react';
import { Camera, Clock3, Eye, MessageCircleHeart, ShieldCheck } from 'lucide-react';
import { ChatToggle } from './chat-settings';
import {
  getContactSense,
  setContactSense,
  setContactSenseOn,
  contactBlacklistOf,
  effectivePeekFor,
  reportPolicyOf,
  type ContactWatchTier,
  type ContactReportPolicy,
} from '@/lib/ios/contact-sense';
import { getJealousyConfig } from '@/lib/ios/jealousy-lock';
import { getPrivacyBlacklist, KNOWN_APP_NAMES } from '@/lib/ios/app-awareness';

/** 黑名单条目展示名：KNOWN_APP_NAMES 命中用中文名，否则裸包名 */
function pkgName(pkg: string): string {
  return KNOWN_APP_NAMES[pkg] ?? KNOWN_APP_NAMES[pkg.toLowerCase()] ?? pkg;
}

/** 大小写不敏感包含判定（黑名单键比较统一口径：基线原大小写 vs 归一化小写记录） */
function samePkg(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** 长按时长（毫秒）——按住不放触发删除 */
const LONG_PRESS_MS = 600;

/** 黑名单行：长按删除（无删除图标——机主令：防误触+界面更干净；右键/长按均触发） */
function BlacklistRow({ pkg, onRemove }: { pkg: string; onRemove: (pkg: string) => void }) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pressing, setPressing] = useState(false);
  const clear = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setPressing(false);
  };
  const start = () => {
    setPressing(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setPressing(false);
      onRemove(pkg);
    }, LONG_PRESS_MS);
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`长按移出黑名单 ${pkgName(pkg)}`}
      data-testid="contact-blacklist-row"
      onPointerDown={start}
      onPointerUp={clear}
      onPointerLeave={clear}
      onPointerCancel={clear}
      onContextMenu={(e) => {
        e.preventDefault();
        clear();
        onRemove(pkg);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Delete' || e.key === 'Backspace') onRemove(pkg);
      }}
      className={`flex min-h-[48px] select-none items-center gap-2.5 px-4 py-1.5 transition-colors ${
        pressing ? 'bg-[#ffe3ea] dark:bg-[#ff5c8a]/[0.14]' : 'active:bg-black/[0.03] dark:active:bg-white/[0.06]'
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{pkgName(pkg)}</span>
        <span className="mt-0.5 block truncate text-[11px] text-black/35 dark:text-white/35">{pkg} · 长按移出</span>
      </span>
      <ShieldCheck size={15} strokeWidth={2} className="shrink-0 text-black/25 dark:text-white/25" aria-hidden />
    </div>
  );
}

/** v7 联系人级「应用感知与隐私」卡（五个维度按联系人独立） */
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
  const [blacklist, setBlacklist] = useState<string[]>(() => contactBlacklistOf(contactId));
  const [removedBase, setRemovedBase] = useState<string[]>(() => {
    const cfg = getContactSense(contactId);
    return getPrivacyBlacklist().filter((p) => cfg.blacklistRemove.some((r) => samePkg(r, p)));
  });
  const [peekOn, setPeekOn] = useState<boolean>(() => effectivePeekFor(contactId, gCfg.peekEnabled));
  const [watchSel, setWatchSel] = useState<ContactWatchTier>(() => getContactSense(contactId).watchTier ?? 'inherit');
  const [watchMinVal, setWatchMinVal] = useState<number>(() => getContactSense(contactId).watchMin ?? 15);
  const [reportSel, setReportSel] = useState<ContactReportPolicy>(() => reportPolicyOf(contactId));
  const [input, setInput] = useState('');
  const [addError, setAddError] = useState('');

  const who = peerName ? `TA（${peerName}）` : 'TA';

  const toggleOn = (v: boolean) => {
    setContactSenseOn(contactId, v);
    setOn(v);
    showToast(v ? '应用感知已开启（本联系人）' : '应用感知已关闭（本联系人）');
  };

  /** 加入黑名单：包名校验 → 联系人级增补（比较大小写不敏感） */
  const addPkg = () => {
    const v = input.trim().toLowerCase();
    if (!v) {
      setAddError('先输入应用包名（如 com.example.app）');
      return;
    }
    if (!/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(v)) {
      setAddError('包名格式不对：应为「字母.字母.字母」形式（如 com.example.app）');
      return;
    }
    const cur = getContactSense(contactId);
    const list = contactBlacklistOf(contactId);
    if (list.some((p) => p.toLowerCase() === v)) {
      setInput('');
      setAddError('');
      return;
    }
    // 若此前从基线移除过，先恢复再增补（幂等；大小写不敏感）
    const nextRemove = cur.blacklistRemove.filter((p) => p.toLowerCase() !== v);
    setContactSense(contactId, { blacklistAdd: [...cur.blacklistAdd, v], blacklistRemove: nextRemove });
    setBlacklist(contactBlacklistOf(contactId));
    setRemovedBase((prev) => prev.filter((p) => p.toLowerCase() !== v));
    setInput('');
    setAddError('');
  };

  /** 长按移出：自定义增补项 → 从增补里删；默认基线项 → 记入移除（比较大小写不敏感） */
  const removePkg = (pkgRaw: string) => {
    const pkg = pkgRaw.trim().toLowerCase();
    const cur = getContactSense(contactId);
    if (cur.blacklistAdd.some((p) => p.toLowerCase() === pkg)) {
      setContactSense(contactId, { blacklistAdd: cur.blacklistAdd.filter((p) => p.toLowerCase() !== pkg) });
    } else {
      setContactSense(contactId, { blacklistRemove: [...cur.blacklistRemove, pkg] });
      setRemovedBase((prev) =>
        prev.some((p) => p.toLowerCase() === pkg) ? prev : [...prev, pkgRaw],
      );
    }
    setBlacklist(contactBlacklistOf(contactId));
    showToast(`已移出黑名单：${pkgName(pkgRaw)}（TA 可以读取它的内容了）`);
  };

  /** 恢复默认基线项（点已解除的胶囊；大小写不敏感） */
  const restorePkg = (pkgRaw: string) => {
    const pkg = pkgRaw.trim().toLowerCase();
    const cur = getContactSense(contactId);
    const next = cur.blacklistRemove.filter((p) => p.toLowerCase() !== pkg);
    setContactSense(contactId, { blacklistRemove: next });
    setRemovedBase((prev) => prev.filter((p) => p.toLowerCase() !== pkg));
    setBlacklist(contactBlacklistOf(contactId));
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
    // v8 合并卡：不再自带外层卡片（感知设置页统一装进「TA 的感知与吃醋」一张卡）。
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

          {/* 黑名单（内容分级） */}
          <div className="w-full px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[9px] bg-black/[0.05] text-black/45 dark:bg-white/[0.09] dark:text-white/50">
                <ShieldCheck size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px]">黑名单（内容分级）</span>
                <span className="mt-0.5 block text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                  榜单内 App 只记「打开了什么」，绝不读内容；名单外可截屏读取
                </span>
              </span>
            </span>
            <div className="mt-2 overflow-hidden rounded-xl bg-black/[0.03] ring-1 ring-black/[0.05] dark:bg-white/[0.04] dark:ring-white/[0.07]" data-testid={`${testPrefix}-contact-blacklist`}>
              {blacklist.length === 0 ? (
                <div className="flex min-h-[44px] items-center px-4 text-[13px] text-black/40 dark:text-white/40">
                  黑名单是空的——TA 能看到你打开的每一个应用
                </div>
              ) : (
                blacklist.map((pkg) => <BlacklistRow key={pkg} pkg={pkg} onRemove={removePkg} />)
              )}
              {/* 添加输入行 */}
              <div className="flex items-center gap-2 border-t border-black/[0.06] px-4 py-2 dark:border-white/[0.08]">
                <input
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    setAddError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addPkg();
                  }}
                  placeholder="输入包名加入黑名单（com.example.app）"
                  aria-label="添加黑名单包名"
                  className="h-9 min-w-0 flex-1 rounded-lg bg-black/5 px-3 text-[13px] outline-none placeholder:text-black/30 focus:bg-black/10 dark:bg-white/10 dark:placeholder:text-white/30 dark:focus:bg-white/15"
                />
                <button
                  type="button"
                  onClick={addPkg}
                  aria-label="加入黑名单"
                  className="h-9 shrink-0 rounded-lg bg-black/[0.06] px-3 text-[12.5px] font-medium text-black/70 active:bg-black/[0.12] dark:bg-white/[0.1] dark:text-white/70 dark:active:bg-white/20"
                >
                  加入
                </button>
              </div>
            </div>
            {addError ? <p className="mt-1.5 text-[11.5px] text-[#c2255c] dark:text-[#ffb3c8]">{addError}</p> : null}
            {removedBase.length > 0 ? (
              <div className="mt-2">
                <p className="text-[11px] text-black/35 dark:text-white/35">已解除的默认项（点一下恢复进黑名单）：</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {removedBase.map((pkg) => (
                    <button
                      key={pkg}
                      type="button"
                      onClick={() => restorePkg(pkg)}
                      className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] text-black/55 active:bg-black/[0.12] dark:bg-white/[0.08] dark:text-white/55 dark:active:bg-white/[0.16]"
                    >
                      {pkgName(pkg)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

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
