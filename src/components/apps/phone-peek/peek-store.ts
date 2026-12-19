'use client';

/**
 * 「查手机」TA 手机侧的本地持久层（v4.9.87 第 11 轮机主令；v4.9.88 第 12 轮机主令）：
 * - 支付密码（TA 按人设记忆设置的 6 位微信支付密码；支付键盘校验 + 注入真实聊天感知块）
 * - 锁屏密码（TA 按人设记忆设置的 4 位手机锁屏密码；锁屏键盘校验 + 注入真实聊天感知块——
 *   被问起时 TA 按人设与心情决定告不告诉，与支付密码的「必须如实告知」不同）
 * - 行动日志（机主拿 TA 手机干过的事：替 TA 发消息/发红包/转账/送亲属卡——TA 在真实聊天里都知道）
 * - 钱包增量（TA 零钱被「我」花掉的部分：delta + 追加账单，与 pack.wallet 合并展示）
 * - 微信气泡主题（查手机里的微信可换主题：默认/七彩/磨砂/液态/复古/iOS——存 BubbleAppStyle）
 * 旧的 mt/tb 订单键见 owner-pages-c.tsx；本文件只管微信侧新增的这几类键。
 */

import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import type { BubbleAppStyle, BubbleStyleKind } from '@/lib/ios/bubble-style';
import type { IconStyle } from '@/lib/ios/store';
import type { PeekWalletBill } from '@/lib/phone-peek';

// ---------------- 支付密码 ----------------

export interface PeekPayInfo {
  /** 6 位数字密码 */
  pwd: string;
  /** TA 第一人称的设密原因（30 字内，真实聊天里被问起会说出来） */
  hint: string;
  enabled: boolean;
  setAt: number;
}

export const peekPayKey = (cid: string) => `phone-peek-pay:${cid}`;

export function loadPeekPay(cid: string): PeekPayInfo | null {
  const raw = kvGet<unknown>(peekPayKey(cid));
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const pwd = typeof o.pwd === 'string' && /^\d{6}$/.test(o.pwd) ? o.pwd : '';
  if (!pwd) return null;
  return {
    pwd,
    hint: typeof o.hint === 'string' ? o.hint : '',
    enabled: o.enabled !== false,
    setAt: Number(o.setAt) || Date.now(),
  };
}

export function savePeekPay(cid: string, info: PeekPayInfo): void {
  kvSet(peekPayKey(cid), info);
}

// ---------------- 锁屏密码（v4.9.88 第 12 轮机主令「查手机添加锁屏」） ----------------

export interface PeekLockInfo {
  /** 4 位数字锁屏密码（hasPwd=false 时为空串） */
  pwd: string;
  /** TA 第一人称的设密原因（30 字内；被问起时 TA 按人设决定说不说；hasPwd=false 时是不设的原因） */
  hint: string;
  /** v4.9.90 机主令「让他根据人设记忆上下文来决定要不要设密码」：
   *  false = TA 按人设根本没设锁屏密码（锁屏上滑直开，无密码键盘）；旧数据缺省 = true */
  hasPwd: boolean;
  setAt: number;
}

export const peekLockKey = (cid: string) => `phone-peek-lock:${cid}`;

export function loadPeekLock(cid: string): PeekLockInfo | null {
  const raw = kvGet<unknown>(peekLockKey(cid));
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const hasPwd = o.hasPwd !== false;
  const pwd = typeof o.pwd === 'string' && /^\d{4}$/.test(o.pwd) ? o.pwd : '';
  if (hasPwd && !pwd) return null;
  return {
    pwd: hasPwd ? pwd : '',
    hint: typeof o.hint === 'string' ? o.hint : '',
    hasPwd,
    setAt: Number(o.setAt) || Date.now(),
  };
}

export function savePeekLock(cid: string, info: PeekLockInfo): void {
  kvSet(peekLockKey(cid), info);
}

// v4.9.90 机主令「TA的手机锁屏开关删除，不需要开关」：锁屏总开关（phone-peek-lock-pref-v1）退役，
// 进 TA 的手机恒过锁屏——有没有密码由人设决定（PeekLockInfo.hasPwd）。

// ---------------- 行动日志（TA 知道机主拿 TA 手机干了什么） ----------------

export interface PeekActionEntry {
  when: number;
  /** 一句话描述（如「用 TA 的微信给『张三』发了一条消息：“今晚一起吃饭吗”」） */
  text: string;
  /** owner=机主替 TA 干的；ta=TA 自己干的（主动消息等） */
  by: 'owner' | 'ta';
}

