'use client';

/**
 * APK 下载工具（v1.3）：感知设置页与系统设置的「APP 更新」入口共用。
 *
 * 背景（用户实测教训）：<a href="intent://..."> 在旧版壳里会让 WebView 整屏变黑
 * （allowNavigation:'*' 把 intent: 也放进 WebView 自己加载，渲染失败即黑屏，页面 JS
 * 上下文被销毁只能重启 APP）。安全做法是按钮点击双保险：
 *  ① 隐形 iframe 触发 intent:// —— iframe 加载失败无害于主页面；若壳放行非主帧 intent 则拉起系统浏览器
 *  ② 直链写入剪贴板兜底 —— 用户去任意浏览器粘贴打开下载
 */

/** APK 直链（绝对地址；非浏览器环境返回相对路径） */
export function getApkUrl(): string {
  if (typeof window === 'undefined') return '/Cove.apk';
  try {
    return new URL('/Cove.apk', window.location.href).href;
  } catch {
    return '/Cove.apk';
  }
}

/** 复制 APK 直链（keepMs = ✓ 提示保留时长） */
export async function copyApkLink(markCopied: (v: boolean) => void, keepMs = 2500): Promise<void> {
  if (typeof window === 'undefined') return;
  const url = getApkUrl();
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    // WebView 剪贴板兜底：execCommand 旧接口
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    } catch {
      return;
    }
  }
  markCopied(true);
  setTimeout(() => markCopied(false), keepMs);
}

/** 主下载动作：iframe 拉起浏览器 + 复制直链兜底（壳内安全版，绝不跳走主页面） */
export function launchApkDownload(markCopied: (v: boolean) => void): void {
  if (typeof window === 'undefined') return;
  const proto = window.location.protocol.replace(':', '');
  if (proto === 'https' || proto === 'http') {
    try {
      const direct = new URL('/Cove.apk', window.location.href).href;
      const intentUrl =
        `intent://${window.location.host}/Cove.apk#Intent;scheme=${proto};` +
        `action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(direct)};end`;
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.title = 'apk-download-intent';
      f.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;opacity:0;';
      f.src = intentUrl;
      document.body.appendChild(f);
      window.setTimeout(() => f.remove(), 4000);
    } catch {
      /* iframe 拉不起不阻断兜底 */
    }
  }
  void copyApkLink(markCopied, 10000);
}

// ---------------- v2.4.3 APP 内下载 + 安装（机主需求：更新别再跳浏览器） ----------------

export type NativeApkUpdateResult =
  /** 已开始 APP 内下载（通知栏进度条，完成后自动弹安装框） */
  | { kind: 'downloading' }
  /** 「安装未知应用」未授权：已跳系统授权页，机主允许后重试 */
  | { kind: 'need-permission' }
  /** 原生通道失败（回退 launchApkDownload 旧链路） */
  | { kind: 'fallback' };

/**
 * APP 内更新（原生壳专用）：DownloadManager 下载 → 完成自动调起系统安装器。
 * 浏览器/旧 APK 返回 fallback（调用方走旧链路：iframe intent + 复制直链）。
 */
