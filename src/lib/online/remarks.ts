'use client';

/**
 * v146 联机好友本地备注（按 App 槽位隔离，微信/QQ 各一份）：
 * - 存储：localStorage 'online-remarks' = { [userId]: { wx?: string, qq?: string } }；
 * - 消费：im-bridge 伪造 ContactRecord 时带上 remarks → 聊天页标题/资料页/会话列表按
 *   备注优先展示（displayNameOf 同款口径：备注 > 平台昵称）；
 * - 保存入口（聊天设置·备注行 / 资料页备注栏）写这里——旧版走 updateContact(伪造 id)，
 *   联系人库里没有这条记录 → 静默失败，这就是「备注保存了但不显示」的根因；
 * - v147 即时刷新：旧版只广播 'online-remarks-changed' 窗口事件但无人监听 → 改完备注要等
 *   下一次 sync/轮询才看得到（「备注显示的好慢」根因）。现在每次写入同时自增 zustand 版本号
 *   （useRemarksTick），会话列表/聊天页标题/朋友圈/联系人列表订阅它即刻重算名字。
 */
import { create } from 'zustand';
import { platformName } from './types';
import type { OnlineFriendInfo } from './types';

export interface OnlineRemarkMap {
  wx?: string;
  qq?: string;
}

const KEY = 'online-remarks';

// ---- v147 备注 Reactive 版本号（zustand）：写入即自增，消费方订阅 useRemarksTick 即刻重渲染 ----
interface RemarksVersion { v: number }
const useRemarksVersion = create<RemarksVersion>(() => ({ v: 0 }));
/** 订阅备注版本号：任何组件渲染名字的地方挂上它，改备注立即刷新（v147） */
export function useRemarksTick(): number {
  return useRemarksVersion((s) => s.v);
}
/** 读当前版本号（非 hook 场景） */
export function remarksTick(): number {
  return useRemarksVersion.getState().v;
}
function bumpVersion(): void {
  useRemarksVersion.setState((s) => ({ v: s.v + 1 }));
}

function load(): Record<string, OnlineRemarkMap> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const obj = JSON.parse(raw) as Record<string, OnlineRemarkMap>;
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

function persist(map: Record<string, OnlineRemarkMap>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    /* 存储满：静默（下次会话重新保存） */
  }
  bumpVersion();
  window.dispatchEvent(new CustomEvent('online-remarks-changed'));
}

function normalize(v: string): string {
  return v.trim().slice(0, 30);
}

export function onlineRemarkMapOf(userId: string): OnlineRemarkMap {
  return load()[userId] ?? {};
}

export function onlineRemarkOf(userId: string, app: 'wx' | 'qq'): string {
  return normalize((onlineRemarkMapOf(userId)[app] ?? ''));
}

/** 写备注（空串 = 清除该 App 槽位） */
export function setOnlineRemark(userId: string, app: 'wx' | 'qq', value: string): void {
  const map = load();
  const cur = map[userId] ?? {};
  const next = normalize(value);
  if (next) cur[app] = next;
  else delete cur[app];
  if (Object.keys(cur).length > 0) map[userId] = cur;
  else delete map[userId];
  persist(map);
}

/** 联机好友展示名：本地备注 > 平台槽位昵称（微信里看 TA 的微信名）> 全局昵称 */
export function onlineDisplayName(f: OnlineFriendInfo, app: 'wx' | 'qq'): string {
  const rk = onlineRemarkOf(f.userId, app);
  if (rk) return rk;
  return platformName(f, app) || f.nickname || '好友';
}
