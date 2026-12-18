'use client';

/**
 * 「查手机」TA 手机侧的微信支付 + 主题组件库（v4.9.87 第 11 轮机主令）。
 *
 * 机主令（原话）：「让他可以根据人设记忆上下文来设置支付密码…」「我可以拿他的微信
 * 给自己和别人转账，发红包，发亲属卡」「微信里面的主题…可以换主题」——
 * 本文件 = TA 手机里那台微信的「花钱 + 装扮」全家桶，视觉与机主手机的同名组件逐像素同源：
 *
 * - 支付管线 PeekPayFlow：红包/转账/亲属卡统一走「金额校验 → 余额检查 → 密码键盘 →
 *   扣 TA 零钱(applyPeekSpend) → 记行动日志(pushPeekAction) → onSent 回调」；
 *   亲属卡额外落 pushPeekFc，金额语义 = 每月消费上限；
 * - 发起页三件套 PeekWxRedPacketCompose / PeekWxTransferCompose / PeekWxFamilyGive：
 *   克隆机主微信 RedPacketCompose / TransferCompose / FamilySetupPage（含自绘金额键盘），
 *   支付方式行简化为静态「零钱」行（绿色 ¥ 圆 + 可用余额，无需选卡）；
 * - 密码键盘 PeekWxPayGate：克隆 WxPayPwdGate + WxPwdSheet（「请输入支付密码」+ 6 位圆点格 +
 *   3×4 键盘 + wxShake 错误抖动 + 5 次失败锁 30 秒）；TA 的密码由 ensurePeekPayInfo 按人设+记忆
 *   懒生成（首次打开键盘时显示「TA 正在想TA的支付密码…」）；机主不知道密码时可点键盘下方的
 *   「问问TA本人？」展开 TA 设密的原因（hint），回真实聊天里问 TA 就能问出来；
 * - 气泡主题 PeekWxThemePage：6 款主题卡（经典绿/七彩泡泡/磨砂玻璃/液态表情/复古信纸/iOS 短信），
 *   每张卡里的一对预览气泡用 bubbleVisual 渲染、与真聊天气泡同一套类（发现页「主题」入口），
 *   点选 → savePeekWxStyle（只在 TA 手机上生效，TA 真实聊天不受影响）；
 * - 聊天卡片 PeekRpCard / PeekTrCard / PeekFamCard / PeekTextCard / PeekLocCard：
 *   克隆机主微信的红包/转账/亲属卡/文字图片/位置卡片气泡（pages.tsx / live.tsx 气泡层直接用）。
 *
 * 渲染约定：PeekPayFlow / PeekWxPayGate 是绝对定位浮层（absolute inset-0 z-[60]），
 * 调用方必须把它们渲染在 relative 的全屏容器里（TA 手机屏幕根节点正是如此）；
 * 三个发起页同样是 absolute inset-0 z-40 的整屏接管层，聊天页用 state 切换渲染。
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type CSSProperties, type JSX, type ReactNode,
} from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeftRight, Check, ChevronLeft, ChevronRight, Delete, Loader2, Palette, RotateCcw, Smile, Trash2, Undo2, X,
} from 'lucide-react';
import type { PeekPageCtx } from './pages';
import { ensurePeekPayInfo, type PeekChatTurn } from './live';
import {
  applyPeekSpend, loadPeekPay, loadPeekWxSchemes, loadPeekWxStyle, peekBalanceNow, pushPeekAction, pushPeekFc,
  savePeekWxStyle, setPeekWxSchemes, type PeekBubbleScheme,
} from './peek-store';
import {
  BUBBLE_KIND_LABEL, NATIVE_BUBBLE, PRESET_SWATCHES, TAIL_CLIP_LEFT, TAIL_CLIP_RIGHT, THEMES_OF_APP,
  bubbleThemeLabel, bubbleVisual, hexToHsl, hslToHex, withAlpha,
  type BubbleAppStyle, type BubbleStyleConfig, type BubbleStyleKind, type BubbleTheme,
} from '@/lib/ios/bubble-style';
// v4.9.90 机主令「主题跟机主的一样」：直接复用机主装扮页真组件（样式/预览/滑条与机主逐像素同源）
import {
  AuraLayer, GLASS_CARD, HslSlider, KIND_CAPTIONS, PREVIEW_MESSAGES, PreviewBubble, PreviewRow,
  SectionLabel, ThemeMiniThumb,
} from '@/components/apps/bubble-style-settings';
// v4.9.89 自定义CSS Tab：模板与机主同源（微信端模板一份）
import { globalCssTemplates } from '@/lib/ios/custom-css';

// ---------------- 小工具（克隆机主侧同名函数，避免拖入整个钱包模块） ----------------

/** 金额展示：两位小数（同机主 wechat-wallet fmtMoney） */
function fmtMoney(n: number): string {
  return n.toFixed(2);
}

/** 金额输入过滤：最多 7 位整数 + 2 位小数（同机主 wx-app core sanitizeAmount） */
function sanitizeAmount(v: string): string {
  return /^\d{0,7}(\.\d{0,2})?$/.test(v) ? v : v.slice(0, -1);
}

/** 自绘金额键盘按键累加（同机主 wechat-wallet pushAmount） */
function pushAmountInput(cur: string, key: string): string {
  if (key === 'del') return cur.slice(0, -1);
  if (key === '.') return cur.includes('.') ? cur : `${cur === '' ? '0' : cur}.`;
  const [int, dec] = cur.split('.');
  if (dec !== undefined) {
    if (dec.length >= 2) return cur;
    return cur + key;
  }
  if (cur === '0') return key;
  if (int.length >= 6) return cur;
  return cur + key;
}

/** 余额不足统一文案 */
const NO_BALANCE_MSG = 'TA 的零钱不够了';

/** 轻量吐司（样式同 pages.tsx PeekToast / live.tsx LiveToast） */
function PayToast({ msg }: { msg: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-[92px] z-[90] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-4 py-1.5 text-[13px] text-white ring-1 ring-white/[0.14] backdrop-blur-xl"
    >
      {msg}
    </div>
  );
}

/** 2.6 秒吐司状态机（同 usePeekToast / useLiveToast） */
function usePayToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** 顶部导航：返回 + 居中标题（克隆机主 RedPacketCompose 的 pt-[54px] 导航） */
function PeekPayNav({ title, onBack, right }: { title?: string; onBack: () => void; right?: ReactNode }) {
  return (
    <div className="shrink-0 bg-[#EDEDED] pt-[54px] dark:bg-[#111111]">
      <div className="relative flex h-11 items-center px-2">
        <button type="button" aria-label="返回" onClick={onBack} className="active:opacity-50">
          <ChevronLeft className="h-7 w-7" strokeWidth={2} />
        </button>
        {title !== undefined && <div className="flex-1 pr-8 text-center text-[17px] font-medium">{title}</div>}
        {right}
      </div>
    </div>
  );
}

/** 「···」更多（克隆机主 widgets EllipsisGlyph） */
function EllipsisGlyph() {
  return (
    <span aria-hidden="true" className="flex items-center gap-[3px]">
      <span className="h-[4px] w-[4px] rounded-full bg-current opacity-70" />
      <span className="h-[4px] w-[4px] rounded-full bg-current opacity-70" />
      <span className="h-[4px] w-[4px] rounded-full bg-current opacity-70" />
    </span>
  );
}

/** 方形圆角头像兜底（克隆机主 wechat-wallet MiniAvatar 的剪影版；有真图时调用方直接传 peerAvatar 节点） */
function PeekWxMiniAvatar({ size = 40 }: { size?: number }) {
  const radius = Math.max(4, Math.round(size * 0.11));
  const style = { width: size, height: size, borderRadius: radius };
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 select-none items-center justify-center bg-[#C9C9CE] text-white dark:bg-[#3C3C42]"
      style={style}
    >
      <svg viewBox="0 0 24 24" fill="currentColor" style={{ width: size * 0.6, height: size * 0.6 }}>
        <circle cx="12" cy="8.2" r="4.3" />
        <path d="M12 14.1c-4.7 0-8.1 2.7-8.1 6.3 0 .9.7 1.6 1.6 1.6h13c.9 0 1.6-.7 1.6-1.6 0-3.6-3.4-6.3-8.1-6.3z" />
      </svg>
    </span>
  );
}

/** 自绘数字键盘（克隆机主 NumPad：3 列数字 + 右列删除 + 竖跨确认键；确认键恒微信绿） */
function PeekWxNumPad({ onKey, onSubmit, submitLabel }: { onKey: (k: string) => void; onSubmit: () => void; submitLabel: string }) {
  const keyBtn =
    'flex h-[52px] items-center justify-center rounded-[8px] bg-white text-[22px] text-black active:bg-black/10 dark:bg-[#2C2C30] dark:text-white dark:active:bg-white/10';
  return (
    <div className="grid shrink-0 grid-cols-4 gap-[6px] bg-[#E9E9E9] p-[6px] pb-[max(6px,env(safe-area-inset-bottom))] dark:bg-[#161616]">
      {['1', '2', '3'].map((k) => (
        <button key={k} type="button" onClick={() => onKey(k)} className={keyBtn}>
          {k}
        </button>
      ))}
      <button
        type="button"
        aria-label="删除"
        onClick={() => onKey('del')}
        className="flex h-[52px] items-center justify-center rounded-[8px] bg-white text-black/70 active:bg-black/10 dark:bg-[#2C2C30] dark:text-white/70 dark:active:bg-white/10"
      >
        <Delete className="h-6 w-6" strokeWidth={1.7} />
      </button>
      {['4', '5', '6'].map((k) => (
        <button key={k} type="button" onClick={() => onKey(k)} className={keyBtn}>
          {k}
        </button>
      ))}
      <button
        type="button"
        onClick={onSubmit}
        className="row-span-3 rounded-[8px] bg-[#07C160] text-[17px] font-medium text-white active:brightness-95"
      >
        {submitLabel}
      </button>
      {['7', '8', '9'].map((k) => (
        <button key={k} type="button" onClick={() => onKey(k)} className={keyBtn}>
          {k}
        </button>
      ))}
      <button type="button" onClick={() => onKey('0')} className={keyBtn}>
        0
      </button>
      <button type="button" onClick={() => onKey('.')} className={keyBtn}>
        .
      </button>
      <div aria-hidden="true" />
    </div>
  );
}

