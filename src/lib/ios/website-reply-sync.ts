'use client';

/**
 * 网站回复同步真机（v20 引入；v2.5.1 单向规则；v2.5.12 曾恢复默认开启）：
 *
 * 网站聊天页（微信/QQ App 的绑定联系人会话）每轮 AI 回复投递完成后，把该轮的文字分段
 * 同步转发到真机微信/QQ（经 proactive-relay：① 本机网关 send-active → ② 云端函数兜底）。
 *
 * v2.5.13 机主令「消息双向污染根修」：**默认关闭**——
 * 「网页发 -> 网页回，绝不发微信QQ；微信QQ发 -> 微信QQ回 + 网页同步记录」。
 * 网站聊天的 AI 回复默认只留在网页（绝不调用微信/QQ 发送 API）；真机微信/QQ 的消息由
 * 通道服务（im-weixin-mcp / im-qqbot-mcp）就地生成回复发回真机，再经 im-channel-sync
 * 15s 轮询同步回网页聊天记录（双向同步记录不受影响）。
 * 只有显式开启（localStorage '1'，老机主此前主动打开过的存量偏好保留）才镜像转发，
 * 且仅对「真机已接入的绑定联系人」会话生效。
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

/** 读取「网站回复同步真机」开关（v2.5.13 起默认关闭；显式 '1' = 开） */
export function getWebsiteReplySync(app: 'wx' | 'qq'): boolean {
  const v = lsGet(app === 'wx' ? WX_KEY : QQ_KEY);
  // v20 曾默认开启；v2.5.12 曾恢复默认开启；v2.5.13 机主令「网页发的回复绝不发
  // 微信QQ（双向污染根修）」——默认关闭，仅显式 '1'（用户主动开启）才转发
  return v === '1';
}

/** 保存开关（调用方负责 toast/页面提示） */
export function saveWebsiteReplySync(app: 'wx' | 'qq', on: boolean): void {
  lsSet(app === 'wx' ? WX_KEY : QQ_KEY, on ? '1' : '0');
}
