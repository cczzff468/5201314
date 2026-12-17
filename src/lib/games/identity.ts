'use client';

/**
 * 全局身份解析钩子（v4.9.74 机主令「我的头像名字跟随全局，只要一换头像就换头像」）。
 *
 * 以前各游戏 useResolveMember 只走联机档案链（wx 槽位 > 账号 nickname）——账号名是
 * 「20060620」这类注册号、又没设过 wx 槽位时，游戏里我的座位/弹窗就一直顶着账号号，
 * 改了「设置资料」「情侣空间档案」也不跟随。
 *
 * 现在统一口径（照 wish-list v4.9.70 的链，但把「设置资料/情侣空间」排到账号昵称前面）：
 *   名字：联机 wx 槽位 > 设置资料 profile.name > 情侣空间 meName > 账号昵称 > 座位快照
 *   头像：联机 wx 槽位 > 设置资料 profile.avatar > 情侣空间 meAvatar > 账号头像 > 座位快照
 *
 * 联机档案变化由 useOnline 订阅即时跟随；设置资料由 useSettings 订阅即时跟随；
 * 情侣空间档案是 kv 内存镜像 + COUPLE_STATE_EVENT 事件即时重读——三条路都是实时的，
 * 「一换头像就换头像」三个入口全兜住。
 */

import { useEffect, useState } from 'react';
import { useOnline } from '@/lib/online/store';
import { useSettings } from '@/lib/ios/store';
import { platformName, platformAvatar } from '@/lib/online/types';
import { kvGet } from '@/lib/ios/idb-kv';
import { COUPLE_STATE_EVENT } from '@/lib/ios/couple-invite';

/** 情侣空间档案里「我」的那份（kv 内存镜像同步读，开机前已注水） */
interface CoupleMeProfile {
  meName: string;
  meAvatar: string | null;
}

function readCoupleMe(): CoupleMeProfile {
  try {
    const s = kvGet<Partial<CoupleMeProfile>>('couple-space:state');
    if (!s || typeof s !== 'object') return { meName: '', meAvatar: null };
    return {
      meName: typeof s.meName === 'string' ? s.meName.trim() : '',
      meAvatar: typeof s.meAvatar === 'string' && s.meAvatar ? s.meAvatar : null,
    };
  } catch {
    return { meName: '', meAvatar: null };
  }
}

export interface MyGlobalIdentity {
  name: string;
  avatar: string | null;
  /** 三条链都没查到（连账号昵称都没有）——调用方可用它回落座位快照 */
  hasName: boolean;
  hasAvatar: boolean;
}

/** 我的全局身份（名字+头像）：所有游戏/弹窗统一用它，别再各读各的联机档案 */
export function useMyGlobalIdentity(): MyGlobalIdentity {
  const me = useOnline((s) => s.me);
  const profile = useSettings((s) => s.profile);
  const [couple, setCouple] = useState<CoupleMeProfile>(readCoupleMe);

  useEffect(() => {
    const reread = (): void => setCouple(readCoupleMe());
    window.addEventListener(COUPLE_STATE_EVENT, reread);
    return () => window.removeEventListener(COUPLE_STATE_EVENT, reread);
  }, []);

  const slotName = me ? platformName(me, 'wx').trim() : '';
  const slotAvatar = me ? (platformAvatar(me, 'wx') || '').trim() : '';
  const setName = profile?.name?.trim() ?? '';
  const setAvatar = profile?.avatar || null;
  const name = slotName || setName || couple.meName || (me?.nickname ?? '').trim();
  const avatar = slotAvatar || setAvatar || couple.meAvatar || (me?.avatar ?? '') || null;
  return {
    name: name || '我',
    avatar: avatar || null,
    hasName: !!(slotName || setName || couple.meName || me?.nickname),
    hasAvatar: !!(slotAvatar || setAvatar || couple.meAvatar || me?.avatar),
  };
}
