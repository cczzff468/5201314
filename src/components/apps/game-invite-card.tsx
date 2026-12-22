'use client';

/**
 * v4.9.64 机主令「邀请卡片再美化：欢乐斗地主→cove斗地主、欢乐跳一跳→cove跳一跳、
 * 左下角小程序删除、提示变一下」：微信小程序分享卡精装版——
 * 白卡 + 头排渐变圆图标/cove 灰应用名 + 黑粗主文案 + 蓝色状态行（v2 文案：就差你了/已就座）+
 * 游戏预览区（蓝桌 + 金字 COVE·游戏名 + 房主头像/等待就位三座位 + 橙金「马上加入」按钮）。
 * 小程序脚注整行删除（卡片以预览区收底）；圆角/阴影/描边全面精修。
 * 方向语义沿用：我邀请 → 卡由我发；对方邀请 → 卡由对方发；同意卡（agree）胶囊「回到房间」。
 * v4.9.65 五子棋（琥珀木纹徽）同卡型；v4.9.66 你画我猜（青绿画笔徽）替真心话大冒险徽；
 * v4.9.70 谁是卧底（墨灰徽 · 「匿」字）。
 */
import type { GameCardKind, GameKindId } from '@/lib/games/game-kinds';
import { gameCardKindName, gameKindName } from '@/lib/games/game-kinds';

export interface GameInviteCardVisual {
  gameKind: GameCardKind;
  /** invite=邀请卡 / agree=同意卡（默认 invite，旧卡无字段向后兼容） */
  cardType?: 'invite' | 'agree';
  /** 发出方名字（邀请卡=邀请人/房主；同意卡=表态人） */
  fromName?: string;
  toName?: string;
  note?: string;
  roomNo?: string;
  fromMe: boolean;
  onOpen: () => void;
  /** 宽度（SMS 侧 228 / 联机侧 232，默认 232） */
  width?: number;
}

