'use client';

// 应用感知与隐私页（Task 2「应用实时感知 + 两级隐私开关」）：
// 总开关（关 = 停采集 + 停上报 + 清空已缓存数据，一步到位）+ 应用级黑名单（命中本地丢弃
// 不离开设备）+ 默认黑名单折叠说明（银行/政务/系统工具类出厂即在黑名单）+ 隐私承诺。
// 样式对齐同目录 notifications.tsx（DetailShell 独立整页 + GroupCard 玻璃白分组 + shadcn Switch）。

import { useState } from 'react';

import { ChevronDown, ChevronRight, Eye, Lock, Plus, ShieldCheck, Trash2 } from 'lucide-react';

import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';

import { DetailShell, GroupCard, GrayCard, SectionLabel, TONE_BLUE, TONE_GREEN, TONE_RED } from './shared';

// Task 2 数据层：两级隐私开关 + 默认黑名单（app-awareness.ts 模块缓存同步读写，改完即生效）
import {
  DEFAULT_BLACKLIST,
  KNOWN_APP_NAMES,
  addToPrivacyBlacklist,
  getPrivacyBlacklist,
  getPrivacySwitch,
  removeFromPrivacyBlacklist,
  setPrivacyMaster,
} from '@/lib/ios/app-awareness';
// v6.3 sense-final 感知日志面板（机主令：可查可清空）
import { getAppAwarenessSnapshot, clearAwarenessCache, type AppAwarenessEvent } from '@/lib/ios/app-awareness';

/** 事件时间 → 「x 分钟前」短文案（日志面板用） */
function agoOf(at: number): string {
  const sec = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  return `${Math.floor(min / 60)} 小时${min % 60 > 0 ? ` ${min % 60} 分` : ''}前`;
}

/** 采集通道 → 短标签 */
const SOURCE_LABEL: Record<AppAwarenessEvent['source'], string> = {
  'native-usage': '使用统计',
  'native-a11y': '无障碍',
  'web-sim': '网页',
};

/** 黑名单条目展示名：KNOWN_APP_NAMES 命中用中文名，否则裸包名 */
function pkgName(pkg: string): string {
  return KNOWN_APP_NAMES[pkg] ?? KNOWN_APP_NAMES[pkg.toLowerCase()] ?? pkg;
}

/** 新增行：包名 + 删除按钮（默认项也可删——删了 AI 就能看到该应用了） */
function BlacklistRow({ pkg, onRemove }: { pkg: string; onRemove: (pkg: string) => void }) {
  return (
    <div className="flex min-h-[48px] items-center gap-2.5 px-4 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px]">{pkgName(pkg)}</span>
        <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">{pkg}</span>
      </span>
      <button
        type="button"
        aria-label={`移出黑名单 ${pkg}`}
        onClick={() => onRemove(pkg)}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#FF3B30] transition active:bg-black/[0.05]"
      >
        <Trash2 className="h-[18px] w-[18px]" strokeWidth={2.1} />
      </button>
    </div>
  );
}

