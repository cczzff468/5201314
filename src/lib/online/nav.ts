/**
 * 联机会话导航转交（v138）：全局横幅点击 → 打开微信里对应联机会话。
 * 微信未挂载时（主屏点横幅）：先存 pending，switchToApp('wechat') 拉起微信，
 * 微信 main 挂载后 takePendingOnlineConv() 消费并直接进会话；
 * 微信已挂载时：OnlineGlobalLayer 直接派 'online-open-conv' 事件，main 实时响应。
 */

export interface OnlineConvNav {
  convType: 'direct' | 'group' | 'listen';
  targetId: string;
}

const g = globalThis as unknown as { __onlineConvNav?: OnlineConvNav | null };

export function setPendingOnlineConv(nav: OnlineConvNav | null): void {
  g.__onlineConvNav = nav;
}

export function takePendingOnlineConv(): OnlineConvNav | null {
  const nav = g.__onlineConvNav ?? null;
  g.__onlineConvNav = null;
  return nav;
}

/** 横幅点击统一入口：存 pending + 派事件（微信实时消费或挂载后消费） */
export function navigateToOnlineConv(nav: OnlineConvNav): void {
  setPendingOnlineConv(nav);
  window.dispatchEvent(new CustomEvent('online-open-conv', { detail: nav }));
}