/** 预览区座位：房主（首字头像）/ 等待就位（蓝底加号） */
function SeatSlot({ host, label, initial }: { host?: boolean; label: string; initial?: string }) {
  const face = host
    ? (
      <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-white text-[13px] font-bold text-[#2f6bdf] shadow-[0_2px_6px_rgba(20,40,80,0.35)] ring-2 ring-white">
        {(initial || '主').slice(0, 1)}
      </span>
    ) : (
      <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#5b9bea] text-[15px] font-black leading-none text-white shadow-[0_2px_6px_rgba(20,40,80,0.35)] ring-2 ring-white">＋</span>
    );
  return (
    <div className="flex flex-col items-center gap-[3px]">
      {face}
      <span className="max-w-[54px] truncate text-[8px] font-medium text-white/95">{label}</span>
    </div>
  );
}

export function GameInviteCardView({
  gameKind, cardType, fromName, toName, note, roomNo, fromMe, onOpen, width = 232,
}: GameInviteCardVisual) {
  // v4.9.104 两款本地新游戏的专属卡面（机主令「邀请卡专属卡面」）：
  // 海龟汤 = 深夜汤馆（汤锅+蒸汽+金字招牌）；成语接龙 = 宣纸墨宝（印章+大字+连笔）
  if (gameKind === 'turtlesoup') return <SoupInviteFace {...{ cardType, fromName, toName, note, roomNo, fromMe, onOpen, width }} />;
  if (gameKind === 'idiom') return <IdiomInviteFace {...{ cardType, fromName, toName, note, roomNo, fromMe, onOpen, width }} />;
  const game = gameKindName(gameKind);
  const isAgree = cardType === 'agree';
  const who = (fromName || '好友').trim() || '好友';
  const to = (toName || '').trim();
  // 房主（邀请人）：邀请卡=fromName；同意卡=原邀请人（我同意 → 对方；对方同意 → 我）
  const hostName = isAgree ? (fromMe ? who : (to || who)) : who;
  // 主文案（黑粗两行内）：note 优先，回落口径
  const mainText = isAgree
    ? (note?.trim() || `收到！我已经进${game}房间了，就等你开局！`)
    : (note?.trim() || `房已开好！${game}好友局就差你了，速来！`);
  // v4.9.64 机主令「提示变一下」：状态行新文案（旧「成员正在加入」）
  const statusText = isAgree
    ? (roomNo ? `${who} 已就座 · 点击卡片回到房间 ${roomNo}` : `${who} 已就座 · 点击卡片回到房间`)
    : (roomNo ? `房间 ${roomNo} · 就差你了，点击卡片入座` : '就差你了 · 点击卡片入座');
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block overflow-hidden bg-white text-left transition-transform active:scale-[0.98]"
      style={{
        width,
        borderRadius: 14,
        border: '1px solid rgba(15,40,80,0.07)',
        boxShadow: '0 2px 6px rgba(40,60,100,0.10), 0 10px 24px rgba(40,60,100,0.14)',
      }}
    >
      {/* 头排：圆游戏图标 + cove 应用名（灰） */}
      <div className="flex items-center gap-1.5 px-3 pt-2.5">
        <span
          className="grid h-[21px] w-[21px] shrink-0 place-items-center rounded-full text-[10.5px] font-black text-white"
          style={{
            background: gameKind === 'gomoku'
              ? 'linear-gradient(135deg,#e2b06a 0%,#8a5a22 100%)'
              : gameKind === 'drawguess'
                ? 'linear-gradient(135deg,#34d399 0%,#0d9488 100%)'
                : gameKind === 'ddz'
                  ? 'linear-gradient(135deg,#3f83ec 0%,#2458c2 100%)'
                  : gameKind === 'undercover'
                    ? 'linear-gradient(135deg,#6b7280 0%,#374151 100%)'
                    : 'linear-gradient(135deg,#57a0f0 0%,#2f6bdf 100%)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 1px 3px rgba(36,88,194,0.35)',
          }}
          aria-hidden
        >
          {gameKind === 'ddz' ? '♠' : gameKind === 'jumpjump' ? '♪' : gameKind === 'gomoku' ? '◎' : gameKind === 'undercover' ? '匿' : '✎'}
        </span>
        <span className="truncate text-[10.5px] font-medium text-[#8b93a1]">cove{game}</span>
      </div>
      {/* 主文案（黑粗） + 蓝状态行（v2 新提示） */}
      <div className="line-clamp-2 px-3 pt-1.5 text-[13.5px] font-bold leading-[1.38] text-[#15181d]">{mainText}</div>
      <div className="flex items-center gap-1 truncate px-3 pt-[3px] text-[11px] font-medium text-[#576b95]">
        <span className="h-[5px] w-[5px] shrink-0 rounded-full bg-[#576b95]/70" aria-hidden />
        {statusText}
      </div>
      {/* 游戏预览区：蓝桌 + 金字 COVE logo + 三座位 + 橙金按钮（v4.9.64 精装：顶部光晕+桌面高光） */}
      <div
        className="relative mx-2.5 mt-2 overflow-hidden rounded-[11px]"
        style={{
          height: 100,
          background: 'radial-gradient(ellipse at 50% 22%, #8cc2f5 0%, #5290e0 44%, #2f6bdf 100%)',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.5), inset 0 -14px 22px rgba(16,48,110,0.22)',
        }}
      >
        {/* 桌面高光（毛玻璃牌桌质感） */}
        <div
          className="pointer-events-none absolute inset-x-0 top-[30px] bottom-[26px]"
          style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.04) 100%)' }}
          aria-hidden
        />
        {/* 金字 logo：COVE · 游戏名（截图「欢乐斗地主」立体金字 → cove 品牌字） */}
        <div className="absolute inset-x-0 top-[7px] flex flex-col items-center leading-none" aria-hidden>
          <span className="text-[8px] font-black tracking-[5px]" style={{ color: '#bfe0ff', textShadow: '0 1px 2px rgba(18,52,120,0.45)' }}>COVE</span>
          <span className="mt-[2px] text-[12px] font-black tracking-[2px]" style={{ color: '#ffe9a8', textShadow: '0 1px 0 #e0a93e, 0 2px 3px rgba(110,70,0,0.45)' }}>{game}</span>
        </div>
        <div className="absolute inset-x-0 top-[36px] flex items-start justify-center gap-5">
          <SeatSlot host label={roomNo ? `房号 ${roomNo}` : '房主'} initial={hostName} />
          <SeatSlot label="等待就位" />
          <SeatSlot label="等待就位" />
        </div>
        <div className="absolute inset-x-0 bottom-[8px] flex justify-center">
          <span
            className="rounded-full px-6 py-[4px] text-[12px] font-bold text-[#7a4a12]"
            style={{
              background: 'linear-gradient(180deg,#ffd76a 0%,#f7a938 100%)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.65), 0 3px 8px rgba(90,50,10,0.35)',
            }}
          >
            {isAgree ? '回到房间' : '马上加入'}
          </span>
        </div>
      </div>
      {/* v4.9.64 机主令「左下角的小程序删除」：小程序脚注整行移除，卡片以预览区收底（pb 留呼吸空间） */}
      <div className="h-2" />
    </button>
  );
}

