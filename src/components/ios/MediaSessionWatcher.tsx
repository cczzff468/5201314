'use client';

/**
 * v4.9.40 系统听歌卡片 watcher（PhoneShell 解锁后挂载，渲染 null）：
 * 把音乐 App 的播放状态接入操作系统媒体中心（MediaSession）+ 页面后台时网易云同款
 * 「正在播放」系统通知——实现见 src/lib/ios/media-session.ts。
 */

import { useEffect } from 'react';
import { installMediaSession } from '@/lib/ios/media-session';

export default function MediaSessionWatcher() {
  useEffect(() => installMediaSession(), []);
  return null;
}
