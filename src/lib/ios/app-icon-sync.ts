'use client';

/**
 * 桌面图标开机自愈（第四十五轮）：
 *
 * 背景：APK 换图标走 activity-alias。覆盖安装新 APK 后，PackageManager 里各别名的启用态
 * 会被重置回 Manifest 默认（3 号·情书字标），而机主的偏好在网页 IndexedDB 里还是他选的
 * 那一号 → 机主每次更新后都看到「桌面图标又变回默认（情书字标）」。
 *
 * 三处兜底（都只做「静默切换」，不弹 HOME、不退进程）：
 * ① 原生 onCreate：按 cove_prefs/icon_current 恢复（WebView 加载前就就位）；
 * ② 原生 BootReceiver：收到 MY_PACKAGE_REPLACED（覆盖安装完成）时恢复；
 * ③ 本模块：网页装载后拿 IndexedDB 权威值对账一次——原生启用态与机主所选不一致时
 *    调 restoreAppIcon 切回（兼容没写过 SharedPreferences 的存量设备）。
 *
 * v2.4.36 新增第二职责：把机主所选 APP 图标下发给 /sw.js（SW 读不到 localStorage，
 * push 通知的 icon/badge 兜底图标只能靠页面 postMessage 下发；见 postAppIconToSw）。
 *
 * 纯网页/无桥环境全部静默 no-op。
 */

import { getNativeCurrentIcon, restoreNativeAppIcon } from './native-shell';
import { useSettings } from './store';

/** 把原生桌面图标对齐到网页里机主所选的图标（幂等；无桥/已一致时零动作）。
 *  v2.4.36 顺带：把所选图标下发给 Service Worker 一次 + 安装「图标切换 → 再下发」订阅。 */
export function syncChosenAppIcon(): void {
  try {
    const chosen = useSettings.getState().appIcon;
    const current = getNativeCurrentIcon();
    if (current && current !== chosen) restoreNativeAppIcon(chosen);
  } catch {
    // 图标对账失败不影响主流程（下次启动再试）
  }
  // v2.4.36 SW 通知图标：开机对账顺带下发当前所选 + 挂上切换订阅（两步都幂等、尽力而为）
  postAppIconToSw();
  installAppIconSwSync();
  // v2.4.46 原生通知图标预取：把所选图标绝对 URL 提前推进原生 Cache 目录
  //（notify-avatars/<md5>.png）——通知时刻原生只读本地零网络（BgNotifyPoller 的
  // 小图标走的就是这个 URL；裂图/回落单色资源的根治）
  try {
    const v = useSettings.getState().appIcon;
    if (v === '1' || v === '2' || v === '3' || v === '4' || v === '5') {
      const iconUrl = new URL(`/icons/app/icon-${v}-192.png`, window.location.origin).href;
      void import('./native-perception').then((m) => m.notifyAvatarPrefetch({ appIcon: iconUrl }));
    }
  } catch {
    /* 预取失败：通知时刻原生异步自愈预取兜底 */
  }
}

// ---------------- SW 通知图标下发（v2.4.36） ----------------

/** 向单个 worker 投递图标消息（吞错；返回是否投出） */
function postIconToWorker(sw: ServiceWorker | null, url: string): boolean {
  try {
    if (!sw) return false;
    sw.postMessage({ type: 'setAppIcon', url });
    return true;
  } catch {
    return false;
  }
}

/**
 * 把机主所选 APP 图标下发给 /sw.js（sw.js 的 push 通知在服务端没带 icon/badge 时用它兜底，
 * SW 读不到 localStorage，只能靠这里 postMessage）。尽力而为：拿不到注册对象 / 没有
 * 可用 worker 就静默跳过，绝不抛错。
 * - 传 reg（SW 注册成功后由调用方传入）直接用；
 * - 不传则自查当前 scope 注册（图标切换时用，可能还没有注册 → 跳过）；
 * - active worker 优先；只有 installing/waiting 时先投一次，并在其激活（statechange）
 *   时再投一次（新装 worker 顶部模块变量仍是默认 3 号）。
 */
export function postAppIconToSw(reg?: ServiceWorkerRegistration | null): void {
  try {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const v = useSettings.getState().appIcon;
    if (v !== '1' && v !== '2' && v !== '3' && v !== '4' && v !== '5') return;
    const url = new URL(`/icons/app/icon-${v}-192.png`, window.location.origin).href;
    const post = (r: ServiceWorkerRegistration | null | undefined): void => {
      if (!r) return;
      if (postIconToWorker(r.active, url)) return;
      const pending = r.installing ?? r.waiting;
      if (postIconToWorker(pending, url)) return;
      if (pending) {
        try {
          pending.addEventListener('statechange', () => {
            if (pending.state === 'activated') postIconToWorker(pending, url);
          });
        } catch {
          // 监听挂不上忽略（下次图标切换/注册成功时会再发）
        }
      }
    };
    if (reg) post(reg);
    else void navigator.serviceWorker.getRegistration('/').then(post).catch(() => undefined);
  } catch {
    // 图标下发失败不影响主流程（SW 继续用默认 3 号兜底）
  }
}

/** 「图标切换 → 下发 SW」订阅安装标记（幂等） */
let swIconSyncInstalled = false;

/** 安装「每次切换图标 → 向 SW 重发所选图标」订阅（幂等；syncChosenAppIcon 顺带安装） */
function installAppIconSwSync(): void {
  try {
    if (swIconSyncInstalled || typeof window === 'undefined') return;
    swIconSyncInstalled = true;
    useSettings.subscribe((s, prev) => {
      if (s.appIcon === prev.appIcon) return;
      postAppIconToSw();
    });
  } catch {
    // 订阅失败静默（下次启动再装）
  }
}