/** ---------------- v4.9.104 海龟汤专属卡面：深夜汤馆 ---------------- */
function SoupInviteFace(props: Omit<GameInviteCardVisual, 'gameKind'>) {
  const { cardType, fromName, toName, note, roomNo, fromMe, onOpen, width = 232 } = props;
  const isAgree = cardType === 'agree';
  const who = (fromName || '好友').trim() || '好友';
  const mainText = isAgree
    ? (note?.trim() || `收到！这就去喝你炖的汤，点卡片一起开锅！`)
    : (note?.trim() || `${who} 炖了一锅新汤等你来揭底，点卡片进店喝汤！`);
  const statusText = toName?.trim() ? `邀 ${toName.trim()} 一起推理` : '点卡片 · 汤已上桌';
  void roomNo;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block overflow-hidden bg-white text-left transition-transform active:scale-[0.98]"
      style={{ width, borderRadius: 14, border: '1px solid rgba(15,40,80,0.07)', boxShadow: '0 2px 6px rgba(40,60,100,0.10), 0 10px 24px rgba(40,60,100,0.14)' }}
      data-testid="soup-invite-card"
    >
      {/* 头排：汤碗圆徽 + 汤馆名 */}
      <div className="flex items-center gap-1.5 px-3 pt-2.5">
        <span
          className="grid h-[21px] w-[21px] shrink-0 place-items-center rounded-full text-[11px] font-black text-[#ffd76b]"
          style={{ background: 'linear-gradient(135deg,#3b4d78 0%,#1a2338 100%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.25), 0 1px 3px rgba(20,30,60,0.4)' }}
          aria-hidden
        >汤</span>
        <span className="truncate text-[10.5px] font-medium text-[#8b93a1]">cove海龟汤</span>
      </div>
      <div className="line-clamp-2 px-3 pt-1.5 text-[13.5px] font-bold leading-[1.38] text-[#15181d]">{mainText}</div>
      <div className="flex items-center gap-1 truncate px-3 pt-[3px] text-[11px] font-medium text-[#576b95]">
        <span className="h-[5px] w-[5px] shrink-0 rounded-full bg-[#576b95]/70" aria-hidden />
        {statusText}
      </div>
      {/* 汤馆预览区：深夜蓝 + 汤锅 + 蒸汽 + 金字 */}
      <div
        className="relative mx-2.5 mt-2 overflow-hidden rounded-[11px]"
        style={{ height: 100, background: 'radial-gradient(ellipse at 50% 80%, #3b4d78 0%, #232f4d 55%, #141a2c 100%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18)' }}
      >
        <div className="absolute inset-x-0 top-[7px] flex flex-col items-center leading-none" aria-hidden>
          <span className="text-[8px] font-black tracking-[5px] text-[#bfc9e8]">COVE·汤馆</span>
          <span className="mt-[2px] text-[12px] font-black tracking-[3px]" style={{ color: '#ffe9a8', textShadow: '0 1px 0 #b8860b, 0 2px 4px rgba(0,0,0,0.5)' }}>海龟汤</span>
        </div>
        {/* 蒸汽 + 汤锅 */}
        <svg viewBox="0 0 232 100" className="absolute inset-0 h-full w-full" aria-hidden>
          <path d="M108 46 C106 38 110 32 108 26" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity="0.5">
            <animate attributeName="opacity" values="0.2;0.65;0.2" dur="2.6s" repeatCount="indefinite" />
          </path>
          <path d="M118 48 C122 40 116 34 120 26" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity="0.45">
            <animate attributeName="opacity" values="0.6;0.2;0.6" dur="3.1s" repeatCount="indefinite" />
          </path>
          <path d="M127 46 C124 40 130 34 126 28" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" fill="none" opacity="0.4">
            <animate attributeName="opacity" values="0.3;0.55;0.3" dur="2.2s" repeatCount="indefinite" />
          </path>
          <ellipse cx="117" cy="58" rx="34" ry="3.5" fill="#00000055" />
          <path d="M86 42 C86 58 98 64 117 64 C136 64 148 58 148 42 Z" fill="#2b3550" stroke="#8f9cb8" strokeWidth="1" />
          <ellipse cx="117" cy="44" rx="29" ry="3" fill="#ffd76b" opacity="0.85" />
          <rect x="90" y="34" width="54" height="8" rx="4" fill="#a8b4cc" />
          <rect x="81" y="44" width="8" height="3.5" rx="1.75" fill="#8f9cb8" />
          <rect x="145" y="44" width="8" height="3.5" rx="1.75" fill="#8f9cb8" />
          {/* 问号汤勺 */}
          <text x="178" y="54" fontSize="26" fontWeight="900" fill="#ffd76b" opacity="0.9" textAnchor="middle">?</text>
        </svg>
        <div className="absolute inset-x-0 bottom-[8px] flex justify-center">
          <span
            className="rounded-full px-6 py-[4px] text-[12px] font-bold text-[#5b3a12]"
            style={{ background: 'linear-gradient(180deg,#ffd76a 0%,#f7a938 100%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.65), 0 3px 8px rgba(0,0,20,0.4)' }}
          >
            {isAgree ? '一起开锅' : '进店喝汤'}
          </span>
        </div>
      </div>
      <div className="h-2" />
    </button>
  );
}

