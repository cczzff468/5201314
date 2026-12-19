'use client';

/**
 * 反向查手机·请求弹窗（v4.9.104 机主令「查我手机的时候需要给我弹一个弹窗，xx想查你手机，
 * 下面他可以根据人设记忆上下文来说一句话，最下面是拒绝同意按钮」）：
 *
 * 机主（AI 恋人）主动请求远程查看你的手机时弹出——iOS 系统弹窗骨架（AppUpdateDialog 同款
 * 居中毛玻璃 Liquid Glass 卡，z-[92]，低于灵动岛通知 z-93）：
 * - 机主头像 + 标题「{TA}想查看你的手机」；
 * - TA 按人设/记忆/心情说的一句话（聊天气泡样式：TA 的口吻，灰底圆角）；
 * - 底部「拒绝 / 同意」两按钮（拒绝=描边灰；同意=蓝 #007AFF）；
 * - 45s 无响应自动按「拒绝」收尾（晾着 TA 也是一种回答）；
 * - 点遮罩不关闭：必须明确选一个（弹窗出现的时机由调度器守卫，不会骚扰）。
 */

import { useEffect, useState } from 'react';
import { useReversePeek } from '@/lib/ios/reverse-peek';
import { useUI } from '@/lib/ios/store';

/** 45s 无响应自动拒绝 */
const AUTO_DISMISS_MS = 45_000;

export default function ReversePeekRequestLayer() {
  const phase = useReversePeek((s) => s.phase);
  const session = useReversePeek((s) => s.session);
  const accept = useReversePeek((s) => s.accept);
  const decline = useReversePeek((s) => s.decline);
  const locked = useUI((s) => s.locked);
  const [entering, setEntering] = useState(false);

  const showing = phase === 'requesting' && !!session && !locked;

  // 入场动画（scale 弹入）
  useEffect(() => {
    if (!showing) {
      setEntering(false);
      return;
    }
    const r = window.requestAnimationFrame(() => setEntering(true));
    return () => window.cancelAnimationFrame(r);
  }, [showing]);

  // 45s 无响应自动拒绝（锁屏时暂停计时，解锁后重新起算——弹的是「TA 的请求」，锁屏里看不见）
  useEffect(() => {
    if (!showing) return undefined;
    const t = window.setTimeout(() => decline('timeout'), AUTO_DISMISS_MS);
    return () => window.clearTimeout(t);
  }, [showing, session?.id, decline]);

  if (!showing || !session) return null;

  const name = session.name;

  return (
    <div
      className="absolute inset-0 z-[92] flex items-center justify-center bg-black/30 px-8 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`${name}想查看你的手机`}
      data-testid="rp-request"
    >
      <div
        className={`w-full max-w-[300px] rounded-[24px] border border-white/50 bg-white/80 p-5 text-center shadow-[0_24px_60px_-12px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.6)] backdrop-blur-2xl transition-all duration-300 dark:border-white/[0.12] dark:bg-[#1C1E23]/90 ${
          entering ? 'scale-100 opacity-100' : 'scale-[0.92] opacity-0'
        }`}
      >
        {/* TA 头像（48px；无头像回落首字符） */}
        <div className="mx-auto h-12 w-12 overflow-hidden rounded-full bg-gradient-to-br from-[#FF9F0A] to-[#FF6B22] shadow-[0_8px_20px_-6px_rgba(255,120,40,0.5)]">
          {session.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- 联系人头像为本地 dataURL/链接，无 next/image 优化收益
            <img src={session.avatar} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[20px] font-semibold text-white">
              {name.slice(0, 1)}
            </span>
          )}
        </div>

        <p className="mt-2.5 text-[16px] font-semibold leading-6">{name}想查看你的手机</p>
        <p className="mt-0.5 text-[11.5px] text-muted-foreground">远程操控期间你可以随时夺回</p>

        {/* TA 按人设说的一句话（聊天气泡样式） */}
        {session.line ? (
          <div className="mt-3 rounded-[14px] bg-black/[0.055] px-3.5 py-2.5 dark:bg-white/[0.08]" data-testid="rp-request-line">
            <p className="text-left text-[13.5px] leading-relaxed">
              <span className="mr-1 text-muted-foreground">{name}：</span>
              {session.line}
            </p>
          </div>
        ) : null}

        {/* 拒绝 / 同意 */}
        <div className="mt-4 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => decline('declined')}
            aria-label="拒绝"
            data-testid="rp-request-decline"
            className="h-10 flex-1 rounded-full border border-black/10 text-[14px] text-muted-foreground transition-colors active:bg-muted/60 dark:border-white/15"
          >
            拒绝
          </button>
          <button
            type="button"
            onClick={accept}
            aria-label="同意"
            data-testid="rp-request-accept"
            className="h-10 flex-1 rounded-full bg-[#007AFF] text-[14px] font-medium text-white shadow-[0_6px_16px_rgba(0,122,255,0.28)] transition-all active:scale-[0.98] active:opacity-80"
          >
            同意
          </button>
        </div>
      </div>
    </div>
  );
}
