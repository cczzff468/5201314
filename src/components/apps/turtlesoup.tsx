'use client';

/**
 * 海龟汤 App（两款新游戏之一）。
 *
 * - 首页：四类汤库（本格/灵异/惊悚/甜汤 各 21 道，共 84 道内置——没配 API 也常玩常新）
 *   + 模式（经典 / 60 秒极速挑战）+ 邀请好友发卡 + 战绩中心直达；
 * - 对局：汤面卡 + 与「汤主」的是非问答（配 API → LLM 汤主；没配/挂了 → 离线关键词判定）；
 *   提示 2 条（扣分）、猜汤底（经典 2 次 / 60 秒模式猜错扣 5 秒）；
 * - 揭晓动画：汤锅揭盖 → 蒸汽散开 → 汤底卡逐段浮现；答对金色撒花 + 号角，
 *   超时/猜错冷灰收场——「揭晓动效」覆盖胜负两种结局；
 * - 终局自动记档战绩中心（recordGameResult kind='turtlesoup'）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Lightbulb, MessageCircleQuestion, Send, Timer, Volume2, VolumeX } from 'lucide-react';
import { useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndSoupAsk, sndSoupReveal } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import {
  SOUP_BANK_COUNT, SOUP_CATS, callSoupLlm, pickSoup, soupAiReady, soupGuessHit,
  soupJudgeOffline, soupJudgeSystem, soupMasterSystem, soupScore, soupsOfCat, type SoupCat, type SoupPuzzle,
} from '@/lib/games/turtlesoup';
import { ConfettiBurst } from './confetti-burst';
import { SoupInviteSheet } from './local-game-invite-sheet';

type Mode = 'classic' | 'speed60';

interface Qa {
  role: 'q' | 'a' | 'sys';
  text: string;
}

const SOUND_KEY = 'ts-sound';
const soundOn = (): boolean => {
  try { return window.localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
};

/** 汤锅（首页/汤主头像共用的小视觉） */
function SoupPot({ size = 64, steam = true, glow = false }: { size?: number; steam?: boolean; glow?: boolean }) {
  return (
    <div className="relative select-none" style={{ width: size, height: size }} aria-hidden="true">
      {steam && (
        <>
          <span className="soup-steam left-[30%]" />
          <span className="soup-steam left-[50%]" style={{ animationDelay: '0.9s' }} />
          <span className="soup-steam left-[68%]" style={{ animationDelay: '1.7s' }} />
        </>
      )}
      <svg viewBox="0 0 64 64" className="relative h-full w-full">
        <defs>
          <linearGradient id="soup-pot-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#5b6b8c" />
            <stop offset="100%" stopColor="#2b3550" />
          </linearGradient>
        </defs>
        <ellipse cx="32" cy="46" rx="26" ry="4" fill="#00000033" />
        <path d="M8 22 C8 40 16 46 32 46 C48 46 56 40 56 22 Z" fill="url(#soup-pot-g)" />
        <rect x="14" y="8" width="36" height="8" rx="4" fill="#8f9cb8" />
        <rect x="4" y="24" width="8" height="4" rx="2" fill="#8f9cb8" />
        <rect x="52" y="24" width="8" height="4" rx="2" fill="#8f9cb8" />
        {glow && <ellipse cx="32" cy="42" rx="16" ry="2.5" fill="#ffd76b88" />}
      </svg>
    </div>
  );
}