export async function updateApkInApp(): Promise<NativeApkUpdateResult> {
  if (typeof window === 'undefined') return { kind: 'fallback' };
  try {
    const { isNativePerception, nativeDownloadAndInstallApk } = await import('./native-perception');
    if (!isNativePerception()) return { kind: 'fallback' };
    const url = getApkUrl();
    if (!/^https?:\/\//.test(url)) return { kind: 'fallback' };
    const r = await nativeDownloadAndInstallApk(url);
    if (r.ok && r.downloading) return { kind: 'downloading' };
    if (r.needPermission) return { kind: 'need-permission' };
    return { kind: 'fallback' };
  } catch {
    return { kind: 'fallback' };
  }
}

// ---------------- v2.4.4 更新进度弹窗（机主需求：「立即更新」点了要有进度可见） ----------------

/** 更新流程阶段（进度弹窗按此渲染） */
export type ApkUpdatePhase =
  /** 准备中（探测通道/发起下载） */
  | 'preparing'
  /** 下载中（percent 实时；percent<0 = 不确定进度，转圈） */
  | 'downloading'
  /** 等「安装未知应用」授权（已跳系统授权页） */
  | 'need-permission'
  /** 下载完成，安装框已弹出 */
  | 'done'
  /** 旧 APK/原生通道不可用：已交给系统下载通道 + 复制直链（弹窗展示指引） */
  | 'fallback'
  /** 下载失败（可重试） */
  | 'error';

export interface ApkUpdateState {
  phase: ApkUpdatePhase;
  /** 0-100；-1 = 不确定进度（转圈） */
  percent: number;
  bytesSoFar: number;
  totalBytes: number;
  /** 人类可读补充说明（弹窗副文案） */
  note: string;
}

/** 兜底：下载进度轮询最长 10 分钟 */
const APK_POLL_MAX_MS = 10 * 60_000;
/** v2.4.45 停滞看门狗：下载中 30 秒字节数无任何增长 → 判定失败（error 态 + 重试按钮） */
const APK_STALL_MS = 30_000;

// ---------------- v2.4.45 全局任务管理（状态假死/孤儿循环根修） ----------------

/** 任务令牌（自增）：startApkUpdate 每次调用自动作废上一个任务——旧轮询循环的 emit 被
 *  丢弃（「关闭弹窗后孤儿循环每秒 setState 把弹窗顶回来」「重试后新旧两个循环交叉覆盖
 *  进度条」的根修）。原生 DownloadManager 的真实下载不受影响（杀的只是 JS 侧观察器，
 *  系统通道继续下、完成仍自动弹安装）。 */
let apkTaskSeq = 0;

/** 作废当前更新观察任务（AppUpdateDialog 关闭弹窗时调用：彻底重置下载 UI 状态） */
export function cancelApkUpdateWatch(): void {
  apkTaskSeq++;
}

/** MB 文案（进度弹窗「已下 x.xMB / 共 y.yMB」） */
function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/**
 * 旧 APK 兜底通道：原生壳里 WebView 的 http 下载会交给 MainActivity 的
 * DownloadListener → 系统 DownloadManager（通知栏进度）。这里点一个真实
 * <a href="/Cove.apk" download>（http 直链，不是 blob——blob 在 WebView
 * 里不触发 DownloadListener）+ 复制直链兜底。
 */
function triggerLegacyAnchorDownload(): void {
  try {
    const a = document.createElement('a');
    a.href = getApkUrl();
    a.download = 'Cove.apk';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    /* 下载触发失败：直链已复制，指引手动下载 */
  }
}

/**
 * v2.4.4 统一「立即更新」流程（带实时进度）：
 * - 新 APK：downloadAndInstallApk（系统 DownloadManager）→ 每秒 queryLastApkDownload
 *   拉真实百分比 → 完成自动弹安装框（phase='done'）；
 * - 旧 APK（无新原生方法）：秒级回退——点 http 直链触发壳的 DownloadListener
 *   （系统下载，通知栏有进度）+ 复制直链，弹窗如实指引（phase='fallback'）；
 * - 浏览器：fetch 流式下载，真实百分比 → blob 保存（phase='done'）。
 * 返回最终状态（调用方用于收尾展示）。
 */
export async function startApkUpdate(
  onState: (s: ApkUpdateState) => void,
): Promise<ApkUpdateState> {
  // v2.4.45 任务令牌：本次调用即作废上一个任务（重试 = 杀旧再起新；旧 emit 全部丢弃）
  const myTask = ++apkTaskSeq;
  const alive = (): boolean => myTask === apkTaskSeq;
  const emit = (s: ApkUpdateState): void => {
    if (alive()) onState(s);
  };
  const errorState = (note: string): ApkUpdateState => ({
    phase: 'error',
    percent: -1,
    bytesSoFar: 0,
    totalBytes: 0,
    note,
  });
  const fallbackState: ApkUpdateState = {
    phase: 'fallback',
    percent: -1,
    bytesSoFar: 0,
    totalBytes: 0,
    note: '当前 APP 版本不支持 APP 内下载：已把更新包交给系统下载（看通知栏有没有进度条），并已复制下载直链——通知栏没有的话，随便开个浏览器粘贴直链下载安装（装好这次，以后就能在 APP 内直接更新了）。',
  };

  if (typeof window === 'undefined') return fallbackState;

  // ① 浏览器：fetch 流式下载（真实百分比）→ blob 保存
  //    v2.4.45：AbortController + 30s 停滞看门狗 + 真实 error 态（旧版失败伪装成 done）
  const { isNativePerception } = await import('./native-perception');
  if (!alive()) return errorState('已取消');
  if (!isNativePerception()) {
    const ac = new AbortController();
    let lastMoveAt = Date.now();
    // 停滞看门狗：3s 一查，30 秒收不到新字节 → abort（网络断/服务端挂起）
    const stallWatch = window.setInterval(() => {
      if (Date.now() - lastMoveAt > APK_STALL_MS) ac.abort();
    }, 3000);
    try {
      emit({ phase: 'preparing', percent: -1, bytesSoFar: 0, totalBytes: 0, note: '正在连接下载…' });
      const res = await fetch(getApkUrl(), { cache: 'no-store', signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length')) || 0;
      if (!res.body) throw new Error('no-stream');
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let soFar = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          lastMoveAt = Date.now();
          chunks.push(value as unknown as BlobPart);
          soFar += value.byteLength;
          emit({
            phase: 'downloading',
            percent: total > 0 ? Math.min(100, Math.round((soFar / total) * 100)) : -1,
            bytesSoFar: soFar,
            totalBytes: total,
            note: total > 0 ? `已下载 ${mb(soFar)} / ${mb(total)}` : `已下载 ${mb(soFar)}`,
          });
        }
      }
      const blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Cove.apk';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
      const done: ApkUpdateState = {
        phase: 'done',
        percent: 100,
        bytesSoFar: blob.size,
        totalBytes: blob.size,
        note: '下载完成——浏览器已开始保存 APK，打开它覆盖安装即可（数据不丢）。',
      };
      emit(done);
      return done;
    } catch {
      // v2.4.45 失败如实报错（不再伪装 done）：网络断/停滞 30s/HTTP 错 → error + 重试按钮
      if (!alive()) return errorState('已取消');
      triggerLegacyAnchorDownload();
      const err = errorState('下载失败，请检查网络后点「重试」（已同时把直链复制到剪贴板，可去浏览器手动下载）。');
      emit(err);
      return err;
    } finally {
      window.clearInterval(stallWatch);
    }
  }

  // ② 原生壳：先探测能力（旧 APK 秒级回退，不再挂 15 秒）
  emit({ phase: 'preparing', percent: -1, bytesSoFar: 0, totalBytes: 0, note: '正在发起 APP 内下载…' });
  const { nativeHasMethod, nativeDownloadAndInstallApk, nativeQueryLastApkDownload } =
    await import('./native-perception');
  if (!alive()) return errorState('已取消');
  if (!(await nativeHasMethod('downloadAndInstallApk'))) {
    triggerLegacyAnchorDownload();
    void copyApkLink(() => {}, 60_000);
    emit(fallbackState);
    return fallbackState;
  }
  try {
    const r = await nativeDownloadAndInstallApk(getApkUrl());
    if (!alive()) return errorState('已取消');
    if (r.needPermission) {
      const perm: ApkUpdateState = {
        phase: 'need-permission',
        percent: -1,
        bytesSoFar: 0,
        totalBytes: 0,
        note: '已打开「安装未知应用」授权页——请允许 Cove 安装应用，回来再点一次「立即更新」。',
      };
      emit(perm);
      return perm;
    }
    if (!(r.ok && r.downloading)) {
      // 授权了但启动失败：走旧通道兜底
      triggerLegacyAnchorDownload();
      void copyApkLink(() => {}, 60_000);
      emit(fallbackState);
      return fallbackState;
    }
    // ③ 每秒轮询真实进度（通知栏同款数字）+ v2.4.45 停滞看门狗：
    //    30 秒 bytesSoFar 无增长（网络断/系统下载器挂起——「进度条卡死不动」根因）→
    //    如实转 error 态（重试按钮），不再假死在「正在下载中」。
    const startAt = Date.now();
    let lastBytes = -1;
    let lastMoveAt = Date.now();
    let lastQ = { bytesSoFar: 0, totalBytes: 0 };
    for (;;) {
      await new Promise<void>((res) => window.setTimeout(res, 1000));
      if (!alive()) return errorState('已取消');
      const q = await nativeQueryLastApkDownload();
      if (!alive()) return errorState('已取消');
      if (q.status === 'succeeded') {
        const done: ApkUpdateState = {
          phase: 'done',
          percent: 100,
          bytesSoFar: q.totalBytes,
          totalBytes: q.totalBytes,
          note: '下载完成——安装框已自动弹出，点「安装」覆盖即可（数据不丢）。',
        };
        emit(done);
        return done;
      }
      if (q.status === 'failed' || q.status === 'none') {
        // v2.4.45：系统下载器报失败/查询丢失 → error 态（旧版静默转 fallback，
        // 用户永远不知道失败了；fallback 通道也是同一个系统下载器，转了照样失败）
        if (q.status === 'failed') {
          const err = errorState('下载失败，请检查网络后点「重试」。');
          emit(err);
          return err;
        }
        triggerLegacyAnchorDownload();
        void copyApkLink(() => {}, 60_000);
        emit(fallbackState);
        return fallbackState;
      }
      if (q.bytesSoFar > lastBytes) {
        lastBytes = q.bytesSoFar;
        lastMoveAt = Date.now();
      } else if (Date.now() - lastMoveAt > APK_STALL_MS) {
        // 停滞 30s：进度条卡死根因（RUNNING 但字节不涨）→ 如实报错可重试
        const pct = q.totalBytes > 0 ? Math.min(99, Math.round((q.bytesSoFar / q.totalBytes) * 100)) : -1;
        const err: ApkUpdateState = {
          phase: 'error',
          percent: pct,
          bytesSoFar: q.bytesSoFar,
          totalBytes: q.totalBytes,
          note: '下载失败，请检查网络后点「重试」。',
        };
        emit(err);
        return err;
      }
      lastQ = { bytesSoFar: q.bytesSoFar, totalBytes: q.totalBytes };
      emit({
        phase: 'downloading',
        percent: q.totalBytes > 0 ? Math.min(99, Math.round((q.bytesSoFar / q.totalBytes) * 100)) : -1,
        bytesSoFar: q.bytesSoFar,
        totalBytes: q.totalBytes,
        note:
          q.totalBytes > 0
            ? `已下载 ${mb(q.bytesSoFar)} / ${mb(q.totalBytes)} · 通知栏同步可见`
            : '正在 APP 内下载（通知栏有进度），下载完自动弹出安装',
      });
      if (Date.now() - startAt > APK_POLL_MAX_MS) {
        // 10 分钟仍未完成（进度在动只是慢）：不再盯进度，交给通知栏
        const st: ApkUpdateState = {
          phase: 'downloading',
          percent: -1,
          bytesSoFar: lastQ.bytesSoFar,
          totalBytes: lastQ.totalBytes,
          note: '下载时间较长——进度在系统通知栏，下载完会自动弹出安装框，可以先关掉这个弹窗。',
        };
        emit(st);
        return st;
      }
    }
  } catch {
    triggerLegacyAnchorDownload();
    void copyApkLink(() => {}, 60_000);
    emit(fallbackState);
    return fallbackState;
  }
}
