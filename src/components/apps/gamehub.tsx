'use client';

/**
 * 游戏中心 App（v4.9.109 机主令「游戏中心变成一个 APP，界面跟海龟汤风格一样」）：
 * 主屏的「游戏中心」文件夹退役，改成本独立 App——暖黄手账风大厅（与海龟汤/成语接龙同套语言）：
 * 格纹纸背景 + 奶油黄丝带卡 + 2 列游戏卡网格（lucide 线稿图标 + 中英文名 + 人数/联机标签）。
 * 全部游戏入口：五联机（跳一跳/斗地主/五子棋/你画我猜/谁是卧底）+ 海龟汤 + 成语接龙（内含词卡组句）
 * + 骗子酒馆；顶部首卡展示全局头像与在线状态。点卡直接 switchToApp。
 * v4.9.126 机主令「AI 游戏分场景说话，让他在游戏设置里面添加一个 AI 说话开关」：
 * 右上角「游戏设置」底部面板：AI 说话 / 游戏音效 / 快进模式 三个全局开关（与系统设置同一份存储，一处改处处同步）。
 */
import { useCallback, useEffect, useState } from 'react';
import { Bot, BookOpen, Brush, ChevronLeft, Dice5, FastForward, Gamepad2, Layers, PenLine, Plane, Settings, Skull, Soup, Spade, Target, Timer, Trophy, Users, VenetianMask, Volume2, X, type LucideIcon } from 'lucide-react';
import { useUI, useSettings } from '@/lib/ios/store';
import { soupAiReady } from '@/lib/games/turtlesoup';
import { gameAiTalkOn, loadGameRecords, setGameAiTalk, gameSoundAllOn, setGameSoundAll, type GameRecord, type RecordGameKind } from '@/lib/games/records';
import { readGameAiFast, writeGameAiFast } from '@/lib/games/game-ai';

interface GameEntry {
  id: string;
  name: string;
  en: string;
  desc: string;
  tag: string;
  icon: typeof Soup;
  /** v4.9.125 机主令「游戏中心给飞行棋加一张单独的封面图」：有封面时卡片顶部显示插画，而不是通用图标 */
  cover?: string;
  ring: string;
}

const GAMES: GameEntry[] = [
  { id: 'liarbar', name: '骗子酒馆', en: "Liar's Bar", desc: '出牌·声称·质疑', tag: '2-12人 · 单机AI', icon: Skull, ring: '#8A6BB8' },
  { id: 'monopoly', name: '大富翁', en: 'Monopoly', desc: '买地·收租·建房', tag: '2-12人 · 单机AI', icon: Dice5, ring: '#e67e22' },
  { id: 'aeroplane', name: '飞行棋', en: 'Aeroplane Chess', desc: '起飞·跳跃·撞子', tag: '2-4人 · 单机AI', icon: Plane, ring: '#2A6FD6', cover: '/img/games/aeroplane-cover.svg' },
  { id: 'turtlesoup', name: '海龟汤', en: 'Turtle Soup', desc: 'AI 现熬汤面', tag: '单机 · AI 裁判', icon: Soup, ring: '#5B8DBE' },
  { id: 'idiom', name: '成语接龙', en: 'Idiom Chain', desc: '含词卡组句模式', tag: '单机+联机', icon: PenLine, ring: '#A0522D' },
  { id: 'jumpjump', name: '跳一跳', en: 'Jump', desc: '轮流跳跃闯关', tag: '联机', icon: Gamepad2, ring: '#27ae60' },
  { id: 'ddz', name: '斗地主', en: 'Dou Dizhu', desc: '叫抢加倍出牌', tag: '联机 3人', icon: Spade, ring: '#e74c3c' },
  { id: 'gomoku', name: '五子棋', en: 'Gomoku', desc: '连五获胜', tag: '联机 2人', icon: Target, ring: '#a17207' },
  { id: 'drawguess', name: '你画我猜', en: 'Draw & Guess', desc: '画图猜词', tag: '联机 多人', icon: Brush, ring: '#2980b9' },
  { id: 'undercover', name: '谁是卧底', en: 'Undercover', desc: '描述投票揪卧底', tag: '联机 3人+', icon: VenetianMask, ring: '#703c8e' },
];

