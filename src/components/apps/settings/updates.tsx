'use client';

// APP 更新页（v1.4.2：自动检查 + 红点 + 版本历史；v2.4.4：下载改带实时进度的弹窗）。

import {
  useEffect,
  useState,
} from 'react';

import {
  AlertTriangle,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';

import { isNativePerception } from '@/lib/ios/native-perception';

// v2.4.11 原生壳自诊断：还看得到系统状态栏 = 手机上是旧 APK（一键分辨）
import { readShellInfo } from '@/lib/ios/shell-info';

import {
  copyApkLink,
  getApkUrl,
  startApkUpdate,
  type ApkUpdateState,
} from '@/lib/ios/apk-download';

// v2.4.4 更新进度卡（设置页全屏弹窗 + 开机弹窗共用）
import { ApkUpdateProgressCard } from '@/components/ios/ApkUpdateProgressCard';

// v1.4.2 APP 更新：自动检查 + 红点 + 版本历史
import { useAppUpdate } from '@/lib/ios/app-update';

import {
  APP_RELEASE_NOTES,
  APP_VERSION,
} from '@/lib/app-version';

import { DetailShell } from './shared';


// ---------------- APP 更新（v1.4.2：自动检查 + 红点 + 版本历史；v1.3 从感知设置提升到系统设置） ----------------

export function AppUpdatePage({ onBack }: { onBack: () => void }) {
  const nativeMode = isNativePerception();
  // v2.4.11 壳自检（同步桥，读一次即缓存）：新壳返回版本，旧壳/APK 外为 null
  const shell = readShellInfo();
  const shellOld = nativeMode && !shell;
  const [copied, setCopied] = useState(false);
  /** v2.4.4 下载进度弹窗：null=关；有值=按阶段渲染进度条/指引/重试 */
  const [dl, setDl] = useState<ApkUpdateState | null>(null);
  /** v2.4.45 后台下载：用户点「先在后台下着」→ 遮罩收起但任务继续（dl 继续更新），
   *  完成/失败时遮罩自动回来（完成弹安装框、失败给重试）——旧版 setDl(null) 后孤儿
   *  循环每秒重新 setDl 把弹窗顶回来（「点后台下载又自动弹出来」的根修） */
  const [dlHidden, setDlHidden] = useState(false);
  const apkUrl = getApkUrl();

  const info = useAppUpdate((s) => s.info);
  const checking = useAppUpdate((s) => s.checking);
  const error = useAppUpdate((s) => s.error);
  const hasUpdate = useAppUpdate((s) => s.hasUpdate);
  const check = useAppUpdate((s) => s.check);
  const dismiss = useAppUpdate((s) => s.dismiss);

  // 打开页面即刷新一次清单（store 内 60s 节流，手动按钮可强制重查）
  useEffect(() => {
    void check(true);
  }, [check]);

  const version = info?.version ?? APP_VERSION;
  const apkReady = info?.apkReady ?? false;
  const sizeMb = info?.apkSize ? ` · ${(info.apkSize / 1024 / 1024).toFixed(1)}MB` : '';
  /** 点下载即把指纹记为已见过（红点消；同版本不再自动弹窗） */
  const markSeen = (): void => {
    dismiss();
  };

  /** v2.4.4 统一更新流程：点按钮立刻弹进度弹窗（不再点了没反应），
   *  新 APK 走 APP 内下载（真实百分比），旧 APK 秒级回退系统下载通道，浏览器流式下载。
   *  v2.4.45：startApkUpdate 内置任务令牌——再次点击/重试自动杀旧任务再起新 */
  const doUpdate = (): void => {
    setDlHidden(false); // 重新展开遮罩
    setDl({ phase: 'preparing', percent: -1, bytesSoFar: 0, totalBytes: 0, note: '正在发起下载…' });
    markSeen();
    void startApkUpdate(setDl);
  };
  /** 下载进行中（含后台下载中）*/
  const dlActive = dl?.phase === 'downloading' || dl?.phase === 'preparing';
  /** 遮罩可见性：后台隐藏中，但完成/失败/等授权等终态要重新亮出来 */
  const showDlCard =
    !!dl && (!dlHidden || (dl.phase !== 'downloading' && dl.phase !== 'preparing'));

  return (
    <DetailShell title="APP 更新" onBack={onBack} gray>
      <div className="no-scrollbar flex-1 overflow-y-auto pb-8">
        {/* 当前版本 + 检查状态卡 */}
        <div className="mx-4 mt-4 rounded-[24px] bg-white/[0.66] p-4 text-[13px] leading-relaxed text-zinc-900 shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-gradient-to-br from-[#34C759] to-[#248A3D] shadow-[0_6px_16px_-5px_rgba(52,199,89,0.6)]">
              <Sparkles className="h-[22px] w-[22px] text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-medium">Cove v{version}{sizeMb}</p>
              {checking ? (
                <p className="mt-0.5 flex items-center gap-1.5 text-zinc-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />正在检查更新…
                </p>
              ) : error ? (
                <p className="mt-0.5 text-[#FF3B30]">{error}</p>
              ) : hasUpdate ? (
                <p className="mt-0.5 font-medium text-[#248A3D]">发现新版本 v{version}，下载后覆盖安装即可</p>
              ) : info ? (
                <p className="mt-0.5 text-zinc-500">✓ 已是最新版本</p>
              ) : (
                <p className="mt-0.5 text-zinc-500">尚未检查</p>
              )}
            </div>
            <button
              type="button"
              data-testid="appupdate-check-btn"
              onClick={() => void check(true)}
              disabled={checking}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-black/10 px-3 text-[12.5px] font-medium text-zinc-700 transition-colors active:bg-black/[0.05] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
              检查更新
            </button>
          </div>
          {!apkReady && info ? (
            <p className="mt-2.5 rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 text-[11.5px] leading-snug text-zinc-500">
              APK 安装包生成中，暂时无法下载——网页端功能不受影响（重进聊天页即是最新）；稍后再来检查。
            </p>
          ) : null}
        </div>

        {/* v2.4.11 原生壳自检卡：把「系统状态栏还在显示是不是旧 APK」变成一眼结论 */}
        {shell ? (
          <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-[16px] bg-[#34C759]/10 p-3.5 text-[12.5px] leading-relaxed text-[#1D8A38] ring-1 ring-[#34C759]/25">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0">
              原生壳 v{shell.versionName}（构建 {shell.versionCode}）· 系统状态栏已隐藏 ✓
              <span className="mt-0.5 block text-[11.5px] text-[#1D8A38]/70">
                全屏沉浸生效中：时间/信号/电量由 App 自带状态栏显示。
              </span>
            </p>
          </div>
        ) : shellOld ? (
          <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-[16px] bg-[#FF9F0A]/12 p-3.5 text-[12.5px] leading-relaxed text-[#B25000] ring-1 ring-[#FF9F0A]/35">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0">
              检测到<b>旧版原生壳</b>——顶部的系统状态栏还占着一条、右缘白条等修复都不在。
              <span className="mt-0.5 block text-[11.5px] text-[#B25000]/80">
                点下方按钮重新下载并<b>覆盖安装</b>（数据不丢），装完这里会变绿。
              </span>
            </p>
          </div>
        ) : (
          <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-[16px] bg-black/[0.04] p-3.5 text-[12px] leading-relaxed text-zinc-500">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0">浏览器预览模式：无原生壳。装 APK 后这里会显示壳版本与全屏状态。</p>
          </div>
        )}

        {/* 下载区（有新版或 APK 就绪时展示主按钮） */}
        <div className="mx-4 mt-4 space-y-2">
          <button
            type="button"
            data-testid="appupdate-download-btn"
            onClick={() => {
              // v2.4.45：后台下载中点按钮 = 重新展开进度遮罩（不是重新发起——旧任务还在跑）
              if (dlActive) {
                setDlHidden(false);
                return;
              }
              doUpdate();
            }}
            className="block w-full rounded-full bg-[#007AFF] py-2.5 text-center text-[14px] font-medium text-white shadow-[0_6px_16px_rgba(0,122,255,0.24)] transition-all active:scale-[0.98] active:opacity-85"
          >
            {dlActive
              ? '正在后台下载 · 点此查看进度'
              : hasUpdate
                ? `立即更新 v${version}`
                : `重新下载 v${version}`}
          </button>
          <p className="text-[12px] leading-snug text-zinc-500">
            {nativeMode
              ? '点按钮弹出下载进度窗（新版本在 APP 内下载，完成后自动弹安装；旧版本自动转系统下载通道，数据不丢）。'
              : '点按钮弹出下载进度窗，下载完打开 APK 覆盖安装（数据不丢）。'}
          </p>
          <button
            type="button"
            onClick={() => void copyApkLink(setCopied)}
            className="block w-full rounded-full border border-black/10 py-2 text-center text-[13px] font-medium text-zinc-700 transition-colors active:bg-black/[0.05]"
          >
            {copied ? '✓ 链接已复制' : '复制下载链接'}
          </button>
          <p className="break-all text-[10.5px] leading-snug text-zinc-500/70">
            直链（长按可复制）：{apkUrl}
          </p>
        </div>

        {/* 版本历史 */}
        <div className="mx-4 mt-4 rounded-[24px] bg-white/[0.66] p-4 text-zinc-900 shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          <p className="text-[13px] font-medium">版本历史</p>
          <div className="mt-2 space-y-3">
            {(info?.notes ?? APP_RELEASE_NOTES).map((n, idx) => (
              <div key={n.version} className={idx === 0 ? '' : 'opacity-80'}>
                <p className="flex items-baseline gap-2">
                  <span className={`text-[12.5px] font-medium ${idx === 0 ? 'text-[#248A3D]' : ''}`}>v{n.version}</span>
                  <span className="text-[10.5px] text-zinc-500/70">{n.date}</span>
                  {idx === 0 ? (
                    <span className="rounded-[4px] bg-[#34C759]/10 px-1.5 py-px text-[10px] font-medium text-[#248A3D]">最新</span>
                  ) : null}
                </p>
                <ul className="mt-1 space-y-0.5">
                  {n.items.map((it, i) => (
                    <li key={i} className="flex gap-1.5 text-[12px] leading-relaxed text-zinc-500">
                      <span className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-zinc-900/30" aria-hidden="true" />
                      <span className="min-w-0">{it}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-zinc-500/70">覆盖安装、数据不丢（聊天记录都在服务器和本地存储里）。</p>
        </div>
      </div>

      {/* v2.4.4 下载进度弹窗（点「立即更新/重新下载」即弹：百分比进度条 + 阶段指引）。
           v2.4.45：downloading 中点「先在后台下着」只隐藏遮罩（任务继续，完成后自动回来），
           终态（完成/失败/等授权）关闭时彻底清空 dl */}
      {showDlCard ? (
        <div
          className="absolute inset-0 z-[95] flex items-center justify-center bg-black/45 px-8 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="下载更新进度"
        >
          <div className="w-full max-w-[320px] rounded-[24px] border border-white/50 bg-white/[0.82] p-5 text-zinc-900 shadow-[0_4px_12px_rgba(24,24,27,0.05),0_24px_64px_rgba(24,24,27,0.16),inset_0_1px_0_rgba(255,255,255,0.6)] backdrop-blur-2xl">
            <ApkUpdateProgressCard
              state={dl}
              onRetry={doUpdate}
              onClose={() => {
                if (dl && (dl.phase === 'downloading' || dl.phase === 'preparing')) {
                  setDlHidden(true); // 后台继续下，遮罩收起（完成/失败自动回来）
                } else {
                  setDl(null); // 终态：彻底关闭
                  setDlHidden(false);
                }
              }}
            />
          </div>
        </div>
      ) : null}
    </DetailShell>
  );
}
