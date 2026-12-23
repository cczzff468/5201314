'use client';

/**
 * 海龟汤 App v2 —— 粉紫梦幻改版（机主截图风格）+ 严格裁判逻辑（机主令）。
 *
 * 视觉（对齐截图）：
 * - 淡粉紫渐变背景（#F5E9F7 → #FBEAF5）；
 * - 汤面卡：白底 + 粉色虚线描边（#F0A8C8）+ 居中砖红「汤面」标题（#D96B6B）+ 居中插画 + 加粗正文；
 * - 对话面板：纯白大圆角卡（24px），极淡粉影；
 * - 气泡：玩家=右侧淡紫 #C9B6E4/深紫字 #4A2B8C；裁判闲聊=左侧浅灰 #F2F2F2/黑字；
 * - 裁判四判=居中「● 裁判：是/不是/无关/无法回答」，绿点 #5FD35F / 红点 #E04040 / 灰点；
 * - 提示与猜底反馈=居中琥珀胶囊。
 *
 * 逻辑（严格版）：
 * - AI 裁判只答四判：是 / 不是 / 无关 / 无法回答（系统词约束 + 解析失败回落离线判定）；
 * - 猜汤底三档：正确（结算）/ 部分正确（继续）/ 再想想（继续；60秒模式扣 5 秒）；
 * - 提示每局 2 次；经典模式不限猜底次数；
 * - 结算页：汤底 + 推理要点 + 用时 + 提问次数 + 评价称号 + 计分入战绩。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Lightbulb, MessageCircleQuestion, Send, Timer, Volume2, VolumeX, Sparkles } from 'lucide-react';
import { useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndSoupAsk, sndSoupReveal } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import {
  SOUP_BANK_COUNT, SOUP_CATS, SOUP_VERDICT_LABEL, callSoupLlm, pickSoup, soupAiReady,
  soupFormatTime, soupGuessHit, soupJudgeOffline, soupJudgeSystem, soupMasterSystem,
  soupParseGuess, soupParseVerdict, soupRating, soupReasoningPoints, soupScore,
  soupsOfCat, type SoupCat, type SoupGuessLevel, type SoupPuzzle, type SoupVerdict,
} from '@/lib/games/turtlesoup';
import { ConfettiBurst } from './confetti-burst';
import { SoupInviteSheet } from './local-game-invite-sheet';

type Mode = 'classic' | 'speed60';

interface Qa {
  role: 'q' | 'judge' | 'verdict' | 'sys';
  text: string;
  kind?: SoupVerdict;
}

const SOUND_KEY = 'ts-sound';
const soundOn = (): boolean => {
  try { return window.localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
};

/** 裁判头像：小海龟（居中圆底） */
function TurtleAvatar({ size = 44 }: { size?: number }) {
  return (
    <div className="grid shrink-0 place-items-center rounded-full bg-white shadow-[0_2px_8px_rgba(200,150,200,0.35)] ring-2 ring-[#F0A8C8]/60" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 48 48" style={{ width: size * 0.78, height: size * 0.78 }}>
        <ellipse cx="24" cy="38" rx="13" ry="2.5" fill="#C9B6E455" />
        <path d="M13 20 C13 30 17 34 24 34 C31 34 35 30 35 20 Z" fill="#9BC49B" />
        <path d="M16 20 C16 27 19 30.5 24 30.5 C29 30.5 32 27 32 20 Z" fill="#C9A8E4" />
        <path d="M16 20 C16 27 19 30.5 24 30.5 C29 30.5 32 27 32 20 Z" fill="none" stroke="#8A6BB8" strokeWidth="1" strokeDasharray="3 2" />
        <circle cx="24" cy="14.5" r="6" fill="#A8D8A8" />
        <circle cx="21.8" cy="13.5" r="0.9" fill="#2A3520" />
        <circle cx="26.2" cy="13.5" r="0.9" fill="#2A3520" />
        <path d="M22.5 16.5 Q24 17.8 25.5 16.5" stroke="#2A3520" strokeWidth="0.9" fill="none" strokeLinecap="round" />
        <rect x="11" y="22" width="5" height="4.5" rx="2.2" fill="#A8D8A8" />
        <rect x="32" y="22" width="5" height="4.5" rx="2.2" fill="#A8D8A8" />
      </svg>
    </div>
  );
}