/** ---------------- v4.9.104 成语接龙专属卡面：宣纸墨宝 ---------------- */
function IdiomInviteFace(props: Omit<GameInviteCardVisual, 'gameKind'>) {
  const { cardType, fromName, toName, note, roomNo, fromMe, onOpen, width = 232 } = props;
  const isAgree = cardType === 'agree';
  const who = (fromName || '好友').trim() || '好友';
  const mainText = isAgree
    ? (note?.trim() || `接招！这就来跟你连一局，点卡片开局！`)
    : (note?.trim() || `${who} 摆好了一副成语接龙，就等你落笔，点卡片开局！`);
  const statusText = toName?.trim() ? `邀 ${toName.trim()} 对弈一局` : '点卡片 · 笔墨已备好';
  void roomNo;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block overflow-hidden bg-white text-left transition-transform active:scale-[0.98]"
      style={{ width, borderRadius: 14, border: '1px solid rgba(15,40,80,0.07)', boxShadow: '0 2px 6px rgba(40,60,100,0.10), 0 10px 24px rgba(40,60,100,0.14)' }}
      data-testid="idiom-invite-card"
    >
      {/* 头排：印章徽 + 名 */}
      <div className="flex items-center gap-1.5 px-3 pt-2.5">
        <span
          className="grid h-[21px] w-[21px] shrink-0 place-items-center rounded-[6px] text-[11px] font-black text-[#f7f1e3]"
          style={{ background: 'linear-gradient(135deg,#b03a2e 0%,#7c261c 100%)', boxShadow: '0 1px 3px rgba(90,30,20,0.4)' }}
          aria-hidden
        >接</span>
        <span className="truncate text-[10.5px] font-medium text-[#8b93a1]">cove成语接龙</span>
      </div>
      <div className="line-clamp-2 px-3 pt-1.5 text-[13.5px] font-bold leading-[1.38] text-[#15181d]">{mainText}</div>
      <div className="flex items-center gap-1 truncate px-3 pt-[3px] text-[11px] font-medium text-[#8a6d3b]">
        <span className="h-[5px] w-[5px] shrink-0 rounded-full bg-[#8a6d3b]/70" aria-hidden />
        {statusText}
      </div>
      {/* 宣纸预览区：米黄纸 + 大字成语 + 朱印 */}
      <div
        className="relative mx-2.5 mt-2 overflow-hidden rounded-[11px]"
        style={{
          height: 100,
          background: 'linear-gradient(180deg,#f7f1e3 0%,#efe6d2 70%,#e6dabf 100%)',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.8), inset 0 -10px 18px rgba(140,110,60,0.10)',
        }}
      >
        {/* 淡格线（宣纸感） */}
        <svg viewBox="0 0 232 100" className="absolute inset-0 h-full w-full opacity-[0.16]" aria-hidden>
          {Array.from({ length: 8 }, (_, i) => <line key={'v' + i} x1={29 * (i + 1)} y1="0" x2={29 * (i + 1)} y2="100" stroke="#8a6d3b" strokeWidth="0.7" />)}
          {Array.from({ length: 4 }, (_, i) => <line key={'h' + i} x1="0" y1={25 * (i + 1)} x2="232" y2={25 * (i + 1)} stroke="#8a6d3b" strokeWidth="0.7" />)}
        </svg>
        {/* 大字：「接」「龙」并列（笔触阴影） */}
        <div className="absolute inset-x-0 top-[18px] flex justify-center gap-3" aria-hidden>
          {['接', '龙'].map((c) => (
            <span key={c} className="text-[34px] font-black leading-none text-[#2b2620]" style={{ textShadow: '2px 2px 0 rgba(176,58,46,0.28)' }}>{c}</span>
          ))}
        </div>
        {/* 首字提示（虚线圈「一」——经典起手） */}
        <span className="absolute left-[26px] top-[16px] grid h-[30px] w-[30px] place-items-center rounded-lg border-2 border-dashed border-[#b03a2e]/60 text-[16px] font-black text-[#b03a2e]" aria-hidden>一</span>
        {/* 朱印 */}
        <span className="absolute bottom-[16px] right-[20px] grid h-[26px] w-[26px] rotate-[8deg] place-items-center rounded-[6px] bg-[#b03a2e] text-[10px] font-black leading-tight text-[#f7f1e3] shadow" aria-hidden>接龙<br />对弈</span>
        {/* 毛笔 */}
        <svg viewBox="0 0 60 100" className="absolute right-[54px] top-[10px] h-[80px] w-[48px] rotate-[24deg]" aria-hidden>
          <rect x="26" y="6" width="8" height="52" rx="3" fill="#8a5a22" />
          <path d="M30 58 C33 66 33 72 30 82 C27 72 27 66 30 58 Z" fill="#2b2620" />
          <rect x="24" y="2" width="12" height="7" rx="2" fill="#c9a15e" />
        </svg>
        <div className="absolute inset-x-0 bottom-[8px] flex justify-center">
          <span
            className="rounded-full px-6 py-[4px] text-[12px] font-bold text-[#f7f1e3]"
            style={{ background: 'linear-gradient(180deg,#c04a3e 0%,#8a2a1e 100%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 3px 8px rgba(90,30,20,0.4)' }}
          >
            {isAgree ? '落笔应战' : '执笔开局'}
          </span>
        </div>
      </div>
      <div className="h-2" />
    </button>
  );
}
