'use client';

/**
 * 网站回复同步真机（v20 引入；v2.5.1 曾默认关闭；v2.5.12 恢复默认开启）：
 *
 * 网站聊天页（微信/QQ App 的绑定联系人会话）每轮 AI 回复投递完成后，把该轮的文字分段
 * 同步转发到真机微信/QQ（经 proactive-relay：① 本机网关 send-active → ② 云端函数兜底）。
 *
 * v2.5.12 机主令（推翻 v2.5.1 单向规则）：「接入真机微信QQ，ai在网站聊天界面发几个信息，
 * 真机微信QQ上面就显示几条信息，不要有限制」——网站聊的 AI 回复镜像到真机，条数 1:1
 * 不设限。因此本开关默认开启：真机通道已接入（绑定联系人）即镜像，只有显式关闭
 * （localStorage '0'）才不转发，且仅对「真机已接入的绑定联系人」会话生效。
 * - 微信：走最近会话上下文（24h 内）代发——无平台配额限制；
 * - QQ：优先吃被动回复余量（对方 5 分钟内在真机发过消息时零配额），耗尽才走主动消息
 *   （QQ 平台限每用户每月 4 条主动消息——超限该轮转发报错，静默不影响站内投递）。
 */

const WX_KEY = 'website-reply-sync-wx';
const QQ_KEY = 'website-reply-sync-qq';

function lsGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key: string, val: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, val);
  } catch {
    /* 持久化失败忽略（本次会话内存态仍然生效） */
  }
}

/** 读取「网站回复同步真机」开关（v2.5.12 起默认开启；显式 '0' = 关） */
export function getWebsiteReplySync(app: 'wx' | 'qq'): boolean {
  const v = lsGet(app === 'wx' ? WX_KEY : QQ_KEY);
  // v20 曾默认开启；v2.5.1 单向规则后默认关闭；v2.5.12 机主令
  // 「真机微信QQ显示条数与网站一致，1:1 不设限」——默认重新开启（仅显式 '0' 关闭）
  return v !== '0';
}

/** 保存开关（调用方负责 toast/页面提示） */
export function saveWebsiteReplySync(app: 'wx' | 'qq', on: boolean): void {
  lsSet(app === 'wx' ? WX_KEY : QQ_KEY, on ? '1' : '0');
}