/** 每张游戏卡对应的战绩 kind（成语接龙卡含词卡组句两种战绩） */
const HUB_KINDS: Record<string, RecordGameKind[]> = {
  liarbar: ['liarbar'],
  monopoly: ['monopoly'],
  aeroplane: ['aeroplane'],
  turtlesoup: ['turtlesoup'],
  idiom: ['idiom', 'wordcards'],
  jumpjump: ['jumpjump'],
  ddz: ['ddz'],
  gomoku: ['gomoku'],
  drawguess: ['drawguess'],
  undercover: ['undercover'],
};

/** v4.9.114 机主令「游戏中心首页给每个游戏挂最近战绩角标」：近 3 局胜负 */
function hubBadgeOf(items: GameRecord[], appId: string): { text: string; good: boolean } | null {
  const kinds = HUB_KINDS[appId];
  if (!kinds) return null;
  const recent = items.filter((r) => kinds.includes(r.kind)).slice(-3);
  if (recent.length === 0) return null;
  const wins = recent.filter((r) => r.outcome === 'win').length;
  const losses = recent.length - wins;
  return { text: `近${recent.length}局 ${wins}胜${losses}负`, good: wins * 2 >= recent.length };
}

/** 游戏设置面板里的一行：图标 + 标题/说明 + 开关（手账风，和系统设置页同一份存储） */
function CfgRow({ icon: Icon, tone, title, desc, on, onFlip, testid }: { icon: LucideIcon; tone: string; title: string; desc: string; on: boolean; onFlip: () => void; testid: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border-2 border-[#2b2620]/75 bg-white px-3 py-2.5 shadow-[1.5px_1.5px_0_rgba(43,38,32,0.25)]" data-testid={testid}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full ring-1 ring-[#2b2620]/20" style={{ background: `${tone}22` }}>
        <Icon className="h-4.5 w-4.5" style={{ color: tone }} strokeWidth={2.3} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-black">{title}</span>
        <span className="block text-[10.5px] font-bold leading-snug text-[#2b2620]/50">{desc}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        data-testid={`${testid}-switch`}
        onClick={onFlip}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? 'bg-[#3f9e7a]' : 'bg-[#2b2620]/22'}`}
      >
        <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all duration-200 ${on ? 'left-[22px]' : 'left-[3px]'}`} />
      </button>
    </div>
  );
}

