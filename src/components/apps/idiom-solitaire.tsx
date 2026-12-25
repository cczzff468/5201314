'use client';

/**
 * 成语接龙 App（两款新游戏之二）。
 *
 * - 四种模式：经典对决（同音 · 3 血） / 60 秒限时挑战（solo 连击） /
 *   无淘汰积分赛（10 回合比 AI 总分） / 首尾字同接（同字 · 更难 · 双倍分）；
 * - 释义卡：每接上一个成语，链上自动浮出「成语 + 拼音 + 释义 + 出处」卡——边玩边学；
 * - 错题本：接错（词库里没有 / 没接上）的词自动收录，首页可进复习（翻卡测试）；
 * - 连击：combo 音阶爬升 + 连击徽动效；胜利撒花（ConfettiBurst + 号角）；
 * - 终局记档战绩中心（kind='idiom'，note 带模式）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookMarked, BookOpen, ChevronLeft, GraduationCap, Heart, Layers, Mail, PenLine, Repeat, Send, Swords, Timer, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import { useUI, useSettings } from '@/lib/ios/store';
import { callSoupLlm, soupAiReady } from '@/lib/games/turtlesoup';
import { listContacts } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { displayNameOf } from '@/lib/contacts';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndInk } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import {
  IDIOM_COUNT, IDIOM_MODES, aiFreshStart, aiIdiomReply, checkIdiom, comboLabel, clearWrongBook,
  idiomOf, idiomScore, loadWrongBook, pyWord, pushWrong, removeWrong, type IdiomMode, type WrongEntry,
} from '@/lib/games/idiom';
import { ConfettiBurst } from './confetti-burst';
import WordCardsGameView from './wordcards';
import { IdiomInviteSheet } from './local-game-invite-sheet';

interface ChainEntry {
  by: 'ai' | 'me';
  w: string;
  m: string;
  s?: string;
  py: string;
  at: number;
  /** 本条得分徽章（机主截图同款 +N / -N） */
  gain?: number;
}

