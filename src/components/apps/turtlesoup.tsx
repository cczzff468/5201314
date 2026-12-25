'use client';

/**
 * 海龟汤 App v4 —— 暖黄手账风改版（机主令第三轮「变成我发给你的那样」= 截图1 手账风）+ 全图标 lucide 化（去 emoji）。
 *
 * 保留 v3 全部逻辑：严格四判裁判、输入框统一入口（疑问句提问/陈述句猜底三档）、
 * 选类型 AI 现熬汤面、提示 2 次、结算（推理要点/用时/评价）、战绩记档、邀请、音效。
 * 视觉对齐截图1（与成语接龙同一套手账语言）：格纹纸背景、奶油黄卡其描边卡、
 * 丝带 banner、手绘描边气泡（裁判左白泡小海龟头像 / 我右抹茶绿泡全局头像）+ 得分徽章。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Eye, Ghost, Heart, Lightbulb, Search, Send, Skull, Soup, Timer, Trophy, Volume2, VolumeX } from 'lucide-react';
import { useUI, useSettings } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndSoupAsk, sndSoupReveal } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import {
  SOUP_BANK_COUNT, SOUP_CATS, SOUP_VERDICT_LABEL, callSoupLlm, pickSoup, soupAiReady,
  soupFormatTime, soupGeneratePuzzle, soupGuessHit, soupJudgeOffline, soupJudgeSystem,
  soupLooksLikeGuess, soupMasterSystem, soupParseGuess, soupParseVerdict, soupRating,
  soupReasoningPoints, soupScore, soupsOfCat, type SoupCat, type SoupGuessLevel, type SoupPuzzle, type SoupVerdict,
} from '@/lib/games/turtlesoup';
import { ConfettiBurst } from './confetti-burst';
import { SoupInviteSheet } from './local-game-invite-sheet';

type Mode = 'classic' | 'speed60';

interface Qa {
  role: 'q' | 'judge' | 'verdict' | 'sys';
  text: string;
  kind?: SoupVerdict;
  isGuess?: boolean;
}

const SOUND_KEY = 'ts-sound';
const soundOn = (): boolean => {
  try { return window.localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
};

/** 分类图标（lucide 线条，替代 emoji） */
const CAT_ICON: Record<SoupCat, typeof Search> = {
  ben: Search,
  ling: Ghost,
  jing: Skull,
  tian: Heart,
};
const CAT_RING: Record<SoupCat, string> = {
  ben: '#5B8DBE', ling: '#8A6BB8', jing: '#6B7280', tian: '#D96B8A',
};

/** 裁判头像：小海龟（手账描边风） */
function TurtleAvatar({ size = 38 }: { size?: number }) {
  return (
    <div className="grid shrink-0 place-items-center rounded-full bg-white ring-2 ring-[#2b2620]" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 48 48" style={{ width: size * 0.78, height: size * 0.78 }}>
        <path d="M13 20 C13 30 17 34 24 34 C31 34 35 30 35 20 Z" fill="#9BC49B" stroke="#2b2620" strokeWidth="2" />
        <path d="M16 20 C16 27 19 30.5 24 30.5 C29 30.5 32 27 32 20 Z" fill="#C9A8E4" />
        <circle cx="24" cy="14.5" r="6" fill="#A8D8A8" stroke="#2b2620" strokeWidth="2" />
        <circle cx="21.8" cy="13.5" r="0.9" fill="#2b2620" />
        <circle cx="26.2" cy="13.5" r="0.9" fill="#2b2620" />
        <path d="M22.5 16.5 Q24 17.8 25.5 16.5" stroke="#2b2620" strokeWidth="0.9" fill="none" strokeLinecap="round" />
        <rect x="11" y="22" width="5" height="4.5" rx="2.2" fill="#A8D8A8" stroke="#2b2620" strokeWidth="1.6" />
        <rect x="32" y="22" width="5" height="4.5" rx="2.2" fill="#A8D8A8" stroke="#2b2620" strokeWidth="1.6" />
      </svg>
    </div>
  );
}

