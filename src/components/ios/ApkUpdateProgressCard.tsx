'use client';

/**
 * v2.4.43 APK 更新进度卡全面重做（机主令「下载弹窗 UI 太丑」→ 参考 iOS 系统更新）：
 * 居中竖排布局——顶部 App 图标 → 主文案「正在下载 Cove 新版本」→ 大号百分比数字 →
 * 圆润进度条（真实百分比填充，非干瘪的「已下载 7.3MB」）→ 一行小字 MB 数 → 阶段性按钮。
 * 与 startApkUpdate 的 ApkUpdateState 一一对应；设置 › APP 更新页（全屏弹窗）与
 * 开机更新弹窗共用（AppUpdateDialog 提供毛玻璃卡片容器，本组件是卡内内容）。
 */

import { CheckCircle2, Loader2, ShieldAlert, Download, AlertTriangle, RotateCcw } from 'lucide-react';
import type { ApkUpdateState } from '@/lib/ios/apk-download';
import { copyApkLink } from '@/lib/ios/apk-download';
import { useState } from 'react';

/** MB 文案（进度条下方「x.xMB / y.yMB」） */
function mbOf(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function ApkUpdateProgressCard({
  state,
  onRetry,
  onClose,
}: {
  state: ApkUpdateState;
  /** need-permission / error 态的「重试」回调 */
  onRetry?: () => void;
  /** 终态（done/fallback）的「关闭」回调；不传则不显示关闭钮 */
  onClose?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const indeterminate = state.percent < 0;
  const downloading = state.phase === 'downloading';

  return (
    <div className="w-full text-center" role="status" aria-live="polite">
      {/* 顶部：系统图标（下载中转圈进度环 / 完成打勾 / 其余阶段图标） */}
      <div className="mx-auto flex h-[52px] w-[52px] items-center justify-center">
        {state.phase === 'preparing' || downloading ? (
          <div className="relative flex h-[52px] w-[52px] items-center justify-center">
            {/* 环形进度（有百分比时按比例描边；不确定进度整体旋转） */}
            <svg viewBox="0 0 44 44" className="absolute inset-0 h-full w-full" aria-hidden="true">
              <circle cx="22" cy="22" r="19" fill="none" stroke="currentColor" strokeWidth="3.4" className="text-black/[0.08] dark:text-white/[0.12]" />
              <circle
                cx="22"
                cy="22"
                r="19"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.4"
                strokeLinecap="round"
                className="text-[#007AFF] transition-[stroke-dashoffset] duration-300 ease-out"
                strokeDasharray={2 * Math.PI * 19}
                strokeDashoffset={indeterminate ? 2 * Math.PI * 19 * 0.68 : 2 * Math.PI * 19 * (1 - Math.max(0.02, state.percent / 100))}
                transform="rotate(-90 22 22)"
                {...(indeterminate ? { style: { animation: 'apk-spin 1.1s linear infinite', transformOrigin: 'center' } } : {})}
              />
            </svg>
            <span className="relative text-[13px] font-semibold tabular-nums text-[#007AFF]">
              {indeterminate ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : `${state.percent}%`}
            </span>
          </div>
        ) : state.phase === 'done' ? (
          <CheckCircle2 className="h-[46px] w-[46px] text-[#34C759]" strokeWidth={1.6} aria-hidden="true" />
        ) : state.phase === 'need-permission' ? (
          <ShieldAlert className="h-[46px] w-[46px] text-amber-500" strokeWidth={1.6} aria-hidden="true" />
        ) : (
          <AlertTriangle className="h-[46px] w-[46px] text-amber-500" strokeWidth={1.6} aria-hidden="true" />
        )}
      </div>

      {/* 主文案（机主指定：下载中固定为「正在下载 Cove 新版本」） */}
      <p className="mt-3 text-[16px] font-semibold leading-snug">
        {state.phase === 'preparing' && '正在准备下载…'}
        {downloading && '正在下载 Cove 新版本'}
        {state.phase === 'need-permission' && '等待「安装未知应用」授权'}
        {state.phase === 'done' && '下载完成'}
        {state.phase === 'fallback' && '已转系统下载通道'}
        {state.phase === 'error' && '下载失败，请检查网络'}
      </p>

      {/* 圆润进度条（下载中必有——渐变填充 + 高光顶端；v2.4.45 美化） */}
      {downloading ? (
        <div
          className="mt-3.5"
          role="progressbar"
          aria-valuenow={Math.max(0, state.percent)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="下载进度"
        >
          <div className="h-[10px] w-full overflow-hidden rounded-full bg-black/[0.07] shadow-[inset_0_1px_2px_rgba(0,0,0,0.06)] dark:bg-white/[0.12]">
            {indeterminate ? (
              /* 不确定进度：来回滑动的胶囊光段（Android 同款 indeterminate） */
              <div className="relative h-full w-full overflow-hidden rounded-full">
                <div
                  className="absolute inset-y-0 w-[38%] rounded-full bg-gradient-to-r from-[#007AFF] to-[#5AC8FA]"
                  style={{ animation: 'apk-indet 1.35s ease-in-out infinite' }}
                />
              </div>
            ) : (
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0A84FF] via-[#007AFF] to-[#5AC8FA] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] transition-[width] duration-300 ease-out"
                style={{ width: `${Math.max(2, state.percent)}%` }}
              />
            )}
          </div>
          {/* MB 数字行（右对齐小字；总量未知时只显已下载） */}
          {state.bytesSoFar > 0 ? (
            <p className="mt-1.5 text-right text-[11px] font-medium tabular-nums text-muted-foreground/80">
              {state.totalBytes > 0
                ? `${mbOf(state.bytesSoFar)} / ${mbOf(state.totalBytes)}`
                : `${mbOf(state.bytesSoFar)}`}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* 副文案（MB 数字 / 通道说明 / 指引）——一行浅灰小字 */}
      <p className="mt-2.5 text-[12px] leading-relaxed text-muted-foreground">{state.note}</p>

      {/* 操作行（居中排布） */}
      <div className="mt-4 flex items-center justify-center gap-2.5">
        {state.phase === 'need-permission' && onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="h-10 flex-1 rounded-full bg-[#007AFF] text-[14px] font-medium text-white shadow-[0_6px_16px_rgba(0,122,255,0.28)] transition-all active:scale-[0.98] active:opacity-80"
          >
            已允许，重试下载
          </button>
        ) : null}
        {state.phase === 'error' && onRetry ? (
          <button
            type="button"
            data-testid="apk-retry-btn"
            onClick={onRetry}
            className="h-10 w-full rounded-full bg-[#007AFF] text-[14px] font-medium text-white shadow-[0_6px_16px_rgba(0,122,255,0.28)] transition-all active:scale-[0.98] active:opacity-80"
          >
            <span className="inline-flex items-center justify-center gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              重试
            </span>
          </button>
        ) : null}
        {state.phase === 'fallback' ? (
          <>
            <button
              type="button"
              onClick={() => void copyApkLink(setCopied, 8000)}
              className="h-10 flex-1 rounded-full border border-black/10 text-[13.5px] font-medium text-foreground/75 transition-colors active:bg-muted/50 dark:border-white/15"
            >
              {copied ? '✓ 直链已复制' : '复制下载直链'}
            </button>
            <button
              type="button"
              onClick={onRetry}
              className="h-10 flex-1 rounded-full border border-black/10 text-[13.5px] font-medium text-foreground/75 transition-colors active:bg-muted/50 dark:border-white/15"
            >
              <span className="inline-flex items-center justify-center gap-1.5">
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                再试一次
              </span>
            </button>
          </>
        ) : null}
        {state.phase === 'done' && onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="h-10 w-full rounded-full bg-[#007AFF] text-[14px] font-medium text-white shadow-[0_6px_16px_rgba(0,122,255,0.28)] transition-all active:scale-[0.98] active:opacity-80"
          >
            好
          </button>
        ) : null}
        {/* downloading/preparing 中途允许先收起（下载在后台继续，通知栏有进度） */}
        {(downloading || state.phase === 'preparing') && onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-full text-[13px] font-medium text-muted-foreground transition-opacity active:opacity-60"
          >
            先在后台下着，稍后再装
          </button>
        ) : null}
      </div>
    </div>
  );
}
