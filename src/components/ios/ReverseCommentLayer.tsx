'use client';

/**
 * 反向查手机·实时点评气泡层（v4.9.105 机主令「让TA操控时对你发实时点评消息，
 * 弹窗，然后聊天界面显示」）：
 *
 * 机主（TA）远程操控凡凡手机期间，操控引擎每做完一步就把 TA 预写在该步的
 * comment（对凡凡说的一句实时点评——吃醋质问/吐槽/夸/撒娇/阴阳怪气）推到
 * useReverseComments——本组件把它弹在灵动岛正下方（微信风气泡：TA 头像 +
 * 白色气泡），最多叠 2 条、逐条 7s 自动落下；
 * 同一句话同时真实落进微信和 TA 的聊天记录（reverse-peek.ts deliverComment，
 * role=peer 未读）——操控结束打开微信，TA 边操控边说的话全都在。
 *
 * 层级 z-[80]：高于 App 窗口（z-40）与操控拦截层（z-[42]，手被借走），
 * 低于操控岛（z-[82]）与请求弹窗（z-[92]）；pointer-events-none——
 * 点评只是「TA 在对你说话」，永远不挡夺回入口（岛/拦截层照常可点）。
 */

import { AnimatePresence, motion } from 'framer-motion';
import { useReversePeek, useReverseComments } from '@/lib/ios/reverse-peek';
import { ISLAND_TOP } from '@/lib/ios/island-stack';

/** 岛小窗高度 33px + 间距 12px —— 气泡紧跟岛正下方 */
const BUBBLE_TOP = ISLAND_TOP + 33 + 12;

export default function ReverseCommentLayer() {
  const phase = useReversePeek((s) => s.phase);
  const comments = useReverseComments((s) => s.list);
  if (phase !== 'controlling' || comments.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed left-1/2 z-[80] w-[330px] -translate-x-1/2 space-y-1.5"
      style={{ top: BUBBLE_TOP }}
      aria-live="polite"
      data-testid="rp-comment-layer"
    >
      <AnimatePresence initial={false}>
        {comments.map((c) => (
          <motion.div
            key={c.id}
            data-testid="rp-comment"
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97, transition: { duration: 0.22 } }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="flex items-start gap-1.5"
          >
            {/* TA 头像（28px；无头像回落首字符） */}
            <span className="mt-0.5 h-7 w-7 shrink-0 overflow-hidden rounded-full ring-1 ring-black/5">
              {c.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element -- 本地联系人头像，无 next/image 优化收益
                <img src={c.avatar} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FF9F0A] to-[#FF6B22] text-[12px] font-semibold text-white">
                  {c.name.slice(0, 1)}
                </span>
              )}
            </span>
            {/* 微信来消息同款白气泡（带小尾巴；深色模式同微信深色气泡） */}
            <div className="relative max-w-[268px] rounded-[13px] rounded-tl-[4px] bg-white px-3 py-2 shadow-[0_8px_24px_-6px_rgba(0,0,0,0.25)] ring-1 ring-black/[0.04] dark:bg-[#2C2C2E] dark:ring-white/[0.06]">
              <p className="text-left text-[13px] leading-[1.45] text-[#111111] dark:text-white/90">
                {c.text}
              </p>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
