'use client';

/**
 * ClawBot 接入 · 二维码主视觉（v2.6 机主令「二维码卡升级为主视觉」，微信/QQ 接入页共用）：
 * - 白色码牌：padding 12px + rounded-16px + 蓝调柔光（0 10px 30px rgba(74,158,245,.25)）；
 * - 码心嵌头像：当前已选角色的头像以白框小圆绝对居中盖在二维码中心
 *   （overlay 直径 40px ≈ 码宽 21.5% ≤ 22% 上限，不破扫码容错）；
 * - 呼吸光环：码牌外一圈 rounded-full 细环 + 弥散柔光缓慢呼吸
 *   （prefers-reduced-motion 时静止不动）；
 * - dim/overlay：接入进行中压暗二维码 + 蒙层转圈等由调用方按各通道状态机传入。
 * 仅展示组件：不含任何轮询/状态逻辑（逻辑零改动，纯视觉层）。
 */
import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

/** 呼吸光环动画（类名唯一不外泄；reduced-motion 时禁用动画只留静态环） */
const QR_HERO_STYLE =
  '@keyframes clawbotQrHalo{0%,100%{transform:scale(.97);opacity:.5}50%{transform:scale(1.05);opacity:.14}}' +
  '.clawbot-qr-halo,.clawbot-qr-glow{animation:clawbotQrHalo 3.2s ease-in-out infinite}' +
  '@media (prefers-reduced-motion:reduce){.clawbot-qr-halo,.clawbot-qr-glow{animation:none}}';

export function QrHero({
  testId,
  imgTestId,
  src,
  alt,
  dim = false,
  overlay = null,
  avatar,
}: {
  /** 码牌容器 data-testid（QQ 流沿用 qq-bot-qr-box） */
  testId?: string;
  /** 二维码图片 data-testid（微信流沿用 wx-ilink-qr-img） */
  imgTestId?: string;
  /** 二维码 dataURL；null = 生成中（码牌内转圈） */
  src: string | null;
  alt: string;
  /** 压暗二维码（接入进行中 / 已过期等态） */
  dim?: boolean;
  /** 盖在二维码之上的浮层（如接入确认中的蒙层转圈） */
  overlay?: ReactNode;
  /** 码心头像（当前已选角色；不传则不嵌） */
  avatar?: ReactNode;
}) {
  return (
    <div className="relative mx-auto grid aspect-square w-[min(210px,100%)] place-items-center">
      <style>{QR_HERO_STYLE}</style>
      {/* 呼吸光环：弥散柔光 + 细环（reduced-motion 静止） */}
      <span
        className="clawbot-qr-glow pointer-events-none absolute -inset-4 rounded-full bg-[#4A9EF5]/20 blur-2xl dark:bg-[#4A9EF5]/25"
        aria-hidden="true"
      />
      <span
        className="clawbot-qr-halo pointer-events-none absolute -inset-2 rounded-full border-2 border-[#4A9EF5]/40 dark:border-[#4A9EF5]/35"
        aria-hidden="true"
      />
      {/* 白色码牌：白框 + 蓝调柔光（白底恒定——二维码扫码对比度不受深色主题影响） */}
      <div
        data-testid={testId}
        className="relative grid h-full w-full place-items-center overflow-hidden rounded-[16px] bg-white p-3 shadow-[0_10px_30px_rgba(74,158,245,0.25)] ring-1 ring-black/[0.04] dark:shadow-[0_10px_30px_rgba(74,158,245,0.18)]"
      >
        {src ? (
          <img
            src={src}
            alt={alt}
            data-testid={imgTestId}
            draggable={false}
            className={`h-full w-full object-contain ${dim ? 'opacity-30' : ''}`}
          />
        ) : (
          <Loader2 className="h-7 w-7 animate-spin text-[#4A9EF5]/60" strokeWidth={2} aria-hidden="true" />
        )}
        {overlay}
        {/* 码心头像：白框小圆绝对居中（≤22% 码宽，不破扫码） */}
        {avatar ? (
          <span
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full bg-white shadow-[0_2px_10px_rgba(24,24,27,0.18)] ring-2 ring-white"
          >
            {avatar}
          </span>
        ) : null}
      </div>
    </div>
  );
}
