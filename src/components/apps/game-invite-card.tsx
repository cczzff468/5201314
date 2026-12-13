'use client';

/**
 * v4.9.63 机主令「游戏卡片为什么没有变化，把游戏卡片变成我发给你的那样」：
 * 按截图重做——蓝渐变大卡（#4A7DFA→#3A6CE8）：左上白透图标容器（黑桃/音符）+
 * 粗体标题（跳一跳邀请/斗地主邀请）+ 副文案（邀请语），白色细分隔线，
 * 底栏深蓝紫（#5B6CE8）通条白字「点击进入房间」。
 * 方向逻辑（机主令）：我邀请 → 卡由我发（右侧）；对方邀请我 → 卡由对方发；
 * 同意后各方发同意卡（cardType='agree'，底栏「点击回到房间」）。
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
  // 标题固定「{game}邀请」模板（截图口径）；方向由聊天气泡侧别 + 副行表达：
  // 我发的邀请卡加副行「邀请XX一起玩」；同意卡的正文语本身就是表态
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block overflow-hidden text-left shadow-[0_6px_18px_rgba(58,108,232,0.35)] transition-transform active:scale-[0.98]"
      style={{
        width,
        borderRadius: 18,
        background: 'linear-gradient(180deg, #4A7DFA 0%, #3A6CE8 100%)',
      }}
    >
      {/* 上半区：图标容器 + 标题 + 副文案 */}
      <div className="flex items-start gap-2.5 px-3 pb-2.5 pt-3">
        <span
          className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-[13px] text-[21px] font-black text-white"
          style={{ background: 'rgba(255,255,255,0.18)' }}
          aria-hidden
        >
          {gameKind === 'ddz' ? '♠' : '♪'}
        </span>
        <span className="min-w-0 flex-1 pt-[1px]">
          <span className="block truncate text-[15.5px] font-black leading-snug text-white">{game}邀请</span>
          {!isAgree && to ? (
            <span className="mt-[1px] block truncate text-[11.5px] font-semibold text-white/75">邀请{to}一起玩</span>
          ) : null}
          {isAgree ? (
            <span className="mt-[1px] block truncate text-[11.5px] font-semibold text-white/75">
              {fromMe ? `${to || who}已收到邀请 · 我已加入房间` : `${who}已加入房间`}
            </span>
          ) : null}
          {note ? <span className="mt-[3px] line-clamp-2 text-[12px] leading-[1.4] text-white/90">{note}</span> : null}
        </span>
      </div>
      {/* 白色细分隔线 */}
      <div className="mx-3 h-px" style={{ background: 'rgba(255,255,255,0.25)' }} />
      {/* 底栏：深蓝紫通条 + 白字入口（截图口径：点击进入房间） */}
      <div
        className="flex items-center justify-center py-[9px]"
        style={{ background: 'linear-gradient(180deg, rgba(91,108,232,0.55) 0%, rgba(71,88,214,0.85) 100%)' }}
      >
        <span className="text-[13.5px] font-bold tracking-wide text-white">点击进入房间</span>
      </div>
    </button>
  );
}