export default function GameHubApp() {
  const closeApp = useUI((s) => s.closeApp);
  const switchToApp = useUI((s) => s.switchToApp);
  const profile = useSettings((s) => s.profile);
  const [filter, setFilter] = useState<'all' | 'solo' | 'online'>('all');
  const [records, setRecords] = useState<GameRecord[]>([]);
  const aiReady = soupAiReady();
  // v4.9.126 游戏设置面板：三个全局开关（AI 说话 / 游戏音效 / 快进），打开时读存储，别处改了也同步
  const [cfgOpen, setCfgOpen] = useState(false);
  const [aiTalk, setAiTalk] = useState(true);
  const [sound, setSound] = useState(true);
  const [fast, setFast] = useState(false);
  const syncCfg = useCallback(() => {
    setAiTalk(gameAiTalkOn());
    setSound(gameSoundAllOn());
    setFast(readGameAiFast());
  }, []);
  useEffect(() => {
    const onAi = (): void => setAiTalk(gameAiTalkOn());
    const onSound = (): void => setSound(gameSoundAllOn());
    window.addEventListener('game-ai-talk-changed', onAi);
    window.addEventListener('game-sound-all-changed', onSound);
    return () => { window.removeEventListener('game-ai-talk-changed', onAi); window.removeEventListener('game-sound-all-changed', onSound); };
  }, []);
  useEffect(() => { if (cfgOpen) syncCfg(); }, [cfgOpen, syncCfg]);
  useEffect(() => {
    const refresh = (): void => setRecords(loadGameRecords());
    refresh();
    window.addEventListener('game-records-changed', refresh);
    return () => window.removeEventListener('game-records-changed', refresh);
  }, []);

  const list = GAMES.filter((g) => (filter === 'all' ? true : filter === 'solo' ? !g.tag.includes('联机') || g.id === 'idiom' : g.tag.includes('联机')));
  const open = useCallback((id: string) => { switchToApp(id as Parameters<typeof switchToApp>[0]); }, [switchToApp]);

  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
        <button type="button" onClick={closeApp} aria-label="游戏中心，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[16px] font-black">游戏中心</p>
          <p className="text-[10.5px] font-bold text-[#2b2620]/55">九款游戏 · 单机与联机</p>
        </div>
        {/* v4.9.126 机主令「游戏设置里添加一个 AI 说话开关」：右上角进「游戏设置」 */}
        <button type="button" onClick={() => setCfgOpen(true)} aria-label="游戏设置" data-testid="hub-settings-open" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <Settings className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} />
        </button>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
        {/* 首卡：全局头像 + 状态（机主令「头像跟随全局」） */}
        <div className="mt-2 flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 py-3">
          {profile.avatar ? (
            <img src={profile.avatar} alt="" className="h-11 w-11 rounded-full object-cover ring-2 ring-[#2b2620]" />
          ) : (
            <span className="grid h-11 w-11 place-items-center rounded-full bg-[#C6D97E] text-[16px] font-black ring-2 ring-[#2b2620]">{(profile.name || '我').slice(0, 1)}</span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-black">{profile.name?.trim() || '你'} · 今晚玩点什么？</p>
            <p className="truncate text-[10.5px] font-bold text-[#2b2620]/50">{aiReady ? 'AI 已就位 · 人设记忆全开' : 'AI 未配 · 单机也能玩'}</p>
          </div>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><Timer className="h-4 w-4 text-[#5b4212]" strokeWidth={2.3} /></span>
        </div>

        {/* 分段筛选 */}
        <div className="mt-4 flex rounded-[10px] border-2 border-[#2b2620] bg-white/70 p-[2px]">
          {([['all', '全部'], ['solo', '单机'], ['online', '联机']] as const).map(([f, label]) => (
            <button key={f} type="button" onClick={() => setFilter(f)} className={`flex-1 rounded-lg py-[6px] text-[12.5px] font-black transition ${filter === f ? 'bg-[#F5C86E] text-[#5b4212] shadow-[1px_1px_0_rgba(43,38,32,0.6)]' : 'text-[#2b2620]/50'}`}>
              {label}
            </button>
          ))}
        </div>

        {/* 游戏网格（2 列） */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          {list.map((g) => {
            const Icon = g.icon;
            return (
              <button key={g.id} type="button" data-testid={`hub-${g.id}`} onClick={() => open(g.id)} className="flex flex-col rounded-2xl border-2 border-[#2b2620] bg-white p-3.5 text-left shadow-[2px_2px_0_rgba(43,38,32,0.7)] transition active:scale-[0.97] active:shadow-none">
                {g.cover ? (
                  <>
                    <img src={g.cover} alt="" className="h-[62px] w-full rounded-xl object-cover ring-2 ring-[#2b2620]" data-testid={`hub-cover-${g.id}`} />
                    <span className="mt-2 flex items-center justify-between">
                      <span className="grid h-7 w-7 place-items-center rounded-full ring-2 ring-[#2b2620]" style={{ background: `${g.ring}22` }}>
                        <Icon className="h-4 w-4" style={{ color: g.ring }} strokeWidth={2.3} />
                      </span>
                      <span className="rounded-full bg-[#F5E6C4] px-2 py-0.5 text-[9.5px] font-black text-[#A0522D] ring-1 ring-[#C9A96A]">{g.tag}</span>
                    </span>
                  </>
                ) : (
                <span className="flex items-center justify-between">
                  <span className="grid h-10 w-10 place-items-center rounded-full ring-2 ring-[#2b2620]" style={{ background: `${g.ring}22` }}>
                    <Icon className="h-5 w-5" style={{ color: g.ring }} strokeWidth={2.3} />
                  </span>
                  <span className="rounded-full bg-[#F5E6C4] px-2 py-0.5 text-[9.5px] font-black text-[#A0522D] ring-1 ring-[#C9A96A]">{g.tag}</span>
                </span>
                )}
                <span className="mt-2.5 text-[14.5px] font-black">{g.name}</span>
                <span className="text-[9.5px] font-bold uppercase tracking-wide text-[#2b2620]/35">{g.en}</span>
                <span className="mt-1 text-[11px] font-bold text-[#2b2620]/55">{g.desc}</span>
                {(() => {
                  const badge = hubBadgeOf(records, g.id);
                  if (!badge) return null;
                  return (
                    <span
                      data-testid={`hub-badge-${g.id}`}
                      className={`mt-1.5 inline-flex w-fit items-center gap-1 rounded-full px-2 py-[2px] text-[9.5px] font-black ring-1 ${badge.good ? 'bg-[#3f9e7a]/12 text-[#2e7d4f] ring-[#3f9e7a]/35' : 'bg-[#3d3d43]/8 text-[#6d7379] ring-black/10'}`}
                    >
                      <Trophy className="h-2.5 w-2.5" strokeWidth={2.6} />{badge.text}
                    </span>
                  );
                })()}
              </button>
            );
          })}
        </div>

        {/* 战绩入口 */}
        <button type="button" onClick={() => open('gamerecord')} className="mt-4 w-full rounded-full border-2 border-[#2b2620]/20 bg-white/80 py-2.5 text-[12.5px] font-black text-[#2b2620]/75 transition active:scale-[0.97]">
          战绩中心 · 走势与排行
        </button>
      </div>

      {/* v4.9.126 游戏设置：屏幕正中的毛玻璃卡片（不用底部面板——右下角是全局语音助手皮肤层，会盖住最下面那行的开关） */}
      {cfgOpen && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/35 p-5" onClick={() => setCfgOpen(false)} data-testid="hub-settings-sheet">
          <div className="hub-sheet-in w-full max-w-[380px] rounded-3xl border-2 border-[#2b2620] bg-[#FAF7EE] px-4 pb-4 pt-3 shadow-[4px_4px_0_rgba(43,38,32,0.35)]" onClick={(e) => e.stopPropagation()}>
            <div className="mt-2 flex items-center justify-between">
              <p className="text-[15px] font-black">游戏设置</p>
              <button type="button" aria-label="关闭游戏设置" data-testid="hub-settings-close" onClick={() => setCfgOpen(false)} className="grid h-8 w-8 place-items-center rounded-full bg-white ring-1 ring-[#2b2620]/15 transition active:scale-95">
                <X className="h-4 w-4" strokeWidth={2.6} />
              </button>
            </div>
            <div className="mt-2.5 flex flex-col gap-2">
              <CfgRow
                icon={Bot} tone="#8A6BB8" testid="hub-cfg-ai-talk" on={aiTalk}
                onFlip={() => { setGameAiTalk(!aiTalk); setAiTalk(!aiTalk); }}
                title="AI 说话"
                desc={aiTalk ? '牌桌 AI 按人设接话、分场景冒泡（被撞 / 收租 / 出局…）' : '已关：AI 不冒话、不接聊天，只剩系统播报；AI 照常出牌'}
              />
              <CfgRow
                icon={Volume2} tone="#32ADE6" testid="hub-cfg-sound" on={sound}
                onFlip={() => { setGameSoundAll(!sound); setSound(!sound); }}
                title="游戏音效"
                desc={sound ? '掷骰、落子、撞子、胜负都有提示音' : '已关：全部游戏静音'}
              />
              <CfgRow
                icon={FastForward} tone="#D1A21A" testid="hub-cfg-fast" on={fast}
                onFlip={() => { writeGameAiFast(!fast); setFast(!fast); }}
                title="快进模式"
                desc={fast ? 'AI 回合秒走、不等模型；大桌不再干等' : 'AI 按正常节奏思考、走子'}
              />
            </div>
            <p className="mt-2.5 text-[10.5px] font-bold leading-snug text-[#2b2620]/45">三处开关与系统「设置 › 声音与铃声」和各游戏顶栏共用同一份记忆，改一处处处生效。</p>
          </div>
        </div>
      )}
      <style>{`@keyframes hub-sheet-in-kf { from { transform: scale(.9) translateY(14px); opacity: 0; } to { transform: none; opacity: 1; } }\n.hub-sheet-in { animation: hub-sheet-in-kf 0.2s cubic-bezier(.2,.8,.2,1) both; }`}</style>
    </div>
  );
}