export default function TurtleSoupApp() {
  const closeApp = useUI((s) => s.closeApp);
  const switchToApp = useUI((s) => s.switchToApp);
  const [phase, setPhase] = useState<'home' | 'play'>('home');
  const [mode, setMode] = useState<Mode>('classic');
  const [cat, setCat] = useState<SoupCat | null>(null);
  const [puzzle, setPuzzle] = useState<SoupPuzzle | null>(null);
  const [qas, setQas] = useState<Qa[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [guesses, setGuesses] = useState(0);
  const [timeLeft, setTimeLeft] = useState(60);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [catSelect, setCatSelect] = useState(false);

  // 揭晓态：win / 超时 / 猜错 / 主动放弃
  const [reveal, setReveal] = useState<{ open: boolean; win: boolean; reason: 'guess' | 'timeout' | 'giveup' | 'wrong'; score: number } | null>(null);
  const [burst, setBurst] = useState(0);
  const [guessOpen, setGuessOpen] = useState(false);
  const [guessText, setGuessText] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const endedRef = useRef(false);

  useEffect(() => { setSound(soundOn()); }, []);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1800);
  }, []);

  // 对话流自动滚底
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [qas, busy]);

  const aiReady = useMemo(() => soupAiReady(), [phase, puzzle]);
  const catMeta = SOUP_CATS.find((c) => c.id === cat);

  const startGame = useCallback((c: SoupCat, m: Mode) => {
    const p = pickSoup(c);
    endedRef.current = false;
    setCatSelect(false);
    setCat(c);
    setMode(m);
    setPuzzle(p);
    setQas([{ role: 'a', text: `欢迎品尝这锅「${p.title}」。你可以问我任何能用「是 / 不是 / 与此无关」回答的问题。觉得想明白了，就猜汤底。` }]);
    setHintsUsed(0);
    setGuesses(0);
    setInput('');
    setReveal(null);
    setGuessOpen(false);
    setGuessText('');
    setTimeLeft(60);
    setPhase('play');
    sndSoupAsk(gate);
  }, [gate]);

  const endGame = useCallback((win: boolean, reason: 'guess' | 'timeout' | 'giveup' | 'wrong') => {
    if (endedRef.current || !puzzle) return;
    endedRef.current = true;
    const asked = qas.filter((x) => x.role === 'q').length;
    const score = win ? soupScore(puzzle, asked, hintsUsed, mode === 'speed60') : 0;
    setReveal({ open: true, win, reason, score });
    // 揭晓动效配乐（揭盖锣 + 胜利撒花号角）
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
        note: `${SOUP_CATS.find((c) => c.id === puzzle.cat)?.name ?? ''}·${puzzle.title}${mode === 'speed60' ? '（60秒极速）' : ''}`,
      });
    } catch { /* 战绩绝不影响游戏 */ }
  }, [puzzle, qas, hintsUsed, mode, gate]);

  // 60 秒倒计时（极速模式）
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

  // ---------------- 提问 ----------------
  const ask = useCallback(async () => {
    const q = input.trim();
    if (!q || busy || !puzzle || reveal?.open || endedRef.current) return;
    setInput('');
    setQas((l) => [...l, { role: 'q', text: q }]);
    setBusy(true);
    sndSoupAsk(gate);
    const catName = SOUP_CATS.find((c) => c.id === puzzle.cat)?.name ?? '本格';
    let text = '';
    if (aiReady) {
      text = await callSoupLlm([
        { role: 'system', content: soupMasterSystem(puzzle, catName) },
        { role: 'user', content: q },
      ]);
    }
    if (!text) text = soupJudgeOffline(puzzle, q).text;
    setQas((l) => [...l, { role: 'a', text }]);
    setBusy(false);
  }, [input, busy, puzzle, reveal, aiReady, gate]);

  // ---------------- 猜汤底 ----------------
  const submitGuess = useCallback(async () => {
    const g = guessText.trim();
    if (!g || !puzzle || reveal?.open || endedRef.current) return;
    setGuessOpen(false);
    setQas((l) => [...l, { role: 'q', text: `（猜汤底）${g}` }]);
    let hit = soupGuessHit(puzzle, g);
    if (aiReady) {
      const verdict = await callSoupLlm([
        { role: 'system', content: soupJudgeSystem(puzzle) },
        { role: 'user', content: g },
      ]);
      const v = verdict.trim();
      if (v) hit = /^(对|是|正确|√|true)/i.test(v) || /(答对|猜对|正确)/.test(v);
    }
    if (hit) {
      endGame(true, 'guess');
      return;
    }
    const n = guesses + 1;
    setGuesses(n);
    if (mode === 'classic' && n >= 2) {
      setQas((l) => [...l, { role: 'a', text: '汤主缓缓摇头：「不是这样的……」两次都猜偏了，锅盖要揭开了。' }]);
      endGame(false, 'wrong');
    } else if (mode === 'speed60') {
      setTimeLeft((v) => Math.max(0, v - 5));
      setQas((l) => [...l, { role: 'a', text: `汤主摇头：还没到真相。再猜一次要扣 5 秒（剩 ${Math.max(0, timeLeft - 5)} 秒）。` }]);
    } else {
      setQas((l) => [...l, { role: 'a', text: '汤主摇头：「还不是最接近真相的那句话。」你还有一次猜的机会。' }]);
    }
    setGuessText('');
  }, [guessText, puzzle, reveal, aiReady, endGame, guesses, mode, timeLeft]);

  // ---------------- 提示 ----------------
  const useHint = useCallback(() => {
    if (!puzzle || reveal?.open || hintsUsed >= (puzzle.hints?.length ?? 0)) return;
    const h = puzzle.hints[hintsUsed];
    setHintsUsed((v) => v + 1);
    setQas((l) => [...l, { role: 'sys', text: `💡 汤主低语（提示${hintsUsed + 1}/扣3分）：${h}` }]);
    sndCombo(gate, 2);
  }, [puzzle, reveal, hintsUsed, gate]);

  const askedCount = qas.filter((x) => x.role === 'q' && !x.text.startsWith('（猜汤底）')).length;

  // ================= 首页 =================
  if (phase === 'home') {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#243049] via-[#1a2338] to-[#12172a] text-white">
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="海龟汤，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full bg-white/12 transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-bold">海龟汤</p>
            <p className="text-[10.5px] text-white/60">情境推理 · 一问一答揭开真相</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 place-items-center rounded-full bg-white/12 transition active:scale-95">
            {sound ? <Volume2 className="h-4.5 w-4.5" strokeWidth={2.2} /> : <VolumeX className="h-4.5 w-4.5" strokeWidth={2.2} />}
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 汤锅 hero */}
          <div className="mt-2 flex flex-col items-center" aria-hidden="true">
            <SoupPot size={120} glow />
          </div>
          <p className="mt-3 text-center text-[12.5px] leading-relaxed text-white/70">
            内置 {SOUP_BANK_COUNT} 道汤（4 类 × 21）<br />{aiReady ? '✨ AI 汤主已就位——随你怎么问' : '🥣 本地汤主坐镇——没配 API 也常玩常新'}
          </p>

          {/* 模式 */}
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button type="button" data-testid="ts-mode-classic" onClick={() => { setMode('classic'); setCat(null); setPhase('play'); setCatSelect(true); }} className="rounded-2xl bg-gradient-to-br from-[#3b6ea5] to-[#274a75] p-3.5 text-left shadow-lg ring-1 ring-white/15 transition active:scale-[0.97]">
              <p className="text-[14px] font-bold">🍲 经典模式</p>
              <p className="mt-1 text-[10.5px] leading-tight text-white/70">不计时 · 慢慢问<br />两次猜汤底机会</p>
            </button>
            <button type="button" data-testid="ts-mode-speed60" onClick={() => { setMode('speed60'); setCat(null); setCatSelect(true); setPhase('play'); }} className="rounded-2xl bg-gradient-to-br from-[#c2543e] to-[#8a3425] p-3.5 text-left shadow-lg ring-1 ring-white/15 transition active:scale-[0.97]">
              <p className="text-[14px] font-bold">⏱️ 60 秒极速</p>
              <p className="mt-1 text-[10.5px] leading-tight text-white/70">限时追问 · 猜错扣 5 秒<br />拼的是直觉</p>
            </button>
          </div>

          {/* 汤库分类 */}
          <p className="mt-5 mb-2 px-1 text-[12px] font-bold text-white/80">选一锅汤（点类直接开局）</p>
          <div className="grid grid-cols-2 gap-2.5">
            {SOUP_CATS.map((c) => (
              <button key={c.id} type="button" data-testid={`ts-cat-${c.id}`} onClick={() => startGame(c.id, mode)} className={`rounded-2xl bg-gradient-to-br ${c.grad} p-3.5 text-left shadow-lg ring-1 ring-white/15 transition active:scale-[0.97]`}>
                <p className="text-[15px] font-black">{c.emoji} {c.name}</p>
                <p className="mt-1 text-[10.5px] leading-tight text-white/75">{c.desc}</p>
                <p className="mt-2 text-[10px] font-bold text-white/60">{soupsOfCat(c.id).length} 道 · 玩过自动换新</p>
              </button>
            ))}
          </div>

          {/* 战绩 / 邀请 */}
          <div className="mt-5 flex gap-2.5">
            <button type="button" onClick={() => switchToApp('gamerecord')} className="flex-1 rounded-full bg-white/12 px-4 py-2.5 text-[12.5px] font-bold ring-1 ring-white/15 transition active:scale-[0.97]">
              🏆 战绩中心
            </button>
            <button type="button" data-testid="ts-invite" onClick={() => setInviteOpen(true)} className="flex-1 rounded-full bg-white/12 px-4 py-2.5 text-[12.5px] font-bold ring-1 ring-white/15 transition active:scale-[0.97]">
              💌 邀请好友
            </button>
          </div>
        </div>

        <SoupInviteSheet open={inviteOpen} onClose={() => setInviteOpen(false)} onToast={showToast} />
        {toast && <Toast text={toast} />}
        <style>{soupCss}</style>
      </div>
    );
  }

  // ================= 选类过渡（模式未定点类时先进这里选类） =================
  if (catSelect && !puzzle) {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#243049] via-[#1a2338] to-[#12172a] text-white">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { setCatSelect(false); setPhase('home'); }} aria-label="返回模式选择" className="grid h-9 w-9 place-items-center rounded-full bg-white/12 transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center text-[16px] font-bold">{mode === 'speed60' ? '60 秒极速 · 选一锅' : '经典模式 · 选一锅'}</div>
          <span className="h-9 w-9" />
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            {SOUP_CATS.map((c) => (
              <button key={c.id} type="button" data-testid={`ts-sel-${c.id}`} onClick={() => startGame(c.id, mode)} className={`rounded-2xl bg-gradient-to-br ${c.grad} p-4 text-left shadow-lg ring-1 ring-white/15 transition active:scale-[0.97]`}>
                <p className="text-[16px] font-black">{c.emoji} {c.name}</p>
                <p className="mt-1 text-[11px] leading-tight text-white/75">{c.desc}</p>
                <p className="mt-2 text-[10px] font-bold text-white/60">{soupsOfCat(c.id).length} 道</p>
              </button>
            ))}
          </div>
        </div>
        <style>{soupCss}</style>
      </div>
    );
  }

  // ================= 对局 =================
  const diffStars = puzzle ? '★'.repeat(puzzle.diff) + '☆'.repeat(3 - puzzle.diff) : '';
  const urgent = mode === 'speed60' && timeLeft <= 10;
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#243049] via-[#1a2338] to-[#12172a] text-white">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('home'); setPuzzle(null); setCatSelect(false); }} aria-label="返回海龟汤首页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/12 transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 truncate text-center">
          <p className="truncate text-[15px] font-bold">{catMeta?.emoji} {catMeta?.name} · {mode === 'speed60' ? '60秒极速' : '经典'}</p>
        </div>
        {mode === 'speed60' ? (
          <span data-testid="ts-timer" className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-black tabular-nums ring-1 ${urgent ? 'bg-[#c2543e]/80 ring-white/25' : 'bg-white/12 ring-white/15'}`}>
            <Timer className="mr-0.5 inline h-3.5 w-3.5" />{timeLeft}s
          </span>
        ) : <span className="h-9 w-9 shrink-0" />}
      </div>

      {/* 汤面卡 */}
      <div className="shrink-0 px-3">
        <div data-testid="ts-face" className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/12 backdrop-blur-sm">
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-black text-[#ffd76b]">汤面 · {puzzle?.title}</p>
            <span className="text-[11px] font-bold text-[#ffd76b]/80">{diffStars}</span>
          </div>
          <p className="mt-1.5 text-[13px] leading-relaxed text-white/90">{puzzle?.face}</p>
        </div>
      </div>

      {/* 状态条 */}
      <div className="shrink-0 px-3 pt-2">
        <div className="flex items-center justify-between text-[10.5px] font-bold text-white/55">
          <span>提问 {askedCount} 次 {hintsUsed > 0 && `· 提示 ${hintsUsed}/2（扣分）`}</span>
          <span>{aiReady ? 'AI 汤主' : '本地汤主'}</span>
        </div>
      </div>

      {/* 问答流 */}
      <div ref={scrollRef} data-testid="ts-chat" className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pt-1">
        <div className="flex flex-col gap-2 pb-2">
          {qas.map((m, i) => (
            m.role === 'sys' ? (
              <div key={i} className="mx-auto max-w-[86%] rounded-full bg-[#ffd76b]/15 px-3 py-1.5 text-center text-[11.5px] leading-relaxed text-[#ffe9a8] ring-1 ring-[#ffd76b]/25">{m.text}</div>
            ) : m.role === 'q' ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[82%] rounded-2xl rounded-br-md bg-[#4c7ec7] px-3 py-2 text-[13px] leading-relaxed text-white shadow">{m.text}</div>
              </div>
            ) : (
              <div key={i} className="flex items-end gap-1.5">
                <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/12 ring-1 ring-white/15">
                  <SoupPot size={26} steam={false} />
                </div>
                <div className="max-w-[82%] rounded-2xl rounded-bl-md bg-white/12 px-3 py-2 text-[13px] leading-relaxed text-white/95 ring-1 ring-white/10">{m.text}</div>
              </div>
            )
          ))}
          {busy && (
            <div className="flex items-end gap-1.5">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/12 ring-1 ring-white/15"><SoupPot size={26} steam={false} /></div>
              <div className="rounded-2xl rounded-bl-md bg-white/12 px-3.5 py-2.5 text-[13px] text-white/70 ring-1 ring-white/10">
                <span className="soup-dots"><span /><span /><span /></span> 汤主搅动着汤勺…
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 操作 + 输入 */}
      <div className="shrink-0 border-t border-white/10 bg-black/15 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
        <div className="mb-2 flex gap-2">
          <button type="button" data-testid="ts-hint" disabled={hintsUsed >= (puzzle?.hints?.length ?? 0) || reveal?.open === true} onClick={useHint} className="flex-1 rounded-full bg-[#ffd76b]/18 px-3 py-2 text-[11.5px] font-bold text-[#ffe9a8] ring-1 ring-[#ffd76b]/30 transition active:scale-95 disabled:opacity-40">
            <Lightbulb className="mr-1 inline h-3.5 w-3.5" />提示 {puzzle ? `${hintsUsed}/${puzzle.hints.length}` : ''}
          </button>
          <button type="button" data-testid="ts-guess" onClick={() => setGuessOpen(true)} disabled={reveal?.open === true} className="flex-1 rounded-full bg-[#e8890c]/85 px-3 py-2 text-[11.5px] font-black text-white ring-1 ring-white/20 transition active:scale-95 disabled:opacity-40">
            <MessageCircleQuestion className="mr-1 inline h-3.5 w-3.5" />猜汤底
          </button>
          <button type="button" data-testid="ts-giveup" onClick={() => endGame(false, 'giveup')} disabled={reveal?.open === true} className="rounded-full bg-white/10 px-3.5 py-2 text-[11.5px] font-bold text-white/70 ring-1 ring-white/15 transition active:scale-95 disabled:opacity-40">
            揭底
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            data-testid="ts-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void ask(); }}
            placeholder="问汤主一个是非题…"
            disabled={busy || reveal?.open === true}
            className="min-w-0 flex-1 rounded-full bg-white/12 px-4 py-2.5 text-[13px] text-white placeholder-white/40 outline-none ring-1 ring-white/15 focus:ring-white/30"
          />
          <button type="button" data-testid="ts-send" aria-label="发送提问" onClick={() => void ask()} disabled={busy || !input.trim() || reveal?.open === true} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#4c7ec7] text-white shadow transition active:scale-95 disabled:opacity-40">
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 猜汤底弹层 */}
      {guessOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-6 backdrop-blur-[2px]" onClick={() => setGuessOpen(false)}>
          <div className="w-full max-w-[320px] rounded-3xl bg-[#1c2540] p-5 ring-1 ring-white/15" onClick={(e) => e.stopPropagation()}>
            <p className="text-center text-[15px] font-black text-[#ffd76b]">说出你心中的汤底</p>
            <p className="mt-1 text-center text-[11px] text-white/55">{mode === 'classic' ? `经典模式：还有 ${Math.max(0, 2 - guesses)} 次机会` : '60 秒模式：猜错扣 5 秒'}</p>
            <textarea
              data-testid="ts-guess-input"
              value={guessText}
              onChange={(e) => setGuessText(e.target.value)}
              rows={3}
              placeholder="这锅汤的真相是……"
              className="mt-3 w-full resize-none rounded-2xl bg-white/10 px-3.5 py-2.5 text-[13px] text-white placeholder-white/35 outline-none ring-1 ring-white/15 focus:ring-[#ffd76b]/50"
            />
            <div className="mt-3.5 flex gap-2.5">
              <button type="button" onClick={() => setGuessOpen(false)} className="flex-1 rounded-full bg-white/10 py-2.5 text-[13px] font-bold text-white/80 ring-1 ring-white/15 transition active:scale-95">再想想</button>
              <button type="button" data-testid="ts-guess-send" onClick={() => void submitGuess()} disabled={!guessText.trim()} className="flex-1 rounded-full bg-gradient-to-b from-[#ffd76b] to-[#e8a821] py-2.5 text-[13px] font-black text-[#5b3a12] shadow transition active:scale-95 disabled:opacity-40">开猜</button>
            </div>
          </div>
        </div>
      )}

      {/* 揭晓动画（胜负两种结局都走这里） */}
      {reveal?.open && puzzle && (
        <div data-testid="ts-reveal" className={`fixed inset-0 z-[70] flex flex-col items-center overflow-hidden px-5 backdrop-blur-[6px] ${reveal.win ? 'rv-win-bg' : 'rv-lose-bg'}`}>
          <ConfettiBurst burst={burst} />
          {/* 揭盖的汤锅 */}
          <div className="relative mt-[16%] h-[150px] w-[150px]" aria-hidden="true">
            <span className="soup-steam left-[28%]" />
            <span className="soup-steam left-[52%]" style={{ animationDelay: '0.8s' }} />
            <span className="soup-steam left-[70%]" style={{ animationDelay: '1.6s' }} />
            <svg viewBox="0 0 64 64" className="rv-pot h-full w-full">
              <ellipse cx="32" cy="46" rx="26" ry="4" fill="#00000055" />
              <path d="M8 22 C8 40 16 46 32 46 C48 46 56 40 56 22 Z" fill={reveal.win ? '#3d4f77' : '#333c52'} />
              <ellipse cx="32" cy="27" rx="22" ry="3.5" fill={reveal.win ? '#ffd76b' : '#9fb0c8'} />
              <rect x="4" y="24" width="8" height="4" rx="2" fill="#8f9cb8" />
              <rect x="52" y="24" width="8" height="4" rx="2" fill="#8f9cb8" />
              <g className="rv-lid">
                <rect x="14" y="8" width="36" height="8" rx="4" fill="#a8b4cc" />
                <rect x="29" y="4" width="6" height="5" rx="2.5" fill="#c3cee0" />
              </g>
            </svg>
            {reveal.win && <span className="rv-glowring" />}
          </div>

          {/* 结果标 */}
          <div className="rv-reveal-tag mt-4 rounded-full px-5 py-1.5 text-[15px] font-black shadow-lg" style={{ background: reveal.win ? 'linear-gradient(180deg,#ffd76b,#e8a821)' : 'rgba(255,255,255,0.16)', color: reveal.win ? '#5b3a12' : '#ffffffcc' }}>
            {reveal.win ? '🎉 猜中了！汤底揭晓' : reveal.reason === 'timeout' ? '⏱️ 时间到——汤底揭晓' : reveal.reason === 'wrong' ? '❌ 两次猜偏——汤底揭晓' : '🥣 汤主揭底'}
          </div>

          {/* 汤底卡（逐段浮现） */}
          <div className="rv-reveal-card mt-4 w-full max-w-[360px] rounded-3xl bg-black/35 px-5 py-4 ring-1 ring-white/15">
            <p className="rv-line text-[11px] font-black tracking-widest text-[#ffd76b]/90" style={{ animationDelay: '1.05s' }}>汤底 · {puzzle.title}</p>
            <p className="rv-line mt-2 text-[13.5px] leading-relaxed text-white/95" style={{ animationDelay: '1.2s' }}>{puzzle.truth}</p>
            <p className="rv-line mt-3 text-center text-[15px] font-black" style={{ animationDelay: '1.45s' }}>
              {reveal.win ? <span className="text-[#ffd76b]">+{reveal.score} 分已入战绩</span> : <span className="text-white/70">本局 0 分 · 再来一锅？</span>}
            </p>
          </div>

          <div className="rv-btns mt-auto mb-[max(28px,env(safe-area-inset-bottom))] flex w-full max-w-[360px] gap-2.5 pb-4">
            <button type="button" onClick={() => { if (cat) startGame(cat, mode); }} className="flex-1 rounded-full bg-white/12 py-3 text-[13.5px] font-bold text-white ring-1 ring-white/20 transition active:scale-95">再来一锅</button>
            <button type="button" onClick={() => { setPhase('home'); setPuzzle(null); setReveal(null); setCatSelect(false); }} className="flex-1 rounded-full bg-gradient-to-b from-[#ffd76b] to-[#e8a821] py-3 text-[13.5px] font-black text-[#5b3a12] shadow transition active:scale-95">回首页</button>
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
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-[12.5px] font-bold text-white shadow-lg">
      {text}
    </div>
  );
}

const soupCss = `
.soup-steam { position: absolute; top: -14px; width: 8px; height: 18px; border-radius: 999px; background: linear-gradient(180deg, rgba(255,255,255,0), rgba(255,255,255,0.5), rgba(255,255,255,0)); filter: blur(2px); animation: soup-steam 2.8s ease-in-out infinite; }
@keyframes soup-steam { 0% { transform: translateY(0) scaleX(1); opacity: 0; } 30% { opacity: 0.8; } 100% { transform: translateY(-26px) scaleX(1.9); opacity: 0; } }
.soup-dots { display: inline-flex; gap: 3px; margin-right: 2px; }
.soup-dots span { width: 4px; height: 4px; border-radius: 50%; background: currentColor; opacity: 0.4; animation: soup-blink 1.1s infinite; }
.soup-dots span:nth-child(2) { animation-delay: 0.18s; }
.soup-dots span:nth-child(3) { animation-delay: 0.36s; }
@keyframes soup-blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.9; } }
.rv-win-bg { background: radial-gradient(ellipse at 50% 30%, rgba(90,110,160,0.75) 0%, rgba(10,14,26,0.9) 70%); animation: rv-fade 0.3s ease both; }
.rv-lose-bg { background: radial-gradient(ellipse at 50% 30%, rgba(50,58,76,0.7) 0%, rgba(10,12,20,0.92) 70%); animation: rv-fade 0.3s ease both; }
@keyframes rv-fade { from { opacity: 0; } to { opacity: 1; } }
.rv-pot { animation: rv-pot-in 0.55s cubic-bezier(0.34,1.4,0.5,1) both; }
@keyframes rv-pot-in { from { transform: scale(0.7); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.rv-lid { animation: rv-lid 0.8s cubic-bezier(0.4,0,0.2,1) 0.35s both; }
@keyframes rv-lid { 0% { transform: translate(0,0) rotate(0); } 100% { transform: translate(26px,-46px) rotate(38deg); opacity: 0.25; } }
.rv-glowring { position: absolute; inset: -18px; border-radius: 50%; border: 2px solid rgba(255,215,107,0.55); box-shadow: 0 0 34px rgba(255,215,107,0.45); animation: rv-ring 1.2s ease 0.8s both; }
@keyframes rv-ring { from { transform: scale(0.5); opacity: 0; } 60% { opacity: 1; } to { transform: scale(1.15); opacity: 0; } }
.rv-reveal-tag { animation: rv-up 0.5s cubic-bezier(0.2,0.9,0.3,1.2) 0.85s both; }
.rv-reveal-card { animation: rv-up 0.55s cubic-bezier(0.2,0.9,0.3,1.2) 0.95s both; }
.rv-line { animation: rv-line 0.5s ease both; }
@keyframes rv-up { from { transform: translateY(26px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
@keyframes rv-line { from { transform: translateY(12px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
.rv-btns { animation: rv-up 0.5s ease 1.55s both; }
`;