export function PrivacyPage({ onBack }: { onBack: () => void }) {
  // 设置子页是独立整页路由（进出即挂载/卸载），惰性初始化即「每次进入读最新值」
  const [master, setMaster] = useState(() => getPrivacySwitch().master);
  const [blacklist, setBlacklist] = useState<string[]>(() => getPrivacyBlacklist());
  const [input, setInput] = useState('');
  const [addError, setAddError] = useState('');
  const [defaultOpen, setDefaultOpen] = useState(false);
  // v6.3 感知日志面板：最近事件（可查可清空）；开关关闭时日志永远为空（停采集+清缓存）
  const [logEvents, setLogEvents] = useState<AppAwarenessEvent[]>(() => getAppAwarenessSnapshot().events.slice().reverse());
  const refreshLog = (): void => setLogEvents(getAppAwarenessSnapshot().events.slice().reverse());
  const clearLog = (): void => {
    clearAwarenessCache();
    refreshLog();
  };

  /** 总开关：开 = 启动采集循环；关 = 停采集 + 停上报 + 清空已缓存数据（setPrivacyMaster
   * 内部一步三停：clearAwarenessCache + stopAppAwarenessLoop，页面无需重复调用） */
  const toggleMaster = (on: boolean): void => {
    setPrivacyMaster(on);
    setMaster(on);
  };

  /** 加入黑名单：包名格式校验（字母/数字/点/下划线，至少一个点分隔两段）→ 去空白小写 */
  const addPkg = (): void => {
    const v = input.trim().toLowerCase();
    if (!v) {
      setAddError('先输入应用包名（如 com.example.app）');
      return;
    }
    if (!/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(v)) {
      setAddError('包名格式不对：应为「字母.字母.字母」形式（如 com.example.app）');
      return;
    }
    addToPrivacyBlacklist(v);
    setBlacklist(getPrivacyBlacklist());
    setInput('');
    setAddError('');
  };

  const removePkg = (pkg: string): void => {
    removeFromPrivacyBlacklist(pkg);
    setBlacklist(getPrivacyBlacklist());
  };

  return (
    <DetailShell title="应用感知与隐私" onBack={onBack}>
      {/* —— 总开关 —— */}
      <div className="mt-1">
        <SectionLabel icon={Eye} tone={TONE_BLUE}>
          总开关
        </SectionLabel>
        <GroupCard>
          <div className="flex min-h-[52px] items-center justify-between px-4 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">应用感知</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">
                AI 能感知你正在用什么应用
              </span>
            </span>
            <Switch checked={master} onCheckedChange={(v) => toggleMaster(v)} aria-label="应用感知总开关" />
          </div>
        </GroupCard>
        <p className="mt-2 px-1 text-[12px] leading-relaxed text-zinc-500">
          开启后，AI 能感觉到你正在用/刚用过什么 App（比如你去刷抖音了，回来找TA聊天时TA会知道）。
          关闭后立即停止采集、停止上报、清空已缓存数据——AI 瞬间失去这份感知，之前记录的事件一并删除。
        </p>
      </div>

      {/* —— 应用级黑名单 —— */}
      <div className="mt-5">
        <SectionLabel icon={ShieldCheck} tone={TONE_RED} right={<span className="text-[12px] text-zinc-500">{blacklist.length} 个应用</span>}>
          黑名单（AI 永远看不到你打开它们）
        </SectionLabel>
        <GroupCard>
          {blacklist.length === 0 ? (
            <div className="flex min-h-[52px] items-center px-4 text-[13.5px] text-zinc-500">
              黑名单是空的——AI 能看到你打开的每一个应用（不建议）
            </div>
          ) : (
            blacklist.map((pkg) => <BlacklistRow key={pkg} pkg={pkg} onRemove={removePkg} />)
          )}
          {/* 添加输入行 */}
          <div className="flex items-center gap-2 px-4 py-2.5">
            <Input
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setAddError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addPkg();
              }}
              placeholder="输入包名加入黑名单（com.example.app）"
              className="h-10 flex-1 rounded-[12px] border-[#E4E4E7] bg-white/80 text-[13.5px]"
              aria-label="添加黑名单包名"
            />
            <button
              type="button"
              onClick={addPkg}
              aria-label="加入黑名单"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FF3B30]/10 text-[#FF3B30] transition active:bg-[#FF3B30]/20"
            >
              <Plus className="h-[19px] w-[19px]" strokeWidth={2.3} />
            </button>
          </div>
        </GroupCard>
        {addError && <p className="mt-1.5 px-1 text-[12px] leading-relaxed" style={{ color: TONE_RED }}>{addError}</p>}
        <p className="mt-2 px-1 text-[12px] leading-relaxed text-zinc-500">
          命中黑名单的应用打开事件在你手机本地直接丢弃，不会离开你的设备——AI 既看不到也不会知道它错过了什么。
        </p>
      </div>

      {/* —— 默认黑名单（折叠面板） —— */}
      <div className="mt-5">
        <GrayCard className="p-0">
          <button
            type="button"
            onClick={() => setDefaultOpen(!defaultOpen)}
            aria-expanded={defaultOpen}
            className="flex min-h-[52px] w-full items-center gap-2.5 px-4 text-left transition active:bg-black/[0.05]"
          >
            <ShieldCheck className="h-[19px] w-[19px] shrink-0" style={{ color: TONE_GREEN }} strokeWidth={2.2} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px]">默认就在黑名单里的应用</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">
                银行 / 政务 / 系统工具 · {DEFAULT_BLACKLIST.length} 个 · AI 永远看不到你打开它们
              </span>
            </span>
            {defaultOpen ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500/70" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500/70" />
            )}
          </button>
          {defaultOpen && (
            <div className="border-t border-black/[0.05] px-4 py-2">
              <p className="py-1 text-[12px] leading-relaxed text-zinc-500">
                这些默认就在黑名单里（可删除），AI 永远看不到你打开它们：
              </p>
              <div className="flex flex-wrap gap-1.5 pt-1 pb-1.5">
                {DEFAULT_BLACKLIST.map((pkg) => (
                  <span
                    key={pkg}
                    className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11.5px] text-zinc-600"
                    title={pkg}
                  >
                    {pkgName(pkg)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </GrayCard>
      </div>

      {/* —— v6.3 感知日志（可查可清空） —— */}
      <div className="mt-5">
        <SectionLabel
          icon={Eye}
          tone={TONE_BLUE}
          right={
            <span className="flex items-center gap-2">
              <span className="text-[12px] text-zinc-500">{logEvents.length} 条</span>
              <button
                type="button"
                onClick={refreshLog}
                aria-label="刷新感知日志"
                className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] text-zinc-600 transition active:bg-black/[0.1]"
              >
                刷新
              </button>
            </span>
          }
        >
          感知日志（AI 看到的就是你看到的）
        </SectionLabel>
        <GroupCard>
          {logEvents.length === 0 ? (
            <div className="flex min-h-[52px] items-center px-4 text-[13.5px] text-zinc-500">
              {master ? '还没有任何应用打开事件——总开关开着，打开 App 就会出现在这里' : '总开关已关闭——不采集、不上报、无缓存'}
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto px-4 py-1" aria-label="最近感知事件列表">
              {logEvents.map((ev, i) => (
                <div key={`${ev.pkg}-${ev.at}-${i}`} className="flex min-h-[40px] items-center gap-2.5 border-b border-black/[0.04] py-1.5 last:border-0">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: i === 0 ? '#34C759' : 'rgba(0,0,0,0.15)' }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{ev.label || pkgName(ev.pkg)}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-zinc-500">{SOURCE_LABEL[ev.source] ?? ev.source} · {ev.pkg}</span>
                  </span>
                  <span className="shrink-0 text-[11.5px] text-zinc-500">{agoOf(ev.at)}</span>
                </div>
              ))}
            </div>
          )}
          {logEvents.length > 0 && (
            <div className="border-t border-black/[0.05] px-4 py-2.5">
              <button
                type="button"
                onClick={clearLog}
                aria-label="清空感知日志"
                className="flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-[12px] bg-[#FF3B30]/10 text-[13.5px] font-medium text-[#FF3B30] transition active:bg-[#FF3B30]/20"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2.1} aria-hidden />
                清空全部感知记录
              </button>
            </div>
          )}
        </GroupCard>
        <p className="mt-2 px-1 text-[12px] leading-relaxed text-zinc-500">
          最近 20 条应用打开事件（仅内存、不落盘）。总开关关闭后这里永远为空。
        </p>
      </div>

      {/* —— 隐私承诺 —— */}
      <div className="mt-5">
        <SectionLabel icon={Lock} tone={TONE_GREEN}>
          隐私承诺
        </SectionLabel>
        <GrayCard>
          <p className="text-[13px] leading-[1.7] text-zinc-700">
            只记录「打开了什么应用」，绝不读取应用内的内容。黑名单命中在设备本地直接丢弃，不会离开你的手机。
            事件只在本设备内存中保留最近 60 条（不落盘），关闭总开关立即清空。
          </p>
        </GrayCard>
      </div>
    </DetailShell>
  );
}
