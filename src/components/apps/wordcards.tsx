'use client';

/**
 * 词卡组句 App（机主令 v4.9.105 新游戏，界面按机主截图 2-4 手绘描边风复刻）。
 *
 * 界面（截图同款）：
 * - 淡青绿渐变背景（#EAF5DC → #F7FBE9）+ 柔和色块；
 * - 气泡式主卡：手绘黑描边 + 顶部小三角（我方出牌=淡蓝 #CFE8F5 / 展示态=暖黄 #F7E96B）；
 * - 状态胶囊：白底计时器 + 「出牌中/待投票」状态 + 播主头像（跟随系统全局资料）；
 * - 字块：未选=灰 #E5E5E5 / 出牌区=黄 #FAF0B8 + 黑虚线描边，标点牌独立样式；
 * - 手牌：白底卡片网格，点按加入出牌区，再点移回；出牌区支持拖动排序；
 * - 投票区：「当前语句通顺，你赞成吗？」+ 反对(红 #F55B5B)/赞成(绿 #3EDBA8) 两大按钮 + 票数；
 * - 结算页：本轮组出的句子、得分、用时、重新开始。
 *
 * 逻辑：8-10 张牌/局（模板句库拆字——可解性内建）→ 组句 → 玩家 + 3 名 AI 投票
 * （配 API 走 LLM 判通顺，没配走源句匹配）→ 赞成过半得分进入下一局 → 总倒计时归零结算。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ClipboardList, Timer, Volume2, VolumeX } from 'lucide-react';
import { useUI, useSettings } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndInk } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import { callSoupLlm } from '@/lib/games/turtlesoup';
import {
  dealRound, joinSentence, wcAiReady, wcJudgeOffline, wcJudgeSystem, wcParseVerdict, wcSentenceScore,
  type CardItem,
} from '@/lib/games/wordcards';
import { ConfettiBurst } from './confetti-burst';

/** 总倒计时（秒）——归零自动结算 */
const TOTAL_SECONDS = 120;
/** AI 投票员（虚拟牌友：头像色 + 名字） */
const AI_VOTERS = [
  { name: '阿汤', hue: '#F5C56A' },
  { name: '小鱼', hue: '#7EC8E3' },
  { name: '大鹅', hue: '#C6D97E' },
] as const;

