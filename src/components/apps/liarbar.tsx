'use client';

/**
 * 骗子酒馆 App v1（机主令 v4.9.109 新游戏——规则全按机主令，风格与海龟汤同套手账语言）。
 *
 * 规则（机主令）：2-4 名玩家（可含 AI 对手）围坐一桌，每人 3 点血；每轮每人发 3 张牌
 * （牌面只有 A / 王 两种，只能自己看）；轮流出牌背面朝上（本轮声称牌型固定=A/王 轮换）；
 * 下家选「相信」或「质疑」——质疑翻开：一致则质疑者扣血，撒谎则出牌者扣血；
 * 血量归零淘汰，最后存活者获胜。AI 难度可选（简单=随机，普通=按手牌决定撒谎/质疑）。
 *
 * 界面（手账风）：格纹纸背景；顶部同桌头像血量条（头像名字跟随系统全局——我的全局资料、
 * AI 牌友用联系人头像名字）；中央奶油黄木桌卡（牌堆+声称牌型+翻牌揭示）；
 * 底部手牌点选出牌；相信/质疑大按钮；结算页胜者+重开。AI 按人设冒话（LLM）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Heart, RotateCcw, Skull, Swords, Users, Volume2, VolumeX } from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndWcFlip, sndWcScore } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import { callSoupLlm, soupAiReady } from '@/lib/games/turtlesoup';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { ConfettiBurst } from './confetti-burst';

type CardFace = 'A' | 'K';
type Difficulty = 'easy' | 'normal';
const START_HP = 3;
const HAND_SIZE = 3;

interface Player {
  idx: number;
  me: boolean;
  name: string;
  avatar: string | null;
  contact?: ContactRecord;
}

interface RevealInfo {
  card: CardFace;
  claim: CardFace;
  byName: string;
  challengerName: string;
  lied: boolean;
  loserName: string;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

/** 陌生人 AI 池（机主令「人数不够可以匹配陌生人 AI」——免联系人即开即玩） */
const STRANGER_POOL: Array<{ name: string; persona: string }> = [
  { name: '酒吧老板', persona: '见惯了大风大浪的老油条，说话慢悠悠，偶尔毒舌' },
  { name: '神秘赌客', persona: '戴着墨镜的沉默牌手，出手果断，话不多但句句见血' },
  { name: '醉醺醺诗人', persona: '喝多了的落魄诗人，爱打油诗，牌品飘忽' },
];
const randCard = (): CardFace => (Math.random() < 0.5 ? 'A' : 'K');
const other = (c: CardFace): CardFace => (c === 'A' ? 'K' : 'A');