// ---------------- 聊天卡片气泡（克隆机主 wx-app/cards.tsx 的同名卡片） ----------------

/** 红包卡片（克隆机主 RpBubble：206px 红橙渐变卡 + ¥ 圆 + 祝福语 + 「红包」标签 + 菱形尾巴；
 *  金额不显示在卡面（同真微信），只进 aria-label；sub = 状态行（待领取/已领取…由调用方传） */
export function PeekRpCard({ me, amount, blessing, sub }: { me: boolean; amount: number; blessing: string; sub: string }): JSX.Element {
  // 已领取/退回后卡片褪色（同机主 settled 灰度口径）
  const settled = /已领取|已存入|退回/.test(sub);
  return (
    <div
      className="chat-card chat-card-rp relative block w-[206px] text-left shadow-sm transition-all duration-300"
      style={{ filter: settled ? 'grayscale(0.62) brightness(0.97)' : undefined }}
      aria-label={`红包 ¥${fmtMoney(amount)} ${blessing}（${sub}）`}
      data-testid="peek-rp-card"
    >
      {/* 小尾巴：菱形凸出卡外，尖角带一点圆弧，颜色取卡身右上同段渐红 */}
      <span
        aria-hidden="true"
        className={`chat-card-tail absolute top-[26px] -translate-y-1/2 h-[13px] w-[13px] rotate-45 bg-[#EC5A42] ${me === false ? '-left-[3px]' : '-right-[3px]'}`}
        style={{ borderRadius: me === false ? '2px 2px 2px 3px' : '2px 3px 2px 2px' }}
      />
      <span className="chat-card-body relative block overflow-hidden rounded-[4px]" style={{ background: 'linear-gradient(135deg, #F2694C, #E94E38)' }}>
        <span aria-hidden="true" className="pointer-events-none absolute -right-6 -top-10 h-24 w-24 rounded-full bg-white/10" />
        <span className="relative flex items-center gap-2.5 px-3 pb-2.5 pt-3">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border-2 border-white/90 bg-white/15" aria-hidden="true">
            <span className="text-[20px] font-semibold leading-none text-white">¥</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] leading-snug text-white">{blessing}</span>
            <span className="mt-0.5 block text-[11px] text-white/85">{sub}</span>
          </span>
        </span>
        <span className="chat-card-label relative block px-3 py-[5px] text-[12px] text-white/90">红包</span>
      </span>
    </div>
  );
}

/** 转账卡片（克隆机主 TrBubble：橙渐变 206px + 圆描边图标 + 金额 + 状态 + 「转账」标签）。
 *  待收款中优先显示转账留言（没写留言才显示状态文案）；终态改回状态文案并褪色（同机主口径）。 */
export function PeekTrCard({ me, amount, note, sub }: { me: boolean; amount: number; note?: string; sub: string }): JSX.Element {
  const settled = /已收款|已存入零钱|已退还|已拒收|对方已收钱/.test(sub);
  const refunded = /退还|拒收/.test(sub);
  const line = !settled && note && note.trim() ? note : sub;
  return (
    <div
      className="chat-card chat-card-tr relative block w-[206px] text-left shadow-sm transition-all duration-300"
      style={{ filter: settled ? 'grayscale(0.62) brightness(0.97)' : undefined }}
      aria-label={`转账 ¥${fmtMoney(amount)}（${line}）`}
      data-testid="peek-tr-card"
    >
      {/* 小尾巴：颜色取卡身右上同段渐橙 */}
      <span
        aria-hidden="true"
        className={`chat-card-tail absolute top-[26px] -translate-y-1/2 h-[13px] w-[13px] rotate-45 bg-[#F2A233] ${me ? '-right-[3px]' : '-left-[3px]'}`}
        style={{ borderRadius: me ? '2px 3px 2px 2px' : '2px 2px 2px 3px' }}
      />
      <span className="chat-card-body relative block overflow-hidden rounded-[4px]" style={{ background: 'linear-gradient(135deg, #F6AC3D, #EF9A2E)' }}>
        <span className="relative flex items-center gap-2.5 px-3 pb-2.5 pt-3">
          <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border-2 border-white/90" aria-hidden="true">
            {refunded ? (
              <Undo2 className="h-5 w-5 text-white" strokeWidth={2.2} />
            ) : settled ? (
              <Check className="h-5 w-5 text-white" strokeWidth={2.4} />
            ) : (
              <ArrowLeftRight className="h-5 w-5 text-white" strokeWidth={2} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-semibold leading-tight text-white">¥{fmtMoney(amount)}</span>
            <span className="mt-0.5 block truncate text-[13px] text-white/95">{line}</span>
          </span>
        </span>
        <span className="chat-card-label relative block px-3 py-[4px] text-[12px] text-white/90">转账</span>
      </span>
    </div>
  );
}

/** 亲属卡黄色圆标（克隆机主 FamGlyph：白卡 + 环绕轨道 + 小心） */
function PeekFamGlyph({ size = 42 }: { size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: 'linear-gradient(180deg, #FFCE43, #F5B000)' }}
      aria-hidden="true"
    >
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none">
        <rect x="5.8" y="8.4" width="12" height="8" rx="1.5" transform="rotate(-14 11.8 12.4)" fill="#fff" />
        <path d="M3 12.8c1.1 3.7 6.2 6.3 11.6 5.4 4.3-.7 7.2-3.2 7.5-6.2" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
        <path
          d="M19.1 3.4c.42-.5 1.22-.5 1.64 0 .42-.5 1.22-.5 1.64 0 .48.55.34 1.4-.24 1.9l-1.4 1.2-1.4-1.2c-.58-.5-.72-1.35-.24-1.9z"
          fill="#fff"
        />
      </svg>
    </span>
  );
}

/** 亲属卡气泡（克隆机主 FamilyBubble：白卡 + 黄圆图标 + 「给XX的亲属卡/待对方领取」+ 淡黄轨道装饰 + 「亲属卡」标签；
 *  claimed=对方已领取 → 卡片褪色 + 状态行「已领取」） */