/** 玩家头像：奶黄圆脸玩偶（截图右气泡同款位） */
function PlayerAvatar({ size = 44 }: { size?: number }) {
  return (
    <div className="grid shrink-0 place-items-center rounded-full bg-white shadow-[0_2px_8px_rgba(200,150,200,0.35)] ring-2 ring-[#C9B6E4]/70" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 48 48" style={{ width: size * 0.8, height: size * 0.8 }}>
        <path d="M12 18 C12 8 18 5 24 5 C30 5 36 8 36 18 C36 26 40 30 40 36 C40 42 33 45 24 45 C15 45 8 42 8 36 C8 30 12 26 12 18 Z" fill="#F5D76B" stroke="#E8B84B" strokeWidth="1.5" />
        <circle cx="19" cy="22" r="1.8" fill="#5B4212" />
        <circle cx="29" cy="22" r="1.8" fill="#5B4212" />
        <ellipse cx="24" cy="28.5" rx="2.2" ry="1.6" fill="#E8967A" />
        <path d="M20.5 32 Q24 35 27.5 32" stroke="#5B4212" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/** 汤锅（首页 hero；粉紫主题） */
function SoupPot({ size = 110 }: { size?: number }) {
  return (
    <div className="relative select-none" style={{ width: size, height: size }} aria-hidden="true">
      <span className="soup-steam left-[30%]" />
      <span className="soup-steam left-[50%]" style={{ animationDelay: '0.9s' }} />
      <span className="soup-steam left-[68%]" style={{ animationDelay: '1.7s' }} />
      <svg viewBox="0 0 64 64" className="relative h-full w-full">
        <defs>
          <linearGradient id="soup-pot-g2" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#C9A8E4" />
            <stop offset="100%" stopColor="#8A6BB8" />
          </linearGradient>
        </defs>
        <ellipse cx="32" cy="46" rx="26" ry="4" fill="#B08AC855" />
        <path d="M8 22 C8 40 16 46 32 46 C48 46 56 40 56 22 Z" fill="url(#soup-pot-g2)" />
        <rect x="14" y="8" width="36" height="8" rx="4" fill="#E8D4F5" />
        <rect x="4" y="24" width="8" height="4" rx="2" fill="#E8D4F5" />
        <rect x="52" y="24" width="8" height="4" rx="2" fill="#E8D4F5" />
        <ellipse cx="32" cy="42" rx="16" ry="2.5" fill="#FFD9E8" />
      </svg>
    </div>
  );
}

/** 汤面卡插画：锅里的小海龟（居中装饰） */
function SoupFaceArt({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 90" className={className} aria-hidden="true">
      <ellipse cx="110" cy="78" rx="72" ry="6" fill="#F0A8C833" />
      <path d="M52 34 C52 62 74 72 110 72 C146 72 168 62 168 34 Z" fill="#E8D4F5" />
      <path d="M52 34 C52 62 74 72 110 72 C146 72 168 62 168 34 Z" fill="none" stroke="#C9A8E4" strokeWidth="2" />
      <ellipse cx="110" cy="34" rx="58" ry="9" fill="#FFD9E8" stroke="#F0A8C8" strokeWidth="1.5" />
      <rect x="42" y="30" width="12" height="6" rx="3" fill="#C9A8E4" />
      <rect x="166" y="30" width="12" height="6" rx="3" fill="#C9A8E4" />
      <rect x="94" y="14" width="32" height="7" rx="3.5" fill="#D9C2F0" />
      <rect x="106" y="9" width="8" height="6" rx="3" fill="#E8D4F5" />
      <circle cx="110" cy="44" r="9" fill="#A8D8A8" />
      <path d="M102 44 C102 50 105 52.5 110 52.5 C115 52.5 118 50 118 44 Z" fill="#C9A8E4" />
      <circle cx="107" cy="42" r="1.2" fill="#2A3520" />
      <circle cx="113" cy="42" r="1.2" fill="#2A3520" />
      <path d="M107 45.5 Q110 47.5 113 45.5" stroke="#2A3520" strokeWidth="1" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** 判决圆点颜色 */
function verdictDotColor(kind: SoupVerdict): string {
  if (kind === 'yes') return '#5FD35F';
  if (kind === 'no') return '#E04040';
  return '#B0B0B0';
}

export default function TurtleSoupApp() {
  const closeApp = useUI((s) => s.closeApp);
  const switchToApp = useUI((s) => s.switchToApp);
  const [phase, setPhase] = useState<'home' | 'list' | 'play'>('home');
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

  // 揭晓态：win / 超时 / 主动揭底
  const [reveal, setReveal] = useState<{ open: boolean; win: boolean; reason: 'guess' | 'timeout' | 'giveup'; score: number; seconds: number; asked: number } | null>(null);
  const [burst, setBurst] = useState(0);
  const [guessOpen, setGuessOpen] = useState(false);
  const [guessText, setGuessText] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const endedRef = useRef(false);
  const startedAtRef = useRef(0);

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

  const startPuzzle = useCallback((p: SoupPuzzle, c: SoupCat, m: Mode) => {
    endedRef.current = false;
    startedAtRef.current = Date.now();
    setCat(c);
    setMode(m);
    setPuzzle(p);
    setQas([
      { role: 'judge', text: `欢迎品尝这锅「${p.title}」。问我任何能用「是 / 不是 / 无关」回答的问题；觉得想明白了，就猜汤底。` },
    ]);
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

  const startGame = useCallback((c: SoupCat, m: Mode) => {
    startPuzzle(pickSoup(c), c, m);
  }, [startPuzzle]);

  const endGame = useCallback((win: boolean, reason: 'guess' | 'timeout' | 'giveup') => {
    if (endedRef.current || !puzzle) return;
    endedRef.current = true;
    const asked = qas.filter((x) => x.role === 'q' && !x.text.startsWith('（猜汤底）')).length;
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

  // ---------------- 提问（严格四判） ----------------
  const ask = useCallback(async () => {
    const q = input.trim();
    if (!q || busy || !puzzle || reveal?.open || endedRef.current) return;
    setInput('');
    setQas((l) => [...l, { role: 'q', text: q }]);
    setBusy(true);
    sndSoupAsk(gate);
    const catName = SOUP_CATS.find((c) => c.id === puzzle.cat)?.name ?? '本格';
    let kind: SoupVerdict | null = null;
    if (aiReady) {
      const out = await callSoupLlm([
        { role: 'system', content: soupMasterSystem(puzzle, catName) },
        { role: 'user', content: q },
      ]);
      kind = soupParseVerdict(out);
    }
    if (!kind) kind = soupJudgeOffline(puzzle, q).kind;
    setQas((l) => [...l, { role: 'verdict', kind, text: SOUP_VERDICT_LABEL[kind as SoupVerdict] }]);
    setBusy(false);
  }, [input, busy, puzzle, reveal, aiReady, gate]);

  // ---------------- 猜汤底（三档判定） ----------------
  const submitGuess = useCallback(async () => {
    const g = guessText.trim();
    if (!g || busy || !puzzle || reveal?.open || endedRef.current) return;
    setGuessOpen(false);
    setQas((l) => [...l, { role: 'q', text: `（猜汤底）${g}` }]);
    setBusy(true);
    let level: SoupGuessLevel | null = null;
    if (aiReady) {
      const verdict = await callSoupLlm([
        { role: 'system', content: soupJudgeSystem(puzzle) },
        { role: 'user', content: g },
      ]);
      level = soupParseGuess(verdict);
    }
    if (!level) level = soupGuessHit(puzzle, g);
    setBusy(false);
    setGuesses((v) => v + 1);
    if (level === 'correct') {
      endGame(true, 'guess');
      return;
    }
    if (level === 'partial') {
      setQas((l) => [...l, { role: 'sys', text: '🟡 部分正确——命中了一些关键点，但还差一口气，继续补全真相。' }]);
    } else if (mode === 'speed60') {
      setTimeLeft((v) => Math.max(0, v - 5));
      setQas((l) => [...l, { role: 'sys', text: `🔴 再想想——偏离了真相（扣 5 秒，剩 ${Math.max(0, timeLeft - 5)} 秒）。` }]);
    } else {
      setQas((l) => [...l, { role: 'sys', text: '🔴 再想想——这个方向偏离了真相。' }]);
    }
    setGuessText('');
  }, [guessText, busy, puzzle, reveal, aiReady, endGame, mode, timeLeft]);

  // ---------------- 提示（每局 2 次） ----------------
  const useHint = useCallback(() => {
    if (!puzzle || reveal?.open || hintsUsed >= (puzzle.hints?.length ?? 0)) return;
    const h = puzzle.hints[hintsUsed];
    setHintsUsed((v) => v + 1);
    setQas((l) => [...l, { role: 'sys', text: `💡 关键提示（${hintsUsed + 1}/${puzzle.hints.length}）：${h}` }]);
    sndCombo(gate, 2);
  }, [puzzle, reveal, hintsUsed, gate]);

  const askedCount = qas.filter((x) => x.role === 'q' && !x.text.startsWith('（猜汤底）')).length;
  const elapsedNow = startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0;

  // ================= 首页 =================
  if (phase === 'home') {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#F5E9F7] via-[#F7E4F2] to-[#FBEAF5] text-[#3A2456]">
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="海龟汤，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full bg-white/70 shadow-sm transition active:scale-95">
            <ChevronLeft className="h-5 w-5 text-[#6B4A8C]" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black text-[#4A2B8C]">海龟汤</p>
            <p className="text-[10.5px] text-[#A78BC4]">情境推理 · 一问一答揭开真相</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 place-items-center rounded-full bg-white/70 shadow-sm transition active:scale-95">
            {sound ? <Volume2 className="h-4.5 w-4.5 text-[#6B4A8C]" strokeWidth={2.2} /> : <VolumeX className="h-4.5 w-4.5 text-[#6B4A8C]" strokeWidth={2.2} />}
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 汤锅 hero */}
          <div className="mt-2 flex flex-col items-center" aria-hidden="true">
            <SoupPot size={120} />
          </div>
          <p className="mt-3 text-center text-[12.5px] leading-relaxed text-[#8A6BA8]">
            内置 {SOUP_BANK_COUNT} 道汤（4 类 × 21）<br />{aiReady ? '✨ AI 裁判已就位——只答「是 / 不是 / 无关 / 无法回答」' : '🥣 本地裁判坐镇——没配 API 也常玩常新'}
          </p>

          {/* 模式 */}
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button type="button" data-testid="ts-mode-classic" onClick={() => setMode('classic')} className={`rounded-2xl p-3.5 text-left shadow-md transition active:scale-[0.97] ${mode === 'classic' ? 'bg-white ring-2 ring-[#C9B6E4]' : 'bg-white/60 ring-1 ring-[#E8D4F5]'}`}>
              <p className="text-[14px] font-black text-[#4A2B8C]">🍲 经典模式</p>
              <p className="mt-1 text-[10.5px] leading-tight text-[#A78BC4]">不限时 · 慢慢问<br />猜错不扣、提示 2 次</p>
            </button>
            <button type="button" data-testid="ts-mode-speed60" onClick={() => setMode('speed60')} className={`rounded-2xl p-3.5 text-left shadow-md transition active:scale-[0.97] ${mode === 'speed60' ? 'bg-white ring-2 ring-[#F0A8C8]' : 'bg-white/60 ring-1 ring-[#F5D8E8]'}`}>
              <p className="text-[14px] font-black text-[#B04A6A]">⏱️ 60 秒极速</p>
              <p className="mt-1 text-[10.5px] leading-tight text-[#C48BA8]">限时追问 · 猜错扣 5 秒<br />拼的是直觉</p>
            </button>
          </div>

          {/* 汤库分类（点类 → 选汤列表） */}
          <p className="mt-5 mb-2 px-1 text-[12px] font-black text-[#6B4A8C]">选一锅汤（点类挑题）</p>
          <div className="grid grid-cols-2 gap-2.5">
            {SOUP_CATS.map((c) => (
              <button key={c.id} type="button" data-testid={`ts-cat-${c.id}`} onClick={() => { setCat(c.id); setPhase('list'); }} className="rounded-2xl bg-white/85 p-3.5 text-left shadow-md ring-1 ring-[#EBD8F0] transition active:scale-[0.97]">
                <p className="text-[15px] font-black text-[#4A2B8C]">{c.emoji} {c.name}</p>
                <p className="mt-1 text-[10.5px] leading-tight text-[#A78BC4]">{c.desc}</p>
                <p className="mt-2 text-[10px] font-bold text-[#C9A8E4]">{soupsOfCat(c.id).length} 道 · 点开挑一锅</p>
              </button>
            ))}
          </div>

          {/* 战绩 / 邀请 */}
          <div className="mt-5 flex gap-2.5">
            <button type="button" onClick={() => switchToApp('gamerecord')} className="flex-1 rounded-full bg-white/85 px-4 py-2.5 text-[12.5px] font-black text-[#4A2B8C] shadow-md ring-1 ring-[#EBD8F0] transition active:scale-[0.97]">
              🏆 战绩中心
            </button>
            <button type="button" data-testid="ts-invite" onClick={() => setInviteOpen(true)} className="flex-1 rounded-full bg-white/85 px-4 py-2.5 text-[12.5px] font-black text-[#4A2B8C] shadow-md ring-1 ring-[#EBD8F0] transition active:scale-[0.97]">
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

  // ================= 选汤列表（开始页：选汤、看难度、开始） =================
  if (phase === 'list' && cat) {
    const list = soupsOfCat(cat);
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#F5E9F7] via-[#F7E4F2] to-[#FBEAF5] text-[#3A2456]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { setPhase('home'); setCat(null); }} aria-label="返回海龟汤首页" className="grid h-9 w-9 place-items-center rounded-full bg-white/70 shadow-sm transition active:scale-95">
            <ChevronLeft className="h-5 w-5 text-[#6B4A8C]" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[15px] font-black text-[#4A2B8C]">{catMeta?.emoji} {catMeta?.name} · 挑一锅</p>
            <p className="text-[10px] text-[#A78BC4]">{mode === 'speed60' ? '60 秒极速' : '经典模式'} · 共 {list.length} 道</p>
          </div>
          <button type="button" onClick={() => startGame(cat, mode)} aria-label="随机来一锅" className="grid h-9 w-9 place-items-center rounded-full bg-white/70 shadow-sm transition active:scale-95">
            <Sparkles className="h-4.5 w-4.5 text-[#6B4A8C]" strokeWidth={2.2} />
          </button>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-1 flex flex-col gap-2">
            {list.map((p) => (
              <button key={p.id} type="button" data-testid={`ts-pick-${p.id}`} onClick={() => startPuzzle(p, cat, mode)} className="flex items-center gap-3 rounded-2xl bg-white/90 p-3 text-left shadow-md ring-1 ring-[#EBD8F0] transition active:scale-[0.98]">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#F5E9F7] to-[#FBEAF5] ring-1 ring-[#E8D4F5]">
                  <span className="text-[18px]">{catMeta?.emoji}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-black text-[#3A2456]">{p.title}</p>
                  <p className="mt-0.5 text-[10.5px] text-[#C9466B]">{'★'.repeat(p.diff)}{'☆'.repeat(3 - p.diff)} <span className="text-[#A78BC4]">· {p.diff === 1 ? '新手' : p.diff === 2 ? '进阶' : '硬核'}</span></p>
                </div>
                <span className="shrink-0 text-[11px] font-black text-[#C9A8E4]">开始 ›</span>
              </button>
            ))}
          </div>
        </div>
        <style>{soupCss}</style>
      </div>
    );
  }

  // ================= 对局（截图同款：虚线粉框汤面卡 + 白色大圆角对话面板 + 双色气泡） =================
  if (!puzzle) return null;
  const diffStars = '★'.repeat(puzzle.diff) + '☆'.repeat(3 - puzzle.diff);
  const urgent = mode === 'speed60' && timeLeft <= 10;
  const rating = reveal?.win ? soupRating(reveal.asked, hintsUsed, reveal.seconds) : null;
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#F5E9F7] via-[#F7E4F2] to-[#FBEAF5] text-[#3A2456]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('list'); setPuzzle(null); }} aria-label="返回选汤列表" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/70 shadow-sm transition active:scale-95">
          <ChevronLeft className="h-5 w-5 text-[#6B4A8C]" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 truncate text-center">
          <p className="truncate text-[15px] font-black text-[#4A2B8C]">{catMeta?.emoji} {catMeta?.name} · {mode === 'speed60' ? '60秒极速' : '经典'}</p>
        </div>
        {mode === 'speed60' ? (
          <span data-testid="ts-timer" className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-black tabular-nums shadow-sm ring-1 ${urgent ? 'bg-[#F5D0D8] text-[#B03A4A] ring-[#E8A0B0]' : 'bg-white/80 text-[#6B4A8C] ring-[#E8D4F5]'}`}>
            <Timer className="mr-0.5 inline h-3.5 w-3.5" />{timeLeft}s
          </span>
        ) : <span className="h-9 w-9 shrink-0" />}
      </div>

      {/* 汤面卡：白底 + 粉色虚线框（截图同款） */}
      <div className="shrink-0 px-3">
        <div data-testid="ts-face" className="rounded-lg border-[2.5px] border-dashed border-[#F0A8C8] bg-white p-4 shadow-[0_2px_12px_rgba(220,160,200,0.18)]">
          <div className="flex items-center justify-between">
            <p className="text-[14px] font-black text-[#D96B6B]">汤面 · {puzzle.title}</p>
            <span className="text-[11px] font-bold text-[#E89AAE]">{diffStars}</span>
          </div>
          <SoupFaceArt className="mx-auto mt-2 h-[72px] w-[176px]" />
          <p className="mt-2 text-center text-[13px] font-bold leading-relaxed text-[#1A1A1A]">{puzzle.face}</p>
        </div>
      </div>

      {/* 状态条 */}
      <div className="shrink-0 px-4 pt-2">
        <div className="flex items-center justify-between text-[10.5px] font-bold text-[#B095C8]">
          <span>提问 {askedCount} 次{hintsUsed > 0 ? ` · 提示 ${hintsUsed}/2` : ''}{mode === 'classic' ? ` · 用时 ${soupFormatTime(elapsedNow)}` : ''}</span>
          <span>{aiReady ? 'AI 裁判' : '本地裁判'}</span>
        </div>
      </div>

      {/* 对话面板：白色大圆角（截图同款） */}
      <div className="mx-3 mt-1.5 min-h-0 flex-1 overflow-hidden rounded-[24px] bg-white shadow-[0_2px_14px_rgba(200,150,200,0.2)]">
        <div ref={scrollRef} data-testid="ts-chat" className="no-scrollbar h-full overflow-y-auto px-3 pt-4">
          <div className="flex flex-col gap-3 pb-3">
            {qas.map((m, i) => {
              if (m.role === 'verdict') {
                const k = m.kind ?? 'irrel';
                const strong = k === 'yes' || k === 'no';
                return (
                  <div key={i} className="flex items-center justify-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: verdictDotColor(k) }} />
                    <span className={`text-[13px] font-black ${strong ? 'text-[#5A5A5A]' : 'text-[#909090]'}`}>裁判：{m.text}</span>
                  </div>
                );
              }
              if (m.role === 'sys') {
                return (
                  <div key={i} className="mx-auto max-w-[88%] rounded-full bg-[#FFF3DC] px-3.5 py-1.5 text-center text-[11.5px] font-bold leading-relaxed text-[#A8782B] ring-1 ring-[#F5DCA8]">{m.text}</div>
                );
              }
              if (m.role === 'judge') {
                return (
                  <div key={i} className="flex items-end gap-2">
                    <TurtleAvatar size={40} />
                    <div className="max-w-[78%] rounded-2xl rounded-bl-md bg-[#F2F2F2] px-3.5 py-2 text-[13px] font-bold leading-relaxed text-[#1A1A1A]">{m.text}</div>
                  </div>
                );
              }
              // 玩家：右淡紫气泡 + 头像（截图同款）
              const isGuess = m.text.startsWith('（猜汤底）');
              return (
                <div key={i} className="flex items-end justify-end gap-2">
                  <div className={`max-w-[78%] rounded-2xl rounded-tr-md px-3.5 py-2 text-[13px] font-bold leading-relaxed text-[#4A2B8C] ${isGuess ? 'bg-[#E4D4F5] ring-1 ring-[#C9A8E4]' : 'bg-[#C9B6E4]'}`}>
                    {isGuess ? <span className="mr-1 inline-block rounded-full bg-[#4A2B8C]/15 px-1.5 py-0.5 text-[10px] font-black">猜底</span> : null}
                    {isGuess ? m.text.slice(6) : m.text}
                  </div>
                  <PlayerAvatar size={40} />
                </div>
              );
            })}
            {busy && (
              <div className="flex items-center justify-center gap-1.5 py-1">
                <span className="soup-dots text-[#B095C8]"><span /><span /><span /></span>
                <span className="text-[12px] font-bold text-[#B095C8]">裁判思考中…</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 操作 + 输入 */}
      <div className="shrink-0 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
        <div className="mb-2 flex gap-2">
          <button type="button" data-testid="ts-hint" disabled={hintsUsed >= (puzzle.hints?.length ?? 0) || reveal?.open === true} onClick={useHint} className="flex-1 rounded-full bg-[#FFF3DC] px-3 py-2 text-[11.5px] font-black text-[#A8782B] shadow-sm ring-1 ring-[#F5DCA8] transition active:scale-95 disabled:opacity-40">
            <Lightbulb className="mr-1 inline h-3.5 w-3.5" />提示 {hintsUsed}/{puzzle.hints.length}
          </button>
          <button type="button" data-testid="ts-guess" onClick={() => setGuessOpen(true)} disabled={reveal?.open === true} className="flex-1 rounded-full bg-[#C9B6E4] px-3 py-2 text-[11.5px] font-black text-white shadow-sm ring-1 ring-[#B095D8] transition active:scale-95 disabled:opacity-40">
            <MessageCircleQuestion className="mr-1 inline h-3.5 w-3.5" />猜汤底
          </button>
          <button type="button" data-testid="ts-giveup" onClick={() => endGame(false, 'giveup')} disabled={reveal?.open === true} className="rounded-full bg-white/80 px-3.5 py-2 text-[11.5px] font-black text-[#8A6BA8] shadow-sm ring-1 ring-[#E8D4F5] transition active:scale-95 disabled:opacity-40">
            揭晓汤底
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            data-testid="ts-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void ask(); }}
            placeholder="问一个能用「是/不是」回答的问题…"
            disabled={busy || reveal?.open === true}
            className="min-w-0 flex-1 rounded-full bg-white px-4 py-2.5 text-[13px] font-bold text-[#3A2456] placeholder-[#C4AEE0] shadow-sm outline-none ring-1 ring-[#E8D4F5] focus:ring-[#C9B6E4]"
          />
          <button type="button" data-testid="ts-send" aria-label="发送提问" onClick={() => void ask()} disabled={busy || !input.trim() || reveal?.open === true} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#9B7ECC] text-white shadow-md transition active:scale-95 disabled:opacity-40">
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 猜汤底弹层 */}
      {guessOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#4A2B8C]/35 px-6 backdrop-blur-[2px]" onClick={() => setGuessOpen(false)}>
          <div className="w-full max-w-[320px] rounded-3xl bg-white p-5 shadow-xl ring-1 ring-[#E8D4F5]" onClick={(e) => e.stopPropagation()}>
            <p className="text-center text-[15px] font-black text-[#4A2B8C]">说出你心中的汤底</p>
            <p className="mt-1 text-center text-[11px] text-[#A78BC4]">裁判将判定：正确 · 部分正确 · 再想想</p>
            <textarea
              data-testid="ts-guess-input"
              value={guessText}
              onChange={(e) => setGuessText(e.target.value)}
              rows={3}
              placeholder="这锅汤的真相是……"
              className="mt-3 w-full resize-none rounded-2xl bg-[#F7F0FB] px-3.5 py-2.5 text-[13px] font-bold text-[#3A2456] placeholder-[#C4AEE0] outline-none ring-1 ring-[#E8D4F5] focus:ring-[#C9B6E4]"
            />
            <div className="mt-3.5 flex gap-2.5">
              <button type="button" onClick={() => setGuessOpen(false)} className="flex-1 rounded-full bg-[#F2EDF7] py-2.5 text-[13px] font-black text-[#8A6BA8] ring-1 ring-[#E8D4F5] transition active:scale-95">再想想</button>
              <button type="button" data-testid="ts-guess-send" onClick={() => void submitGuess()} disabled={!guessText.trim() || busy} className="flex-1 rounded-full bg-gradient-to-b from-[#C9B6E4] to-[#9B7ECC] py-2.5 text-[13px] font-black text-white shadow transition active:scale-95 disabled:opacity-40">开猜</button>
            </div>
          </div>
        </div>
      )}

      {/* 结算页：汤底 + 推理要点 + 用时/提问/评价（揭盖动画保留，粉紫主题化） */}
      {reveal?.open && puzzle && (
        <div data-testid="ts-reveal" className={`fixed inset-0 z-[70] flex flex-col items-center overflow-hidden px-5 backdrop-blur-[6px] ${reveal.win ? 'rv-win-bg2' : 'rv-lose-bg2'}`}>
          <ConfettiBurst burst={burst} />
          {/* 揭盖的汤锅 */}
          <div className="relative mt-[12%] h-[140px] w-[140px]" aria-hidden="true">
            <span className="soup-steam left-[28%]" />
            <span className="soup-steam left-[52%]" style={{ animationDelay: '0.8s' }} />
            <span className="soup-steam left-[70%]" style={{ animationDelay: '1.6s' }} />
            <svg viewBox="0 0 64 64" className="rv-pot h-full w-full">
              <ellipse cx="32" cy="46" rx="26" ry="4" fill="#B08AC866" />
              <path d="M8 22 C8 40 16 46 32 46 C48 46 56 40 56 22 Z" fill="#9B7ECC" />
              <ellipse cx="32" cy="27" rx="22" ry="3.5" fill="#FFD9E8" />
              <rect x="4" y="24" width="8" height="4" rx="2" fill="#C9A8E4" />
              <rect x="52" y="24" width="8" height="4" rx="2" fill="#C9A8E4" />
              <g className="rv-lid">
                <rect x="14" y="8" width="36" height="8" rx="4" fill="#D9C2F0" />
                <rect x="29" y="4" width="6" height="5" rx="2.5" fill="#E8D4F5" />
              </g>
            </svg>
            {reveal.win && <span className="rv-glowring2" />}
          </div>

          {/* 结果标 */}
          <div className="rv-reveal-tag mt-3 rounded-full px-5 py-1.5 text-[15px] font-black shadow-lg" style={{ background: reveal.win ? 'linear-gradient(180deg,#C9B6E4,#9B7ECC)' : 'rgba(255,255,255,0.85)', color: '#fff' }}>
            {reveal.win ? '🎉 猜中了！汤底揭晓' : reveal.reason === 'timeout' ? '⏱️ 时间到——汤底揭晓' : '🥣 汤主揭底'}
          </div>

          {/* 汤底卡：白底 + 粉虚线框（与汤面卡同语言） */}
          <div className="rv-reveal-card mt-3 w-full max-w-[360px] rounded-2xl border-[2.5px] border-dashed border-[#F0A8C8] bg-white px-5 py-4 shadow-xl">
            <p className="rv-line text-[11px] font-black tracking-widest text-[#D96B6B]" style={{ animationDelay: '1.05s' }}>汤底 · {puzzle.title}</p>
            <p className="rv-line mt-2 text-[13.5px] font-bold leading-relaxed text-[#1A1A1A]" style={{ animationDelay: '1.2s' }}>{puzzle.truth}</p>
            <p className="rv-line mt-3 text-[11px] font-black text-[#A8782B]" style={{ animationDelay: '1.35s' }}>推理要点</p>
            <ul className="rv-line mt-1.5 flex flex-col gap-1" style={{ animationDelay: '1.45s' }}>
              {soupReasoningPoints(puzzle).map((pt, j) => (
                <li key={j} className="flex items-start gap-1.5 text-[12px] font-bold leading-relaxed text-[#6B5A3A]">
                  <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8B84B]" />
                  <span>{pt}</span>
                </li>
              ))}
            </ul>
            {/* 结算数据：用时 · 提问 · 评价 */}
            <div className="rv-line mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl bg-[#F9F2FC] px-3 py-2 text-[11.5px] font-black text-[#6B4A8C]" style={{ animationDelay: '1.6s' }}>
              <span>⏱ 用时 {soupFormatTime(reveal.seconds)}</span>
              <span>💬 提问 {reveal.asked} 次</span>
              <span>💡 提示 {hintsUsed}/2</span>
            </div>
            {rating && (
              <p className="rv-line mt-2 text-center text-[13px] font-black" style={{ animationDelay: '1.75s' }}>
                <span className="mr-1 inline-grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-[#C9B6E4] to-[#9B7ECC] text-[12px] text-white">{rating.grade}</span>
                <span className="text-[#6B4A8C]">{rating.label}</span>
              </p>
            )}
            <p className="rv-line mt-2 text-center text-[14px] font-black" style={{ animationDelay: '1.9s' }}>
              {reveal.win ? <span className="text-[#B04A6A]">+{reveal.score} 分已入战绩</span> : <span className="text-[#B095C8]">本局 0 分 · 再来一锅？</span>}
            </p>
          </div>

          <div className="rv-btns mt-auto mb-[max(28px,env(safe-area-inset-bottom))] flex w-full max-w-[360px] gap-2.5 pb-4">
            <button type="button" onClick={() => { if (cat) startGame(cat, mode); }} className="flex-1 rounded-full bg-white/85 py-3 text-[13.5px] font-black text-[#4A2B8C] shadow-md ring-1 ring-[#E8D4F5] transition active:scale-95">再来一锅</button>
            <button type="button" onClick={() => { setPhase('home'); setPuzzle(null); setReveal(null); setCat(null); }} className="flex-1 rounded-full bg-gradient-to-b from-[#C9B6E4] to-[#9B7ECC] py-3 text-[13.5px] font-black text-white shadow-md transition active:scale-95">回首页</button>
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
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full bg-[#4A2B8C]/90 px-4 py-2 text-[12.5px] font-black text-white shadow-lg">
      {text}
    </div>
  );
}

const soupCss = `
.soup-steam { position: absolute; top: -14px; width: 8px; height: 18px; border-radius: 999px; background: linear-gradient(180deg, rgba(201,168,228,0), rgba(201,168,228,0.6), rgba(201,168,228,0)); filter: blur(2px); animation: soup-steam 2.8s ease-in-out infinite; }
@keyframes soup-steam { 0% { transform: translateY(0) scaleX(1); opacity: 0; } 30% { opacity: 0.8; } 100% { transform: translateY(-26px) scaleX(1.9); opacity: 0; } }
.soup-dots { display: inline-flex; gap: 3px; margin-right: 4px; }
.soup-dots span { width: 4px; height: 4px; border-radius: 50%; background: currentColor; opacity: 0.4; animation: soup-blink 1.1s infinite; }
.soup-dots span:nth-child(2) { animation-delay: 0.18s; }
.soup-dots span:nth-child(3) { animation-delay: 0.36s; }
@keyframes soup-blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.9; } }
.rv-win-bg2 { background: radial-gradient(ellipse at 50% 30%, rgba(245,233,247,0.96) 0%, rgba(226,200,240,0.95) 55%, rgba(251,234,245,0.97) 100%); animation: rv-fade 0.3s ease both; }
.rv-lose-bg2 { background: radial-gradient(ellipse at 50% 30%, rgba(240,236,244,0.96) 0%, rgba(228,222,232,0.95) 55%, rgba(238,232,240,0.97) 100%); animation: rv-fade 0.3s ease both; }
@keyframes rv-fade { from { opacity: 0; } to { opacity: 1; } }
.rv-pot { animation: rv-pot-in 0.55s cubic-bezier(0.34,1.4,0.5,1) both; }
@keyframes rv-pot-in { from { transform: scale(0.7); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.rv-lid { animation: rv-lid 0.8s cubic-bezier(0.4,0,0.2,1) 0.35s both; }
@keyframes rv-lid { 0% { transform: translate(0,0) rotate(0); } 100% { transform: translate(26px,-46px) rotate(38deg); opacity: 0.25; } }
.rv-glowring2 { position: absolute; inset: -18px; border-radius: 50%; border: 2px solid rgba(201,168,228,0.7); box-shadow: 0 0 34px rgba(201,168,228,0.6); animation: rv-ring 1.2s ease 0.8s both; }
@keyframes rv-ring { from { transform: scale(0.5); opacity: 0; } 60% { opacity: 1; } to { transform: scale(1.15); opacity: 0; } }
.rv-reveal-tag { animation: rv-up 0.5s cubic-bezier(0.2,0.9,0.3,1.2) 0.85s both; }
.rv-reveal-card { animation: rv-up 0.55s cubic-bezier(0.2,0.9,0.3,1.2) 0.95s both; }
.rv-line { animation: rv-line 0.5s ease both; }
@keyframes rv-up { from { transform: translateY(26px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
@keyframes rv-line { from { transform: translateY(12px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
.rv-btns { animation: rv-up 0.5s ease 2s both; }
`;
