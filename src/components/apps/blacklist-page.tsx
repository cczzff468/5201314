'use client';

/**
 * v9 黑名单独立页面（机主令：「黑名单要单独的界面」）。
 *
 * 从「TA 的感知与吃醋」合并卡里的内联黑名单块升级为整页：
 * - 说明：内容分级口径（黑名单内只记「打开了什么」，绝不读内容；名单外可截屏读取）；
 * - 添加：包名输入 + 校验（字母.字母.字母）；
 * - 推荐快加：常见高敏/社交 App 胶囊一键加入（已在名单里的不显示）；
 * - 搜索：中文名/包名双向匹配，实时过滤两个分组；
 * - 分组：「出厂基线」（银行/支付/政务/系统工具）与「本联系人增补」分开展示；
 * - 长按删除（v7 既定交互：防误触 + 界面干净，无删除图标；右键/键盘 Delete 亦可）；
 * - 已解除的默认项胶囊：点一下恢复进黑名单。
 *
 * 数据层不变：contact-sense 的 blacklistAdd/blacklistRemove + 全局基线
 * （contactBlacklistOf），即本页所有操作仍然按联系人隔离。
 */

import { useRef, useState } from 'react';
import { ChevronLeft, Plus, RotateCcw, Search, ShieldCheck } from 'lucide-react';
import { useChatSkin } from '@/lib/ios/chat-skin';
import { LocalToast, useLocalToast } from './page-toast';
import { getContactSense, setContactSense, contactBlacklistOf } from '@/lib/ios/contact-sense';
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
function BlacklistRow({
  pkg,
  tag,
  onRemove,
}: {
  pkg: string;
  /** 「基线」=出厂默认项 / 「自定」=本联系人增补 */
  tag: '基线' | '自定';
  onRemove: (pkg: string) => void;
}) {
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
      <span
        aria-hidden
        className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10px] leading-[14px] text-black/40 dark:bg-white/[0.09] dark:text-white/45"
      >
        {tag}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{pkgName(pkg)}</span>
        <span className="mt-0.5 block truncate text-[11px] text-black/35 dark:text-white/35">{pkg} · 长按移出</span>
      </span>
      <ShieldCheck size={15} strokeWidth={2} className="shrink-0 text-black/25 dark:text-white/25" aria-hidden />
    </div>
  );
}

/** 推荐快加（常见高敏/社交 App；点胶囊一键加入本联系人黑名单；已在名单里的自动隐藏） */
const RECOMMENDED_ADD: [string, string][] = [
  ['微信', 'com.tencent.mm'],
  ['QQ', 'com.tencent.mobileqq'],
  ['抖音', 'com.ss.android.ugc.aweme'],
  ['快手', 'com.smile.gifmaker'],
  ['B站', 'tv.danmaku.bili'],
  ['小红书', 'com.xingin.xhs'],
  ['微博', 'com.sina.weibo'],
  ['钉钉', 'com.alibaba.android.rimet'],
  ['企业微信', 'com.tencent.wework'],
  ['飞书', 'com.ss.android.lark'],
  ['WPS', 'cn.wps.moffice_eng'],
  ['百度网盘', 'com.baidu.netdisk'],
  ['QQ邮箱', 'com.tencent.android.qqmail'],
  ['微信读书', 'com.tencent.weread'],
  ['番茄小说', 'com.dragon.read'],
  ['12306', 'com.MobileTicket'],
];