export function PeekFamCard({
  me,
  peerName,
  relation,
  monthlyLimit,
  message,
  claimed,
}: {
  me: boolean;
  peerName: string;
  relation?: string;
  monthlyLimit: number;
  message?: string;
  claimed?: boolean;
}): JSX.Element {
  const title = `给${peerName}的亲属卡`;
  const sub = claimed ? '已领取' : '待对方领取';
  return (
    <div
      className="chat-card chat-card-fam relative block w-[206px] text-left shadow-sm transition-all duration-300"
      style={{ filter: claimed ? 'grayscale(0.62) brightness(0.97)' : undefined }}
      aria-label={`${title}（${sub}）${relation ? `，关系：${relation}` : ''}，每月上限 ¥${fmtMoney(monthlyLimit)}${message ? `，留言：${message}` : ''}`}
      data-testid="peek-fam-card"
    >
      <span
        aria-hidden="true"
        className={`chat-card-tail absolute top-[26px] -translate-y-1/2 h-[13px] w-[13px] rotate-45 bg-white dark:bg-[#1E1E1E] ${me === false ? '-left-[3px]' : '-right-[3px]'}`}
        style={{ borderRadius: me === false ? '2px 2px 2px 3px' : '2px 3px 2px 2px' }}
      />
      <span className="chat-card-body relative block overflow-hidden rounded-[4px] bg-white dark:bg-[#1E1E1E]">
        <span aria-hidden="true" className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-[#FBF0C4] dark:bg-[#3B3722]" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-3 top-4 h-[82px] w-[150px] -rotate-[24deg] rounded-[50%] border-[3px] border-[#F6DFA2] dark:border-[#4A4426]"
        />
        <span className="relative flex items-center gap-2.5 px-3 pb-1.5 pt-3">
          <PeekFamGlyph size={42} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] font-medium leading-snug text-[#574423] dark:text-[#E6D6AE]">{title}</span>
            <span className="mt-0.5 block truncate text-[13px] text-[#BCA678] dark:text-[#9A8B62]">{sub}</span>
          </span>
        </span>
        <span className="chat-card-label relative block px-3 pb-2 pt-2 text-[12px] text-black/30 dark:text-white/30">亲属卡</span>
      </span>
    </div>
  );
}

/** 文字图片卡（克隆机主 TextCardBubble variant='wx'：象牙白纸面 + 居中页眉 + 细线 + 宋体正文 + 署名） */
export function PeekTextCard({ text, me, signedBy }: { text: string; me: boolean; signedBy?: string }): JSX.Element {
  const by = (signedBy ?? (me ? '我' : 'TA')).trim() || (me ? '我' : 'TA');
  return (
    <div
      data-testid="peek-text-card"
      aria-label={`文字图片卡片：${text.slice(0, 24)}`}
      className="chat-card chat-card-text chat-card-body relative block w-[212px] select-none overflow-hidden rounded-[8px] border border-black/[0.05] bg-[#FBF9F3] text-left shadow-[0_6px_20px_rgba(158,142,113,0.16),0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/[0.08] dark:bg-[#2A282B] dark:shadow-[0_6px_20px_rgba(0,0,0,0.38)]"
    >
      <div className="px-[16px] pb-[12px] pt-[13px]">
        {/* 页眉：居中小字 + 短细线 */}
        <div className="flex flex-col items-center">
          <span className="text-[9px] font-medium tracking-[0.3em] text-[#B3A78F] dark:text-[#8F8778]">文字图片</span>
          <span aria-hidden="true" className="mt-[7px] h-px w-[26px] rounded-full bg-[#DDD4C4] dark:bg-white/[0.12]" />
        </div>
        {/* 正文：宋体、宽松行距 */}
        <p className="mt-[10px] whitespace-pre-wrap break-words font-serif text-[14px] leading-[1.9] tracking-[0.02em] text-[#6B6355] dark:text-[#D3CCBE]">
          {text}
        </p>
        {/* 署名：右对齐，名字前一段小细线 */}
        <p className="mt-[8px] flex items-center justify-end gap-[6px] font-serif text-[11px] tracking-[0.05em] text-[#B3A78F] dark:text-[#8F8778]">
          <span aria-hidden="true" className="inline-block h-px w-[14px] bg-[#DDD4C4] dark:bg-white/[0.14]" />
          {by}
        </p>
      </div>
    </div>
  );
}

/** 简易地图艺术块（克隆机主 LocMapArt：米色底 + 道路线网 + 绿地水域 + 红色定位针） */
function PeekLocMapArt({ className = '', pinSize = 22 }: { className?: string; pinSize?: number }) {
  return (
    <span className={`relative block overflow-hidden bg-[#EAE7DE] dark:bg-[#26261F] ${className}`} aria-hidden="true">
      <span className="absolute left-0 top-[38%] h-[7px] w-full bg-white/90 dark:bg-white/15" />
      <span className="absolute left-[30%] top-0 h-full w-[6px] bg-white/90 dark:bg-white/15" />
      <span className="absolute left-[-10%] top-[8%] h-[4px] w-[75%] rotate-[24deg] bg-white/60 dark:bg-white/10" />
      <span className="absolute left-[42%] top-[30%] h-[4px] w-[70%] rotate-[38deg] bg-[#F6D98A]/80 dark:bg-[#5A5142]" />
      <span className="absolute left-[8%] top-[62%] h-[5px] w-[60%] rotate-[-16deg] bg-white/60 dark:bg-white/10" />
      <span className="absolute right-[6%] top-[8%] h-[26%] w-[22%] rounded-[6px] bg-[#CDE3C1]/80 dark:bg-[#2C3526]" />
      <span className="absolute bottom-[8%] left-[6%] h-[22%] w-[20%] rounded-[6px] bg-[#BFD9EA]/80 dark:bg-[#22303A]" />
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full">
        <span
          className="relative block rotate-45 rounded-full rounded-br-full bg-[#E64340] shadow-[0_2px_4px_rgba(0,0,0,0.28)]"
          style={{ width: pinSize, height: pinSize }}
        >
          <span className="absolute inset-[26%] rounded-full bg-white" />
        </span>
      </span>
    </span>
  );
}

/** 位置卡片（克隆机主 LocBubble：上部名称/地址白底 + 下方小地图 + 红色定位针） */
export function PeekLocCard({ name, address, me }: { name: string; address?: string; me: boolean }): JSX.Element {
  return (
    <div
      className="block w-[206px] overflow-hidden rounded-[8px] bg-white text-left shadow-sm dark:bg-[#1E1E1E]"
      aria-label={`位置：${name}`}
      data-testid="peek-loc-card"
      data-me={me ? '1' : undefined}
    >
      <span className="block px-3 pb-2 pt-2.5">
        <span className="block truncate text-[15px] leading-snug">{name}</span>
        <span className="mt-0.5 block truncate text-[12px] text-black/40 dark:text-white/40">{address || name}</span>
      </span>
      <PeekLocMapArt className="h-[64px] w-full" pinSize={24} />
    </div>
  );
}

// ---------------- 支付密码键盘（克隆 WxPayPwdGate + WxPwdSheet） ----------------

/** 5 次失败锁定 30 秒 */
const PWD_MAX_FAILS = 5;
const PWD_LOCK_MS = 30_000;

/** 支付密码键盘浮层：「请输入支付密码」+ 6 位圆点格 + 3×4 键盘 + 错误抖动 + 5 次锁 30 秒。
 *  - 首次打开懒确保 TA 有密码（ensurePeekPayInfo 按人设+记忆生成），生成中显示
 *    「TA 正在想TA的支付密码…」；生成失败吐司后自关。
 *  - 不知道密码时点键盘下方「问问TA本人？」展开 TA 设密的原因（hint）。
 *  - 绝对定位浮层（absolute inset-0 z-[60]），调用方渲染在 relative 全屏容器里。 */
export function PeekWxPayGate({
  ctx,
  label,
  onClose,
  onVerified,
}: {
  ctx: PeekPageCtx;
  /** 场景说明（如「发红包 ¥12.00 元」） */
  label: string;
  onClose: () => void;
  onVerified: () => void;
}): JSX.Element {
  const [pwd, setPwd] = useState<string | null>(() => loadPeekPay(ctx.contact.id)?.pwd ?? null);
  const [hint, setHint] = useState<string>(() => loadPeekPay(ctx.contact.id)?.hint ?? '');
  /** loading=密码懒生成中 / ready=可输入 / failed=生成失败（吐司后自关） */
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>(() => (loadPeekPay(ctx.contact.id) ? 'ready' : 'loading'));
  const [digits, setDigits] = useState('');
  // ref 累加，避免同一 tick 连点被批处理吞掉
  const acc = useRef('');
  /** >0 = 有错误记录（触发抖动动画重放） */
  const [errKey, setErrKey] = useState(0);
  const [fails, setFails] = useState(0);
  const failsRef = useRef(0);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [remainSec, setRemainSec] = useState(0);
  const [hintOpen, setHintOpen] = useState(false);
  const [toastMsg, showToast] = usePayToast();

  // 首次打开：懒生成 TA 的支付密码（有缓存秒过）
  useEffect(() => {
    if (phase !== 'loading') return;
    let alive = true;
    void (async () => {
      const r = await ensurePeekPayInfo({ contact: ctx.contact, charName: ctx.charName, ownerName: ctx.ownerName });
      if (!alive) return;
      if (!r) {
        setPhase('failed');
        showToast('TA 没想好支付密码，待会儿再试');
        window.setTimeout(onClose, 1100);
        return;
      }
      setPwd(r.pwd);
      setHint(r.hint);
      setPhase('ready');
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 锁定倒计时（秒级刷新；到期清零解锁）
  useEffect(() => {
    if (lockedUntil <= 0) return;
    const tick = () => {
      const remain = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
      setRemainSec(remain);
      if (remain <= 0) {
        setLockedUntil(0);
        setFails(0);
        failsRef.current = 0;
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  const isLocked = lockedUntil > 0 && Date.now() < lockedUntil;
  const keysDisabled = isLocked || phase !== 'ready';

  const push = (d: string) => {
    if (keysDisabled || !pwd) return;
    const next = (acc.current + d).slice(0, 6);
    acc.current = next;
    setDigits(next);
    if (next.length === 6) {
      const done = next;
      acc.current = '';
      window.setTimeout(() => {
        if (done === pwd) {
          failsRef.current = 0;
          setFails(0);
          onVerified();
        } else {
          const nf = failsRef.current + 1;
          failsRef.current = nf;
          setFails(nf);
          setDigits('');
          setErrKey((k) => k + 1);
          if (nf >= PWD_MAX_FAILS) {
            setLockedUntil(Date.now() + PWD_LOCK_MS);
            setRemainSec(Math.ceil(PWD_LOCK_MS / 1000));
          }
        }
      }, 150);
    }
  };

  const keyBtn = 'flex h-[52px] items-center justify-center bg-white text-[22px] font-medium text-black active:bg-black/[0.07] dark:bg-[#1E1E1E] dark:text-white';
  const keyBtnLocked = 'flex h-[52px] items-center justify-center bg-white/60 text-[22px] font-medium text-black/30 dark:bg-[#1E1E1E]/60 dark:text-white/30';

  const hintLine = phase === 'failed'
    ? ''
    : isLocked
      ? `密码错误次数过多，请 ${remainSec} 秒后再试`
      : errKey > 0
        ? `密码错误，请重新输入${fails > 0 ? `（已失败 ${fails} 次，${PWD_MAX_FAILS} 次后将锁定 30 秒）` : ''}`
        : '';

  return (
    <div
      className="absolute inset-0 z-[60] flex flex-col justify-end bg-black/60"
      role="dialog"
      aria-label="验证TA的支付密码"
      onClick={isLocked ? undefined : onClose}
    >
      {toastMsg ? <PayToast msg={toastMsg} /> : null}
      <div className="rounded-t-[18px] bg-[#F7F7F7] pb-7 dark:bg-[#1B1B1B]" onClick={(e) => e.stopPropagation()} data-testid="peek-pay-gate">
        <style>{'@keyframes wxShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-9px)}40%{transform:translateX(8px)}60%{transform:translateX(-6px)}80%{transform:translateX(4px)}}'}</style>
        <div className="relative flex h-12 items-center justify-center border-b border-black/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            disabled={isLocked}
            className="absolute left-3 grid h-8 w-8 place-items-center rounded-full text-black/45 active:bg-black/5 dark:text-white/50 dark:active:bg-white/10 disabled:opacity-40"
          >
            <X className="h-5 w-5" strokeWidth={2.2} />
          </button>
          <p className="text-[16px] font-medium text-black dark:text-white">请输入支付密码</p>
        </div>
        <p className="pb-1 pt-2 text-center text-[13px] text-black/45 dark:text-white/45">{label}</p>
        <div key={errKey} className="mx-auto mt-2 flex w-fit gap-2.5" style={errKey > 0 ? { animation: 'wxShake 0.46s' } : undefined}>
          {Array.from({ length: 6 }).map((_, i) => (
            <span
              key={i}
              className="grid h-11 w-10 place-items-center rounded-[6px] border border-black/15 bg-white dark:border-white/20 dark:bg-white/[0.06]"
              aria-hidden="true"
            >
              {i < digits.length ? <span className="h-2.5 w-2.5 rounded-full bg-black dark:bg-white" /> : null}
            </span>
          ))}
        </div>
        <p className="mt-2 h-5 text-center text-[13px] text-[#FA5151]" aria-live="polite">
          {phase === 'loading' ? (
            <span className="inline-flex animate-pulse items-center gap-1.5 text-black/45 dark:text-white/45">
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} aria-hidden="true" />
              TA 正在想TA的支付密码…
            </span>
          ) : (
            hintLine
          )}
        </p>
        <div className="grid grid-cols-3 gap-[1px] border-t border-black/10 bg-black/10 dark:border-white/10 dark:bg-white/10">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
            <button key={k} type="button" onClick={() => push(k)} disabled={keysDisabled} className={keysDisabled ? keyBtnLocked : keyBtn}>
              {k}
            </button>
          ))}
          <span className="bg-white dark:bg-[#1E1E1E]" aria-hidden="true" />
          <button type="button" onClick={() => push('0')} disabled={keysDisabled} className={keysDisabled ? keyBtnLocked : keyBtn}>
            0
          </button>
          <button
            type="button"
            aria-label="删除"
            disabled={keysDisabled}
            onClick={() => {
              acc.current = acc.current.slice(0, -1);
              setDigits(acc.current);
            }}
            className={keysDisabled ? keyBtnLocked : keyBtn}
          >
            <Delete className="h-6 w-6" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        {/* 机主不知道密码时的求助条：展开 TA 设密的原因（真实聊天里问 TA 能问出来） */}
        <div className="px-4 pt-3">
          <button
            type="button"
            onClick={() => setHintOpen((v) => !v)}
            className="mx-auto block text-[13px] text-[#576B95] active:opacity-60 dark:text-[#8FA5C9]"
          >
            {hintOpen ? '收起提示' : '问问TA本人？'}
          </button>
          {hintOpen ? (
            <p className="mt-2 rounded-[10px] bg-black/[0.04] px-3 py-2 text-[12.5px] leading-relaxed text-black/60 dark:bg-white/[0.08] dark:text-white/60">
              {hint
                ? `TA 设密码时说过：「${hint}」——回真实聊天里问问TA，TA 会告诉你这串数字的来由。`
                : 'TA 没说过为什么设这个密码——回真实聊天里问问TA本人吧。'}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------- 支付管线（红包/转账/亲属卡统一流程） ----------------

/** 红包/转账/亲属卡统一支付管线（机主拿 TA 的手机花钱）：
 *  金额/余额校验 → PeekWxPayGate 校验密码 → applyPeekSpend 扣 TA 零钱 →
 *  pushPeekAction 记行动日志（TA 在真实聊天里都知道）→ onSent 回聊天气泡。
 *  调用方：把待支付意图存进 state、条件渲染本组件（必须挂在 relative 全屏容器里）；
 *  成功后先回调 onSent(turn) 再 onClose()，金额不足则吐司「TA 的零钱不够了」后自关。 */
export function PeekPayFlow({
  ctx,
  peerName,
  kind,
  amount,
  text,
  relation,
  onClose,
  onSent,
}: {
  ctx: PeekPageCtx;
  /** 收款人（机主自己或 TA 的亲友） */
  peerName: string;
  kind: 'redpacket' | 'transfer' | 'family';
  /** 金额（亲属卡 = 每月消费上限） */
  amount: number;
  /** 祝福语 / 转账说明 / 亲属卡留言 */
  text: string;
  /** 亲属卡关系（kind='family' 时随卡落库） */
  relation?: string;
  onClose: () => void;
  onSent: (turn: PeekChatTurn) => void;
}): JSX.Element | null {
  const [toastMsg, showToast] = usePayToast();
  /** 首帧校验：金额非法或 TA 零钱不够 → 吐司后自关（发起页已校验过，这里是管线兜底） */
  const [reject] = useState<string>(() => {
    if (!(amount > 0)) return '请输入金额';
    if (kind === 'redpacket' && amount > 200) return '单个红包金额不可超过 200 元';
    if (peekBalanceNow(ctx.contact.id, ctx.pack.wallet.balance) < amount) return NO_BALANCE_MSG;
    return '';
  });
  useEffect(() => {
    if (!reject) return;
    const t = window.setTimeout(onClose, 1600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label =
    kind === 'redpacket'
      ? `发红包 ¥${fmtMoney(amount)} 元`
      : kind === 'transfer'
        ? `转账给${peerName} ¥${fmtMoney(amount)} 元`
        : `赠送亲属卡 ¥${fmtMoney(amount)} 元`;

  const send = useCallback(() => {
    const title = `${kind === 'redpacket' ? '红包' : kind === 'transfer' ? '转账' : '亲属卡'}·给${peerName}`;
    const remain = applyPeekSpend(ctx.contact.id, ctx.pack.wallet.balance, amount, title);
    if (remain === null) {
      // 并发花掉导致余额不足：吐司后关闭（不回调 onSent）
      showToast(NO_BALANCE_MSG);
      window.setTimeout(onClose, 1500);
      return;
    }
    if (kind === 'family') {
      pushPeekAction(ctx.contact.id, `用TA的微信给「${peerName}」送了亲属卡（每月上限¥${fmtMoney(amount)}）`);
      pushPeekFc(ctx.contact.id, {
        who: peerName,
        relation: (relation ?? '').trim() || '亲人',
        monthlyLimit: amount,
        when: Date.now(),
        to: peerName,
      });
    } else {
      pushPeekAction(
        ctx.contact.id,
        `用TA的微信给「${peerName}」${kind === 'redpacket' ? '发红包' : '转账'}¥${fmtMoney(amount)}${text ? `（${text}）` : ''}`,
      );
    }
    onSent({ me: true, kind, amount, text });
    onClose();
  }, [amount, ctx.contact.id, ctx.pack.wallet.balance, kind, onClose, onSent, peerName, relation, showToast, text]);

  if (reject) {
    return toastMsg || reject ? <PayToast msg={toastMsg || reject} /> : null;
  }
  return (
    <>
      <PeekWxPayGate ctx={ctx} label={label} onClose={onClose} onVerified={send} />
      {toastMsg ? <PayToast msg={toastMsg} /> : null}
    </>
  );
}

// ---------------- 发起页（克隆机主 RedPacketCompose / TransferCompose / FamilySetupPage） ----------------

/** 静态「零钱」支付方式行（绿色 ¥ 圆 + 可用余额 + 选中勾，视觉取机主支付方式弹层的行样式） */
function PayMethodRow({ balance }: { balance: number }) {
  return (
    <div className="mt-3 flex items-center gap-3 rounded-[10px] bg-white px-4 py-[13px] dark:bg-[#1A1A1A]">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#07C160] text-[16px] font-semibold text-white" aria-hidden="true">
        ¥
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px]">零钱</span>
        <span className="block text-[12px] text-black/40 dark:text-white/40">可用 ¥{fmtMoney(balance)} 元</span>
      </span>
      <Check className="h-5 w-5 shrink-0 text-[#07C160]" strokeWidth={2.4} aria-hidden="true" />
    </div>
  );
}

/** 发红包页（克隆机主 RedPacketCompose：金额行 + 祝福语 + 红包封面 + 零钱行 + 大金额 + 「塞钱进红包」） */
export function PeekWxRedPacketCompose({
  ctx,
  peerName,
  peerAvatar,
  onBack,
  onSent,
}: {
  ctx: PeekPageCtx;
  peerName: string;
  peerAvatar?: ReactNode;
  onBack: () => void;
  onSent: (turn: PeekChatTurn) => void;
}): JSX.Element {
  const [val, setVal] = useState('');
  const [blessing, setBlessing] = useState('');
  const [toastMsg, showToast] = usePayToast();
  const [pending, setPending] = useState<{ amount: number; text: string } | null>(null);
  const balance = useMemo(
    () => peekBalanceNow(ctx.contact.id, ctx.pack.wallet.balance),
    [ctx.contact.id, ctx.pack.wallet.balance],
  );
  const num = parseFloat(val || '0');
  const ok = num >= 0.01;

  const submit = () => {
    if (!ok) {
      showToast('请输入金额');
      return;
    }
    if (num > 200) {
      showToast('单个红包金额不可超过 200 元');
      return;
    }
    if (balance < num) {
      showToast(NO_BALANCE_MSG);
      return;
    }
    setPending({ amount: num, text: blessing.trim() || '恭喜发财，大吉大利' });
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="peek-rp-compose">
      <PeekPayNav
        title="发红包"
        onBack={onBack}
        right={
          <button
            type="button"
            aria-label="更多"
            onClick={() => showToast('更多暂未开放')}
            className="absolute right-4"
          >
            <EllipsisGlyph />
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4">
        <div className="flex items-center justify-between rounded-[10px] bg-white px-4 py-[13px] dark:bg-[#1A1A1A]">
          <span className="text-[16px]">金额</span>
          <span className="flex items-center gap-1 text-[15px]">
            <span className="text-black/50 dark:text-white/50">¥</span>
            <input
              value={val}
              inputMode="decimal"
              onChange={(e) => setVal(sanitizeAmount(e.target.value))}
              placeholder="0.00"
              aria-label="红包金额"
              className="w-[96px] bg-transparent text-right text-[15px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
            />
          </span>
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-[10px] bg-white px-4 py-[14px] dark:bg-[#1A1A1A]">
          <input
            value={blessing}
            onChange={(e) => setBlessing(e.target.value.slice(0, 25))}
            placeholder="恭喜发财，大吉大利"
            aria-label="红包祝福语"
            className="h-8 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
          />
          <button type="button" aria-label="表情" onClick={() => showToast('表情暂未开放')} className="shrink-0 active:opacity-60">
            <Smile className="h-[22px] w-[22px] text-black/35 dark:text-white/35" strokeWidth={1.7} />
          </button>
        </div>
        <button
          type="button"
          onClick={() => showToast('红包封面暂未开放')}
          className="mt-3 flex w-full items-center justify-between rounded-[10px] bg-white px-4 py-[18px] active:bg-black/[0.03] dark:bg-[#1A1A1A] dark:active:bg-white/[0.06]"
        >
          <span className="text-[16px]">红包封面</span>
          <ChevronRight className="h-[18px] w-[18px] text-black/25 dark:text-white/25" strokeWidth={2} />
        </button>
        <PayMethodRow balance={balance} />
        <div className="mt-10 text-center">
          <p className="font-semibold" data-testid="peek-rp-big">
            <span className="text-[28px]">¥</span>
            <span className="ml-2 text-[48px] leading-none">{val || '0.00'}</span>
          </p>
          <button
            type="button"
            onClick={submit}
            className={`mt-8 h-[46px] w-[230px] rounded-[8px] text-[17px] font-medium text-white active:brightness-95 ${
              ok ? 'bg-[#F04A3A]' : 'bg-[#F04A3A]/45'
            }`}
          >
            塞钱进红包
          </button>
        </div>
      </div>
      {pending ? (
        <PeekPayFlow
          ctx={ctx}
          peerName={peerName}
          kind="redpacket"
          amount={pending.amount}
          text={pending.text}
          onClose={() => setPending(null)}
          onSent={(turn) => {
            onSent(turn);
            onBack();
          }}
        />
      ) : null}
      {toastMsg ? <PayToast msg={toastMsg} /> : null}
    </div>
  );
}

/** 转账发起页（克隆机主 TransferCompose：转账给X + 金额卡 + 转账说明 + 零钱行 + 绿「转账」+ 防诈骗脚注） */
export function PeekWxTransferCompose({
  ctx,
  peerName,
  peerAvatar,
  onBack,
  onSent,
}: {
  ctx: PeekPageCtx;
  peerName: string;
  peerAvatar?: ReactNode;
  onBack: () => void;
  onSent: (turn: PeekChatTurn) => void;
}): JSX.Element {
  const [val, setVal] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [toastMsg, showToast] = usePayToast();
  const [pending, setPending] = useState<{ amount: number; text: string } | null>(null);
  const balance = useMemo(
    () => peekBalanceNow(ctx.contact.id, ctx.pack.wallet.balance),
    [ctx.contact.id, ctx.pack.wallet.balance],
  );
  const num = parseFloat(val || '0');
  const ok = num >= 0.01;

  const submit = () => {
    if (!ok) {
      showToast('请输入转账金额');
      return;
    }
    if (balance < num) {
      showToast(NO_BALANCE_MSG);
      return;
    }
    setPending({ amount: num, text: note.trim() });
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="peek-tr-compose">
      <PeekPayNav onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3">
        <div className="flex items-center gap-3 px-1">
          <div className="min-w-0 flex-1">
            <p className="text-[21px] font-semibold">
              转账给 {peerName}
            </p>
            <p className="mt-1 truncate text-[14px] text-black/40 dark:text-white/40">微信号：未设置</p>
          </div>
          {peerAvatar ?? <PeekWxMiniAvatar size={54} />}
        </div>
        <div className="mt-5 rounded-[14px] bg-white px-5 pb-5 pt-5 dark:bg-[#1A1A1A]">
          <p className="text-[15px] text-black/70 dark:text-white/70">转账金额</p>
          <div className="mt-3 flex items-center gap-2 border-b border-black/[0.06] pb-4 dark:border-white/[0.08]">
            <span className="text-[30px] font-semibold leading-none">¥</span>
            <input
              value={val}
              inputMode="decimal"
              onChange={(e) => setVal(sanitizeAmount(e.target.value))}
              placeholder="0.00"
              aria-label="转账金额"
              className="min-w-0 flex-1 bg-transparent text-[38px] font-semibold leading-none outline-none placeholder:text-black/20 dark:placeholder:text-white/20"
            />
          </div>
          <div className="mt-4">
            {noteOpen ? (
              <input
                autoFocus
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 10))}
                placeholder="转账说明（10 字以内）"
                aria-label="转账说明"
                className="w-full bg-transparent text-[15px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
              />
            ) : (
              <button type="button" onClick={() => setNoteOpen(true)} className="text-[15px] text-[#576B95] active:opacity-60 dark:text-[#8FA5C9]">
                添加转账说明
              </button>
            )}
          </div>
        </div>
        <PayMethodRow balance={balance} />
        <button
          type="button"
          onClick={submit}
          disabled={!ok}
          className={`mx-auto mt-9 block h-[46px] w-[230px] rounded-[8px] text-[17px] font-medium text-white ${
            ok ? 'bg-[#07C160] active:brightness-95' : 'bg-[#07C160]/45'
          }`}
        >
          转账
        </button>
        <p className="pb-6 pt-4 text-center text-[12px] text-black/35 dark:text-white/35">请确认好收款人，谨防电信诈骗</p>
      </div>
      {pending ? (
        <PeekPayFlow
          ctx={ctx}
          peerName={peerName}
          kind="transfer"
          amount={pending.amount}
          text={pending.text}
          onClose={() => setPending(null)}
          onSent={(turn) => {
            onSent(turn);
            onBack();
          }}
        />
      ) : null}
      {toastMsg ? <PayToast msg={toastMsg} /> : null}
    </div>
  );
}

/** 亲属卡赠送默认关系（机主视角 = TA 的亲人们） */
const FC_RELATION_CHIPS = ['对象', '爸爸', '妈妈', '妹妹', '弟弟', '其他亲人'];

/** 亲属卡赠送页（克隆机主 FamilySetupPage：头像+关系 + 留言 + 黄色限额大卡 + 自绘键盘 + 「赠送」）。
 *  relationChips 由调用方传（机主=['对象'…] / 亲友=['爸爸','妈妈',…]），默认六项。 */
export function PeekWxFamilyGive({
  ctx,
  peerName,
  peerAvatar,
  relationChips,
  onBack,
  onSent,
}: {
  ctx: PeekPageCtx;
  peerName: string;
  peerAvatar?: ReactNode;
  /** 关系候选（默认 ['对象','爸爸','妈妈','妹妹','弟弟','其他亲人']） */
  relationChips?: string[];
  onBack: () => void;
  onSent: (turn: PeekChatTurn) => void;
}): JSX.Element {
  const chips = useMemo(
    () => (relationChips && relationChips.length > 0 ? relationChips : FC_RELATION_CHIPS),
    [relationChips],
  );
  const [relation, setRelation] = useState<string>(() => chips[0] ?? '亲人');
  const [val, setVal] = useState('');
  const [message, setMessage] = useState('我为你准备了亲属卡，你消费我买单');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message);
  const [toastMsg, showToast] = usePayToast();
  const [pending, setPending] = useState<{ amount: number; text: string; relation: string } | null>(null);
  const balance = useMemo(
    () => peekBalanceNow(ctx.contact.id, ctx.pack.wallet.balance),
    [ctx.contact.id, ctx.pack.wallet.balance],
  );
  const num = parseFloat(val || '0');

  const submit = () => {
    if (!(num >= 0.01)) {
      showToast('请设置每月消费上限');
      return;
    }
    if (num > 3000) {
      showToast('每月消费上限不能超过 3000 元');
      return;
    }
    if (balance < num) {
      showToast(NO_BALANCE_MSG);
      return;
    }
    setPending({ amount: num, text: message, relation });
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white" data-testid="peek-fc-give">
      <PeekPayNav title="送亲属卡" onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4">
        <div className="flex items-center gap-3">
          {peerAvatar ?? <PeekWxMiniAvatar size={42} />}
          <span className="text-[17px]">
            {peerName}（{relation}）
          </span>
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2">
          {chips.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={relation === r}
              onClick={() => setRelation(r)}
              className={`rounded-[8px] py-2.5 text-[14px] active:bg-black/10 dark:active:bg-white/15 ${
                relation === r
                  ? 'bg-[#07C160] text-white'
                  : 'bg-black/[0.04] text-black dark:bg-white/[0.08] dark:text-white'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <p className="mt-5 text-[15px] leading-relaxed">
          {message}
          {!editing && (
            <button
              type="button"
              onClick={() => {
                setDraft(message);
                setEditing(true);
              }}
              className="ml-2 text-[#576B95] active:opacity-60 dark:text-[#8FA5C9]"
            >
              修改留言
            </button>
          )}
        </p>
        {editing ? (
          <div className="mt-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={40}
              rows={2}
              aria-label="亲属卡留言"
              className="w-full resize-none rounded-[8px] bg-black/[0.04] p-3 text-[15px] text-black outline-none dark:bg-white/[0.08] dark:text-white"
            />
            <button
              type="button"
              onClick={() => {
                setMessage(draft.trim() || '我为你准备了亲属卡，你消费我买单');
                setEditing(false);
              }}
              className="mt-1.5 text-[14px] text-[#576B95] active:opacity-60 dark:text-[#8FA5C9]"
            >
              完成
            </button>
          </div>
        ) : null}
        {/* 每月消费上限卡片（黄色星球装饰，同机主 FamilySetupPage） */}
        <div className="relative mt-4 overflow-hidden rounded-[12px] bg-white px-6 py-7 dark:bg-[#1A1A1A]">
          <div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-gradient-to-br from-[#FFF3C4] to-[#FFE79A] opacity-90" />
          <div aria-hidden="true" className="pointer-events-none absolute right-2 top-6 h-16 w-32 rounded-[50%] border-2 border-[#F5C63C] opacity-70" style={{ transform: 'rotate(-18deg)' }} />
          <p className="relative text-[15px]">设置每月消费上限</p>
          <p className="relative mt-2 font-semibold" data-testid="peek-fc-limit">
            <span className="text-[22px]">¥</span>
            <span className="ml-1 text-[38px]">{val || '0.00'}</span>
          </p>
        </div>
      </div>
      <PeekWxNumPad onKey={(k) => setVal((v) => pushAmountInput(v, k))} onSubmit={submit} submitLabel="赠送" />
      {pending ? (
        <PeekPayFlow
          ctx={ctx}
          peerName={peerName}
          kind="family"
          amount={pending.amount}
          text={pending.text}
          relation={pending.relation}
          onClose={() => setPending(null)}
          onSent={(turn) => {
            onSent(turn);
            onBack();
          }}
        />
      ) : null}
      {toastMsg ? <PayToast msg={toastMsg} /> : null}
    </div>
  );
}

/** 把用户 CSS scope 进 TA 的手机：顶层选择器前加 [data-peek-scope]（@media 递归内层、
 *  `&` 视为根自身；@keyframes/@font-face 等原样保留）；解析不了的尾巴原样拼回 */
export function scopePeekCss(css: string): string {
  const SCOPE = '[data-peek-scope]';
  const scopeBlock = (block: string): string => {
    const bi = block.indexOf('{');
    if (bi < 0) return block;
    const sel = block.slice(0, bi).trim();
    const body = block.slice(bi + 1);
    if (sel.startsWith('@media') || sel.startsWith('@supports')) {
      return `${sel}{${scopeSheet(body)}}`;
    }
    if (sel.startsWith('@keyframes') || sel.startsWith('@font-face') || sel.startsWith('@-')) {
      return `${sel}{${body}}`;
    }
    const scoped = sel
      .split(',')
      .map((s) => {
        const t = s.trim();
        if (!t) return '';
        return t === '&' ? SCOPE : `${SCOPE} ${t}`;
      })
      .filter(Boolean)
      .join(', ');
    return `${scoped}{${body}}`;
  };
  const scopeSheet = (text: string): string => {
    let out = '';
    let depth = 0;
    let buf = '';
    for (const ch of text) {
      buf += ch;
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          out += scopeBlock(buf);
          buf = '';
        }
      }
    }
    return out + buf;
  };
  try {
    return scopeSheet(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  } catch {
    return '';
  }
}

// ---------------- 气泡主题选择页（发现页「主题」入口） ----------------
// v4.9.90 机主令「查手机微信APP主题让他跟机主的一样，功能也要一样，换了主题的UI也要一样」：
// 整页对齐机主 BubbleStyleSettings/ThemeStylePage——直接复用机主真组件
//（PreviewRow/PreviewBubble/ThemeMiniThumb/HslSlider/PREVIEW_MESSAGES/KIND_CAPTIONS/GLASS_CARD/AuraLayer），
// 装扮数据源换成 TA 手机自己的 kv（savePeekWxStyle / peek 收藏夹），与机主自己的装扮互不影响：
// - 主题 Tab：实时大预览（日期胶囊 + 机主 PREVIEW_MESSAGES 真预览气泡，底随主题变）+
//   「选择主题」四张材质缩影卡（THEMES_OF_APP.wx 同源：默认主题/液态玻璃/古早/iOS）；
// - 气泡 Tab：实时预览卡 + 六格气泡样式（BUBBLE_KIND_LABEL 同名）+ 颜色（一起/我的/TA的
//   分段胶囊 + 色珠 + HSL 三滑条 + 24 色基色板 + 恢复默认）+ 收藏夹（保存/应用/删除）；
// - 自定义CSS Tab：模板 + 编辑框 + 应用/清除——CSS 只 scope 进 TA 的手机（scopePeekCss）。

export function PeekWxThemePage({ ctx, onBack }: { ctx: PeekPageCtx; onBack: () => void }): JSX.Element {
  const initial = useMemo(() => loadPeekWxStyle(ctx.contact.id), [ctx.contact.id]);
  const [tab, setTab] = useState<'theme' | 'bubble' | 'css'>('theme');
  const [kind, setKind] = useState<BubbleStyleKind>(initial.kind);
  const [mineColor, setMineColor] = useState<string | undefined>(initial.mineColor);
  const [theirsColor, setTheirsColor] = useState<string | undefined>(initial.theirsColor);
  const [cssDraft, setCssDraft] = useState(initial.css ?? '');
  const [schemes, setSchemes] = useState<PeekBubbleScheme[]>(() => loadPeekWxSchemes(ctx.contact.id));
  const [naming, setNaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  /** 自定义颜色编辑目标：both=两侧一起改 / mine=我的 / theirs=TA的（仅颜色分侧；样式对两侧同时生效） */
  const [side, setSide] = useState<'both' | 'mine' | 'theirs'>('mine');
  const [toastMsg, showToast] = usePayToast();
  const cssRef = useRef(initial.css ?? '');
  cssRef.current = cssDraft;
  const scrollRef = useRef<HTMLDivElement>(null);

  const meta = { name: '微信', accent: '#07C160' };
  const appStyle: BubbleAppStyle = {
    kind,
    theme: kind === 'retro' ? 'retro' : kind === 'ios' ? 'ios' : kind === 'liquid' ? 'liquid' : 'default',
    ...(mineColor ? { mineColor } : {}),
    ...(theirsColor ? { theirsColor } : {}),
  };
  const curTheme: BubbleTheme = appStyle.theme ?? 'default';
  const cfg: BubbleStyleConfig = { wx: appStyle, sms: { kind: 'default' } };

  const switchTab = (k: 'theme' | 'bubble' | 'css') => {
    if (k === tab) return;
    setTab(k);
    try {
      navigator.vibrate?.(6);
    } catch {
      /* 震动不可用 */
    }
    scrollRef.current?.scrollTo({ top: 0 });
  };

  /** 修改 TA 手机微信的装扮（只写 TA 的 kv；css 草稿一并带过去不丢） */
  const patchAppStyle = (patch: Partial<BubbleAppStyle>) => {
    const next: BubbleAppStyle & { css?: string } = { ...appStyle, ...patch };
    setKind(next.kind);
    setMineColor(next.mineColor);
    setTheirsColor(next.theirsColor);
    savePeekWxStyle(ctx.contact.id, { ...next, ...(cssRef.current ? { css: cssRef.current } : {}) });
  };

  /** 选主题（机主 setBubbleTheme 同款行为：主题联动气泡 kind，自定义色一并还原） */
  const pickTheme = (theme: BubbleTheme) => {
    if (curTheme === theme) return;
    patchAppStyle({
      theme,
      kind: theme === 'liquid' ? 'liquid' : theme === 'retro' ? 'retro' : 'default',
      mineColor: undefined,
      theirsColor: undefined,
    });
    showToast(theme === 'liquid' ? '已切换液态玻璃主题' : theme === 'retro' ? '已切换古早主题' : theme === 'ios' ? '已切换 iOS 主题' : '已恢复默认主题');
  };

  /** 颜色编辑目标当前色（both 优先取我的；无自定义色回退 App 原生默认色） */
  const currentColor =
    side === 'both' ? appStyle.mineColor ?? appStyle.theirsColor : side === 'mine' ? appStyle.mineColor : appStyle.theirsColor;
  const fallbackHex = NATIVE_BUBBLE.wx[side === 'theirs' ? 'theirs' : 'mine'];
  const hsl = useMemo(() => hexToHsl(currentColor ?? fallbackHex), [currentColor, fallbackHex]);
  const hasCustomColor = !!(side === 'both' ? appStyle.mineColor || appStyle.theirsColor : currentColor);

  const commitColor = (hex: string) => {
    if (side === 'both') patchAppStyle({ mineColor: hex, theirsColor: hex });
    else if (side === 'mine') patchAppStyle({ mineColor: hex });
    else patchAppStyle({ theirsColor: hex });
  };
  const commitHsl = (h: number, sat: number, l: number) => commitColor(hslToHex(h, sat, l));

  const resetColor = () => {
    if (side === 'both') patchAppStyle({ mineColor: undefined, theirsColor: undefined });
    else if (side === 'mine') patchAppStyle({ mineColor: undefined });
    else patchAppStyle({ theirsColor: undefined });
    showToast('已恢复默认色');
  };

  /** 保存当前装扮进 TA 的收藏夹 */
  const saveScheme = () => {
    const name = nameDraft.trim().slice(0, 16) || `我的气泡 ${schemes.length + 1}`;
    const scheme: PeekBubbleScheme = {
      id: `pbs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      style: { ...appStyle },
      createdAt: Date.now(),
    };
    const next = [scheme, ...schemes];
    setSchemes(next);
    setPeekWxSchemes(ctx.contact.id, next);
    setNaming(false);
    setNameDraft('');
    showToast(`已保存「${name}」`);
  };
  const applyScheme = (sc: PeekBubbleScheme) => {
    patchAppStyle({ ...sc.style });
    showToast(`已应用「${sc.name}」`);
  };
  const removeScheme = (sc: PeekBubbleScheme) => {
    const next = schemes.filter((x) => x.id !== sc.id);
    setSchemes(next);
    setPeekWxSchemes(ctx.contact.id, next);
    showToast(`已删除「${sc.name}」`);
  };
  const activeSchemeId = useMemo(
    () => schemes.find((sc) => JSON.stringify(sc.style) === JSON.stringify(appStyle))?.id ?? null,
    [schemes, appStyle],
  );

  const applyCss = () => {
    savePeekWxStyle(ctx.contact.id, { ...appStyle, ...(cssDraft.trim() ? { css: cssDraft } : {}) });
    ctx.onTaCssChange?.(cssDraft);
    showToast(cssDraft.trim() ? '自定义 CSS 已应用' : '自定义 CSS 已清空');
  };
  const clearCss = () => {
    setCssDraft('');
    savePeekWxStyle(ctx.contact.id, { ...appStyle });
    ctx.onTaCssChange?.('');
    showToast('已清除，恢复默认样式');
  };

  const cssTemplates = useMemo(() => globalCssTemplates('wx'), []);

  /** 实时预览卡（机主 BubbleStyleContent 同款幕布：AuraLayer + 日期胶囊 + 真预览气泡；
   *  底随主题变——古早 = 米黄纸底、液态/iOS = 液态底、默认 = 微信灰渐变） */
  const livePreviewCard = (
    <div className="relative overflow-hidden rounded-[20px] ring-1 ring-black/[0.05] dark:ring-white/[0.09]">
      <div
        aria-hidden="true"
        className={`absolute inset-0 ${
          curTheme === 'retro'
            ? 'rt-chat-bg'
            : curTheme === 'liquid' || curTheme === 'ios'
              ? 'lg-root'
              : 'bg-gradient-to-b from-[#F5F7FA] to-[#EAEFF4] dark:from-[#222631] dark:to-[#161A22]'
        }`}
      />
      <AuraLayer />
      <div className="relative flex flex-col px-4 py-5">
        <div className="mb-3.5 flex justify-center">
          <span className="rounded-full bg-black/[0.06] px-2.5 py-[3px] text-[10px] font-medium text-black/40 dark:bg-white/[0.08] dark:text-white/40">
            今天 14:32
          </span>
        </div>
        <div className="flex flex-col gap-3">
          {PREVIEW_MESSAGES.map((m, i) => (
            <div key={i} className={m.side === 'mine' ? 'self-end' : 'self-start'}>
              <PreviewRow app="wx" cfg={cfg} side={m.side} index={i} text={m.text} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#F4F5F7] text-black dark:bg-[#0E1014] dark:text-white"
      data-testid="peek-wx-theme"
    >
      <PeekPayNav title="主题" onBack={onBack} />

      {/* 顶部三 Tab（机主同款 iOS 分段胶囊：主题 / 气泡 / 自定义CSS，滑动小白丸指示） */}
      <div className="relative z-10 flex shrink-0 justify-center px-4 pb-1.5 pt-2">
        <div
          role="tablist"
          aria-label="装扮分类"
          className="flex w-full max-w-[320px] rounded-full bg-black/[0.055] p-[3px] dark:bg-white/[0.08]"
        >
          {([['theme', '主题'], ['bubble', '气泡'], ['css', '自定义CSS']] as const).map(([key, label]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`peek-dress-tab-${key}`}
                onClick={() => switchTab(key)}
                className="relative z-10 flex-1 rounded-full py-[6px] text-[13px] font-semibold leading-none"
              >
                {active ? (
                  <motion.span
                    layoutId="peek-dress-tab-pill"
                    className="absolute inset-0 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:ring-1 dark:ring-white/15"
                    transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                  />
                ) : null}
                <span className={`relative transition-colors ${active ? 'text-black/85 dark:text-white' : 'text-black/40 dark:text-white/45'}`}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 内容（共用一个滚动容器；切 Tab 轻淡入） */}
      <div ref={scrollRef} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-12 pt-2">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
        >
          {tab === 'theme' ? (
            <>
              {/* 1. 实时大预览 + 2. 选择主题（机主同款材质缩影卡） */}
              <div role="region" aria-label="主题实时预览">
                {livePreviewCard}
                <p className="mt-2 text-center text-[11.5px] font-medium leading-none text-black/40 dark:text-white/40">
                  实时预览 · {bubbleThemeLabel('wx', curTheme)}
                </p>
              </div>
              <div className="mt-4">
                <SectionLabel accent={meta.accent}>选择主题</SectionLabel>
                <div className="mt-2.5 grid grid-cols-2 gap-3" role="region" aria-label="界面主题">
                  {THEMES_OF_APP.wx.map((theme) => {
                    const selected = curTheme === theme;
                    return (
                      <button
                        key={theme}
                        type="button"
                        data-testid={`peek-bubble-theme-${theme}`}
                        aria-pressed={selected}
                        onClick={() => pickTheme(theme)}
                        className={`w-full rounded-[18px] bg-white p-2 pb-1.5 text-left ring-1 transition-all duration-200 active:scale-[0.98] dark:bg-[#1C1E23] ${
                          selected
                            ? 'ring-2'
                            : 'ring-black/[0.05] hover:-translate-y-[2px] hover:shadow-[0_6px_18px_rgba(17,24,39,0.07)] hover:ring-black/[0.12] dark:ring-white/[0.08] dark:hover:ring-white/16'
                        }`}
                        style={
                          selected
                            ? { ['--tw-ring-color' as string]: meta.accent, boxShadow: `0 6px 18px ${withAlpha(meta.accent, 0.13)}` }
                            : { boxShadow: '0 2px 10px rgba(17,24,39,0.04)' }
                        }
                      >
                        <div className="relative">
                          <ThemeMiniThumb theme={theme} accent={meta.accent} app="wx" />
                          {selected ? (
                            <span
                              className="absolute right-1.5 top-1.5 flex h-[16px] w-[16px] items-center justify-center rounded-full text-white ring-2 ring-white/95"
                              style={{ backgroundColor: meta.accent, boxShadow: '0 2px 6px rgba(0,0,0,0.20)' }}
                            >
                              <Check className="h-[9px] w-[9px]" strokeWidth={3.4} />
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center justify-center pb-[2px] pt-[7px]">
                          <span
                            className="truncate text-[12.5px] font-semibold leading-none text-black/85 dark:text-white/90"
                            style={selected ? { color: meta.accent } : undefined}
                          >
                            {bubbleThemeLabel('wx', theme)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : tab === 'bubble' ? (
            <div className="relative space-y-6">
              {/* 1. 实时预览 */}
              <div role="region" aria-label="实时预览">{livePreviewCard}</div>

              {/* 2. 气泡样式六格（BUBBLE_KIND_LABEL 同名 + KIND_CAPTIONS 副题） */}
              <div role="region" aria-label="气泡样式">
                <SectionLabel accent={meta.accent}>样式</SectionLabel>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {(Object.keys(BUBBLE_KIND_LABEL) as BubbleStyleKind[]).map((k) => {
                    const selected = appStyle.kind === k;
                    const previewCfg: BubbleStyleConfig = {
                      ...cfg,
                      wx: { kind: k, mineColor: appStyle.mineColor, theirsColor: appStyle.theirsColor },
                    };
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          patchAppStyle({ kind: k });
                          try {
                            navigator.vibrate?.(6);
                          } catch {
                            /* 震动不可用 */
                          }
                        }}
                        aria-pressed={selected}
                        data-testid={`peek-bubble-kind-${k}`}
                        className={`rounded-[22px] bg-white/60 p-2.5 text-left backdrop-blur-xl ring-1 transition-all active:scale-[0.97] dark:bg-white/[0.06] ${
                          selected
                            ? 'ring-[1.5px]'
                            : 'ring-black/[0.06] hover:ring-black/[0.12] dark:ring-white/[0.10] dark:hover:ring-white/16'
                        }`}
                        style={
                          selected
                            ? { ['--tw-ring-color' as string]: meta.accent, backgroundColor: withAlpha(meta.accent, 0.05) }
                            : undefined
                        }
                      >
                        <div className="relative mb-2.5 flex h-[54px] items-center justify-between gap-1.5 overflow-hidden rounded-full bg-black/[0.04] px-3 dark:bg-white/[0.05]">
                          <AuraLayer />
                          <PreviewBubble app="wx" cfg={previewCfg} side="theirs" index={0} className="!text-[11px]">
                            早呀
                          </PreviewBubble>
                          <PreviewBubble app="wx" cfg={previewCfg} side="mine" index={1} className="!text-[11px]">
                            {k === 'rainbow' ? '变啦' : '你好'}
                          </PreviewBubble>
                        </div>
                        <div className="flex items-center justify-between gap-2 px-1.5 pb-1">
                          <span className="min-w-0">
                            <span className="block text-[14px] font-semibold leading-tight">{BUBBLE_KIND_LABEL[k]}</span>
                            <span className="mt-[2px] block truncate text-[11px] leading-tight text-black/40 dark:text-white/40">
                              {KIND_CAPTIONS[k]}
                            </span>
                          </span>
                          {selected ? <Check className="h-4 w-4 shrink-0" strokeWidth={2.6} style={{ color: meta.accent }} aria-hidden="true" /> : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. 颜色（编辑目标分段胶囊 + 色珠 + HSL 滑条 + 基色板，机主同卡三分区） */}
              <div role="region" aria-label="自定义颜色">
                <SectionLabel accent={meta.accent}>颜色</SectionLabel>
                <div className={`mt-3 space-y-4 ${GLASS_CARD} p-4`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="relative flex rounded-full bg-black/[0.05] p-[3px] dark:bg-white/[0.08]">
                      {(['both', 'mine', 'theirs'] as const).map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setSide(k)}
                          aria-pressed={side === k}
                          className={`relative z-10 rounded-full px-3.5 py-[5px] text-[12px] font-semibold transition-colors ${
                            side === k ? 'text-black/80 dark:text-white' : 'text-black/45 dark:text-white/50'
                          }`}
                        >
                          {side === k ? (
                            <motion.span
                              layoutId="peek-bubble-color-side-pill"
                              className="absolute inset-0 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.12)] dark:bg-white/20 dark:ring-1 dark:ring-white/15"
                              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                            />
                          ) : null}
                          <span className="relative">{k === 'both' ? '一起' : k === 'mine' ? '我的' : 'TA的'}</span>
                        </button>
                      ))}
                    </div>
                    {hasCustomColor ? (
                      <button
                        type="button"
                        aria-label="恢复默认色"
                        onClick={resetColor}
                        className="flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11.5px] font-medium text-black/45 transition-colors active:bg-black/[0.06] dark:text-white/50 dark:active:bg-white/10"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        默认
                      </button>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="h-11 w-11 shrink-0 rounded-full ring-1 ring-black/[0.06] dark:ring-white/15"
                      style={{
                        background: currentColor ?? fallbackHex,
                        boxShadow: `inset 0 1px 2px rgba(255,255,255,0.4), 0 2px 6px ${withAlpha(currentColor ?? fallbackHex, 0.3)}`,
                      }}
                    />
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold leading-tight tabular-nums">
                        {(currentColor ?? fallbackHex).toUpperCase()}
                      </p>
                      <p className="mt-[2px] text-[11.5px] leading-tight text-black/40 dark:text-white/40">
                        {hasCustomColor ? '自定义颜色' : 'App 默认色'}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-2.5">
                    {(
                      [
                        {
                          label: '色相',
                          value: hsl.h,
                          max: 360,
                          thumbColor: hslToHex(hsl.h, Math.max(hsl.s, 70), 55),
                          track: 'linear-gradient(90deg, #FF0000, #FFFF00 17%, #00FF00 33%, #00FFFF 50%, #0000FF 67%, #FF00FF 83%, #FF0000)',
                          on: (h: number) => commitHsl(h, hsl.s, hsl.l),
                        },
                        {
                          label: '饱和',
                          value: hsl.s,
                          max: 100,
                          thumbColor: currentColor ?? fallbackHex,
                          track: `linear-gradient(90deg, ${hslToHex(hsl.h, 0, hsl.l)}, ${hslToHex(hsl.h, 100, hsl.l)})`,
                          on: (sat: number) => commitHsl(hsl.h, sat, hsl.l),
                        },
                        {
                          label: '明度',
                          value: hsl.l,
                          max: 100,
                          thumbColor: currentColor ?? fallbackHex,
                          track: `linear-gradient(90deg, #000000, ${hslToHex(hsl.h, hsl.s, 50)} 50%, #FFFFFF)`,
                          on: (l: number) => commitHsl(hsl.h, hsl.s, l),
                        },
                      ] as const
                    ).map((r) => (
                      <div key={r.label} className="flex items-center gap-2.5">
                        <span className="w-[28px] shrink-0 text-right text-[11px] font-medium text-black/35 dark:text-white/40">
                          {r.label}
                        </span>
                        <div className="min-w-0 flex-1">
                          <HslSlider label={r.label} value={r.value} max={r.max} thumbColor={r.thumbColor} trackBackground={r.track} onChange={r.on} />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-12 gap-[7px]" role="group" aria-label="预设颜色">
                    {PRESET_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`预设颜色 ${hex}`}
                        onClick={() => commitColor(hex)}
                        className={`relative h-[26px] rounded-full transition-transform active:scale-90 ${
                          currentColor === hex ? 'ring-[2.5px] ring-[#07C160] ring-offset-1 ring-offset-white dark:ring-offset-[#1C1E23]' : ''
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* 4. 收藏夹（保存当前装扮 / 应用 / 删除——只属于 TA 的微信） */}
              <div role="region" aria-label="我的气泡收藏夹">
                <div className="flex items-center justify-between">
                  <SectionLabel accent={meta.accent}>收藏夹</SectionLabel>
                  <button
                    type="button"
                    onClick={() => {
                      setNaming(true);
                      setNameDraft(`我的气泡 ${schemes.length + 1}`);
                    }}
                    className="shrink-0 rounded-full bg-black/[0.05] px-3 py-1.5 text-[12px] font-semibold transition active:scale-95 dark:bg-white/[0.08]"
                  >
                    存当前装扮
                  </button>
                </div>
                {naming ? (
                  <div className="mt-2.5 flex items-center gap-2 rounded-[14px] bg-white p-2.5 ring-1 ring-black/[0.06] dark:bg-[#1C1E23] dark:ring-white/[0.08]">
                    <input
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      placeholder="给这套气泡起个名字"
                      aria-label="装扮名字"
                      maxLength={16}
                      className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-black/25 dark:placeholder:text-white/25"
                    />
                    <button
                      type="button"
                      onClick={saveScheme}
                      className="shrink-0 rounded-full bg-[#07C160] px-3 py-1.5 text-[12.5px] font-semibold text-white transition active:scale-95"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setNaming(false)}
                      className="shrink-0 rounded-full bg-black/[0.05] px-3 py-1.5 text-[12.5px] font-medium transition active:scale-95 dark:bg-white/[0.08]"
                    >
                      取消
                    </button>
                  </div>
                ) : null}
                <div className="mt-2.5 space-y-2">
                  {schemes.length === 0 ? (
                    <p className="rounded-[14px] bg-white/60 px-4 py-5 text-center text-[12.5px] text-black/40 ring-1 ring-black/[0.05] dark:bg-white/[0.06] dark:text-white/40 dark:ring-white/[0.08]">
                      还没保存过装扮——调好样式与颜色后点「存当前装扮」
                    </p>
                  ) : (
                    schemes.map((sc) => {
                      const active = activeSchemeId === sc.id;
                      return (
                        <div
                          key={sc.id}
                          className={`flex items-center gap-3 rounded-[16px] bg-white px-3.5 py-3 ring-1 transition dark:bg-[#1C1E23] ${
                            active ? 'ring-2 ring-[#07C160]' : 'ring-black/[0.06] dark:ring-white/[0.08]'
                          }`}
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-black/[0.04] dark:bg-white/10" aria-hidden="true">
                            <Palette className="h-4 w-4" style={{ color: sc.style.mineColor ?? meta.accent }} strokeWidth={2} />
                          </span>
                          <button type="button" onClick={() => applyScheme(sc)} className="min-w-0 flex-1 text-left">
                            <span className="block truncate text-[14.5px] font-semibold">{sc.name}</span>
                            <span className="mt-0.5 block truncate text-[11.5px] text-black/40 dark:text-white/40">
                              {BUBBLE_KIND_LABEL[sc.style.kind]} · 使用中
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`删除 ${sc.name}`}
                            onClick={() => removeScheme(sc)}
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#FF3B30] transition active:scale-90"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={2.1} />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* ---------- 自定义CSS Tab：模板 + 编辑框 + 应用/清除（只 scope 进 TA 的手机） ---------- */
            <>
              <p className="pb-1.5 pt-1 text-[13px] font-semibold text-black/45 dark:text-white/50">模板</p>
              <div className="overflow-hidden rounded-[14px] bg-white dark:bg-[#1A1A1A]">
                {cssTemplates.map((tpl) => (
                  <div key={tpl.name} className="flex items-center gap-3 border-b border-black/[0.04] px-4 py-3 last:border-b-0 dark:border-white/[0.06]">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium">{tpl.name}</p>
                      <p className="mt-0.5 truncate text-[12px] text-black/40 dark:text-white/40">{tpl.desc}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCssDraft(tpl.css);
                        showToast('已载入模板，改完点「应用」生效');
                      }}
                      className="shrink-0 rounded-full bg-black/[0.05] px-3 py-1.5 text-[12.5px] font-medium transition active:scale-95 dark:bg-white/[0.08]"
                    >
                      用模板
                    </button>
                  </div>
                ))}
              </div>
              <p className="pb-1.5 pt-5 text-[13px] font-semibold text-black/45 dark:text-white/50">自定义 CSS</p>
              <textarea
                value={cssDraft}
                onChange={(e) => setCssDraft(e.target.value)}
                placeholder="写点 CSS，只在这台「TA 的手机」里生效…"
                aria-label="自定义 CSS 编辑框"
                className="h-[180px] w-full resize-none rounded-[14px] bg-white p-3.5 font-mono text-[12.5px] leading-relaxed outline-none ring-1 ring-black/[0.06] placeholder:text-black/25 dark:bg-[#1A1A1A] dark:text-white dark:ring-white/[0.08] dark:placeholder:text-white/25"
              />
              <div className="mt-3 flex gap-3">
                <button
                  type="button"
                  onClick={applyCss}
                  className="h-11 flex-1 rounded-[10px] bg-[#07C160] text-[15px] font-medium text-white transition active:brightness-95"
                >
                  应用
                </button>
                <button
                  type="button"
                  onClick={clearCss}
                  className="h-11 flex-1 rounded-[10px] bg-black/[0.05] text-[15px] font-medium transition active:bg-black/[0.08] dark:bg-white/[0.08] dark:active:bg-white/[0.12]"
                >
                  清除
                </button>
              </div>
            </>
          )}
        </motion.div>
      </div>
      {toastMsg ? <PayToast msg={toastMsg} /> : null}
    </div>
  );
}
