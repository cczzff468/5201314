'use client';

import { memo } from 'react';
import { peekAvatarFor } from '@/lib/phone-peek';
import { DefaultAvatar } from '@/components/apps/default-avatar';

/**
 * v4.9.94 查手机陌生人头像（机主令「所有查手机里面的陌生人的头像，你看看 X 论坛
 * 那些发帖子的人头像怎么弄的，查手机里面的头像就怎么弄」）：
 * TA 手机里出现的真人（微信好友/短信联系人/论坛网友/通话对象）一律按名字稳定哈希
 * 分到 AI 预生成的头像池一张（真人随手拍风为主，掺猫/狗/动漫/风景——论坛发帖人的真实构成；
 * 同名恒同图，刷新/重进不乱跳）。官方/服务号（银行/快递/验证码）不长人样——回落灰剪影。
 * TA 本人头像仍走 useTaAvatar（真实头像），机主头像走 ctx.ownerAvatar，不经本组件。
 */
export const PeekAvatar = memo(function PeekAvatar({
  name,
  size = 44,
  className = '',
  shape = 'circle',
  rounded,
}: {
  /** 陌生人名字（稳定哈希分图用；空串回落灰剪影） */
  name: string;
  size?: number;
  className?: string;
  shape?: 'circle' | 'square';
  /** 方形时调用方传圆角类（如 rounded-[9px]，微信风） */
  rounded?: string;
}) {
  const url = peekAvatarFor(name);
  if (!url) return <DefaultAvatar size={size} className={className} shape={shape} />;
  return (
    <div
      aria-hidden="true"
      className={`shrink-0 overflow-hidden bg-black/[0.06] dark:bg-white/10 ${
        shape === 'circle' ? 'rounded-full' : rounded ?? ''
      } ${className}`}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" draggable={false} loading="lazy" className="h-full w-full select-none object-cover" />
    </div>
  );
});
