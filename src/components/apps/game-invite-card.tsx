'use client';

/**
 * v4.9.62 机主令「把邀请卡片美化一下，看我发给你的」：游戏邀请/同意卡统一换成
 * 微信小程序分享卡样式（对齐截图）——白底圆角卡、头排[游戏图标 + 灰色应用名]、
 * 黑色粗体标题、灰色正文语、蓝色状态行（房间号 · 点击进入）、细分割线、
 * 底部「小程序 · 情侣空间」脚注。发出方一侧的圆角收方（微信卡片语气）。
 *
 * 方向逻辑（机主令）：我邀请 AI/联机好友 → 卡由我发出（fromMe）；AI/好友邀请我 →
 * 由对方发出；同意后各方发一张同意卡（cardType='agree'）。
 */
export interface GameInviteCardVisual {
  gameKind: 'ddz' | 'jumpjump';
  /** invite=邀请卡 / agree=同意卡（默认 invite，旧卡无字段向后兼容） */
  cardType?: 'invite' | 'agree';
  /** 发出方名字（对方发的卡）/ 收件方名字（我发的邀请卡标题用「邀请XX」） */
  fromName?: string;
  toName?: string;
  note?: string;
  roomNo?: string;
  fromMe: boolean;
  onOpen: () => void;
  /** 宽度（SMS 侧 228 / 联机侧 232，默认 232） */
  width?: number;
}

export function GameInviteCardView({
  gameKind, cardType, fromName, toName, note, roomNo, fromMe, onOpen, width = 232,
}: GameInviteCardVisual) {
  const game = gameKind === 'ddz' ? '斗地主' : '跳一跳';
  const isAgree = cardType === 'agree';
  const who = (fromName || '好友').trim() || '好友';
  const to = (toName || '').trim();
  // 标题：邀请卡——对方发「XX邀请你玩」/ 我发「邀请XX玩」（收不到名字兜「来一局」）；
  // 同意卡——对方发「XX已加入房间」/ 我发「我已加入房间」
  const title = isAgree
    ? (fromMe ? `我已加入${game}房间` : `${who}已加入房间`)
    : (fromMe ? (to ? `邀请${to}玩${game}` : `来一局${game}`) : `${who}邀请你玩${game}`);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block overflow-hidden rounded-[10px] bg-white text-left shadow-[0_1px_4px_rgba(0,0,0,0.14)] transition-transform active:scale-[0.98] dark:bg-[#2C2C2E]"
      style={{ width }}
    >
      {/* 头排：游戏图标 + 灰色应用名 */}
      <div className="flex items-center gap-2 px-2.5 pt-2.5">
        <span
          className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] text-[17px] font-black text-white"
          style={{ background: 'linear-gradient(135deg, #4E8CF5 0%, #3B6FD4 100%)', boxShadow: '0 2px 6px rgba(59,111,212,0.32)' }}
          aria-hidden
        >
          {gameKind === 'ddz' ? '♠' : '♪'}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-neutral-400 dark:text-neutral-500">情侣空间 · {game}</span>
      </div>
      {/* 正文：黑粗标题 + 灰色邀请语 + 蓝色状态行 */}
      <div className="px-2.5 pb-2.5 pt-1.5">
        <div className="text-[16px] font-bold leading-snug text-neutral-900 dark:text-neutral-100">{title}</div>
        {note ? <div className="mt-0.5 line-clamp-2 text-[12.5px] leading-[1.45] text-neutral-500 dark:text-neutral-400">{note}</div> : null}
        <div className="mt-1.5 flex items-center gap-1 truncate text-[12.5px] font-medium text-[#1485EE]">
          {isAgree ? '已就座 · 点卡片回房间一起玩' : roomNo ? `房间 ${roomNo} · 点卡片直接进房间` : '房间开好了 · 点卡片直接进房间'}
        </div>
      </div>
      {/* 细分割线 + 小程序脚注 */}
      <div className="mt-auto border-t border-neutral-200/80 px-2.5 py-[7px] dark:border-neutral-700/70">
        <span className="flex items-center gap-1 text-[10.5px] text-neutral-400 dark:text-neutral-500">
          <span aria-hidden className="inline-block h-[11px] w-[11px] rounded-[3px] border border-neutral-300 dark:border-neutral-600" />
          小程序 · 情侣空间
        </span>
      </div>
    </button>
  );
}