export default function LiarBarApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [players, setPlayers] = useState<Player[]>([]);
  const [hp, setHp] = useState<number[]>([]);
  const [hands, setHands] = useState<CardFace[][]>([]);
  const [turn, setTurn] = useState(0);
  const [roundNo, setRoundNo] = useState(1);
  const [claim, setClaim] = useState<CardFace>('A');
  const [pile, setPile] = useState<CardFace[]>([]);
  const [stage, setStage] = useState<'playing' | 'challenge'>('playing');
  const [reveal, setReveal] = useState<RevealInfo | null>(null);
  const [flavor, setFlavor] = useState('');
  const [end, setEnd] = useState<{ open: boolean; winner: string; win: boolean } | null>(null);
  const [burst, setBurst] = useState(0);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const aiReady = useMemo(() => soupAiReady(), [phase]);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const busyRef = useRef(false);

  useEffect(() => { setSound(localStorage.getItem('lb-sound') !== '0'); }, []);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(''), 1900); }, []);

  useEffect(() => {
    if (phase !== 'setup') return;
    void (async () => {
      try {
        const all = await listContacts();
        setCandidates(all.filter((c) => c.kind === 'char').slice(0, 12));
      } catch { /* 空 */ }
    })();
  }, [phase]);

  const personaPromptOf = useCallback((p: Player): string => {
    if (!p.contact) return '';
    try {
      return buildPersonaSystemPrompt(p.contact, { userName: profile.name || null, ownerName: null, channel: '骗子酒馆', extraRules: ['正在玩骗子酒馆，发言贴合牌局'] });
    } catch { return ''; }
  }, [profile.name]);

  /** AI 按人设冒一句话（LLM 失败回落罐头） */
  const aiSay = useCallback(async (p: Player, event: string, fallback: string): Promise<string> => {
    if (aiReady && p.contact) {
      try {
        const out = await callSoupLlm([
          { role: 'system', content: personaPromptOf(p) + `\n\n你们在玩骗子酒馆。牌局事件：${event}。以你的口吻说一句 12 字内的短话（可以吹牛/嘴硬/嘲讽），只输出这句话。` },
          { role: 'user', content: '说话' },
        ]);
        if (out && out.trim()) return out.trim().slice(0, 20);
      } catch { /* 回落 */ }
    }
    return fallback;
  }, [aiReady, personaPromptOf]);

  const aliveOf = useCallback((hpArr: number[], from: number): number => {
    const n = hpArr.length;
    for (let i = 1; i <= n; i++) {
      const j = (from + i) % n;
      if (hpArr[j] > 0) return j;
    }
    return from;
  }, []);

  const dealHands = useCallback((n: number): CardFace[][] => Array.from({ length: n }, () => Array.from({ length: HAND_SIZE }, randCard)), []);

  const startGame = useCallback((matchStrangers = false) => {
    const aiPlayers: Player[] = picked
      .map((cid) => candidates.find((c) => c.id === cid))
      .filter((c): c is ContactRecord => !!c)
      .map((c, i) => ({ idx: i + 1, me: false, name: displayNameOf(c, 'wx') || c.name, avatar: avatarFor(c, 'wx'), contact: c }));
    // 机主令「人数不够可以匹配陌生人 AI」：勾选匹配即自动补满陌生人对手上桌（不足 3 位时）
    if (matchStrangers && aiPlayers.length < 3) {
      const pool = [...STRANGER_POOL];
      while (aiPlayers.length < 3) {
        const st = pool.splice(Math.floor(Math.random() * pool.length), 1)[0] ?? STRANGER_POOL[aiPlayers.length % STRANGER_POOL.length];
        aiPlayers.push({
          idx: aiPlayers.length + 1,
          me: false,
          name: st.name,
          avatar: null,
          contact: { id: `stranger-${st.name}`, kind: 'char', name: st.name, persona: st.persona } as unknown as ContactRecord,
        });
      }
    }
    const me: Player = { idx: 0, me: true, name: profile.name?.trim() || '你', avatar: profile.avatar };
    const ps = [me, ...aiPlayers];
    if (ps.length < 2) { showToast('至少要一位对手（AI 牌友或匹配陌生人）'); return; }
    setPlayers(ps);
    setHp(ps.map(() => START_HP));
    setHands(dealHands(ps.length));
    setTurn(0);
    setRoundNo(1);
    setClaim('A');
    setPile([]);
    setStage('playing');
    setReveal(null);
    setFlavor('');
    setEnd(null);
    setPhase('play');
    busyRef.current = false;
  }, [picked, candidates, profile.name, profile.avatar, dealHands, showToast]);

  /** 结算：只剩一人 → 胜者；记档 */
  const settleIfOver = useCallback((hpArr: number[], ps: Player[]): boolean => {
    const alive = hpArr.filter((x) => x > 0).length;
    if (alive > 1) return false;
    const winnerIdx = hpArr.findIndex((x) => x > 0);
    const winner = ps[winnerIdx];
    setEnd({ open: true, winner: winner.me ? '你' : winner.name, win: winner.me });
    if (!winner.me) { setBurst((b) => b + 1); } else { setBurst((b) => b + 1); sndConfetti(gate); }
    try {
      recordGameResult({
        kind: 'liarbar',
        rank: winner.me ? 1 : 2,
        total: ps.length,
        delta: winner.me ? 10 + ps.length * 3 : 2,
        outcome: winner.me ? 'win' : 'loss',
        players: ps.filter((p) => !p.me).map((p) => ({ name: p.name, avatar: p.avatar || undefined })),
        note: `骗子酒馆${difficulty === 'easy' ? '·简单' : '·普通'} · 存活 ${winner.me ? '我' : winner.name}`,
      });
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [difficulty, gate]);

  /** 下一轮：重新发牌、声称牌型轮换、起始位轮转 */
  const newRound = useCallback((nextFirst: number, hpArr: number[]) => {
    const first = aliveOf(hpArr, nextFirst - 1);
    setHands(dealHands(players.length));
    setTurn(first);
    setRoundNo((r) => r + 1);
    setClaim((c) => other(c));
    setPile([]);
    setStage('playing');
    setReveal(null);
  }, [aliveOf, dealHands, players.length]);

  /** 翻牌结算：一致=质疑者扣血；撒谎=出牌者扣血 */
  const resolveChallenge = useCallback(async (challengerIdx: number, playedCard: CardFace, byIdx: number) => {
    const ps = players;
    const lied = playedCard !== claim;
    const loserIdx = lied ? byIdx : challengerIdx;
    const hpArr = [...hp];
    hpArr[loserIdx] -= 1;
    setHp(hpArr);
    const loserName = ps[loserIdx].me ? '你' : ps[loserIdx].name;
    setReveal({ card: playedCard, claim, byName: ps[byIdx].me ? '你' : ps[byIdx].name, challengerName: ps[challengerIdx].me ? '你' : ps[challengerIdx].name, lied, loserName });
    sndWcFlip(gate);
    const speaker = ps[byIdx];
    const line = await aiSay(speaker, lied ? `TA 打出的「${playedCard === 'A' ? 'A' : '王'}」被揭穿（本该声称 ${claim === 'A' ? 'A' : '王'}），TA 被抓包了` : `TA 诚实的牌被冤枉质疑，质疑者扣血`, (lied ? ['哎呀被你抓到了…', '就差一点点！', '哼，下次不让了'] : ['看吧，我诚实吧？', '冤枉好人！', '这一翻，血亏'])[Math.floor(Math.random() * 3)]);
    setFlavor(`${speaker.me ? '你' : speaker.name}：${line}`);
    sndWcScore(gate);
    showToast(lied ? `撒谎被抓——${loserName} 扣 1 血` : `质疑失败——${loserName} 扣 1 血`);
    await sleep(1500);
    if (settleIfOver(hpArr, ps)) return;
    newRound(challengerIdx, hpArr);
  }, [players, hp, claim, aiSay, gate, showToast, settleIfOver, newRound]);

  /** AI 回合：选牌（普通=有真牌就打真，没真牌必撒谎；简单=随机）+ 下家 AI 决定相信/质疑 */
  const aiTurn = useCallback(async (idx: number) => {
    const ps = players;
    const hand = hands[idx] ?? [];
    if (hand.length === 0) return;
    let card: CardFace;
    if (difficulty === 'easy') card = hand[Math.floor(Math.random() * hand.length)];
    else card = hand.includes(claim) ? claim : hand[0];
    const hi = hand.indexOf(card);
    const nh = [...hand];
    nh.splice(hi, 1);
    setHands((hs) => hs.map((h, i) => (i === idx ? nh : h)));
    setPile((p) => [...p, card]);
    sndWcFlip(gate);
    setStage('challenge');
    await sleep(500 + Math.random() * 350);
    // 下家（或我）决定
    const challengerIdx = aliveOf(hp, idx);
    if (ps[challengerIdx].me) return; // 等我按相信/质疑
    // AI 下家决策
    const chHand = hands[challengerIdx] ?? [];
    let pChallenge = difficulty === 'easy' ? 0.12 : 0.28;
    if (!chHand.includes(claim)) pChallenge += 0.18;
    if (Math.random() < pChallenge) {
      void resolveChallenge(challengerIdx, card, idx);
    } else {
      // 相信 → 轮到质疑者出牌
      setTurn(challengerIdx);
      setStage('playing');
    }
  }, [players, hands, difficulty, claim, hp, aliveOf, gate, resolveChallenge]);

  // AI 回合驱动
  useEffect(() => {
    if (phase !== 'play' || end?.open || stage !== 'playing' || busyRef.current) return;
    const cur = players[turn];
    if (!cur || cur.me || hp[turn] <= 0) return;
    busyRef.current = true;
    void (async () => {
      await sleep(600 + Math.random() * 400);
      await aiTurn(turn);
      busyRef.current = false;
    })();
    return () => { busyRef.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, stage, turn, end, players, hp]);

  /** 我出牌（点手牌） */
  const playCard = useCallback(async (card: CardFace) => {
    if (stage !== 'playing' || players[turn]?.me !== true || hp[0] <= 0) return;
    const nh = [...(hands[0] ?? [])];
    const i = nh.indexOf(card);
    if (i < 0) return;
    nh.splice(i, 1);
    setHands((hs) => hs.map((h, x) => (x === 0 ? nh : h)));
    setPile((p) => [...p, card]);
    sndWcFlip(gate);
    setStage('challenge');
    // 下家 AI 决定相信/质疑
    const challengerIdx = aliveOf(hp, 0);
    if (players[challengerIdx]?.me) return;
    await sleep(650 + Math.random() * 450);
    const chHand = hands[challengerIdx] ?? [];
    let pChallenge = difficulty === 'easy' ? 0.12 : 0.28;
    if (!chHand.includes(claim)) pChallenge += 0.18;
    if (Math.random() < pChallenge) {
      void resolveChallenge(challengerIdx, card, 0);
    } else {
      setTurn(challengerIdx);
      setStage('playing');
      void aiSay(players[challengerIdx], `TA 看着你打出的背面牌（声称 ${claim === 'A' ? 'A' : '王'}）选择相信`, ['信你一回', '先放你过', '不急，看着呢'][Math.floor(Math.random() * 3)]).then((t) => setFlavor(`${players[challengerIdx].name}：${t}`));
    }
  }, [stage, players, turn, hp, hands, claim, difficulty, aliveOf, gate, resolveChallenge, aiSay]);

  /** 我的选择（AI 出牌后） */
  const myChoice = useCallback(async (challenge: boolean) => {
    if (stage !== 'challenge') return;
    const lastIdx = (turn - 1 + players.length) % players.length;
    const byIdx = pile.length > 0 ? lastIdx : turn; // 简化：出牌者=当前轮前一位（challenge 时 turn 尚未推进）
    const card = pile[pile.length - 1];
    if (!card) return;
    if (challenge) {
      void resolveChallenge(0, card, byIdx);
    } else {
      setTurn(0);
      setStage('playing');
    }
  }, [stage, players.length, turn, pile, resolveChallenge]);

  const builder = players[turn];
  const myTurn = stage === 'playing' && builder?.me === true;
  const myChoiceStage = stage === 'challenge' && !builder?.me && pile.length > 0;

  // ================= 开局页 =================
  if (phase === 'setup') {
    const toggle = (cid: string): void => {
      setPicked((v) => (v.includes(cid) ? v.filter((x) => x !== cid) : v.length >= 3 ? v : [...v, cid]));
    };
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={closeApp} aria-label="骗子酒馆，点按返回主界面" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">骗子酒馆</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">出牌 · 声称 · 质疑 · 谁在撒谎？</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Skull className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 规则卡 */}
          <div className="relative mt-2 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>1. 2-4 人围坐一桌，每人 3 点血；每轮发 3 张牌（只有 A 和 王，只能自己看）；</li>
              <li>2. 轮流背面出牌（本轮声称的牌型固定，轮换 A / 王，可以撒谎）；</li>
              <li>3. 下家「相信」则继续出牌，「质疑」则翻牌：诚实则质疑者扣血，撒谎则出牌者扣血；</li>
              <li>4. 血量归零淘汰，活到最后的人赢。</li>
            </ol>
          </div>

          {/* 难度 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">AI 难度</p>
          <div className="flex gap-2">
            {([['easy', '简单 · 纯随机'], ['normal', '普通 · 会算牌']] as const).map(([d, label]) => (
              <button key={d} type="button" onClick={() => setDifficulty(d)} className={`flex-1 rounded-full border-2 py-2.5 text-[13px] font-black transition active:scale-[0.97] ${difficulty === d ? 'border-[#2b2620] bg-[#F5C86E] text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.7)]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                {label}
              </button>
            ))}
          </div>

          {/* AI 牌友 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">邀请 AI 牌友（1-3 位 · 按人设耍诈）</p>
          <div className="grid grid-cols-2 gap-2">
            {candidates.map((c) => {
              const on = picked.includes(c.id);
              const av = avatarFor(c, 'wx');
              return (
                <button key={c.id} type="button" onClick={() => toggle(c.id)} className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left transition active:scale-[0.98] ${on ? 'border-[#2b2620] bg-white shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                  {av ? <img src={av} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 text-[11px] font-black ${on ? 'border-[#2b2620] bg-[#F5C86E] text-[#2b2620]' : 'border-[#2b2620]/25 text-transparent'}`}>{on ? '✓' : '+'}</span>
                </button>
              );
            })}
          </div>
          {candidates.length === 0 && <p className="py-4 text-center text-[11.5px] font-bold text-[#2b2620]/45">没有 AI 角色联系人也没关系——直接点上方「匹配陌生人 AI」开局</p>}

          <button type="button" data-testid="lb-match" onClick={() => startGame(true)} className="mt-4 w-full rounded-full border-2 border-[#2b2620] bg-white py-3 text-[15px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none">
            <Users className="mr-1.5 inline h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />匹配陌生人 AI（一键 4 人桌）
          </button>
          <button type="button" data-testid="lb-start" onClick={() => startGame(false)} disabled={picked.length === 0} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
            <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />和挑好的牌友开局（{picked.length + 1} 人桌）
          </button>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 牌局 =================
  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('setup'); setEnd(null); }} aria-label="回骗子酒馆开局页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[15px] font-black">骗子酒馆 · 第 {roundNo} 轮</p>
        </div>
        <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { localStorage.setItem('lb-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          {sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
        </button>
      </div>

      {/* 同桌：头像 + 血量 + 轮到谁（头像名字跟随全局） */}
      <div className="no-scrollbar shrink-0 overflow-x-auto px-3 pt-1">
        <div className="flex gap-2 pb-1">
          {players.map((p, i) => (
            <div key={i} className={`flex w-[104px] shrink-0 flex-col items-center gap-1 rounded-2xl border-2 px-2 py-2 ${hp[i] <= 0 ? 'border-[#2b2620]/20 bg-white/40 opacity-45' : turn === i && stage === 'playing' ? 'border-[#2b2620] bg-[#F5E6C4] shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/85'}`}>
              <span className="relative">
                {p.avatar ? <img src={p.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(p.name || '友').slice(0, 1)}</span>}
                {hp[i] <= 0 && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-[#c0392b] text-white ring-2 ring-white"><Skull className="h-3 w-3" strokeWidth={2.4} /></span>}
              </span>
              <span className="w-full truncate text-center text-[11px] font-black">{p.me ? '你' : p.name}</span>
              <span className="flex gap-0.5">
                {Array.from({ length: START_HP }, (_, k) => (
                  <Heart key={k} className={`h-3 w-3 ${k < hp[i] ? 'fill-[#c0392b] text-[#c0392b]' : 'text-[#2b2620]/25'}`} />
                ))}
              </span>
              <span className="text-[9.5px] font-bold text-[#2b2620]/45">剩 {(hands[i] ?? []).length} 张</span>
            </div>
          ))}
        </div>
      </div>

      {/* 木桌：声称牌型 + 牌堆 + 翻牌揭示 */}
      <div className="shrink-0 px-3 pt-2.5">
        <div className="relative rounded-[22px] border-[2.5px] border-[#2b2620] bg-[#F5E6C4] px-3.5 pb-3 pt-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
          <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">
            本轮声称牌型：{claim === 'A' ? 'A' : '王'}
          </span>
          <p className="mt-1 text-center text-[12px] font-bold text-[#2b2620]/55">
            {stage === 'playing' ? `${builder?.me ? '轮到你' : (builder?.name ?? '牌友')}出牌（背面朝上，可以撒谎）` : `「${(pile[pile.length - 1] !== undefined && stage === 'challenge') ? (players[(turn - 1 + players.length) % players.length]?.me ? '你' : players[(turn - 1 + players.length) % players.length]?.name ?? '?') : '?'}」刚出了一张牌——相信还是质疑？`}
          </p>
          {/* 牌堆（背面） */}
          <div className="mt-2.5 flex min-h-[64px] items-center justify-center gap-1.5">
            {pile.length === 0 && <span className="text-[11.5px] font-bold text-[#2b2620]/40">桌面上还没有牌</span>}
            {pile.slice(-5).map((_, i, arr) => (
              <span key={i} className="grid h-14 w-10 -ml-3 place-items-center rounded-lg border-2 border-[#2b2620] bg-[#A0522D] text-[16px] font-black text-[#F5C86E] shadow-[2px_2px_0_rgba(43,38,32,0.5)]" style={{ marginLeft: i === 0 ? 0 : -12, transform: `rotate(${(i - arr.length / 2) * 3}deg)` }}>
                骗
              </span>
            ))}
            {/* 翻牌揭示 */}
            {reveal && (
              <span className="flex items-center gap-2">
                <span className="grid h-14 w-10 place-items-center rounded-lg border-2 border-dashed border-[#2b2620] bg-white text-[16px] font-black">{reveal.card === 'A' ? 'A' : '王'}</span>
                <span className="text-[12px] font-black text-[reveal.lied ? '#c0392b' : '#2e7d4f']">{reveal.lied ? '撒谎被抓！' : '人家是诚实的'}</span>
              </span>
            )}
          </div>
          {/* 声称与结果 */}
          {reveal ? (
            <p className="mt-1.5 text-center text-[12px] font-bold">
              声称「{reveal.claim === 'A' ? 'A' : '王'}」实翻「{reveal.card === 'A' ? 'A' : '王'}」· <span className="text-[#c0392b]">{reveal.loserName} 扣 1 血</span>
            </p>
          ) : (
            <p className="mt-1.5 text-center text-[11px] font-bold text-[#2b2620]/45">出牌必须声称本轮牌型（{claim === 'A' ? 'A' : '王'}）——打别的就是撒谎</p>
          )}
          {flavor && <p className="mt-1 truncate text-center text-[11px] font-bold text-[#A0522D]">{flavor}</p>}
        </div>
      </div>

      {/* 我的手牌 + 操作 */}
      <div className="mt-2 min-h-0 flex-1 px-3">
        <p className="mb-1 px-1 text-[11px] font-black text-[#5A6B4A]">我的手牌（点一张打出，背面朝上）</p>
        <div className="flex flex-wrap gap-2">
          {(hands[0] ?? []).map((c, i) => (
            <button key={i} type="button" disabled={!myTurn} onClick={() => void playCard(c)} className="grid h-16 w-12 place-items-center rounded-xl border-2 border-[#2b2620] bg-white font-serif text-[22px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-90 disabled:opacity-50">
              {c === 'A' ? 'A' : '王'}
            </button>
          ))}
          {myTurn && (hands[0] ?? []).length === 0 && <p className="py-3 text-[12px] font-bold text-[#2b2620]/45">手牌空了——等这轮结束重发</p>}
        </div>
        {/* 相信 / 质疑（AI 出牌后我选） */}
        {myChoiceStage && (
          <div className="mt-3 flex gap-2.5">
            <button type="button" onClick={() => void myChoice(true)} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#3EDBA8] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">相信</button>
            <button type="button" data-testid="lb-challenge" onClick={() => void myChoice(false)} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#F55B5B] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">质疑</button>
          </div>
        )}
      </div>

      {/* 结算（居中） */}
      {end?.open && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="wc-in w-full max-w-[360px]">
            <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><BookOpen className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
              <div>
                <p className="text-[16px] font-black">{end.win ? '你活到了最后！' : '酒馆落幕'}</p>
                <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">胜者：{end.winner} · 共 {roundNo} 轮</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between rounded-2xl border-[2.5px] border-[#2b2620] bg-white px-4 py-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <span className="text-[12.5px] font-black">得分入战绩</span>
              <span className="text-[16px] font-black text-[#C88A18]">{end.win ? `+${10 + players.length * 3}` : '+2'}</span>
            </div>
            <div className="mt-4 flex gap-2.5">
              <button type="button" onClick={() => { setEnd(null); setPhase('setup'); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
                <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
              </button>
              <button type="button" onClick={() => { setPhase('setup'); setEnd(null); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回开局页</button>
            </div>
          </div>
        </div>
      )}
      {toast && <Toast text={toast} />}
      <style>{lbCss}</style>
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full border-2 border-[#2b2620] bg-white px-4 py-2 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)]">
      {text}
    </div>
  );
}

const lbCss = `
@keyframes lb-pop { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
`;