/** v9 黑名单独立页面（感知设置页内跳转，按联系人隔离） */
export function BlacklistPage({
  variant,
  contactId,
  peerName,
  onBack,
  onCountChange,
}: {
  variant: 'wx' | 'qq' | 'sms';
  contactId: string;
  peerName?: string;
  onBack: () => void;
  /** 名单条数变化回调（父页入口行实时刷新计数） */
  onCountChange?: (n: number) => void;
}) {
  const wx = variant === 'wx';

  // 主题 token（与 PerceptionSettingsPage / ChatSettingsPage 一致）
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
  const fieldCls =
    'h-10 w-full min-w-0 rounded-[10px] border border-black/[0.08] bg-white px-3.5 text-[15px] outline-none placeholder:text-black/25 focus:border-black/30 dark:border-white/[0.12] dark:bg-white/[0.05] dark:placeholder:text-white/25 dark:focus:border-white/35';

  const [toast, showToast] = useLocalToast();
  const [input, setInput] = useState('');
  const [addError, setAddError] = useState('');
  const [query, setQuery] = useState('');
  const [blacklist, setBlacklist] = useState<string[]>(() => contactBlacklistOf(contactId));
  const [removedBase, setRemovedBase] = useState<string[]>(() => {
    const cfg = getContactSense(contactId);
    return getPrivacyBlacklist().filter((p) => cfg.blacklistRemove.some((r) => samePkg(r, p)));
  });

  const who = peerName ? `TA（${peerName}）` : 'TA';

  /** 任意增删后全量回读（名单/已解除默认项/父页计数） */
  const sync = () => {
    const list = contactBlacklistOf(contactId);
    setBlacklist(list);
    const cfg = getContactSense(contactId);
    setRemovedBase(getPrivacyBlacklist().filter((p) => cfg.blacklistRemove.some((r) => samePkg(r, p))));
    onCountChange?.(list.length);
  };

  /** 加入黑名单：包名校验 → 联系人级增补（比较大小写不敏感） */
  const addPkg = (pkgRaw: string, display?: string) => {
    const v = pkgRaw.trim().toLowerCase();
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
    setInput('');
    setAddError('');
    sync();
    showToast(`已加入黑名单：${display ?? pkgName(v)}（${who} 只能知道你打开过它）`);
  };

  /** 长按移出：自定义增补项 → 从增补里删；默认基线项 → 记入移除（比较大小写不敏感） */
  const removePkg = (pkgRaw: string) => {
    const pkg = pkgRaw.trim().toLowerCase();
    const cur = getContactSense(contactId);
    if (cur.blacklistAdd.some((p) => p.toLowerCase() === pkg)) {
      setContactSense(contactId, { blacklistAdd: cur.blacklistAdd.filter((p) => p.toLowerCase() !== pkg) });
    } else {
      setContactSense(contactId, { blacklistRemove: [...cur.blacklistRemove, pkg] });
    }
    sync();
    showToast(`已移出黑名单：${pkgName(pkgRaw)}（${who} 可以读取它的内容了）`);
  };

  /** 恢复默认基线项（点已解除的胶囊；大小写不敏感） */
  const restorePkg = (pkgRaw: string) => {
    const pkg = pkgRaw.trim().toLowerCase();
    const cur = getContactSense(contactId);
    setContactSense(contactId, { blacklistRemove: cur.blacklistRemove.filter((p) => p.toLowerCase() !== pkg) });
    sync();
  };

  // 搜索匹配（中文名/包名双向；空查询=全量）
  const q = query.trim().toLowerCase();
  const match = (pkg: string) => !q || pkgName(pkg).toLowerCase().includes(q) || pkg.toLowerCase().includes(q);

  // 分组：基线项（不在增补里）vs 本联系人增补项
  const cfgNow = getContactSense(contactId);
  const isInAdd = (p: string) => cfgNow.blacklistAdd.some((a) => a.toLowerCase() === p.toLowerCase());
  const baseItems = blacklist.filter((p) => !isInAdd(p) && match(p));
  const customItems = blacklist.filter((p) => isInAdd(p) && match(p));

  // 推荐快加：未在名单里 + 命中搜索词才显示
  const recItems = RECOMMENDED_ADD.filter(([name, pkg]) => {
    if (blacklist.some((p) => p.toLowerCase() === pkg.toLowerCase())) return false;
    if (q && !name.toLowerCase().includes(q) && !pkg.toLowerCase().includes(q)) return false;
    return true;
  });

  const rowListCls = 'overflow-hidden rounded-xl bg-black/[0.03] ring-1 ring-black/[0.05] dark:bg-white/[0.04] dark:ring-white/[0.07]';
  const groupLabelCls = 'text-[11px] font-medium text-black/35 dark:text-white/35';
  const emptyRow = (text: string) => (
    <div className="flex min-h-[44px] items-center px-4 text-[13px] text-black/40 dark:text-white/40">{text}</div>
  );

  // z-10：盖在感知设置页内容之上（感知页根容器是定位祖先，两者同坐标系）
  return (
    <div className={`absolute inset-0 z-10 flex h-full w-full flex-col ${pageCls}`} data-testid={`${testPrefix}-blacklist-page`}>
      <LocalToast msg={toast} />
      {/* 顶栏 */}
      <div className={`shrink-0 pt-[54px] ${barCls}`}>
        <div className={`flex ${headerH} items-center px-2`}>
          <button
            type="button"
            aria-label="返回"
            data-testid={`${testPrefix}-blacklist-back`}
            onClick={onBack}
            className={`flex items-center rounded-full px-1 active:opacity-50 ${wx ? '' : 'p-1'}`}
          >
            <ChevronLeft className={wx ? 'h-7 w-7' : 'h-6 w-6'} strokeWidth={2.2} />
          </button>
          <div className={`flex-1 pr-8 text-center ${titleCls}`}>黑名单</div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-10 pt-2">
        {/* 说明卡（内容分级口径） */}
        <div className={`${cardCls} flex items-start gap-2.5 px-4 py-3`}>
          <span
            aria-hidden
            className="mt-0.5 grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[8px] bg-black/[0.05] text-black/40 dark:bg-white/[0.09] dark:text-white/45"
          >
            <ShieldCheck size={14} strokeWidth={2} />
          </span>
          <p className="text-[12.5px] leading-relaxed text-black/50 dark:text-white/50">
            名单内的 App，{who}只能知道你「打开了它」，绝不读取里面的内容；名单外的
            App，{who}可以截屏读取内容（需开启截屏读取）。共 {blacklist.length} 个应用，长按可移出。
          </p>
        </div>

        {/* 添加 */}
        <div className={`${cardCls} mt-3 px-4 py-3`}>
          <div className="flex items-center gap-2">
            <input
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setAddError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addPkg(input);
              }}
              placeholder="输入包名加入黑名单（com.example.app）"
              aria-label="添加黑名单包名"
              data-testid={`${testPrefix}-blacklist-add-input`}
              className="h-9 min-w-0 flex-1 rounded-lg bg-black/5 px-3 text-[13px] outline-none placeholder:text-black/30 focus:bg-black/10 dark:bg-white/10 dark:placeholder:text-white/30 dark:focus:bg-white/15"
            />
            <button
              type="button"
              onClick={() => addPkg(input)}
              aria-label="加入黑名单"
              data-testid={`${testPrefix}-blacklist-add-btn`}
              className="flex h-9 shrink-0 items-center gap-1 rounded-lg bg-black/[0.06] px-3 text-[12.5px] font-medium text-black/70 active:bg-black/[0.12] dark:bg-white/[0.1] dark:text-white/70 dark:active:bg-white/20"
            >
              <Plus size={13} strokeWidth={2.2} aria-hidden /> 加入
            </button>
          </div>
          {addError ? <p className="mt-1.5 text-[11.5px] text-[#c2255c] dark:text-[#ffb3c8]">{addError}</p> : null}
        </div>

        {/* 推荐快加（未在名单里的常见高敏 App） */}
        {recItems.length > 0 ? (
          <div className={`${cardCls} mt-3 px-4 py-3`} data-testid={`${testPrefix}-blacklist-recommend`}>
            <p className="text-[12.5px] text-black/45 dark:text-white/45">推荐加入（点一下就进名单）：</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {recItems.map(([name, pkg]) => (
                <button
                  key={pkg}
                  type="button"
                  onClick={() => addPkg(pkg, name)}
                  aria-label={`加入黑名单 ${name}`}
                  data-testid={`${testPrefix}-blacklist-rec-${pkg}`}
                  className="flex min-h-[36px] items-center gap-1 rounded-full border border-black/[0.12] px-3 text-[12.5px] text-black/60 active:bg-black/[0.04] dark:border-white/[0.16] dark:text-white/60 dark:active:bg-white/[0.08]"
                >
                  <Plus size={12} strokeWidth={2.2} aria-hidden /> {name}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* 搜索 */}
        <div className={`${cardCls} mt-3 flex items-center gap-2 px-4 py-2.5`}>
          <Search size={15} strokeWidth={2} className="shrink-0 text-black/35 dark:text-white/35" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索应用名或包名"
            aria-label="搜索黑名单"
            data-testid={`${testPrefix}-blacklist-search`}
            className="h-8 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-black/30 dark:placeholder:text-white/30"
          />
        </div>

        {/* 名单列表（分组：出厂基线 / 本联系人增补） */}
        <div className={`${cardCls} mt-3 overflow-hidden`} data-testid={`${testPrefix}-blacklist-list`}>
          <div className="px-4 pb-1 pt-3">
            <p className={groupLabelCls}>出厂基线 · {baseItems.length}</p>
            <p className="mt-0.5 text-[10.5px] leading-tight text-black/30 dark:text-white/30">银行/支付/政务/系统工具——默认只记名不读内容</p>
          </div>
          {baseItems.length > 0 ? (
            <div className={rowListCls}>
              {baseItems.map((pkg) => (
                <BlacklistRow key={pkg} pkg={pkg} tag="基线" onRemove={removePkg} />
              ))}
            </div>
          ) : (
            <div className={`${rowListCls} mb-2`}>{emptyRow(q ? '基线里没有匹配的应用' : '基线项都被解除了（见下方可恢复）')}</div>
          )}

          <div className="mt-3 px-4 pb-1">
            <p className={groupLabelCls}>本联系人增补 · {customItems.length}</p>
          </div>
          {customItems.length > 0 ? (
            <div className={`${rowListCls} mb-3`}>
              {customItems.map((pkg) => (
                <BlacklistRow key={pkg} pkg={pkg} tag="自定" onRemove={removePkg} />
              ))}
            </div>
          ) : (
            <div className={`${rowListCls} mb-3`}>{emptyRow(q ? '增补里没有匹配的应用' : '还没有自己添加的应用（上方推荐或输包名）')}</div>
          )}
        </div>

        {/* 已解除的默认项（点一下恢复进黑名单） */}
        {removedBase.length > 0 ? (
          <div className={`${cardCls} mt-3 px-4 py-3`}>
            <p className="flex items-center gap-1.5 text-[12.5px] text-black/45 dark:text-white/45">
              <RotateCcw size={12} strokeWidth={2} aria-hidden /> 已解除的默认项（点一下恢复）：
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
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
    </div>
  );
}
