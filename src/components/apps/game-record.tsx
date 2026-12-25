'use client';

/**
 * 战绩中心 App（v4.9.104 回归升级版）。
 *
 * v4.9.76 初建、v4.9.91 机主令退役——本轮「战绩中心接入」重新上桌，并升三级：
 * - 七款游戏记档：五联机（跳一跳/斗地主/五子棋/你画我猜/谁是卧底）+ 两款新本地游戏
 *   （海龟汤/成语接龙）——对局结束自动 recordGameResult 落 localStorage，本 App 只读不写；
 * - 总积分/场次/胜场/胜率总览 + 分游戏统计（含新游戏徽章）；
 * - 排行榜：按玩家聚合总积分（我 + 对局里出现过的 AI/好友/路人），前三金银铜；
 * - 对局流水（最近 80 条）：游戏徽 + 胜平负徽 + 同局玩家头像 + 得分变化 + 备注 + 相对时间；
 * - game-records-changed 事件驱动写入后回来即时刷新。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Brush, ChevronLeft, Crown, Gamepad2, LayoutGrid, Medal, PenLine, ShieldCheck, Soup, Spade,
  Skull, Target, Trash2, Trophy, VenetianMask,
} from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { useUI } from '@/lib/ios/store';
import {
  clearGameRecords, gameLeaderboard, gameRecordStats, loadGameRecords, RECORD_KIND_NAME,
  type GameRecord, type RecordGameKind,
} from '@/lib/games/records';

// ---------------- 视觉令牌（灰白毛玻璃，同旧版口径） ----------------
const GLASS = 'border border-white/70 bg-white/60 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/40 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
const INK_FAINT = 'text-[#8a9096] dark:text-[#8f959b]';
const AMBER_TXT = 'text-[#a17207] dark:text-[#ffd35c]';

/** 每款游戏一枚小徽（icon + 底色），流水行/分游戏统计行共用（v4.9.104 扩两款新游戏） */
const KIND_BADGE: Record<RecordGameKind, { icon: React.ReactNode; cls: string }> = {
  jumpjump: { icon: <Gamepad2 className="h-3.5 w-3.5" />, cls: 'bg-[#27ae60]/12 text-[#1e8a4c]' },
  ddz: { icon: <Spade className="h-3.5 w-3.5" />, cls: 'bg-[#e74c3c]/12 text-[#c0392b]' },
  gomoku: { icon: <Target className="h-3.5 w-3.5" />, cls: 'bg-[#a17207]/12 text-[#8a5e05]' },
  drawguess: { icon: <Brush className="h-3.5 w-3.5" />, cls: 'bg-[#2980b9]/12 text-[#1f6da8]' },
  undercover: { icon: <VenetianMask className="h-3.5 w-3.5" />, cls: 'bg-[#8e44ad]/12 text-[#703c8e]' },
  turtlesoup: { icon: <Soup className="h-3.5 w-3.5" />, cls: 'bg-[#2f6bdf]/12 text-[#2458c2]' },
  idiom: { icon: <PenLine className="h-3.5 w-3.5" />, cls: 'bg-[#b03a2e]/12 text-[#8a2a1e]' },
  wordcards: { icon: <LayoutGrid className="h-3.5 w-3.5" />, cls: 'bg-[#3ba05f]/12 text-[#2e7d4f]' },
  liarbar: { icon: <Skull className="h-3.5 w-3.5" />, cls: 'bg-[#8e44ad]/12 text-[#703c8e]' },
};