const SOUND_KEY = 'idm-sound';
/** 模式图标（lucide——机主令「图标不要 emoji」） */
const MODE_ICON: Partial<Record<IdiomMode, typeof PenLine>> = {
  classic: PenLine,
  speed60: Timer,
  points: Trophy,
  samechar: Layers,
  wordcards: Swords,
};
const soundOn = (): boolean => {
  try { return window.localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
};

/** 墨点装饰（右上角淡墨） */
function InkMark() {
  return (
    <span className="pointer-events-none absolute -right-2 -top-3 h-20 w-20 rounded-full opacity-[0.08]" style={{ background: 'radial-gradient(circle, #1a1a2e 0%, transparent 70%)' }} aria-hidden="true" />
  );
}

/** AI 头像：卡通小白猫系蓝丝带（机主截图同款位） */
function CatAvatar({ size = 38 }: { size?: number }) {
  return (
    <div className="grid shrink-0 place-items-center rounded-full bg-white ring-2 ring-[#2b2620]" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 48 48" style={{ width: size * 0.8, height: size * 0.8 }}>
        <path d="M12 18 C10 8 18 6 20 12 L22 16 C23 15.5 25 15.5 26 16 L28 12 C30 6 38 8 36 18 L36 22 C38 30 33 38 24 38 C15 38 10 30 12 22 Z" fill="#FFFFFF" stroke="#2b2620" strokeWidth="2" />
        <path d="M17 14 L20 19" stroke="#4A90D9" strokeWidth="3" strokeLinecap="round" />
        <path d="M31 14 L28 19" stroke="#4A90D9" strokeWidth="3" strokeLinecap="round" />
        <circle cx="19.5" cy="25" r="1.7" fill="#2b2620" />
        <circle cx="28.5" cy="25" r="1.7" fill="#2b2620" />
        <path d="M22 29 Q24 31 26 29" stroke="#2b2620" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <circle cx="16" cy="29" r="1.6" fill="#F2A6B6" opacity="0.8" />
        <circle cx="32" cy="29" r="1.6" fill="#F2A6B6" opacity="0.8" />
        <path d="M14 10 C12 6 15 4 17 7 Z" fill="#4A90D9" />
        <path d="M34 10 C36 6 33 4 31 7 Z" fill="#4A90D9" />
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
    <div className="grid shrink-0 place-items-center rounded-full bg-[#C6D97E] font-black text-[#2b2620] ring-2 ring-[#2b2620]" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {ch}
    </div>
  );
}

/** 得分徽章：+N 金描边 / -N 灰（机主截图同款） */
function ScoreBadge({ v }: { v: number }) {
  const pos = v > 0;
  return (
    <span className={`inline-grid shrink-0 place-items-center rounded-lg px-1.5 py-0.5 text-[11px] font-black leading-none ${pos ? 'bg-white text-[#C88A18] ring-[1.5px] ring-[#E8B04B]' : 'bg-white text-[#8E8E93] ring-[1.5px] ring-[#B0B0B5]'}`}>
      {pos ? `+${v}` : `${v}`}
    </span>
  );
}

export default function IdiomSolitaireApp() {
  const closeApp = useUI((s) => s.closeApp);
  const switchToApp = useUI((s) => s.switchToApp);
  const profile = useSettings((s) => s.profile);
  /** v4.9.107 机主令「成语接龙 AI 按人设」：AI 对手人设 = 首个 AI 角色联系人（LLM 出词 + 台词） */
  const aiPersonaRef = useRef<{ name: string; prompt: string } | null>(null);
  const aiReadyIdm = useCallback((): boolean => {
    try {
      return soupAiReady();
    } catch { return false; }
  }, []);

  /** home=模式首页 / play=接龙对局 / cards=词卡组句模式 / wrongbook=错题本独立页 */
  const [phase, setPhase] = useState<'home' | 'play' | 'cards' | 'wrongbook'>('home');
  const [mode, setMode] = useState<IdiomMode>('classic');
  const [entries, setEntries] = useState<ChainEntry[]>([]);
  const [input, setInput] = useState('');
  const [busyAi, setBusyAi] = useState(false);
  const [myLives, setMyLives] = useState(3);
  const [aiLives, setAiLives] = useState(3);
  const [score, setScore] = useState(0);
  const [aiScore, setAiScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [round, setRound] = useState(0);
  const [timeLeft, setTimeLeft] = useState(60);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const [shake, setShake] = useState(false);
  const [comboFlash, setComboFlash] = useState('');
  const [end, setEnd] = useState<{ open: boolean; win: boolean; reason: string } | null>(null);
  const [burst, setBurst] = useState(0);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [wrongList, setWrongList] = useState<WrongEntry[]>([]);
  const [revealWrong, setRevealWrong] = useState<string | null>(null);
  /** 错题本翻卡复习：当前复习的词条下标（null=未在复习） */
  const [flashIdx, setFlashIdx] = useState<number | null>(null);
  const [wrongPy, setWrongPy] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ entries, myLives, aiLives, score, aiScore, combo, round, mode, timeLeft });
  stateRef.current = { entries, myLives, aiLives, score, aiScore, combo, round, mode, timeLeft };
  const endedRef = useRef(false);
  const bestComboRef = useRef(0);

  useEffect(() => { setSound(soundOn()); }, []);
  useEffect(() => {
    const refresh = (): void => setWrongList(loadWrongBook());
    refresh();
    window.addEventListener('idiom-wrongbook-changed', refresh);
    return () => window.removeEventListener('idiom-wrongbook-changed', refresh);
  }, []);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1800);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [entries, busyAi]);

  // 人设惰性加载（一次）
  useEffect(() => {
    if (aiPersonaRef.current !== null) return;
    void (async () => {
      try {
        const all = await listContacts();
        const c = all.find((x) => x.kind === 'char');
        if (c) {
          aiPersonaRef.current = {
            name: displayNameOf(c, 'wx') || c.name,
            prompt: buildPersonaSystemPrompt(c, { userName: profile.name || null, ownerName: null, channel: '成语接龙' }),
          };
        } else {
          aiPersonaRef.current = { name: '', prompt: '' };
        }
      } catch { aiPersonaRef.current = { name: '', prompt: '' }; }
    })();
  }, [profile.name]);

  // ---------------- 开局 ----------------
  const startGame = useCallback((m: IdiomMode) => {
    if (m === 'wordcards') {
      setMode('wordcards');
      setPhase('cards');
      return;
    }
    endedRef.current = false;
    setMode(m);
    setEntries([]);
    setInput('');
    setMyLives(3);
    setAiLives(3);
    setScore(0);
    setAiScore(0);
    setCombo(0);
    setBestCombo(0);
    setRound(0);
    setTimeLeft(60);
    setEnd(null);
    setExpanded(null);
    setPhase('play');
    // AI 先出第一词（60 秒 solo：自己起一词）
    void (async () => {
      const first = m === 'speed60' ? aiFreshStart() : (await aiIdiomReply('', { hard: m === 'samechar' })).entry ?? aiFreshStart();
      await pushEntry('ai', first.w);
      if (m === 'points') setRound(1);
    })();
  }, []);

  const pushEntry = useCallback(async (by: 'ai' | 'me', w: string, gain?: number) => {
    const e = idiomOf(w);
    const py = await pyWord(w);
    setEntries((l) => [...l, { by, w, m: e?.m ?? '', s: e?.s, py, at: Date.now(), gain }]);
    if (by === 'ai') sndInk(gate);
  }, [gate]);

  const lastWord = entries.length > 0 ? entries[entries.length - 1].w : '';
  const target = lastWord ? lastWord[lastWord.length - 1] : '？';
  const modeMeta = IDIOM_MODES.find((m) => m.id === mode);

  // ---------------- 终局 ----------------
  const endGame = useCallback((win: boolean, reason: string, finalScore?: number, finalAi?: number) => {
    if (endedRef.current) return;
    endedRef.current = true;
    const s = finalScore ?? stateRef.current.score;
    const a = finalAi ?? stateRef.current.aiScore;
    setEnd({ open: true, win, reason });
    if (win) {
      window.setTimeout(() => { setBurst((b) => b + 1); sndConfetti(gate); }, 600);
    }
    try {
      recordGameResult({
        kind: 'idiom',
        rank: win ? 1 : 2,
        total: 2,
        delta: s,
        outcome: win ? 'win' : 'loss',
        players: [{ name: '接龙AI' }],
        note: `${modeMeta?.name ?? mode} · 我 ${s} 分 / AI ${a} 分 · 最佳连击 x${bestComboRef.current}`,
      });
    } catch { /* 战绩绝不影响游戏 */ }
  }, [gate, mode, modeMeta]);

  useEffect(() => { if (combo > bestComboRef.current) { bestComboRef.current = combo; setBestCombo(combo); } }, [combo]);

  // 60 秒倒计时
  useEffect(() => {
    if (phase !== 'play' || mode !== 'speed60' || end?.open || endedRef.current) return;
    if (timeLeft <= 0) {
      endGame(stateRef.current.score >= 40, stateRef.current.score >= 40 ? '挑战成功！' : '时间到——再快一点！');
      return;
    }
    const t = window.setTimeout(() => setTimeLeft((v) => v - 1), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, mode, timeLeft, end]);

  // ---------------- 我的回合 ----------------
  const playWord = useCallback(async () => {
    const raw = input.trim();
    if (!raw || busyAi || end?.open || endedRef.current || !lastWord) return;
    const m = stateRef.current.mode;
    const res = await checkIdiom(lastWord, raw, m === 'samechar');
    if (!res.ok) {
      // 错题本自动收录
      pushWrong({ w: raw, reason: res.unknown ? 'unknown' : 'mismatch', expect: res.expect });
      setShake(true);
      window.setTimeout(() => setShake(false), 420);
      sndInk(gate);
      showToast(res.unknown ? `「${raw}」不在词库里——已收进错题本` : `要接「${res.expect}」的音——已收进错题本`);
      if (m === 'classic' || m === 'samechar') {
        const lives = stateRef.current.myLives - 1;
        setMyLives(lives);
        if (lives <= 0) endGame(false, '三条命都接完了——词库还得练！');
      } else if (m === 'points') {
        setScore((s) => Math.max(0, s - 2));
        setCombo(0);
      }
      setInput('');
      return;
    }
    // 接上了！
    const w = res.entry!.w;
    const newCombo = combo + 1;
    const gain = idiomScore(newCombo, m);
    await pushEntry('me', w, gain);
    setCombo(newCombo);
    if (newCombo > bestComboRef.current) bestComboRef.current = newCombo;
    setScore((s) => s + gain);
    setComboFlash(comboLabel(newCombo));
    window.setTimeout(() => setComboFlash(''), 1100);
    sndCombo(gate, newCombo);
    setInput('');
    setExpanded(w);
    // AI 回合（60 秒 solo 不回）
    if (m === 'speed60') return;
    setBusyAi(true);
    window.setTimeout(async () => {
      const avoid = new Set(stateRef.current.entries.map((e) => e.w));
      // v4.9.107 机主令「AI 按人设」：LLM 以人设口吻接词（校验：词库存在 + 接得上）
      let reply = await aiIdiomReply(w, { hard: m === 'samechar', avoid });
      const persona = aiPersonaRef.current;
      if (aiReadyIdm() && persona && persona.prompt) {
        try {
          const out = await callSoupLlm([
            { role: 'system', content: persona.prompt + '\n\n你们在玩成语接龙（同音接龙，不计声调）。上一个成语是「' + w + '」。你要接一个真实存在的四字成语（首字与「' + w[w.length - 1] + '」同音）。只输出这个成语本身，禁止任何解释。' },
            { role: 'user', content: '接龙「' + w + '」' },
          ]);
          const guess = (out ?? '').replace(/[^一-龥]/g, '').slice(0, 8);
          const res = await checkIdiom(w, guess, m === 'samechar');
          if (res.ok && res.entry && !avoid.has(res.entry.w)) {
            reply = { word: res.entry.w, entry: res.entry, say: Math.random() < 0.5 ? '呵，就这？' : undefined };
          }
        } catch { /* 回落词库 AI */ }
      }
      if (reply.word) {
        await pushEntry('ai', reply.word, m === 'points' ? 2 : undefined);
        if (m === 'points') setAiScore((s) => s + 2);
      } else {
        // AI 认输：掉血 + 重新起词 + 我加 3 分
        setAiScore((s) => Math.max(0, s - 2));
        if (m === 'classic' || m === 'samechar') {
          const al = stateRef.current.aiLives - 1;
          setAiLives(al);
          showToast('AI 接不上了——掉一条命！');
          if (al <= 0) {
            setBusyAi(false);
            endGame(true, 'AI 三血打光——接龙之王就是你！');
            return;
          }
        }
        setScore((s) => s + 3);
        await pushEntry('ai', aiFreshStart(avoid).w);
        showToast('AI 认输 +3 分，它重新起了一词');
      }
      if (m === 'points') {
        const r = stateRef.current.round + 1;
        setRound(r);
        if (r > 10) {
          setBusyAi(false);
          const mine = stateRef.current.score;
          const aiS = stateRef.current.aiScore;
          endGame(mine >= aiS, mine > aiS ? '积分赛险胜 AI！' : mine === aiS ? '积分赛战平 AI' : '积分赛惜败 AI', mine, aiS);
          return;
        }
      }
      setBusyAi(false);
    }, 850 + Math.random() * 500);
  }, [input, busyAi, end, lastWord, combo, pushEntry, gate, showToast, endGame]);

  // ================= 错题本独立页（机主令「错题本要单独的界面，功能再完善」） =================
  if (phase === 'wrongbook') {
    const wrongCount = wrongList.length;
    const flashcard = flashIdx !== null && flashIdx < wrongList.length ? wrongList[flashIdx] : null;
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620] dark:text-[#e8e2d5]">
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { setFlashIdx(null); setPhase('home'); }} aria-label="返回成语接龙首页" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95 dark:border-white/25 dark:bg-white/12">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">错题本</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/60 dark:text-[#e8e2d5]/50">接错的自动收录 · 点词卡翻面看释义</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70 dark:bg-white/10">
            <BookOpen className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} />
          </span>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 统计卡 + 翻卡复习入口 */}
          <div className="mt-2 flex items-center justify-between rounded-2xl border-2 border-[#C9A96A] dark:border-[#C9A96A]/50 bg-[#F5E6C4] dark:bg-[#2E251C] px-4 py-3">
            <div className="text-center">
              <p className="text-[20px] font-black leading-none">{wrongCount}</p>
              <p className="mt-0.5 text-[10px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/60">收录词条</p>
            </div>
            <div className="h-8 w-px bg-[#C9A96A]" />
            <div className="min-w-0 flex-1 px-3">
              <p className="text-[11px] font-bold leading-relaxed text-[#2b2620]/60 dark:text-[#EDE5D8]/65 dark:text-[#e8e2d5]/60">翻卡复习：先看词想意思，再点卡翻面对答案；词条右侧 ✕ 可单条删。</p>
            </div>
            <button
              type="button"
              data-testid="idm-wrongbook-review"
              disabled={wrongCount === 0}
              onClick={() => { setRevealWrong(null); setFlashIdx(0); }}
              className="shrink-0 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] px-3.5 py-2 text-[12px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.7)] transition active:scale-95 active:shadow-none disabled:opacity-40"
            >
              翻卡复习
            </button>
          </div>

          {wrongCount === 0 ? (
            <div className="mt-8 flex flex-col items-center gap-2 py-10">
              <span className="grid h-16 w-16 place-items-center rounded-full border-2 border-dashed border-[#C9A96A]"><BookMarked className="h-7 w-7 text-[#C9A96A]" strokeWidth={2} /></span>
              <p className="text-[13px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/60">还没有接错过——保持！</p>
              <p className="text-[11px] font-bold text-[#2b2620]/35 dark:text-[#EDE5D8]/45">接错的词会自动收进来复习</p>
            </div>
          ) : (
            <div className="mt-3 flex flex-col gap-2">
              {wrongList.map((x) => {
                const e = idiomOf(x.w);
                const open = revealWrong === x.w;
                return (
                  <div key={x.w + x.at} className="rounded-2xl border-2 border-[#C9A96A]/70 dark:border-[#C9A96A]/40 bg-white/85 dark:bg-[#332B22]" data-testid="idm-wrong-item">
                    <div className="flex items-center gap-2 px-3.5 py-3">
                      <button type="button" data-testid={`idm-wrong-def-${x.w}`} onClick={() => { setRevealWrong(open ? null : x.w); if (!open && e && !wrongPy[x.w]) void pyWord(x.w).then((py) => setWrongPy((m) => ({ ...m, [x.w]: py }))); }} className="min-w-0 flex-1 text-left">
                        <p className="text-[15px] font-black">{x.w}</p>
                        <p className="mt-0.5 text-[10px] font-bold text-[#c0392b]">{x.reason === 'unknown' ? '词库里没有' : `没接上「${x.expect ?? ''}」`}</p>
                      </button>
                      <button type="button" aria-label={`删除 ${x.w}`} onClick={() => { removeWrong(x.w); showToast('已从错题本移除'); }} className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/5 dark:bg-white/10">
                        <X className="h-3.5 w-3.5" strokeWidth={2.4} />
                      </button>
                    </div>
                    {open && (
                      <div className="border-t border-black/8 px-3.5 py-2.5 dark:border-white/10">
                        {e ? (
                          <>
                            <p className="text-[12px] font-bold text-[#2b2620]/70 dark:text-[#e8e2d5]/70">{wrongPy[x.w] ?? ''}</p>
                            <p className="mt-1 text-[12.5px] leading-relaxed">{e.m}</p>
                            {e.s && <p className="mt-1 text-[11px] text-[#2b2620]/55 dark:text-[#e8e2d5]/55">—— {e.s}</p>}
                          </>
                        ) : (
                          <p className="text-[12px] text-[#2b2620]/60 dark:text-[#EDE5D8]/65">词库里还没有这个词的词条</p>
                        )}
                        <span data-testid="idm-wrong-py" className="sr-only">{wrongPy[x.w] ?? ''}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {wrongCount > 0 && (
            <button type="button" onClick={() => { clearWrongBook(); setWrongList([]); showToast('错题本已清空'); }} className="mt-4 w-full rounded-full border-2 border-[#c0392b]/60 bg-white/85 dark:bg-[#332B22] py-2.5 text-[13px] font-bold text-[#c0392b] transition active:scale-95">
              清空错题本
            </button>
          )}
        </div>

        {/* 翻卡复习（全屏遮罩：先看词，点卡翻面对答案，再下一个） */}
        {flashcard && (
          <div className="fixed inset-0 z-[86] grid place-items-center bg-black/45 backdrop-blur-[3px]" onClick={() => setFlashIdx(null)}>
            <div className="w-[86%] max-w-[320px]" onClick={(ev) => ev.stopPropagation()} data-testid="idm-flashcard">
              <div className="relative min-h-[190px] rounded-3xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] p-5 shadow-[4px_4px_0_rgba(43,38,32,0.8)]">
                <button type="button" aria-label="退出复习" onClick={() => setFlashIdx(null)} className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full bg-black/5"><X className="h-3.5 w-3.5" strokeWidth={2.4} /></button>
                <p className="text-[11px] font-bold text-[#2b2620]/40 dark:text-[#EDE5D8]/50">翻卡复习 {(flashIdx ?? 0) + 1} / {wrongList.length}</p>
                <p className="mt-6 text-center text-[30px] font-black tracking-wide">{flashcard.w}</p>
                {revealWrong === flashcard.w ? (
                  <div className="mt-4 border-t border-black/10 pt-3">
                    <p className="text-center text-[12px] font-bold text-[#2b2620]/60 dark:text-[#EDE5D8]/65">{wrongPy[flashcard.w] ?? ''}</p>
                    <p className="mt-1.5 text-center text-[13px] leading-relaxed">{idiomOf(flashcard.w)?.m ?? '词库里还没有这个词的词条'}</p>
                  </div>
                ) : (
                  <p className="mt-6 text-center text-[11.5px] font-bold text-[#2b2620]/35 dark:text-[#EDE5D8]/45">先想一想意思，再点卡片翻面对答案</p>
                )}
                <div className="mt-5 flex gap-2">
                  <button type="button" onClick={() => { const n = ((flashIdx ?? 0) - 1 + wrongList.length) % wrongList.length; setRevealWrong(null); setFlashIdx(n); }} className="flex-1 rounded-full border-2 border-[#2b2620]/20 bg-white py-2 text-[13px] font-bold text-[#2b2620]/70 transition active:scale-95">上一个</button>
                  <button type="button" data-testid="idm-flashcard-flip" onClick={() => { if (revealWrong === flashcard.w) { const n = ((flashIdx ?? 0) + 1) % wrongList.length; setRevealWrong(null); setFlashIdx(n); } else { setRevealWrong(flashcard.w); if (!wrongPy[flashcard.w]) void pyWord(flashcard.w).then((py) => setWrongPy((m) => ({ ...m, [flashcard.w]: py }))); } }} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-2 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.7)] transition active:scale-95 active:shadow-none">
                    {revealWrong === flashcard.w ? '下一个' : '翻面'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {toast && <Toast text={toast} dark />}
        <style>{idiomCss}</style>
      </div>
    );
  }

  // ================= 词卡组句模式（v4.9.105 第二轮机主令：并入成语接龙） =================
  if (phase === 'cards') {
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620] dark:text-[#e8e2d5]">
        <WordCardsGameView onExit={() => { setPhase('home'); setMode('classic'); }} />
      </div>
    );
  }

  // ================= 首页 =================
  if (phase === 'home') {
    const wrongCount = wrongList.length;
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620] dark:text-[#e8e2d5]">
        <InkMark />
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="成语接龙，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95 dark:border-white/25 dark:bg-white/12">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-bold">成语接龙</p>
            <p className="text-[10.5px] text-[#2b2620]/60 dark:text-[#e8e2d5]/60">笔墨对决 · 边玩边学</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { window.localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95 dark:border-white/25 dark:bg-white/12">
            {sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 印章 hero */}
          <div className="mt-2 flex flex-col items-center" aria-hidden="true">
            <div className="relative grid h-[104px] w-[104px] place-items-center rounded-2xl bg-gradient-to-br from-[#b03a2e] to-[#7c261c] shadow-lg ring-4 ring-[#e8dcc0] dark:ring-[#3a332a]">
              <span className="text-[40px] font-black leading-none tracking-tight text-[#f7f1e3]">接龙</span>
              <span className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-[#c9a15e] text-[11px] font-black text-white">印</span>
            </div>
          </div>
          <p className="mt-3 text-center text-[12.5px] leading-relaxed text-[#2b2620]/70 dark:text-[#e8e2d5]/70">
            内置 {IDIOM_COUNT} 条成语词库（释义 + 出处）<br />接上一个自动浮出「拼音 · 释义」卡
          </p>

          {/* 模式（手账奶油黄卡 + lucide 图标——机主令「图标不要 emoji」） */}
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            {IDIOM_MODES.map((m) => {
              const Icon = MODE_ICON[m.id] ?? BookMarked;
              return (
                <button key={m.id} type="button" data-testid={`idm-mode-${m.id}`} onClick={() => startGame(m.id)} className="rounded-2xl border-2 border-[#2b2620] bg-[#F5E6C4] p-3.5 text-left shadow-[2px_2px_0_rgba(43,38,32,0.7)] transition active:scale-[0.97] active:shadow-none">
                  <p className="flex items-center gap-1.5 text-[13.5px] font-black text-[#2b2620]"><Icon className="h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />{m.name}</p>
                  <p className="mt-1 text-[10.5px] font-bold leading-tight text-[#2b2620]/55">{m.desc}</p>
                </button>
              );
            })}
          </div>

          {/* 错题本 / 战绩 / 邀请 */}
          <div className="mt-5 flex gap-2.5">
            <button type="button" data-testid="idm-wrongbook" onClick={() => { setWrongList(loadWrongBook()); setPhase('wrongbook'); }} className="relative flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] px-4 py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none">
              <BookMarked className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.2} />错题本{wrongCount > 0 && <span className="ml-1 rounded-full bg-[#c0392b] px-1.5 py-0.5 text-[10px] font-black text-white">{wrongCount}</span>}
            </button>
            <button type="button" onClick={() => switchToApp('gamerecord')} className="flex-1 rounded-full border-2 border-[#2b2620]/20 bg-white/80 px-4 py-2.5 text-[12.5px] font-black text-[#2b2620]/75 transition active:scale-[0.97]">
              <Trophy className="mr-1 inline h-3.5 w-3.5 text-[#C88A18]" strokeWidth={2.2} />战绩中心
            </button>
            <button type="button" data-testid="idm-invite" onClick={() => setInviteOpen(true)} className="flex-1 rounded-full border-2 border-[#2b2620]/20 bg-white/80 px-4 py-2.5 text-[12.5px] font-black text-[#2b2620]/75 transition active:scale-[0.97]">
              <Mail className="mr-1 inline h-3.5 w-3.5 text-[#C88A18]" strokeWidth={2.2} />邀请好友
            </button>
          </div>
        </div>

        <IdiomInviteSheet open={inviteOpen} onClose={() => setInviteOpen(false)} onToast={showToast} />


        {toast && <Toast text={toast} dark />}
        <style>{idiomCss}</style>
      </div>
    );
  }

  // ================= 对局 =================
  const duel = mode === 'classic' || mode === 'samechar';
  const urgent = mode === 'speed60' && timeLeft <= 10;
  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620] dark:text-[#e8e2d5]">
      <InkMark />
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase(mode === 'wordcards' ? 'cards' : 'home'); setEnd(null); }} aria-label="返回成语接龙首页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white ring-2 ring-[#2b2620] transition active:scale-95 dark:bg-white/12 dark:ring-white/25">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-[15px] font-bold">{modeMeta?.emoji} {modeMeta?.name}</p>
        </div>
        {mode === 'speed60' ? (
          <span data-testid="idm-timer" className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-black tabular-nums ring-2 ${urgent ? 'bg-[#F55B5B] text-white ring-[#2b2620]' : 'bg-white ring-[#2b2620]'}`}>
            <Timer className="mr-0.5 inline h-3.5 w-3.5 text-[#C88A18]" />{timeLeft}s
          </span>
        ) : <span className="h-9 w-9 shrink-0" />}
      </div>

      {/* 记分条（奶油黄卡 + 卡其描边） */}
      <div className="shrink-0 px-3">
        <div className="flex items-center justify-between rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-3.5 py-2 dark:bg-white/8" data-testid="idm-scorebar">
          <div className="flex items-center gap-1.5">
            {duel && (
              <span className="flex gap-0.5" aria-label={`我的命数 ${myLives}`}>
                {[0, 1, 2].map((i) => <Heart key={i} className={`h-3.5 w-3.5 ${i < myLives ? 'fill-[#c0392b] text-[#c0392b]' : 'text-black/20 dark:text-white/20'}`} />)}
              </span>
            )}
            <span className="text-[15px] font-black tabular-nums">{score}<span className="ml-1 text-[10px] font-bold opacity-60">我</span></span>
          </div>
          <div className="flex items-center gap-1.5">
            <span data-testid="idm-combo" className={`rounded-full px-2.5 py-1 text-[11px] font-black ${combo >= 3 ? 'bg-[#F5C86E] ring-1 ring-[#2b2620]' : 'bg-black/8 dark:bg-white/12'} transition-all`}>
              连击 x{combo}
            </span>
            {(duel || mode === 'points') && (
              <span className="flex items-center gap-1">
                {duel && (
                  <span className="flex gap-0.5" aria-label={`AI 的命数 ${aiLives}`}>
                    {[0, 1, 2].map((i) => <Heart key={i} className={`h-3.5 w-3.5 ${i < aiLives ? 'fill-[#8e44ad] text-[#8e44ad]' : 'text-black/20 dark:text-white/20'}`} />)}
                  </span>
                )}
                <span className="text-[15px] font-black tabular-nums opacity-75">{aiScore}<span className="ml-1 text-[10px] font-bold opacity-60">AI</span></span>
              </span>
            )}
            {mode === 'points' && <span className="text-[10.5px] font-bold opacity-60">第 {Math.min(round, 10)}/10 回合</span>}
          </div>
        </div>
      </div>

      {/* 目标字（丝带 + 奶油黄规则卡） */}
      <div className="shrink-0 px-3 pt-3">
        <div className="relative rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-2.5 pt-4 text-center dark:bg-white/8" data-testid="idm-target">
          <span className="idm-ribbon absolute -top-[11px] left-1/2 -translate-x-1/2 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">接龙规则</span>
          <div className="flex items-center justify-center gap-2">
            <span className="text-[11.5px] font-bold opacity-70">{mode === 'samechar' ? '同字接「' : '同音接「'}</span>
            <span className="grid h-9 w-9 place-items-center rounded-xl border-2 border-[#2b2620] bg-white text-[19px] font-black shadow-[2px_2px_0_#2b2620]">{target}</span>
            <span className="text-[11.5px] font-bold opacity-70">」{mode === 'samechar' ? '' : '的音'}</span>
          </div>
          <p className="mt-1.5 text-[10.5px] font-bold opacity-60">{mode === 'samechar' ? '首尾字必须同字（更难·双倍分）' : duel ? '谁先掉光三条命谁输' : mode === 'speed60' ? '独自连击 · 时间就是分数' : '错误只扣 2 分 · 不淘汰'}</p>
        </div>
      </div>

      {/* 接龙链（手账聊天流：AI 左白泡描边 / 我右抹茶泡 + 得分徽章） */}
      <div ref={scrollRef} data-testid="idm-chain" className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pt-3">
        <div className="flex flex-col gap-3 pb-3">
          {entries.map((en, i) => {
            const isLast = i === entries.length - 1;
            const open = expanded === en.w || isLast;
            const me = en.by === 'me';
            return (
              <div key={en.w + en.at} className={`idiom-card flex flex-col ${me ? 'items-end' : 'items-start'}`}>
                <div className={`flex items-end gap-2 ${me ? 'flex-row-reverse' : ''}`}>
                  {me ? <PlayerAvatar src={profile.avatar} name={profile.name} size={38} /> : <CatAvatar size={38} />}
                  <div className={`relative max-w-[78%] rounded-2xl border-2 border-[#2b2620] px-3.5 py-1.5 ${me ? 'rounded-tr-[4px] bg-[#C6D97E]' : 'rounded-tl-[4px] bg-white'} shadow-[2px_2px_0_rgba(43,38,32,0.85)]`}>
                    <p className="text-[19px] font-black tracking-wide leading-snug">{en.w}</p>
                  </div>
                  {typeof en.gain === 'number' && en.gain !== 0 && <ScoreBadge v={en.gain} />}
                </div>
                {/* 释义卡：接上后自动浮出（拼音+释义+出处——边玩边学） */}
                <button type="button" data-testid={`idm-def-${i}`} onClick={() => setExpanded(expanded === en.w ? null : en.w)} className={`mt-1.5 max-w-[86%] rounded-xl border-2 px-3 py-2 text-left transition-all ${me ? 'border-[#8AA648] bg-white/85' : 'border-[#C9A96A] bg-white/85'} ${open ? '' : 'max-h-[30px] overflow-hidden'}`}>
                  <p className="text-[11.5px] font-bold tracking-wide opacity-75">{en.py}</p>
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed opacity-90">{en.m || '释义整理中…'}</p>
                  {open && en.s && <p className="mt-1 text-[10.5px] opacity-60">—— {en.s}</p>}
                </button>
              </div>
            );
          })}
          {busyAi && (
            <div className="flex items-end gap-2">
              <CatAvatar size={38} />
              <span className="idiom-thinking rounded-2xl rounded-tl-[4px] border-2 border-[#2b2620] bg-white px-3.5 py-2 text-[12.5px] font-bold opacity-80 shadow-[2px_2px_0_rgba(43,38,32,0.85)]">
                <span className="soup-dots"><span /><span /><span /></span> 研墨思考中…
              </span>
            </div>
          )}
          {comboFlash && <div className="combo-flash pointer-events-none sticky top-0 mx-auto rounded-full border-2 border-[#2b2620] bg-[#F5C86E] px-4 py-1.5 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)]" data-testid="idm-combo-flash">{comboFlash}</div>}
        </div>
      </div>

      {/* 输入 */}
      <div className={`shrink-0 border-t-2 border-[#C9A96A] bg-[#FAF7EE] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5 dark:border-white/10 dark:bg-[#221d16]/90 ${shake ? 'shake-x' : ''}`}>
        <div className="flex items-center gap-2">
          <input
            data-testid="idm-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void playWord(); }}
            placeholder={`接「${target}」的成语…`}
            disabled={busyAi || end?.open === true}
            className="min-w-0 flex-1 rounded-full border-2 border-[#2b2620] bg-white px-4 py-2.5 text-[14px] font-bold text-[#2b2620] placeholder-black/30 outline-none focus:border-[#C88A18] dark:bg-white/10 dark:text-[#e8e2d5] dark:placeholder-white/30"
          />
          <button type="button" data-testid="idm-send" aria-label="出招" onClick={() => void playWord()} disabled={busyAi || !input.trim() || end?.open === true} className="grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E] text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-40">
            <Send className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>
        <p className="mt-1.5 text-center text-[10px] opacity-50">接错自动收进错题本 · {IDIOM_COUNT} 条词库</p>
      </div>

      {/* 终局结算 */}
      {end?.open && (
        <div data-testid="idm-end" className="fixed inset-0 z-[70] flex flex-col items-center justify-center px-6 backdrop-blur-[6px]" style={{ background: end.win ? 'radial-gradient(ellipse at 50% 35%, rgba(176,58,46,0.5), rgba(20,16,12,0.88))' : 'radial-gradient(ellipse at 50% 35%, rgba(70,62,50,0.55), rgba(20,16,12,0.9))' }}>
          <ConfettiBurst burst={burst} />
          <div className="idiom-end-in flex w-full max-w-[340px] flex-col items-center rounded-3xl bg-black/30 px-6 py-7 ring-1 ring-white/15">
            <span className={`grid h-16 w-16 place-items-center rounded-full text-[30px] ${end.win ? 'bg-gradient-to-br from-[#ffd76b] to-[#e8a821]' : 'bg-white/15'}`}>{end.win ? '🏆' : '📚'}</span>
            <p className="mt-3 text-[17px] font-black text-white">{end.reason}</p>
            <div className="mt-4 grid w-full grid-cols-3 gap-2">
              <EndStat label="我的积分" value={`${score}`} />
              <EndStat label="接上成语" value={`${entries.filter((e) => e.by === 'me').length}`} />
              <EndStat label="最佳连击" value={`x${bestCombo}`} />
            </div>
            <p className="mt-3 text-[12px] font-bold text-white/70">{score >= 0 ? '+' : ''}{score} 分已记入战绩中心</p>
            <div className="mt-5 flex w-full gap-2.5">
              <button type="button" onClick={() => startGame(mode)} className="flex-1 rounded-full bg-white/12 py-3 text-[13.5px] font-bold text-white ring-1 ring-white/20 transition active:scale-95">再来一局</button>
              <button type="button" onClick={() => { setPhase('home'); setEnd(null); }} className="flex-1 rounded-full bg-gradient-to-b from-[#ffd76b] to-[#e8a821] py-3 text-[13.5px] font-black text-[#5b3a12] shadow transition active:scale-95">回首页</button>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast text={toast} dark />}
      <style>{idiomCss}</style>
    </div>
  );
}

function EndStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white/10 px-2 py-2.5 text-center ring-1 ring-white/10">
      <p className="text-[17px] font-black leading-none tabular-nums text-[#ffd76b]">{value}</p>
      <p className="mt-1 text-[10px] font-bold text-white/60">{label}</p>
    </div>
  );
}

