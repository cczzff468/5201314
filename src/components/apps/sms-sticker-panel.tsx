'use client';

/**
 * 信息端表情面板（输入栏表情按钮弹出；Task 8 信息端接入用户表情发送）：
 * - 常用表情：微信同款内置小表情网格（BUILTIN_WX_STICKERS，8 列 / 28px 小图），点选把 [名字]
 *   文字代码插入输入框光标处（可与文字混排一起发送；气泡里由 InlineEmojiText app="sms"
 *   还原成小表情图，见 lib/ios/emoji-codes.ts 的 sms 代码表）——面板保持开着可连点多个
 * - 收藏表情：大表情网格（chat.tsx 的 smsStickers()：微信库全量 + QQ 用户收藏合并，与 AI
 *   发表情同库），点选直接发送一条 kind='sticker' 表情包消息（AI 上下文存档为
 *   [发送了表情：XX] 并据此回复）；官方小表情已在上方区域，这里过滤掉防重复
 * - 毛玻璃容器与 SmsPlusPanel 同配方（border-t + bg-white/60 + backdrop-blur-2xl，
 *   底部安全区 padding）；出现/消失 0.2s 过渡由宿主的 AnimatePresence + 本组件 motion 驱动
 */
import { motion } from 'framer-motion';
import { BUILTIN_WX_STICKERS } from '@/lib/ios/builtin-stickers';
import { isOfficialEmojiSticker, type Sticker } from '@/lib/ios/stickers';

export function SmsStickerPanel({
  stickers,
  onInsertCode,
  onSendSticker,
}: {
  /** 信息端可用大表情全集（chat.tsx 的 smsStickers()：微信库全量 + QQ 收藏合并） */
  stickers: Sticker[];
  /** 内置小表情点选：把 [名字] 文字代码插入输入框光标处（面板保持开着） */
  onInsertCode: (name: string) => void;
  /** 收藏表情点选：直接发送一条 kind='sticker' 表情包消息 */
  onSendSticker: (s: Sticker) => void;
}) {
  // 官方小表情（groupId=builtin 的内置项）已在「常用表情」区展示，这里只留收藏大表情
  // （用户在微信/QQ 添加的 + 内置表情包大贴纸），避免 109 张小表情在两个区重复刷屏
  const collected = stickers.filter((s) => !isOfficialEmojiSticker(s));
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 12 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      role="region"
      aria-label="表情面板"
      data-testid="sms-sticker-panel"
      className="z-20 shrink-0 border-t border-white/60 bg-white/60 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.06]"
    >
      <div className="max-h-[260px] overflow-y-auto px-3 pt-3">
        {/* 常用表情：内置小表情（微信同套 [名字] 代码，点选插入输入框） */}
        <p className="px-1 text-[12px] font-medium text-black/40 dark:text-white/40">常用表情</p>
        <div className="mt-1 grid grid-cols-8 gap-x-1 gap-y-0.5">
          {BUILTIN_WX_STICKERS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-label={`插入表情 ${s.meaning}`}
              data-testid={`sms-emoji-${s.meaning}`}
              onClick={() => onInsertCode(s.meaning)}
              className="flex min-h-[44px] w-full items-center justify-center rounded-[8px] transition-colors active:bg-black/[0.06] dark:active:bg-white/[0.08]"
            >
              <img
                src={s.url}
                alt={s.meaning}
                aria-label={s.meaning}
                className="h-[28px] w-[28px] select-none object-contain"
                draggable={false}
                loading="lazy"
              />
            </button>
          ))}
        </div>
        {/* 收藏表情：大表情直发（与 AI 发表情同库；微信/QQ 里添加的表情三端共用） */}
        <p className="mt-2 px-1 text-[12px] font-medium text-black/40 dark:text-white/40">收藏表情</p>
        {collected.length === 0 ? (
          <p className="px-1 pb-1.5 pt-1.5 text-[12px] leading-[1.6] text-black/35 dark:text-white/35">
            在微信或 QQ 里添加的表情包会出现在这里，点选直接发送
          </p>
        ) : (
          <div className="mt-1 grid grid-cols-4 gap-1.5 pb-1.5">
            {collected.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={s.meaning ? `发送表情 ${s.meaning}` : '发送表情'}
                data-testid={`sms-collected-${s.id}`}
                onClick={() => onSendSticker(s)}
                className="flex min-h-[64px] w-full items-center justify-center rounded-[10px] p-1 transition-colors active:bg-black/[0.06] dark:active:bg-white/[0.08]"
              >
                <img
                  src={s.url}
                  alt={s.meaning || '表情'}
                  className="max-h-[64px] max-w-full select-none object-contain"
                  draggable={false}
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