export const peekActionsKey = (cid: string) => `phone-peek-actions:${cid}`;

/** 追加一条行动（保最近 40 条） */
export function pushPeekAction(cid: string, text: string, by: 'owner' | 'ta' = 'owner'): void {
  if (!text.trim()) return;
  const key = peekActionsKey(cid);
  const raw = kvGet<unknown>(key);
  const list = Array.isArray(raw) ? (raw as PeekActionEntry[]) : [];
  list.push({ when: Date.now(), text: text.trim(), by });
  kvSet(key, list.slice(-40));
}

export function peekActionLines(cid: string, max = 8): string[] {
  const raw = kvGet<unknown>(peekActionsKey(cid));
  if (!Array.isArray(raw)) return [];
  return (raw as PeekActionEntry[])
    .filter((e) => e && typeof e.text === 'string')
    .slice(-max)
    .map((e) => {
      const d = new Date(e.when || Date.now());
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return `${e.by === 'ta' ? '你自己' : '你的对象'}（${d.getMonth() + 1}月${d.getDate()}日 ${hm}）${e.text}`;
    });
}

/** v4.9.100 行动日志当前条数（「这次进 TA 手机干没干活」的判定基准——退出时对比增量） */
export function peekActionCount(cid: string): number {
  try {
    const raw = kvGet<unknown>(peekActionsKey(cid));
    return Array.isArray(raw) ? (raw as unknown[]).length : 0;
  } catch {
    return 0;
  }
}

// ---------------- 钱包增量（TA 的零钱被「我」花掉/收到的部分） ----------------

export interface PeekWalletExtra {
  /** 相对 pack.wallet.balance 的增量（发红包/转账扣成负数） */
  delta: number;
  /** 「我」用 TA 手机操作产生的账单（新在前） */
  bills: PeekWalletBill[];
}

export const peekWalletExtraKey = (cid: string) => `phone-peek-wallet-extra:${cid}`;

export function loadPeekWalletExtra(cid: string): PeekWalletExtra {
  const raw = kvGet<unknown>(peekWalletExtraKey(cid));
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bills = Array.isArray(o.bills)
    ? (o.bills as PeekWalletBill[]).filter((b) => b && typeof b.title === 'string')
    : [];
  return { delta: Number(o.delta) || 0, bills };
}

function savePeekWalletExtra(cid: string, ex: PeekWalletExtra): void {
  kvSet(peekWalletExtraKey(cid), { delta: ex.delta, bills: ex.bills.slice(0, 40) });
}

/** TA 当前真实可用零钱 = pack 余额 + 增量 */
export function peekBalanceNow(cid: string, baseBalance: number): number {
  const ex = loadPeekWalletExtra(cid);
  return Math.max(0, Math.round((baseBalance + ex.delta) * 100) / 100);
}

/** 合并后的账单 = 「我」操作的账单（新在前） + pack 账单 */
export function peekBillsNow(cid: string, baseBills: PeekWalletBill[]): PeekWalletBill[] {
  const ex = loadPeekWalletExtra(cid);
  return [...ex.bills, ...baseBills];
}

/**
 * 「我」用 TA 的微信花钱：扣零钱 + 记账。
 * 返回 null=余额不足；成功返回扣完后余额。
 */
export function applyPeekSpend(cid: string, baseBalance: number, amount: number, title: string): number | null {
  const amt = Math.round(amount * 100) / 100;
  if (!(amt > 0)) return null;
  const now = peekBalanceNow(cid, baseBalance);
  if (now < amt) return null;
  const ex = loadPeekWalletExtra(cid);
  ex.delta = Math.round((ex.delta - amt) * 100) / 100;
  ex.bills = [{ title, amount: amt, when: '刚刚', kind: 'out' }, ...ex.bills];
  savePeekWalletExtra(cid, ex);
  return Math.round((now - amt) * 100) / 100;
}

/** 「我」给 TA 的微信收款（红包退款等场景；极少用） */
export function applyPeekIncome(cid: string, amount: number, title: string): void {
  const amt = Math.round(amount * 100) / 100;
  if (!(amt > 0)) return;
  const ex = loadPeekWalletExtra(cid);
  ex.delta = Math.round((ex.delta + amt) * 100) / 100;
  ex.bills = [{ title, amount: amt, when: '刚刚', kind: 'in' }, ...ex.bills];
  savePeekWalletExtra(cid, ex);
}