function Toast({ text, dark }: { text: string; dark?: boolean }) {
  return (
    <div className={`pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full px-4 py-2 text-[12.5px] font-bold shadow-lg ${dark ? 'bg-[#2b2620]/85 text-[#f7f1e3]' : 'bg-black/80 text-white'}`}>
      {text}
    </div>
  );
}

const idiomCss = `
.dark .idm-paper, html.dark .idm-paper { background-color: #211B14; background-image: linear-gradient(rgba(237,229,216,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(237,229,216,0.045) 1px, transparent 1px); }

/* 手账格纹纸背景（机主截图同款）：米白偏黄 + 淡灰格线 */
.idm-paper { background-color: #FAF7EE; background-image: linear-gradient(rgba(60,50,35,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(60,50,35,0.045) 1px, transparent 1px); background-size: 22px 22px; }
@media (prefers-color-scheme: dark) { :root:has(.dark) .idm-paper { background-color: #171310; background-image: linear-gradient(rgba(245,240,220,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(245,240,220,0.05) 1px, transparent 1px); } }
.idm-ribbon { box-shadow: 2px 2px 0 rgba(43,38,32,0.25); }
.idiom-card { animation: idiom-card-in 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.15) both; }
@keyframes idiom-card-in { from { transform: translateY(14px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
.idiom-thinking { animation: idiom-pulse 1.1s ease-in-out infinite; }
@keyframes idiom-pulse { 0%, 100% { opacity: 0.55; } 50% { opacity: 0.95; } }
.combo-flash { animation: combo-pop 1.1s cubic-bezier(0.2, 1.4, 0.4, 1) both; }
@keyframes combo-pop { 0% { transform: scale(0.6); opacity: 0; } 30% { transform: scale(1.15); opacity: 1; } 80% { opacity: 1; } 100% { transform: scale(1); opacity: 0; } }
.idiom-end-in { animation: idiom-card-in 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2) both; }
.shake-x { animation: shake-x 0.4s ease both; }
@keyframes shake-x { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(-7px); } 50% { transform: translateX(6px); } 75% { transform: translateX(-4px); } }
.soup-dots { display: inline-flex; gap: 3px; margin-right: 2px; }
.soup-dots span { width: 4px; height: 4px; border-radius: 50%; background: currentColor; opacity: 0.4; animation: soup-blink 1.1s infinite; }
.soup-dots span:nth-child(2) { animation-delay: 0.18s; }
.soup-dots span:nth-child(3) { animation-delay: 0.36s; }
@keyframes soup-blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.9; } }
`;