const SOUND_KEY = 'wc-sound';
const soundOn = (): boolean => {
  try { return window.localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
};

type Phase = 'home' | 'play';

export default function WordCardsApp() {
  const closeApp = useUI((s) => s.closeApp);
  const switchToApp = useUI((s) => s.switchToApp);
  const profile = useSettings((s) => s.profile);

  const [phase, setPhase] = useState<Phase>('home');
  const [hand, setHand] = useState<CardItem[]>([]);
  const [line, setLine] = useState<CardItem[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [stage, setStage] = useState<'arrange' | 'voting'>('arrange');
  const [votes, setVotes] = useState<{ approve: number; reject: number; total: number }>({ approve: 0, reject: 0, total: 0 });
  const [myVoted, setMyVoted] = useState<null | boolean>(null);
  const [sentence, setSentence] = useState('');
  const [timeLeft, setTimeLeft] = useState(TOTAL_SECONDS);
  const [score, setScore] = useState(0);
  const [made, setMade] = useState<string[]>([]);
  const [round, setRound] = useState(1);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const [end, setEnd] = useState<{ open: boolean; seconds: number } | null>(null);
  const [burst, setBurst] = useState(0);
  const settledRef = useRef(false);
  const startedAtRef = useRef(0);
  const aiReady = useMemo(() => wcAiReady(), [phase]);

  useEffect(() => { setSound(soundOn()); }, []);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1800);
  }, []);

  const nextRound = useCallback(() => {
    const d = dealRound();
    setHand(d.cards);
    setLine([]);
    setTargets(d.targets);
    setStage('arrange');
    setVotes({ approve: 0, reject: 0, total: 0 });
    setMyVoted(null);
    setSentence('');
  }, []);

  const startGame = useCallback(() => {
    settledRef.current = false;
    startedAtRef.current = Date.now();
    setScore(0);
    setMade([]);
    setRound(1);
    setTimeLeft(TOTAL_SECONDS);
    setEnd(null);
    nextRound();
    setPhase('play');
  }, [nextRound]);

  // 总倒计时：归零结算
  useEffect(() => {
    if (phase !== 'play' || end?.open || settledRef.current) return;
    if (timeLeft <= 0) {
      settledRef.current = true;
      const seconds = Math.round((Date.now() - startedAtRef.current) / 1000);
      setEnd({ open: true, seconds });
      if (made.length > 0) {
        window.setTimeout(() => { setBurst((b) => b + 1); sndConfetti(gate); }, 500);
      }
      try {
        recordGameResult({
          kind: 'wordcards',
          rank: score >= 30 ? 1 : 2,
          total: 2,
          delta: score,
          outcome: score >= 30 ? 'win' : 'loss',
          players: [],
          note: `组句 ${made.length} 句 · 得分 ${score}`,
        });
      } catch { /* 战绩绝不影响游戏 */ }
      return;
    }
    const t = window.setTimeout(() => setTimeLeft((v) => v - 1), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, timeLeft, end]);

  // ---------------- 手牌 ⇄ 出牌区 ----------------
  const playCard = useCallback((c: CardItem) => {
    if (stage !== 'arrange' || end?.open) return;
    setHand((h) => h.filter((x) => x.id !== c.id));
    setLine((l) => [...l, c]);
  }, [stage, end]);

  const takeBack = useCallback((c: CardItem) => {
    if (stage !== 'arrange' || end?.open) return;
    setLine((l) => l.filter((x) => x.id !== c.id));
    setHand((h) => [...h, c]);
  }, [stage, end]);

  // 出牌区拖动排序（指针事件：横向拖动跨过相邻牌即换位）
  const dragIdxRef = useRef<number | null>(null);
  const onTilePointerDown = useCallback((i: number) => (e: React.PointerEvent) => {
    if (stage !== 'arrange') return;
    dragIdxRef.current = i;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }, [stage]);
  const onTilePointerMove = useCallback((i: number) => (e: React.PointerEvent) => {
    const from = dragIdxRef.current;
    if (from === null || from === i) return;
    const el = e.currentTarget as HTMLElement;
    const prev = el.previousElementSibling as HTMLElement | null;
    const next = el.nextElementSibling as HTMLElement | null;
    const rect = el.getBoundingClientRect();
    const overPrev = prev && e.clientX < rect.left + 8 && i > 0;
    const overNext = next && e.clientX > rect.right - 8;
    if (overPrev || overNext) {
      const to = overPrev ? i - 1 : i + 1;
      setLine((l) => {
        const n = [...l];
        [n[from], n[to]] = [n[to], n[from]];
        return n;
      });
      dragIdxRef.current = to;
    }
  }, []);
  const onTilePointerUp = useCallback(() => { dragIdxRef.current = null; }, []);

  // ---------------- 出牌 → 投票判定 ----------------
  const votesRef = useRef({ approve: 0, reject: 0, total: 0 });
  const myVoteRef = useRef<boolean | null>(null);
  const syncVotes = useCallback(() => setVotes({ ...votesRef.current }), []);

  const submitSentence = useCallback(async () => {
    if (stage !== 'arrange' || end?.open) return;
    if (line.filter((c) => c.type === 'word').length < 2) {
      showToast('至少组一个两字以上的句子');
      return;
    }
    const s = joinSentence(line);
    const usedLine = [...line];
    setSentence(s);
    setStage('voting');
    setMyVoted(null);
    myVoteRef.current = null;
    votesRef.current = { approve: 0, reject: 0, total: 0 };
    syncVotes();
    sndInk(gate);
    // AI 判定：配了 API 走 LLM，没配走源句匹配
    let ok: boolean | null = null;
    if (aiReady) {
      try {
        const out = await callSoupLlm([
          { role: 'system', content: wcJudgeSystem(s) },
          { role: 'user', content: s },
        ]);
        ok = wcParseVerdict(out);
      } catch { ok = null; }
    }
    if (ok === null) ok = wcJudgeOffline(s, targets);
    // 三名 AI 牌友依次投票（LLM/离线的判定为主基调，偶尔有人唱反调）
    for (let i = 0; i < AI_VOTERS.length; i++) {
      await sleep(560 + Math.random() * 320);
      const agree = ok === true ? Math.random() > 0.12 : Math.random() > 0.86;
      if (agree) votesRef.current.approve += 1;
      else votesRef.current.reject += 1;
      votesRef.current.total += 1;
      syncVotes();
      sndInk(gate);
    }
    await sleep(420);
    // 汇总（含我的一票）
    const myAgree = myVoteRef.current;
    const approve = votesRef.current.approve + (myAgree === true ? 1 : 0);
    const reject = votesRef.current.reject + (myAgree === false ? 1 : 0);
    if (approve > reject) {
      const gain = wcSentenceScore(s);
      setScore((x) => x + gain);
      setMade((m) => [...m, s]);
      setRound((r) => r + 1);
      sndCombo(gate, 3);
      showToast(`通过！+${gain} 分`);
      nextRound();
    } else {
      // 反对：退回重排（牌回手牌）
      setHand((h) => [...h, ...usedLine]);
      setLine([]);
      setStage('arrange');
      setSentence('');
      showToast('没过半——拿回去重排或换一句');
    }
  }, [stage, end, line, aiReady, targets, gate, syncVotes, nextRound, showToast]);

  // 我的投票（随时可投；计进总票数）
  const voteMine = useCallback((agree: boolean) => {
    if (stage !== 'voting' || myVoted !== null) return;
    setMyVoted(agree);
    myVoteRef.current = agree;
    if (agree) votesRef.current.approve += 1;
    else votesRef.current.reject += 1;
    votesRef.current.total += 1;
    syncVotes();
  }, [stage, myVoted, syncVotes]);

  const elapsedNow = startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0;

  // ================= 首页 =================
  if (phase === 'home') {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden text-[#2F3A26]" style={{ background: 'linear-gradient(180deg, #EAF5DC 0%, #F0F8E6 45%, #F7FBE9 100%)' }}>
        <div className="pointer-events-none absolute -left-10 top-24 h-40 w-40 rounded-full bg-[#C9E8B8]/60 blur-2xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -right-12 top-64 h-44 w-44 rounded-full bg-[#F5E96B]/35 blur-2xl" aria-hidden="true" />
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="词卡组句，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">词卡组句</p>
            <p className="text-[10.5px] text-[#5A6B4A]">{aiReady ? 'AI 裁判已就位' : '本地裁判 · 没配 API 也能玩'}</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            {sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 演示牌面 */}
          <div className="mt-2 flex items-center justify-center gap-1.5" aria-hidden="true">
            {['你', '真', '好', '看'].map((ch, i) => (
              <span key={i} className={`grid h-11 w-11 place-items-center rounded-xl border-2 border-[#2b2620] font-serif text-[21px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.8)] ${i < 3 ? 'bg-[#FAF0B8]' : 'bg-white'}`}>{ch}</span>
            ))}
            <span className="grid h-11 w-11 place-items-center rounded-xl border-2 border-dashed border-[#2b2620]/50 bg-[#E5E5E5] font-serif text-[21px] font-black text-[#6A6A6A]">？</span>
          </div>

          {/* 规则卡（奶油黄 + 卡其描边 + 丝带） */}
          <div className="relative mt-6 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>1. 每局发 8-10 张词卡（单字 + 标点），组出一句通顺的话；</li>
              <li>2. 点手牌加入出牌区，拖动调整顺序，再点移回；</li>
              <li>3. 出牌后进入投票：你 + 三名 AI 牌友，赞成过半得分；</li>
              <li>4. {TOTAL_SECONDS / 60} 分钟倒计时，时间到自动结算。</li>
            </ol>
          </div>

          <button type="button" data-testid="wc-start" onClick={startGame} className="mt-5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none">
            开始游戏
          </button>
          <button type="button" onClick={() => switchToApp('gamerecord')} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620]/15 bg-white/70 py-2.5 text-[12.5px] font-bold text-[#5A6B4A] transition active:scale-[0.97]">
            🏆 战绩中心
          </button>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 对局 =================
  const myTurn = stage === 'arrange';
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden text-[#2F3A26]" style={{ background: 'linear-gradient(180deg, #EAF5DC 0%, #F0F8E6 45%, #F7FBE9 100%)' }}>
      <div className="pointer-events-none absolute -left-10 top-20 h-40 w-40 rounded-full bg-[#C9E8B8]/60 blur-2xl" aria-hidden="true" />
      <div className="pointer-events-none absolute -right-12 top-56 h-44 w-44 rounded-full bg-[#CFE8F5]/45 blur-2xl" aria-hidden="true" />

      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('home'); setEnd(null); }} aria-label="返回词卡组句首页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[15px] font-black">词卡组句 · 第 {round} 局</p>
        </div>
        <span className={`shrink-0 rounded-full border-2 border-[#2b2620] bg-white px-2.5 py-1 text-[13px] font-black tabular-nums ${timeLeft <= 15 ? 'text-[#D9382E]' : ''}`}>
          <Timer className="mr-0.5 inline h-3.5 w-3.5 text-[#C88A18]" />{Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, '0')}
        </span>
      </div>

      {/* 气泡主卡（手绘描边 + 顶部小三角；我方出牌=淡蓝 / 待投票=暖黄） */}
      <div className="shrink-0 px-3">
        <div className={`relative rounded-[22px] border-[2.5px] border-[#2b2620] px-3.5 pb-3 pt-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)] ${myTurn ? 'bg-[#CFE8F5]' : 'bg-[#F7E96B]'}`}>
          <span className="absolute -top-[11px] left-8 h-0 w-0" aria-hidden="true" style={{ borderLeft: '9px solid transparent', borderRight: '9px solid transparent', borderBottom: '12px solid #2b2620' }} />
          <span className="absolute -top-[7.5px] left-[35px] h-0 w-0" aria-hidden="true" style={{ borderLeft: '7px solid transparent', borderRight: '7px solid transparent', borderBottom: '10px solid ' + (myTurn ? '#CFE8F5' : '#F7E96B') }} />

          {/* 状态行：计时状态 + 文案 + 播主头像 */}
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-white px-2.5 py-1 ring-1 ring-black/10">
              <span className={`h-1.5 w-1.5 rounded-full ${myTurn ? 'bg-[#3EDBA8]' : 'bg-[#F5A623] animate-pulse'}`} />
              <span className="truncate text-[11.5px] font-black">
                {myTurn ? `${profile.name?.trim() || '你'}出牌中` : '已出牌，待投票'}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className="rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-black text-[#5A6B4A] ring-1 ring-black/10">擂主</span>
              {profile.avatar ? (
                <img src={profile.avatar} alt="" className="h-6 w-6 rounded-full object-cover ring-2 ring-white" />
              ) : (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#F5C86E] text-[11px] font-black ring-2 ring-white">{(profile.name || '我').slice(0, 1)}</span>
              )}
              <ClipboardList className="h-4 w-4 text-[#5A6B4A]" strokeWidth={2.2} />
            </span>
          </div>

          {/* 出牌区：已选牌横向排列（拖动排序），点按移回 */}
          <div className="no-scrollbar mt-2.5 flex min-h-[52px] items-center gap-1.5 overflow-x-auto rounded-xl bg-white/60 px-2 py-1.5 ring-1 ring-black/8">
            {line.length === 0 && (
              <span className="px-1 text-[11.5px] font-bold text-[#8A9A78]">{myTurn ? '点下面的手牌组一句话…' : '——'}</span>
            )}
            {line.map((c, i) => (
              <button
                key={c.id}
                type="button"
                data-testid={`wc-line-${i}`}
                onPointerDown={onTilePointerDown(i)}
                onPointerMove={onTilePointerMove(i)}
                onPointerUp={onTilePointerUp}
                onPointerCancel={onTilePointerUp}
                onClick={() => takeBack(c)}
                className={`wc-tile grid h-10 shrink-0 place-items-center rounded-xl border-2 font-serif text-[19px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.65)] transition active:scale-95 ${c.type === 'punct' ? 'w-9 border-dashed border-[#2b2620]/60 bg-[#EDEDED] text-[#555]' : 'w-10 border-dashed border-[#2b2620] bg-[#FAF0B8]'}`}
                style={{ touchAction: 'none' }}
              >
                {c.ch}
              </button>
            ))}
          </div>

          {/* 投票区（出牌后） */}
          {stage === 'voting' && (
            <div className="mt-3 rounded-xl bg-white/70 px-3 py-3 ring-1 ring-black/10">
              <p className="text-center text-[15px] font-black leading-snug text-[#2F3A26]">「{sentence}」<br />当前语句通顺，你赞成吗？</p>
              <div className="mt-3 flex gap-2.5">
                <button
                  type="button"
                  disabled={myVoted !== null}
                  onClick={() => voteMine(false)}
                  className={`flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#F55B5B] py-2.5 text-[15px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60`}
                >
                  反对 {votes.reject}
                </button>
                <button
                  type="button"
                  disabled={myVoted !== null}
                  onClick={() => voteMine(true)}
                  className={`flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#3EDBA8] py-2.5 text-[15px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60`}
                >
                  赞成 {votes.approve}
                </button>
              </div>
              {/* AI 投票员头像逐个亮起 */}
              <div className="mt-2.5 flex items-center justify-center gap-3">
                {AI_VOTERS.map((v, i) => {
                  const voted = votes.total - (myVoted !== null ? 1 : 0) > i;
                  return (
                    <span key={v.name} className="flex items-center gap-1">
                      <span className={`grid h-6 w-6 place-items-center rounded-full text-[10px] font-black text-white ring-2 ring-white ${voted ? '' : 'opacity-35'}`} style={{ background: v.hue }}>{v.name[0]}</span>
                      <span className="text-[10px] font-bold text-[#5A6B4A]">{voted ? '已投' : '…'}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* 出牌按钮（组句阶段） */}
          {myTurn && (
            <button
              type="button"
              data-testid="wc-submit"
              onClick={() => void submitSentence()}
              disabled={line.filter((c) => c.type === 'word').length < 2}
              className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-2 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.98] active:shadow-none disabled:opacity-40"
            >
              出牌 · 送投票
            </button>
          )}
        </div>
      </div>

      {/* 分隔虚线 */}
      <div className="mx-5 my-2.5 border-t-2 border-dashed border-[#B8C9A6]" aria-hidden="true" />

      {/* 手牌区 */}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        <p className="mb-1.5 px-1 text-[11px] font-black text-[#5A6B4A]">手牌 {hand.length} 张（点按加入出牌区）</p>
        <div className="flex flex-wrap gap-2" data-testid="wc-hand">
          {hand.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => playCard(c)}
              className="wc-tile grid h-12 place-items-center rounded-xl border-2 border-[#2b2620]/85 bg-white/90 font-serif text-[20px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.45)] transition active:scale-90"
              style={{ width: c.type === 'punct' ? 42 : 48 }}
            >
              {c.ch}
            </button>
          ))}
          {hand.length === 0 && <p className="w-full py-6 text-center text-[12px] font-bold text-[#8A9A78]">手牌空了——出的句子等投票，通过就发新牌</p>}
        </div>
      </div>

      {/* 底部计分 */}
      <div className="shrink-0 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-1.5">
        <div className="flex items-center justify-between rounded-full border-2 border-[#C9A96A] bg-[#F5E6C4] px-3.5 py-1.5 text-[12px] font-black text-[#4A4234]">
          <span>得分 {score}</span>
          <span>组出 {made.length} 句</span>
          <span>用时 {Math.floor(elapsedNow / 60)}:{String(elapsedNow % 60).padStart(2, '0')}</span>
        </div>
      </div>

      {/* 结算页 */}
      {end?.open && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center overflow-y-auto px-4 py-8" style={{ background: 'linear-gradient(180deg, #EAF5DC 0%, #F7FBE9 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="wc-in w-full max-w-[360px]">
            <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-[#F5C86E] text-[22px] ring-2 ring-[#2b2620]">🎉</span>
              <div>
                <p className="text-[16px] font-black">时间到！结算</p>
                <p className="text-[11.5px] font-bold text-[#5A6B4A]">{profile.name?.trim() || '你'} · 组出 {made.length} 句 · 得分 {score}</p>
              </div>
            </div>

            {made.length > 0 ? (
              <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F7E96B] p-4 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
                <p className="text-[12px] font-black text-[#5b4212]">本轮组出的句子</p>
                <div className="mt-2 flex flex-col gap-1.5">
                  {made.map((s, i) => (
                    <div key={i} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2">
                      <span className="text-[14px] font-black">{s}</span>
                      <span className="rounded-lg bg-white px-1.5 py-0.5 text-[11px] font-black text-[#C88A18] ring-[1.5px] ring-[#E8B04B]">+{wcSentenceScore(s)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 text-center shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
                <p className="text-[13px] font-bold text-[#5A6B4A]">这局没组出句子——再来一把？</p>
              </div>
            )}

            <div className="mt-3 flex items-center justify-between rounded-2xl border-[2.5px] border-[#2b2620] bg-white px-4 py-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <span className="text-[12.5px] font-black">得分入战绩</span>
              <span className="text-[16px] font-black text-[#C88A18]">{score >= 0 ? `+${score}` : score}</span>
            </div>

            <div className="mt-4 flex gap-2.5">
              <button type="button" onClick={startGame} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">重新开始</button>
              <button type="button" onClick={() => { setPhase('home'); setEnd(null); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回首页</button>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast text={toast} />}
      <style>{wcCss}</style>
    </div>
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full border-2 border-[#2b2620] bg-white px-4 py-2 text-[12.5px] font-black text-[#2F3A26] shadow-[2px_2px_0_rgba(43,38,32,0.6)]">
      {text}
    </div>
  );
}

const wcCss = `
.wc-tile { animation: wc-tile-in 0.22s cubic-bezier(0.2, 0.9, 0.3, 1.25) both; }
@keyframes wc-tile-in { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.wc-in { animation: wc-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.1) both; }
@keyframes wc-in { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
`;