// ---------------- 微信气泡主题 ----------------

export const peekWxStyleKey = (cid: string) => `phone-peek-wx-style:${cid}`;

/** TA 手机微信的气泡装扮（默认经典绿）；存 BubbleAppStyle（bubbleVisual 直接可用）。
 *  v4.9.89：扩容 mineColor（气泡 Tab 自定义基色）与 css（自定义 CSS，scoped 进 TA 的手机）
 *  v4.9.90 机主令「主题跟机主的一样，功能也要一样」：补 theirsColor（对侧基色）
 *  + 气泡收藏夹（schemes，跟机主 BubbleScheme 同构） */
export function loadPeekWxStyle(cid: string): BubbleAppStyle & { css?: string } {
  const raw = kvGet<unknown>(peekWxStyleKey(cid));
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kinds: BubbleStyleKind[] = ['default', 'rainbow', 'frosted', 'liquid', 'retro', 'ios'];
  const kind = kinds.includes(o.kind as BubbleStyleKind) ? (o.kind as BubbleStyleKind) : 'default';
  const mineColor = typeof o.mineColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.mineColor) ? o.mineColor : undefined;
  const theirsColor = typeof o.theirsColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.theirsColor) ? o.theirsColor : undefined;
  const css = typeof o.css === 'string' ? o.css.slice(0, 20000) : undefined;
  /* v4.9.92 根修「iOS 主题气泡/界面没接管」：theme 字段优先用存档原值——pickTheme('ios')
   *  存的是 kind:'default' + theme:'ios'，此前被 kind 推导成 'default' 把 iOS 主题整个丢了
   *  （界面不换液态玻璃、气泡豁免失效）；旧缓存无 theme 时才从 kind 兜底推导。 */
  const themes = ['default', 'liquid', 'retro', 'ios'] as const;
  const savedTheme = typeof o.theme === 'string' && (themes as readonly string[]).includes(o.theme)
    ? (o.theme as (typeof themes)[number])
    : undefined;
  const theme = savedTheme ?? (kind === 'retro' ? 'retro' : kind === 'ios' ? 'ios' : kind === 'liquid' ? 'liquid' : 'default');
  return {
    kind,
    theme,
    ...(mineColor ? { mineColor } : {}),
    ...(theirsColor ? { theirsColor } : {}),
    ...(css ? { css } : {}),
  };
}

export function savePeekWxStyle(cid: string, style: BubbleAppStyle & { css?: string }): void {
  kvSet(peekWxStyleKey(cid), {
    kind: style.kind,
    theme: style.theme,
    ...(style.mineColor ? { mineColor: style.mineColor } : {}),
    ...(style.theirsColor ? { theirsColor: style.theirsColor } : {}),
    ...(style.css ? { css: style.css } : {}),
  });
}

/** v4.9.90 气泡收藏夹（同机主 BubbleScheme：保存当前装扮/应用/删除；只属于 TA 的微信） */
export interface PeekBubbleScheme {
  id: string;
  name: string;
  style: BubbleAppStyle;
  createdAt: number;
}

export const peekWxSchemesKey = (cid: string) => `phone-peek-wx-schemes:${cid}`;

export function loadPeekWxSchemes(cid: string): PeekBubbleScheme[] {
  const raw = kvGet<unknown>(peekWxSchemesKey(cid));
  return Array.isArray(raw)
    ? (raw as PeekBubbleScheme[]).filter((s) => s && typeof s.name === 'string' && s.style && typeof s.style.kind === 'string')
    : [];
}

export function setPeekWxSchemes(cid: string, schemes: PeekBubbleScheme[]): void {
  kvSet(peekWxSchemesKey(cid), schemes.slice(0, 12));
}

// ---------------- 亲友聊天持久化（v4.9.90 机主令「用TA的手机给别人发信息，退出再进消息没了」） ----------------

/** 可持久化的最小消息体（blobURL/大 dataURL 不落盘：语音重进后用系统语音念转写、
 *  相册占位图用描述重建；音频与实拍图重进后不再回放属预期） */
export interface PeekPersistTurn {
  me: boolean;
  text: string;
  kind?: string;
  dur?: number;
  amount?: number;
}

export const peekPeerChatKey = (cid: string, scene: string, name: string) =>
  `phone-peek-peerchat-v1:${cid}:${scene}:${name.slice(0, 24)}`;