/** 玩家头像：跟随系统全局资料 */
function PlayerAvatar({ src, name, size = 38 }: { src: string | null; name: string; size?: number }) {
  if (src) {
    return <img src={src} alt="" className="shrink-0 rounded-full object-cover ring-2 ring-[#2b2620]" style={{ width: size, height: size }} />;
  }
  const ch = (name || '我').trim().slice(0, 1).toUpperCase();
  return (
    <div className="grid shrink-0 place-items-center rounded-full bg-[#C6D97E] dark:bg-[#41522B] font-black text-[#2b2620] ring-2 ring-[#2b2620]" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {ch}
    </div>
  );
}

/** 裁判四判圆点 */
function verdictDotColor(kind: SoupVerdict): string {
  if (kind === 'yes') return '#3BA55D';
  if (kind === 'no') return '#D9382E';
  return '#8E8E93';
}

export default function TurtleSoupApp() {
  const closeApp = useUI((s) => s.closeApp);
  const switchToApp = useUI((s) => s.switchToApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'home' | 'play'>('home');
  const [mode, setMode] = useState<Mode>('classic');
  const [cat, setCat] = useState<SoupCat | null>(null);
  const [puzzle, setPuzzle] = useState<SoupPuzzle | null>(null);
  const [generating, setGenerating] = useState(false);
  const [qas, setQas] = useState<Qa[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [guesses, setGuesses] = useState(0);
  const [timeLeft, setTimeLeft] = useState(60);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);

  const [reveal, setReveal] = useState<{ open: boolean; win: boolean; reason: 'guess' | 'timeout' | 'giveup'; score: number; seconds: number; asked: number } | null>(null);
  const [burst, setBurst] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endedRef = useRef(false);
  const startedAtRef = useRef(0);

  useEffect(() => { setSound(soundOn()); }, []);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1800);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [qas, busy]);

  const aiReady = useMemo(() => soupAiReady(), [phase, puzzle]);
  const catMeta = SOUP_CATS.find((c) => c.id === cat);

  const startPuzzle = useCallback((p: SoupPuzzle, c: SoupCat, m: Mode) => {
    endedRef.current = false;
    startedAtRef.current = Date.now();
    setCat(c);
    setMode(m);
    setPuzzle(p);
    setQas([
      { role: 'judge', text: `欢迎品尝这锅「${p.title}」。问我任何能用「是 / 不是 / 无关」回答的问题；想好了汤底，直接在输入框说出你的推断。` },
    ]);
    setHintsUsed(0);
    setGuesses(0);
    setInput('');
    setReveal(null);
    setTimeLeft(60);
    setPhase('play');
    sndSoupAsk(gate);
  }, [gate]);

  /** 机主令「选类型生成汤面」：分类点按 → LLM 现熬一锅；失败回落内置汤库 */
  const startGame = useCallback(async (c: SoupCat, m: Mode) => {
    sndSoupAsk(gate);
    if (!soupAiReady()) {
      startPuzzle(pickSoup(c), c, m);
      return;
    }
    setGenerating(true);
    setCat(c);
    try {
      const p = await soupGeneratePuzzle(c);
      startPuzzle(p ?? pickSoup(c), c, m);
    } catch {
      startPuzzle(pickSoup(c), c, m);
    } finally {
      setGenerating(false);
    }
  }, [gate, startPuzzle]);

  const endGame = useCallback((win: boolean, reason: 'guess' | 'timeout' | 'giveup') => {
    if (endedRef.current || !puzzle) return;
    endedRef.current = true;
    const asked = qas.filter((x) => x.role === 'q' && !x.isGuess).length;
    const seconds = Math.round((Date.now() - startedAtRef.current) / 1000);
    const score = win ? soupScore(puzzle, asked, hintsUsed, mode === 'speed60') : 0;
    setReveal({ open: true, win, reason, score, seconds, asked });
    window.setTimeout(() => sndSoupReveal(gate, win), 250);
    if (win) {
      window.setTimeout(() => { setBurst((b) => b + 1); sndConfetti(gate); }, 1000);
    }
    try {
      recordGameResult({
        kind: 'turtlesoup',
        rank: win ? 1 : 2,
        total: 2,
        delta: score,
        outcome: win ? 'win' : 'loss',
        players: [],
        note: `${SOUP_CATS.find((c) => c.id === puzzle.cat)?.name ?? ''}·${puzzle.title}${puzzle.id.startsWith('gen-') ? '（现熬）' : ''}${mode === 'speed60' ? '（60秒极速）' : ''}`,
      });
    } catch { /* 战绩绝不影响游戏 */ }
  }, [puzzle, qas, hintsUsed, mode, gate]);

  useEffect(() => {
    if (phase !== 'play' || mode !== 'speed60' || reveal?.open || endedRef.current) return;
    if (timeLeft <= 0) {
      endGame(false, 'timeout');
      return;
    }
    const t = window.setTimeout(() => setTimeLeft((v) => v - 1), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, mode, timeLeft, reveal]);

  // ---------------- 输入框统一入口：疑问句=提问 / 陈述句=猜汤底 ----------------
  const submit = useCallback(async () => {
    const raw = input.trim();
    if (!raw || busy || !puzzle || reveal?.open || endedRef.current) return;
    setInput('');
    if (soupLooksLikeGuess(raw)) {
      setQas((l) => [...l, { role: 'q', text: raw, isGuess: true }]);
      setBusy(true);
      let level: SoupGuessLevel | null = null;
      if (aiReady) {
        const verdict = await callSoupLlm([
          { role: 'system', content: soupJudgeSystem(puzzle) },
          { role: 'user', content: raw },
        ]);
        level = soupParseGuess(verdict);
      }
      if (!level) level = soupGuessHit(puzzle, raw);
      setBusy(false);
      setGuesses((v) => v + 1);
      if (level === 'correct') {
        endGame(true, 'guess');
        return;
      }
      if (level === 'partial') {
        setQas((l) => [...l, { role: 'sys', text: '部分正确——命中了一些关键点，但还差一口气，继续补全真相。' }]);
      } else if (mode === 'speed60') {
        setTimeLeft((v) => Math.max(0, v - 5));
        setQas((l) => [...l, { role: 'sys', text: `再想想——偏离了真相（扣 5 秒，剩 ${Math.max(0, timeLeft - 5)} 秒）。` }]);
      } else {
        setQas((l) => [...l, { role: 'sys', text: '再想想——这个方向偏离了真相。' }]);
      }
      return;
    }
    setQas((l) => [...l, { role: 'q', text: raw }]);
    setBusy(true);
    sndSoupAsk(gate);
    const catName = SOUP_CATS.find((c) => c.id === puzzle.cat)?.name ?? '本格';
    let kind: SoupVerdict | null = null;
    if (aiReady) {
      const out = await callSoupLlm([
        { role: 'system', content: soupMasterSystem(puzzle, catName) },
        { role: 'user', content: raw },
      ]);
      kind = soupParseVerdict(out);
    }
    if (!kind) kind = soupJudgeOffline(puzzle, raw).kind;
    setQas((l) => [...l, { role: 'verdict', kind, text: SOUP_VERDICT_LABEL[kind as SoupVerdict] }]);
    setBusy(false);
  }, [input, busy, puzzle, reveal, aiReady, endGame, mode, timeLeft, gate]);

  // ---------------- 提示（每局 2 次） ----------------
  const useHint = useCallback(() => {
    if (!puzzle || reveal?.open || hintsUsed >= (puzzle.hints?.length ?? 0)) return;
    const h = puzzle.hints[hintsUsed];
    setHintsUsed((v) => v + 1);
    setQas((l) => [...l, { role: 'sys', text: `关键提示（${hintsUsed + 1}/${puzzle.hints.length}）：${h}` }]);
    sndCombo(gate, 2);
  }, [puzzle, reveal, hintsUsed, gate]);

  const askedCount = qas.filter((x) => x.role === 'q' && !x.isGuess).length;
  const elapsedNow = startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0;

  // ================= 首页（手账风：格纹纸 + 奶油黄卡 + 丝带） =================
  if (phase === 'home') {
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="海龟汤，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">海龟汤</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55 dark:text-[#EDE5D8]/60">情境推理 · 一问一答揭开真相</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
            {sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 模式：奶油黄卡两枚 */}
          <div className="mt-1 grid grid-cols-2 gap-2.5">
            {([['classic', '经典', '不限时 · 慢慢问 · 提示 2 次', Soup], ['speed60', '60 秒极速', '限时追问 · 猜错扣 5 秒', Timer]] as const).map(([m, label, desc, Icon]) => (
              <button key={m} type="button" data-testid={`ts-mode-${m}`} onClick={() => setMode(m)} className={`rounded-2xl border-2 px-3.5 py-3 text-left transition active:scale-[0.97] ${mode === m ? 'border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5E6C4] dark:bg-[#2E251C] shadow-[2px_2px_0_rgba(43,38,32,0.85)]' : 'border-[#C9A96A]/70 bg-white/70 dark:bg-[#3B342A]/70'}`}>
                <span className="flex items-center gap-1.5 text-[14px] font-black"><Icon className="h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />{label}</span>
                <span className="mt-1 block text-[10.5px] font-bold leading-tight text-[#2b2620]/55 dark:text-[#EDE5D8]/60">{desc}</span>
              </button>
            ))}
          </div>

          {/* 选类型（奶油黄分组卡 + 丝带） */}
          <div className="relative mt-5 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] dark:bg-[#2E251C] px-3 pb-2.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">选一个类型</span>
            <p className="px-1 text-[10.5px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">{aiReady ? 'AI 现熬一锅新汤' : '开一锅 · 没配 API 也能玩'}</p>
            <div className="mt-2 flex flex-col gap-2">
              {SOUP_CATS.map((c) => {
                const Icon = CAT_ICON[c.id];
                return (
                  <button key={c.id} type="button" data-testid={`ts-cat-${c.id}`} disabled={generating} onClick={() => void startGame(c.id, mode)} className="flex items-center gap-3 rounded-xl border-2 border-[#C9A96A]/60 bg-white/85 dark:bg-[#3B342A]/90 px-3 py-2.5 text-left transition active:scale-[0.98] active:border-[#2b2620] dark:border-[#EDE5D8]/85 disabled:opacity-50">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full ring-2 ring-[#2b2620]" style={{ background: CAT_RING[c.id] + '2E' }}>
                      <Icon className="h-4.5 w-4.5" style={{ color: CAT_RING[c.id] }} strokeWidth={2.3} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-black">{c.name}</span>
                      <span className="block truncate text-[10.5px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">{c.desc} · 内置 {soupsOfCat(c.id).length} 道</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-black text-[#C88A18]">开始</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 战绩 / 邀请 */}
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => switchToApp('gamerecord')} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none">
              战绩中心
            </button>
            <button type="button" data-testid="ts-invite" onClick={() => setInviteOpen(true)} className="flex-1 rounded-full border-2 border-[#2b2620]/15 bg-white/80 dark:bg-[#3B342A]/85 py-2.5 text-[12.5px] font-black text-[#2b2620]/75 transition active:scale-[0.97]">
              邀请好友
            </button>
          </div>
          <p className="mt-3 text-center text-[10.5px] font-bold text-[#2b2620]/40">共 {SOUP_BANK_COUNT} 道内置汤 · 玩过自动换新</p>
        </div>

        {/* 熬汤中 */}
        {generating && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/25 backdrop-blur-[2px]">
            <div className="flex items-center gap-2.5 rounded-2xl border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-5 py-4 shadow-[3px_3px_0_rgba(43,38,32,0.85)]">
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-[#C88A18]/30 border-t-[#C88A18]" />
              <span className="text-[13.5px] font-black">正在熬汤…</span>
            </div>
          </div>
        )}

        <SoupInviteSheet open={inviteOpen} onClose={() => setInviteOpen(false)} onToast={showToast} />
        {toast && <Toast text={toast} />}
        <style>{soupCss}</style>
      </div>
    );
  }

  // ================= 对局（手账聊天流） =================
  if (!puzzle) return null;
  const diffStars = '★'.repeat(puzzle.diff) + '☆'.repeat(3 - puzzle.diff);
  const urgent = mode === 'speed60' && timeLeft <= 10;
  const rating = reveal?.win ? soupRating(reveal.asked, hintsUsed, reveal.seconds) : null;
  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('home'); setPuzzle(null); }} aria-label="返回海龟汤首页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 truncate text-center">
          <p className="truncate text-[15px] font-black">{catMeta?.name}{puzzle.id.startsWith('gen-') ? ' · 现熬' : ''}</p>
        </div>
        {mode === 'speed60' ? (
          <span data-testid="ts-timer" className={`shrink-0 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 px-2.5 py-1 text-[13px] font-black tabular-nums ${urgent ? 'bg-[#F55B5B] text-white' : 'bg-white'}`}>
            <Timer className="mr-0.5 inline h-3.5 w-3.5 text-[#C88A18]" />{timeLeft}s
          </span>
        ) : <span className="h-9 w-9 shrink-0" />}
      </div>

      {/* 汤面卡（奶油黄 + 卡其描边 + 丝带，动效已删） */}
      <div className="shrink-0 px-3">
        <div data-testid="ts-face" className="relative rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] dark:bg-[#2E251C] px-4 pb-3 pt-4">
          <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">汤面</span>
          <div className="flex items-center justify-between">
            <p className="text-[13.5px] font-black text-[#A0522D]">{puzzle.title}</p>
            <span className="text-[11px] font-bold text-[#C88A18]">{diffStars}</span>
          </div>
          <p className="mt-2 text-[13px] font-bold leading-relaxed">{puzzle.face}</p>
        </div>
      </div>

      {/* 状态条 */}
      <div className="shrink-0 px-4 pt-1.5">
        <div className="flex items-center justify-between text-[10.5px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">
          <span>提问 {askedCount} 次{hintsUsed > 0 ? ` · 提示 ${hintsUsed}/2` : ''}</span>
          <span>用时 {soupFormatTime(elapsedNow)}</span>
        </div>
      </div>

      {/* 问答流（手账描边气泡） */}
      <div ref={scrollRef} data-testid="ts-chat" className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pt-2">
        <div className="flex flex-col gap-3 pb-3">
          {qas.map((m, i) => {
            if (m.role === 'verdict') {
              const k = m.kind ?? 'irrel';
              return (
                <div key={i} className="flex items-center justify-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: verdictDotColor(k) }} />
                  <span className="text-[12.5px] font-black text-[#3A3A3C]">裁判：{m.text}</span>
                </div>
              );
            }
            if (m.role === 'sys') {
              return (
                <div key={i} className="mx-auto max-w-[88%] rounded-full border-2 border-[#E8B04B]/60 bg-[#FFF6DF] dark:bg-[#3B3324] px-3.5 py-1.5 text-center text-[11.5px] font-bold leading-relaxed text-[#9A6A1F]">{m.text}</div>
              );
            }
            if (m.role === 'judge') {
              return (
                <div key={i} className="flex items-end gap-2">
                  <TurtleAvatar size={38} />
                  <div className="max-w-[78%] rounded-2xl rounded-tl-[4px] border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-3.5 py-2 text-[13px] font-bold leading-relaxed shadow-[2px_2px_0_rgba(43,38,32,0.5)]">{m.text}</div>
                </div>
              );
            }
            return (
              <div key={i} className="flex items-end justify-end gap-2">
                <div className={`max-w-[78%] rounded-2xl rounded-tr-[4px] border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 px-3.5 py-2 text-[13px] font-bold leading-relaxed shadow-[2px_2px_0_rgba(43,38,32,0.5)] ${m.isGuess ? 'bg-[#F5D76B]' : 'bg-[#C6D97E] dark:bg-[#41522B]'}`}>
                  {m.isGuess && <span className="mr-1 inline-block rounded-full bg-[#2b2620]/12 px-1.5 py-0.5 align-[2px] text-[9.5px] font-black">猜底</span>}
                  {m.text}
                </div>
                <PlayerAvatar src={profile.avatar} name={profile.name} size={38} />
              </div>
            );
          })}
          {busy && (
            <div className="flex items-center justify-center gap-1.5 py-1">
              <span className="soup-dots text-[#2b2620]/50 dark:text-[#EDE5D8]/55"><span /><span /><span /></span>
              <span className="text-[12px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">裁判思考中…</span>
            </div>
          )}
        </div>
      </div>

      {/* 操作（提示/揭底） + 输入 */}
      <div className="shrink-0 border-t-2 border-[#C9A96A]/70 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
        <div className="mb-2 flex gap-2">
          <button type="button" data-testid="ts-hint" disabled={hintsUsed >= (puzzle.hints?.length ?? 0) || reveal?.open === true} onClick={useHint} className="rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] px-3.5 py-1.5 text-[11.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95 active:shadow-none disabled:opacity-40">
            <Lightbulb className="mr-1 inline h-3.5 w-3.5" />提示 {hintsUsed}/{puzzle.hints.length}
          </button>
          <button type="button" data-testid="ts-giveup" onClick={() => endGame(false, 'giveup')} disabled={reveal?.open === true} className="rounded-full border-2 border-[#2b2620]/30 bg-white/80 dark:bg-[#3B342A]/85 px-3.5 py-1.5 text-[11.5px] font-black text-[#2b2620]/60 transition active:scale-95 disabled:opacity-40">
            <Eye className="mr-1 inline h-3.5 w-3.5" />揭晓汤底
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            data-testid="ts-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
            placeholder="问一个是非题，或直接说出你的推断…"
            disabled={busy || reveal?.open === true}
            className="min-w-0 flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-4 py-2.5 text-[13px] font-bold text-[#2b2620] placeholder-[#2b2620]/30 outline-none focus:border-[#C88A18]"
          />
          <button type="button" data-testid="ts-send" aria-label="发送" onClick={() => void submit()} disabled={busy || !input.trim() || reveal?.open === true} className="grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40">
            <Send className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {/* 结算（手账卡 + 垂直居中） */}
      {reveal?.open && puzzle && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="w-full max-w-[360px]">
            <div className="rv-in flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 ${reveal.win ? 'bg-[#F5C86E]' : 'bg-[#EDEDED]'}`}>
                {reveal.win ? <Trophy className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /> : <BookOpen className="h-5 w-5 text-[#6B6B6B]" strokeWidth={2.3} />}
              </span>
              <div className="min-w-0">
                <p className="text-[16px] font-black">{reveal.win ? '猜中了！汤底揭晓' : reveal.reason === 'timeout' ? '时间到 · 汤底揭晓' : '汤主揭底'}</p>
                <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">{profile.name?.trim() || '你'} · {soupFormatTime(reveal.seconds)} · 提问 {reveal.asked} 次</p>
              </div>
            </div>

            <div className="rv-in relative mt-3 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] dark:bg-[#2E251C] p-4 pt-5" style={{ animationDelay: '0.12s' }}>
              <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">汤底</span>
              <p className="text-[13.5px] font-bold leading-relaxed">{puzzle.truth}</p>
              <p className="mt-3 text-[12px] font-black text-[#A0522D]">推理要点</p>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {soupReasoningPoints(puzzle).map((pt, j) => (
                  <li key={j} className="flex items-start gap-1.5 text-[12px] font-bold leading-relaxed">
                    <span className="mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#C88A18]" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
              {rating && (
                <p className="rv-line mt-3 rounded-xl border-2 border-[#E8B04B]/60 bg-white/80 dark:bg-[#3B342A]/85 px-3 py-2 text-center text-[12.5px] font-black text-[#9A6A1F]">
                  {rating.grade} · {rating.label} · +{reveal.score} 分已入战绩
                </p>
              )}
              {!reveal.win && <p className="mt-3 text-center text-[12px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">本局 0 分 · 再来一锅？</p>}
            </div>

            <div className="rv-in mt-4 flex gap-2.5" style={{ animationDelay: '0.24s' }}>
              <button type="button" onClick={() => { if (cat) void startGame(cat, mode); }} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">再来一锅</button>
              <button type="button" onClick={() => { setPhase('home'); setPuzzle(null); setReveal(null); }} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回首页</button>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast text={toast} />}
      <style>{soupCss}</style>
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-4 py-2 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)]">
      {text}
    </div>
  );
}

const soupCss = `
.dark .idm-paper, html.dark .idm-paper { background-color: #211B14; background-image: linear-gradient(rgba(237,229,216,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(237,229,216,0.045) 1px, transparent 1px); }

.soup-dots { display: inline-flex; gap: 3px; margin-right: 4px; }
.soup-dots span { width: 4px; height: 4px; border-radius: 50%; background: currentColor; opacity: 0.4; animation: soup-blink 1.1s infinite; }
.soup-dots span:nth-child(2) { animation-delay: 0.18s; }
.soup-dots span:nth-child(3) { animation-delay: 0.36s; }
@keyframes soup-blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.9; } }
.rv-in { animation: rv-up 0.45s cubic-bezier(0.2,0.9,0.3,1.1) both; }
.rv-line { animation: rv-line 0.5s ease 0.3s both; }
@keyframes rv-up { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
@keyframes rv-line { from { transform: translateY(10px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
`;