/** 相对时间：今天 hh:mm / 昨天 hh:mm / M月d日 */
function relTime(at: number): string {
  const d = new Date(at);
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hm}`;
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) {
    return `昨天 ${hm}`;
  }
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 迷你走势曲线（v4.9.108 机主令「胜率曲线」）：近 N 局得分折线 + 胜场圆点 */
function TrendSpark({ items }: { items: GameRecord[] }) {
  const recent = items.slice(-20);
  if (recent.length < 2) return null;
  const w = 64;
  const h = 20;
  const max = Math.max(1, ...recent.map((x) => Math.abs(x.delta)));
  const pts = recent.map((x, i) => {
    const px = (i / (recent.length - 1)) * w;
    const py = h / 2 - (x.delta / max) * (h / 2 - 2);
    return `${px.toFixed(1)},${py.toFixed(1)}`;
  });
  const last = recent[recent.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0">
      <polyline points={pts.join(' ')} fill="none" stroke={last.delta >= 0 ? '#3f9e7a' : '#c0392b'} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" opacity="0.9" />
      {recent.map((x, i) =>
        x.outcome === 'win' ? (
          <circle key={i} cx={(i / (recent.length - 1)) * w} cy={h / 2 - (x.delta / max) * (h / 2 - 2)} r="1.6" fill="#3f9e7a" />
        ) : null,
      )}
    </svg>
  );
}

/** 胜/平/负徽 */
function OutcomeBadge({ r }: { r: GameRecord }) {
  const [text, cls] = r.outcome === 'win'
    ? ['胜', 'bg-[#3f9e7a] text-white']
    : r.outcome === 'draw'
      ? ['平', 'bg-gradient-to-b from-[#ffd88f] to-[#f2a65a] text-[#5b2e14]']
      : ['负', 'bg-[#3d3d43]/10 text-[#6d7379] dark:text-[#9aa0a6]'];
  return <span className={`shrink-0 rounded-full px-2 py-[2px] text-[10.5px] font-black ${cls}`}>{text}</span>;
}

export default function GameRecordApp() {
  const [items, setItems] = useState<GameRecord[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [toast, setToast] = useState('');
  const backHome = useCallback((): void => { useUI.getState().closeApp(); }, []);

  // 载入 + 事件驱动刷新（游戏终局写入 → 回来立即看到新战绩）
  useEffect(() => {
    const refresh = (): void => setItems(loadGameRecords());
    refresh();
    window.addEventListener('game-records-changed', refresh);
    return () => window.removeEventListener('game-records-changed', refresh);
  }, []);

  const stats = useMemo(() => gameRecordStats(items), [items]);
  const board = useMemo(() => gameLeaderboard(items), [items]);

  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1800);
  }, []);

  return (
    <IOSScreen>
      <div data-testid="gamerecord-root" className="relative flex min-h-full w-full flex-col bg-gradient-to-b from-[#f6f7f9] via-[#eef0f3] to-[#e7eaee] dark:from-[#14161a] dark:via-[#101216] dark:to-[#0d0f12]">
        {/* 顶栏：标题（点按回主屏）+ 右上「清空」胶囊 */}
        <div className="flex shrink-0 items-end justify-between px-4 pb-2.5 pt-[54px]">
          <button type="button" onClick={backHome} aria-label="战绩中心，点按返回主界面"
            className="flex items-center gap-1 text-left transition active:opacity-60">
            <ChevronLeft className="h-6 w-6 shrink-0 text-[#5b6167]/70 dark:text-[#a8adb2]/70" strokeWidth={2.4} />
            <span className="flex flex-col">
              <span className={`text-[25px] font-black leading-[1.12] tracking-wide ${INK}`}>战绩中心</span>
              <span className="mt-0.5 text-[11px] font-bold tracking-wide text-[#8a9096] dark:text-[#8f959b]">七款小游戏 · 对局自动记档 · 排行榜</span>
            </span>
          </button>
          {items.length > 0 && (
            <button
              type="button"
              aria-label="清空全部战绩"
              onClick={() => setConfirmClear(true)}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-bold ${GLASS_SOFT} ${INK_SOFT} active:scale-95 transition`}
            >
              <Trash2 className="h-3.5 w-3.5" />清空
            </button>
          )}
        </div>

        {/* 总览卡：总积分大数字 + 三小卡 */}
        <div className={`mx-3 flex shrink-0 flex-col rounded-[22px] p-4 ${GLASS}`}>
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-b from-[#ffdf8a] to-[#f2b93b] text-[#6b4b00] shadow-[0_3px_0_rgba(180,140,40,0.5)]">
              <Trophy className="h-6 w-6" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <div className={`flex items-baseline gap-1.5 ${INK}`}>
                <span className="text-[34px] font-black leading-none tabular-nums">{stats.points}</span>
                <span className="text-[12px] font-bold text-[#9aa0a6]">总积分</span>
              </div>
              <div className={`mt-1 flex items-center gap-1.5 text-[11px] font-bold ${INK_FAINT}`}>
                <ShieldCheck className="h-3 w-3" />
                跳一跳 · 斗地主 · 五子棋 · 你画我猜 · 谁是卧底 · 海龟汤 · 成语接龙
              </div>
            </div>
          </div>
          <div className="mt-3.5 grid grid-cols-3 gap-2.5">
            <div className={`flex flex-col rounded-[16px] px-3 py-2 ${GLASS_SOFT}`}>
              <span className={`text-[10.5px] font-bold ${INK_SOFT}`}>场次</span>
              <span className={`mt-0.5 text-[19px] font-black leading-none tabular-nums ${INK}`}>{stats.games}</span>
            </div>
            <div className={`flex flex-col rounded-[16px] px-3 py-2 ${GLASS_SOFT}`}>
              <span className={`text-[10.5px] font-bold ${INK_SOFT}`}>胜场</span>
              <span className="mt-0.5 text-[19px] font-black leading-none tabular-nums text-[#3f9e7a]">{stats.wins}</span>
            </div>
            <div className={`flex flex-col rounded-[16px] px-3 py-2 ${GLASS_SOFT}`}>
              <span className={`text-[10.5px] font-bold ${INK_SOFT}`}>胜率</span>
              <span className={`mt-0.5 text-[19px] font-black leading-none tabular-nums ${AMBER_TXT}`}>{stats.winRate}%</span>
            </div>
          </div>
        </div>

        {/* 排行榜（v4.9.104 新增：按玩家聚合总积分，前三金银铜） */}
        {board.length > 0 && (
          <div className={`mx-3 mt-2.5 flex shrink-0 flex-col rounded-[22px] p-4 ${GLASS}`} data-testid="gamerecord-board">
            <div className="flex items-center justify-between">
              <p className={`text-[14px] font-black ${INK}`}>🏆 玩家排行榜</p>
              <p className={`text-[10.5px] font-bold ${INK_FAINT}`}>总积分 · 前 {board.length} 名</p>
            </div>
            <div className="mt-2.5 flex flex-col gap-1.5">
              {board.slice(0, 8).map((row, i) => (
                <div key={row.name + i} className={`flex items-center gap-2.5 rounded-[14px] px-2.5 py-1.5 ${row.me ? 'bg-[#f2b93b]/15 ring-1 ring-[#f2b93b]/40' : 'bg-black/[0.03] dark:bg-white/[0.05]'}`}>
                  <span
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-black ${
                      i === 0 ? 'bg-gradient-to-b from-[#ffe9a8] to-[#f2b93b] text-[#6b4b00]'
                        : i === 1 ? 'bg-gradient-to-b from-[#e8e8ec] to-[#b9bcc4] text-[#4a4d55]'
                        : i === 2 ? 'bg-gradient-to-b from-[#f3cf9e] to-[#c98d4a] text-[#5b3a12]'
                        : 'bg-black/[0.05] text-[#9aa0a6] dark:bg-white/10'
                    }`}
                    aria-label={`第 ${i + 1} 名`}
                  >
                    {i < 3 ? <Medal className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  {row.me ? (
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#2f6bdf] text-[11px] font-black text-white">我</span>
                  ) : (
                    <AvatarImg src={row.avatar || undefined} name={row.name} size={28} shape="circle" />
                  )}
                  <span className={`min-w-0 flex-1 truncate text-[13px] font-bold ${INK}`}>
                    {row.me ? '我（机主）' : row.name}
                    {row.me && <Crown className="ml-1 inline h-3.5 w-3.5 text-[#f2b93b]" />}
                  </span>
                  <span className={`shrink-0 text-[10px] font-bold tabular-nums ${INK_FAINT}`}>{row.games} 场</span>
                  <span className={`shrink-0 text-[14px] font-black tabular-nums ${row.points > 0 ? 'text-[#3f9e7a]' : INK}`}>{row.points}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 分游戏统计行（只列有战绩的游戏——含两款新游戏徽章） */}
        {stats.byKind.length > 0 && (
          <div className="no-scrollbar mt-2.5 flex shrink-0 items-center gap-2 overflow-x-auto px-3 pb-0.5">
            {stats.byKind.map((s) => (
              <div key={s.kind} data-testid={`gamerecord-kind-${s.kind}`} className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full py-1.5 pl-1.5 pr-3.5 ${GLASS_SOFT}`}>
                <span className={`grid h-7 w-7 place-items-center rounded-full ${KIND_BADGE[s.kind].cls}`}>{KIND_BADGE[s.kind].icon}</span>
                <TrendSpark items={items.filter((x) => x.kind === s.kind)} />
                <span className="flex flex-col leading-tight text-left ${INK}">
                  <span className="text-[12px] font-bold">{RECORD_KIND_NAME[s.kind]}</span>
                  <span className="text-[10px] font-semibold text-[#9aa0a6] tabular-nums">
                    {s.games}场 · 胜{s.wins} · {s.points >= 0 ? '+' : ''}{s.points}分
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}

        {/* 对局流水 */}
        <div className="gr-list mt-2.5 min-h-0 flex-1 overflow-y-auto px-3 pb-[max(24px,env(safe-area-inset-bottom))]">
          {items.length === 0 ? (
            <div className={`mx-auto mt-8 flex max-w-[300px] flex-col items-center rounded-3xl px-5 py-10 text-center ${GLASS_SOFT}`}>
              <span className="grid h-14 w-14 place-items-center rounded-3xl bg-gradient-to-b from-[#ffdf8a] to-[#f2b93b] text-[#6b4b00] shadow-[0_3px_0_rgba(180,140,40,0.5)]">
                <Trophy className="h-7 w-7" strokeWidth={2.2} />
              </span>
              <p className={`mt-3.5 text-[14px] font-black ${INK}`}>还没有对局记录</p>
              <p className={`mt-1 text-[12px] font-medium leading-relaxed ${INK_SOFT}`}>
                玩一局跳一跳、斗地主、海龟汤、<br />成语接龙——打完自动记在这里。
              </p>
              <button type="button" onClick={backHome} className="mt-4 rounded-full bg-gradient-to-b from-[#4a5057] to-[#23272c] px-5 py-2 text-[12.5px] font-bold text-white shadow-[0_3px_10px_rgba(35,39,44,0.35)] active:scale-95 transition">
                回主屏去开一局
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {items.map((r) => {
                const badge = KIND_BADGE[r.kind] ?? KIND_BADGE.jumpjump;
                return (
                  <div key={r.id} data-testid="gamerecord-row" className={`flex items-center gap-2.5 rounded-[18px] p-3 ${GLASS}`}>
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${badge.cls}`}>{badge.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <OutcomeBadge r={r} />
                        <span className={`truncate text-[13.5px] font-bold ${INK}`}>{RECORD_KIND_NAME[r.kind] ?? r.kind}</span>
                        {r.rank === 1 && r.outcome === 'win' && <Crown className="h-3.5 w-3.5 shrink-0 text-[#f2b93b]" />}
                      </div>
                      <div className={`mt-0.5 flex items-center gap-1 text-[10.5px] font-medium ${INK_FAINT}`}>
                        <span className="shrink-0 tabular-nums">{relTime(r.at)}</span>
                        <span className="shrink-0">· 第{r.rank}名/{r.total}人</span>
                        {r.note && <span className="truncate">· {r.note}</span>}
                      </div>
                    </div>
                    {/* 同局玩家头像（最多 3 个 + 省略） */}
                    <div className="flex shrink-0 -space-x-1.5">
                      {r.players.slice(0, 3).map((p, i) => (
                        <span key={`${r.id}-p${i}`} className="rounded-full ring-1 ring-white">
                          <AvatarImg src={p.avatar || undefined} name={p.name || '玩家'} size={22} shape="circle" />
                        </span>
                      ))}
                      {r.players.length > 3 && (
                        <span className={`grid h-[22px] w-[22px] place-items-center rounded-full bg-[#3d3d43]/10 text-[8px] font-black ring-1 ring-white ${INK_SOFT}`}>
                          +{r.players.length - 3}
                        </span>
                      )}
                    </div>
                    <span className={`shrink-0 text-[15px] font-black tabular-nums ${r.delta > 0 ? 'text-[#3f9e7a]' : r.delta < 0 ? 'text-[#c0392b]' : INK_FAINT}`}>
                      {r.delta > 0 ? `+${r.delta}` : r.delta < 0 ? String(r.delta) : '0'}
                    </span>
                  </div>
                );
              })}
              <p className={`py-2.5 text-center text-[10.5px] font-medium ${INK_FAINT}`}>最近 {items.length} 条 · 对局结束自动记档</p>
            </div>
          )}
        </div>

        {/* 清空二次确认 */}
        {confirmClear && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a1d20]/45 px-6 backdrop-blur-[2px]" onClick={() => setConfirmClear(false)}>
            <div className={`w-full max-w-[300px] rounded-3xl p-5 text-center ${GLASS} shadow-xl`} onClick={(e) => e.stopPropagation()}>
              <p className={`text-[15px] font-black ${INK}`}>清空全部战绩？</p>
              <p className={`mt-1.5 text-[12px] font-medium ${INK_SOFT}`}>{stats.games} 条对局记录与总积分将一并清掉，不可恢复。</p>
              <div className="mt-4 flex gap-2.5">
                <button type="button" onClick={() => setConfirmClear(false)} className={`flex-1 rounded-full py-2.5 text-[13.5px] font-bold ${GLASS_SOFT} ${INK}`}>
                  再想想
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearGameRecords();
                    setItems([]);
                    setConfirmClear(false);
                    showToast('战绩已清空');
                  }}
                  className="flex-1 rounded-full bg-gradient-to-b from-[#e05d5d] to-[#c0392b] py-2.5 text-[13.5px] font-bold text-white shadow-[0_3px_0_rgba(155,60,40,0.9)] active:translate-y-[2px] active:shadow-none"
                >
                  清空
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 轻提示 */}
        {toast && (
          <div className="pointer-events-none absolute bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#23272c]/92 px-4 py-2 text-[12.5px] font-bold text-white shadow-lg">
            {toast}
          </div>
        )}
      </div>
    </IOSScreen>
  );
}