/** 读这个会话已落盘的机主新增消息（最多保 200 条） */
export function loadPeekPeerChat(cid: string, scene: string, name: string): PeekPersistTurn[] {
  try {
    const raw = kvGet<unknown>(peekPeerChatKey(cid, scene, name));
    return Array.isArray(raw)
      ? (raw as PeekPersistTurn[]).filter((t) => t && typeof t.text === 'string' && typeof t.me === 'boolean').slice(-200)
      : [];
  } catch {
    return [];
  }
}

export function savePeekPeerChat(cid: string, scene: string, name: string, turns: PeekPersistTurn[]): void {
  try {
    kvSet(peekPeerChatKey(cid, scene, name), turns.slice(-200));
  } catch {
    /* kv 异常不阻塞聊天 */
  }
}

// ---------------- 亲属卡增量（「我」替 TA 送出去的亲属卡） ----------------

export interface PeekFcExtra {
  who: string;
  relation: string;
  monthlyLimit: number;
  when: number;
  /** owner=送给机主；其他=送给 TA 的亲友（名字） */
  to: string;
}

export const peekFcKey = (cid: string) => `phone-peek-fc:${cid}`;

export function loadPeekFc(cid: string): PeekFcExtra[] {
  const raw = kvGet<unknown>(peekFcKey(cid));
  return Array.isArray(raw) ? (raw as PeekFcExtra[]).filter((c) => c && typeof c.who === 'string') : [];
}

export function pushPeekFc(cid: string, card: PeekFcExtra): void {
  const list = loadPeekFc(cid);
  list.push(card);
  kvSet(peekFcKey(cid), list.slice(-10));
}

// ---------------- TA 手机外观（v4.9.89 机主令「主题里让用户可以选择图标还有外观」） ----------------

/** TA 手机的外观与图标样式（主题页选择，真生效：深色 = TA 屏内 dark 类；图标 = 主屏图标渲染） */
export interface PeekTaLook {
  /** light / dark / auto（缺省按 TA 哈希稳取一档） */
  appearance: 'light' | 'dark' | 'auto';
  /** 主屏图标样式（real / glass / liquid；缺省跟机主全局） */
  iconStyle: IconStyle;
}

export const peekLookKey = (cid: string) => `phone-peek-look:${cid}`;

export function loadPeekLook(cid: string, seed = 0): PeekTaLook {
  const raw = kvGet<unknown>(peekLookKey(cid));
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const appearance = o.appearance === 'dark' || o.appearance === 'auto' || o.appearance === 'light' ? o.appearance : (['light', 'dark', 'auto'] as const)[seed % 3];
  const iconStyle = o.iconStyle === 'real' || o.iconStyle === 'glass' || o.iconStyle === 'liquid' ? o.iconStyle : undefined;
  /** 图标兜底与主题页同口径：按联系人 id 哈希（salt 13）稳取一档 */
  let h = 13;
  for (let i = 0; i < cid.length; i++) h = (h * 31 + cid.charCodeAt(i)) >>> 0;
  return { appearance, iconStyle: iconStyle ?? ((['real', 'glass', 'liquid'] as const)[h % 3] as IconStyle) };
}

export function savePeekLook(cid: string, look: PeekTaLook): void {
  kvSet(peekLookKey(cid), look);
}

// ---------------- 机主在 TA 手机里添加的内容（v4.9.100 第 24 轮机主令） ----------------

/**
 * 机主拿 TA 手机时亲手加的一条内容（备忘录/提醒事项/闹钟/日程/语音备忘录共体）。
 * 存 kv（键 = phone-peek-extra-v1:{cid}:{app}），换一批不清（TA 自己的内容会换，
 * 机主写下的永远在），UI 上带「机主添加」标记让机主与 TA 都分得清哪条是谁写的。
 */
export interface PeekOwnerExtra {
  id: string;
  /** 标题/事项内容（语音备忘录 = 转写文本） */
  title: string;
  /** 正文补充（闹钟=标签、日程=时间、备忘录=正文） */
  text: string;
  /** 展示时间（如 刚刚） */
  when: string;
  /** 时间戳（排序用） */
  at: number;
  /** 语音备忘录秒数（仅 recorder 用） */
  dur?: number;
}

const peekExtrasKey = (cid: string, app: string) => `phone-peek-extra-v1:${cid}:${app}`;

export function loadPeekExtras(cid: string, app: string): PeekOwnerExtra[] {
  try {
    const raw = kvGet<unknown>(peekExtrasKey(cid, app));
    return Array.isArray(raw)
      ? (raw as PeekOwnerExtra[])
          .filter((e) => e && typeof e.title === 'string')
          .map((e) => ({ ...e, dur: typeof e.dur === 'number' ? e.dur : undefined }))
      : [];
  } catch {
    return [];
  }
}

/** 机主加一条（保最近 30 条，新的在前） */
export function pushPeekExtra(
  cid: string,
  app: string,
  e: { title: string; text?: string; dur?: number },
): PeekOwnerExtra {
  const entry: PeekOwnerExtra = {
    id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: e.title,
    text: e.text ?? '',
    when: '刚刚',
    at: Date.now(),
    ...(e.dur ? { dur: e.dur } : {}),
  };
  try {
    kvSet(peekExtrasKey(cid, app), [entry, ...loadPeekExtras(cid, app)].slice(0, 30));
  } catch {
    /* kv 异常不阻塞 */
  }
  return entry;
}

// ---------------- 真实聊天的感知块（TA 知道机主翻过/用过 TA 的手机） ----------------

/**
 * 注入 TA（AI 角色）真实聊天的 system 块（微信 chat-page + 信息 chat.tsx 同用）：
 * - 行动日志：机主用 TA 手机替 TA 发的消息/发的红包转账亲属卡——哪些是 TA 自己发的、
 *   哪些是对象替 TA 发的，TA 分得清清楚楚，聊天里被问起按人设记忆自然回答；
 * - 支付密码：TA 按人设记忆设置的密码——对象问起要如实告知（这是查手机玩法的一部分）；
 * - 锁屏密码：TA 按人设记忆设置的手机锁屏密码——对象问起时 TA 按人设与心情自己拿捏
 *   （可大方告知/卖关子/撒娇要哄/就是不说），与支付密码的「必须如实告知」不同。
 * 无记录且没设过密码时返回空串（零 token 成本）。
 */
export function buildPeekAwarenessBlock(cid: string, ownerName?: string | null): string {
  let actions: string[] = [];
  let pay: PeekPayInfo | null = null;
  let lock: PeekLockInfo | null = null;
  try {
    actions = peekActionLines(cid, 8);
  } catch {
    /* kv 异常不阻塞聊天 */
  }
  try {
    pay = loadPeekPay(cid);
  } catch {
    /* 同上 */
  }
  try {
    lock = loadPeekLock(cid);
  } catch {
    /* 同上 */
  }
  if (actions.length === 0 && !pay && !lock) return '';
  const who = ownerName || '你的对象';
  const parts: string[] = [];
  if (actions.length > 0) {
    parts.push(
      [
        `【你的手机最近被${who}翻看/使用过】（以下是真实发生的事，你都知道：${who}用「查手机」打开了你的手机，还用你的微信替你做过一些操作——哪些是你自己发的、哪些是TA替你发的你分得清清楚楚；聊天里被问起时按你的人设与你们的记忆自然回应，可以打趣/撒娇/吃醋，但不要逐条罗列复述）`,
        ...actions.map((l) => `- ${l}`),
      ].join('\n'),
    );
  }
  if (pay && pay.enabled) {
    parts.push(
      `【你的微信支付密码】你的微信支付支付密码是「${pay.pwd}」${pay.hint ? `（你自己设的，因为：${pay.hint}）` : ''}。${who}问起你的支付密码时要如实告诉TA——TA是你最信任的人，你可以娇嗔一句再报数字，但不许说不知道或编别的。`,
    );
  }
  if (lock) {
    parts.push(
      lock.hasPwd === false
        ? `【你的手机锁屏密码】你按自己的习惯压根没设锁屏密码——手机上滑就直接开了${lock.hint ? `（${lock.hint}）` : ''}。${who}问起锁屏密码时如实说「我没设过密码呀，一划就开了」，不许现场编一串数字。`
        : `【你的手机锁屏密码】你的手机锁屏密码是「${lock.pwd}」${lock.hint ? `（你自己设的，因为：${lock.hint}）` : ''}。${who}问起锁屏密码时，你按自己的性格和你们此刻的相处状态自己拿捏：心情好可以大方告诉、可以撒娇让TA先哄哄你、可以卖关子让TA猜，TA惹你生气了也可以就是不说——但不能说自己没设过锁屏密码，报数字时只能报这串真的，不许编别的数字骗TA。`,
    );
  }
  return parts.join('\n\n');
}
