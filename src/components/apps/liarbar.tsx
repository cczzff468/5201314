'use client';

/**
 * 骗子酒馆 App v2（机主令 v4.9.109 新游戏 → v4.9.111「骗子酒馆 联机版」+「左轮轮盘模式」）。
 *
 * 单机规则（机主令）：2-4 名玩家（可含 AI 对手）围坐一桌；每轮每人发 3 张牌
 * （牌面只有 A / 王 两种，只能自己看）；轮流出牌背面朝上（本轮声称牌型固定=A/王 轮换）；
 * 下家选「相信」或「质疑」——质疑翻开：一致则质疑者扣血，撒谎则出牌者扣血；
 * 血量归零淘汰，最后存活者获胜。AI 难度可选（简单=随机，普通=按手牌决定撒谎/质疑）。
 *
 * v4.9.111 左轮轮盘模式（机主令「被抓包按左轮，6发1弹」）：没有血量——挑战输家当众按下
 * 左轮扣一次扳机；弹巢 6 发 1 弹、扣动之间不重新旋转（经典俄罗斯轮盘），空仓咔哒存活、
 * 中弹当场出局；中弹后重新装弹（随机弹位从第 1 格重数）。
 *
 * v4.9.111 联机版：建房/邀请好友/拉 AI 牌友（按人设代跑：LLM 出牌撒谎+相信质疑决策）/
 * 匹配陌生人（15s 凑不满自动补 AI 开局）；服务端权威状态机（手牌/弹位保密，只有本人
 * 视图定向可见）；回合看门狗（90s 不出牌代打/30s 不裁决代信/16s 不扣扳机代扣）。
 *
 * 界面（手账风）：格纹纸背景；顶部同桌头像血量条；中央奶油黄木桌卡（牌堆+声称牌型+
 * 翻牌揭示）；底部手牌点选出牌；相信/质疑大按钮；结算页胜者+重开。
 * 震动反馈（机主令 v4.9.111）：出牌轻震 / 扣血·中弹重震 / 胜利欢庆震。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Crosshair, Heart, MessageSquare, RotateCcw, Send, Skull, Swords, Users, Volume2, VolumeX } from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndConfetti, sndExplosion, sndThud, sndWcFlip, sndWcScore } from '@/lib/games/game-audio';
import { hapticCard, hapticHit, hapticWin } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import { callSoupLlm, soupAiReady } from '@/lib/games/turtlesoup';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { ConfettiBurst } from './confetti-burst';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import type { GameRoomView } from '@/lib/online/types';
import { gameAiChatReply, gameLbDecide, gameLbPlayCard, type GameAiMemberLite } from '@/lib/games/game-ai';
import { LB_PHASE_SECONDS } from '@/lib/games/liarbar-core';

type CardFace = 'A' | 'K';
type Difficulty = 'easy' | 'normal';
type LbMode = 'classic' | 'roulette';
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
const randInt = (n: number): number => Math.floor(Math.random() * n);

export default function LiarBarApp() {
  const closeApp = useUI((s) => s.closeApp);
  const profile = useSettings((s) => s.profile);
  const [phase, setPhase] = useState<'setup' | 'play'>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [mode, setMode] = useState<LbMode>('classic');
  const [players, setPlayers] = useState<Player[]>([]);
  const [hp, setHp] = useState<number[]>([]);
  const [outSet, setOutSet] = useState<number[]>([]);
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
  // 左轮轮盘（单机）：待扣扳机者；弹巢在 ref（bullet 弹位保密）
  const [roul, setRoul] = useState<{ loserIdx: number } | null>(null);
  const cylRef = useRef<{ bullet: number; chamber: number; fired: boolean[] }>({ bullet: randInt(6), chamber: 0, fired: [] });
  const [cylTick, setCylTick] = useState(0);
  /** 左轮待按期间的对决信息（新轮起始位=对决赢家） */
  const roulRef = useRef<{ lied: boolean; challengerIdx: number; byIdx: number } | null>(null);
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

  const aliveOf = useCallback((skipOut: number[], from: number): number => {
    const n = players.length || hp.length;
    for (let i = 1; i <= Math.max(1, n); i++) {
      const j = (from + i) % Math.max(1, n);
      if (!skipOut.includes(j) && (hp[j] ?? 1) > 0) return j;
    }
    return from;
  }, [players.length, hp]);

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
        const st = pool.splice(randInt(pool.length), 1)[0] ?? STRANGER_POOL[aiPlayers.length % STRANGER_POOL.length];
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
    setOutSet([]);
    setHands(dealHands(ps.length));
    setTurn(0);
    setRoundNo(1);
    setClaim('A');
    setPile([]);
    setStage('playing');
    setReveal(null);
    setFlavor('');
    setEnd(null);
    setRoul(null);
    cylRef.current = { bullet: randInt(6), chamber: 0, fired: [] };
    setCylTick((t) => t + 1);
    setPhase('play');
    busyRef.current = false;
  }, [picked, candidates, profile.name, profile.avatar, dealHands, showToast]);

  /** 结算：只剩一人 → 胜者；记档 */
  const settleIfOver = useCallback((outArr: number[], hpArr: number[], ps: Player[]): boolean => {
    const alive = ps.filter((_, i) => !outArr.includes(i) && hpArr[i] > 0);
    if (alive.length > 1) return false;
    const winner = alive[0] ?? ps[0];
    setEnd({ open: true, winner: winner.me ? '你' : winner.name, win: winner.me });
    setBurst((b) => b + 1);
    if (winner.me) { sndConfetti(gate); hapticWin(); } else { hapticHit(); }
    try {
      recordGameResult({
        kind: 'liarbar',
        rank: winner.me ? 1 : 2,
        total: ps.length,
        delta: winner.me ? 10 + ps.length * 3 : 2,
        outcome: winner.me ? 'win' : 'loss',
        players: ps.filter((p) => !p.me).map((p) => ({ name: p.name, avatar: p.avatar || undefined })),
        note: `骗子酒馆${mode === 'roulette' ? '·左轮' : '·经典'}${difficulty === 'easy' ? '·简单' : ''} · 存活 ${winner.me ? '我' : winner.name}`,
      });
    } catch { /* 记档不影响游戏 */ }
    return true;
  }, [difficulty, gate, mode]);

  /** 下一轮：重新发牌、声称牌型轮换、起始位轮转 */
  const newRound = useCallback((nextFirst: number, outArr: number[], hpArr: number[]) => {
    const first = aliveOf(outArr, nextFirst - 1);
    setHands(dealHands(players.length));
    setTurn(first);
    setRoundNo((r) => r + 1);
    setClaim((c) => other(c));
    setPile([]);
    setStage('playing');
    setReveal(null);
    setRoul(null);
    void hpArr;
  }, [aliveOf, dealHands, players.length]);

  /** 左轮扣扳机（单机）：本膛第几格 = 距上次中弹已扣次数 + 1 */
  const pressTrigger = useCallback(async (loserIdx: number) => {
    const cyl = cylRef.current;
    let since = 0;
    for (let i = cyl.fired.length - 1; i >= 0; i--) { if (cyl.fired[i]) break; since += 1; }
    const chamberNo = since + 1;
    const fired = cyl.chamber === cyl.bullet;
    cyl.fired.push(fired);
    if (cyl.fired.length > 60) cyl.fired = cyl.fired.slice(-60);
    cyl.chamber = (cyl.chamber + 1) % 6;
    setCylTick((t) => t + 1);
    const loser = players[loserIdx];
    const outArr = [...outSet];
    if (fired) {
      cyl.bullet = randInt(6);
      cyl.chamber = 0;
      outArr.push(loserIdx);
      setOutSet(outArr);
      sndExplosion(gate);
      hapticHit();
      showToast(`砰——${loser.me ? '你' : loser.name} 中弹出局！（第 ${chamberNo}/6 格）`);
    } else {
      sndThud(gate);
      hapticCard();
      showToast(`咔哒——空仓！第 ${chamberNo}/6 格，${loser.me ? '你' : loser.name} 逃过一劫`);
    }
    const line = await aiSay(loser, fired ? 'TA 按下左轮扣扳机，砰的一声中弹出局' : 'TA 按下左轮扣扳机，咔哒一声空仓逃过一劫',
      (fired ? ['命运如此…', '这把认了', '酒还没喝完呢…'] : ['哈！我就说没弹', '命硬得很', '接着来！'])[randInt(3)]);
    setFlavor(`${loser.me ? '你' : loser.name}：${line}`);
    await sleep(1400);
    const hpArr = [...hp];
    if (settleIfOver(outArr, hpArr, players)) return;
    // 下一轮从对决赢家说起（撒谎被抓=质疑者赢；冤枉好人=出牌者赢）
    const rv = roulRef.current;
    const winnerIdx = rv ? (rv.lied ? rv.challengerIdx : rv.byIdx) : loserIdx;
    newRound(Number.isInteger(winnerIdx) && winnerIdx >= 0 && !outArr.includes(winnerIdx) ? winnerIdx : loserIdx, outArr, hpArr);
  }, [players, outSet, hp, gate, showToast, aiSay, settleIfOver, newRound]);

  /** 翻牌结算：一致=质疑者扣血；撒谎=出牌者扣血（左轮模式=输家按下左轮） */
  const resolveChallenge = useCallback(async (challengerIdx: number, playedCard: CardFace, byIdx: number) => {
    const ps = players;
    const lied = playedCard !== claim;
    const loserIdx = lied ? byIdx : challengerIdx;
    const loserName = ps[loserIdx].me ? '你' : ps[loserIdx].name;
    setReveal({ card: playedCard, claim, byName: ps[byIdx].me ? '你' : ps[byIdx].name, challengerName: ps[challengerIdx].me ? '你' : ps[challengerIdx].name, lied, loserName });
    sndWcFlip(gate);
    const speaker = ps[byIdx];
    const line = await aiSay(speaker, lied ? `TA 打出的「${playedCard === 'A' ? 'A' : '王'}」被揭穿（本该声称 ${claim === 'A' ? 'A' : '王'}），TA 被抓包了` : `TA 诚实的牌被冤枉质疑，质疑者扣血`, (lied ? ['哎呀被你抓到了…', '就差一点点！', '哼，下次不让了'] : ['看吧，我诚实吧？', '冤枉好人！', '这一翻，血亏'])[randInt(3)]);
    setFlavor(`${speaker.me ? '你' : speaker.name}：${line}`);
    sndWcScore(gate);
    if (mode === 'roulette') {
      // 左轮轮盘：输家当众按下左轮（我=按钮，AI=自动扣）
      hapticHit();
      showToast(lied ? `撒谎被抓——${loserName} 按下左轮！` : `质疑失败——${loserName} 按下左轮！`);
      roulRef.current = { lied, challengerIdx, byIdx };
      setRoul({ loserIdx });
      return;
    }
    // 经典：直接扣血
    const hpArr = [...hp];
    hpArr[loserIdx] -= 1;
    setHp(hpArr);
    hapticHit();
    const outArr = [...outSet];
    if (hpArr[loserIdx] <= 0 && !outArr.includes(loserIdx)) { outArr.push(loserIdx); setOutSet(outArr); }
    showToast(lied ? `撒谎被抓——${loserName} 扣 1 血` : `质疑失败——${loserName} 扣 1 血`);
    await sleep(1500);
    if (settleIfOver(outArr, hpArr, ps)) return;
    newRound(challengerIdx, outArr, hpArr);
  }, [players, hp, claim, mode, outSet, aiSay, gate, showToast, settleIfOver, newRound]);

  // 左轮模式：AI 待扣扳机 → 自动按（戏剧停顿后）
  useEffect(() => {
    if (phase !== 'play' || !roul || end?.open) return;
    const loser = players[roul.loserIdx];
    if (!loser || loser.me) return;
    let stop = false;
    void (async () => {
      await sleep(1500 + Math.random() * 900);
      if (stop) return;
      await pressTrigger(roul.loserIdx);
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roul, phase, end]);

  /** AI 回合：选牌（普通=有真牌就打真，没真牌必撒谎；简单=随机）+ 下家 AI 决定相信/质疑 */
  const aiTurn = useCallback(async (idx: number) => {
    const ps = players;
    const hand = hands[idx] ?? [];
    if (hand.length === 0) {
      // 手牌打空：本轮和平收场重发
      const outArr = [...outSet];
      const hpArr = [...hp];
      if (settleIfOver(outArr, hpArr, ps)) return;
      newRound(idx, outArr, hpArr);
      return;
    }
    let card: CardFace;
    if (difficulty === 'easy') card = hand[randInt(hand.length)];
    else card = hand.includes(claim) ? claim : hand[0];
    const hi = hand.indexOf(card);
    const nh = [...hand];
    nh.splice(hi, 1);
    setHands((hs) => hs.map((h, i) => (i === idx ? nh : h)));
    setPile((p) => [...p, card]);
    sndWcFlip(gate);
    hapticCard();
    setStage('challenge');
    await sleep(500 + Math.random() * 350);
    // 下家（或我）决定
    const challengerIdx = aliveOf(outSet, idx);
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
  }, [players, hands, difficulty, claim, outSet, hp, aliveOf, gate, resolveChallenge, settleIfOver, newRound]);

  // AI 回合驱动
  useEffect(() => {
    if (phase !== 'play' || end?.open || roul || stage !== 'playing' || busyRef.current) return;
    const cur = players[turn];
    if (!cur || cur.me || outSet.includes(turn) || hp[turn] <= 0) return;
    // 手牌打空：本轮和平收场重发（v1 卡局根修）
    if ((hands[turn] ?? []).length === 0) {
      const t = window.setTimeout(() => {
        const outArr = [...outSet];
        const hpArr = [...hp];
        if (!settleIfOver(outArr, hpArr, players)) newRound(turn, outArr, hpArr);
      }, 1200);
      return () => window.clearTimeout(t);
    }
    busyRef.current = true;
    void (async () => {
      await sleep(600 + Math.random() * 400);
      await aiTurn(turn);
      busyRef.current = false;
    })();
    return () => { busyRef.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, stage, turn, end, roul, players, outSet, hp, hands]);

  // 我的手牌打空且轮到我：自动重发（v1 卡局根修——人也会遇到空手牌回合）
  useEffect(() => {
    if (phase !== 'play' || end?.open || roul || stage !== 'playing') return;
    const cur = players[turn];
    if (!cur?.me || outSet.includes(0) || hp[0] <= 0 || (hands[0] ?? []).length > 0) return;
    const t = window.setTimeout(() => {
      const outArr = [...outSet];
      const hpArr = [...hp];
      if (!settleIfOver(outArr, hpArr, players)) newRound(0, outArr, hpArr);
    }, 1200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, stage, turn, end, roul, hands, outSet, hp, players]);

  /** 我出牌（点手牌） */
  const playCard = useCallback(async (card: CardFace) => {
    if (stage !== 'playing' || players[turn]?.me !== true || outSet.includes(0) || hp[0] <= 0) return;
    const nh = [...(hands[0] ?? [])];
    const i = nh.indexOf(card);
    if (i < 0) return;
    nh.splice(i, 1);
    setHands((hs) => hs.map((h, x) => (x === 0 ? nh : h)));
    setPile((p) => [...p, card]);
    sndWcFlip(gate);
    hapticCard();
    setStage('challenge');
    // 下家 AI 决定相信/质疑
    const challengerIdx = aliveOf(outSet, 0);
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
      void aiSay(players[challengerIdx], `TA 看着你打出的背面牌（声称 ${claim === 'A' ? 'A' : '王'}）选择相信`, ['信你一回', '先放你过', '不急，看着呢'][randInt(3)]).then((t) => setFlavor(`${players[challengerIdx].name}：${t}`));
    }
  }, [stage, players, turn, outSet, hp, hands, claim, difficulty, aliveOf, gate, resolveChallenge, aiSay]);

  /** 我的选择（AI 出牌后）：challenge=true 质疑 / false 相信
   *  （v4.9.111 根修：v1 相信/质疑两个按钮的实参装反了——点「相信」实际触发质疑） */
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

  // ================= 联机对战（v4.9.111 机主令「骗子酒馆 联机版」） =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const [roomMode, setRoomMode] = useState<LbMode>('classic');
  const [roomBusy, setRoomBusy] = useState(false);
  const [inviteSheet, setInviteSheet] = useState(false);
  const [aiSheet, setAiSheet] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const lbRoom = gameRoom?.kind === 'liarbar' ? gameRoom : null;
  const lb = (lbRoom?.lb ?? null) as NonNullable<GameRoomView['lb']> | null;
  // 牌桌聊天（响应式订阅——新消息到达即重渲染）
  const lbChatRaw = useOnline((s) => (lbRoom ? s.msgs[`k:${lbRoom.id}`] ?? null : null));
  const lbChat = lbChatRaw ?? [];

  const lbRoomAction = useCallback(async (act: string, payload: Record<string, unknown> = {}) => {
    if (!lbRoom || roomBusy) return;
    setRoomBusy(true);
    try {
      const r = (await onlineApi.gameCall(act, { roomId: lbRoom.id, ...payload })) as { room?: GameRoomView };
      if (r?.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '操作失败');
    } finally {
      setRoomBusy(false);
    }
  }, [lbRoom, roomBusy, showToast]);

  const lbCreateRoom = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameCreate('liarbar');
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '建房失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  const lbMatch = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameMatch('liarbar');
      if (r.room) { useOnline.getState().setGameRoom(r.room); showToast('匹配成功，开桌！'); }
      else showToast('已进入匹配队列（15 秒内凑不满自动补 AI 开局）');
    } catch (e) {
      showToast((e as Error).message || '匹配失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  // AI 归属代跑（我的 AI 座位：出牌/裁决/扣扳机）+ 看门狗 + 牌局冒话
  const lbAiRanRef = useRef('');
  const lbWatchdogRef = useRef('');
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'playing' || !lb) return;
    const myAi = lbRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    const myMember = lbRoom.members.find((m) => m.isMe);

    // ---- 我的 AI 回合代跑 ----
    if (myAi.length > 0) {
      const actorId = lb.phase === 'roulette' ? lb.rouletteLoserRowId : lb.turnRowId;
      const ai = myAi.find((a) => a.id === actorId);
      const key = `${lbRoom.id}:${lb.turnSeq}`;
      if (ai && lbAiRanRef.current !== key) {
        lbAiRanRef.current = key;
        const member: GameAiMemberLite = { id: ai.id, name: ai.name, localCharId: ai.localCharId, snapshot: ai.snapshot };
        const hand = (): Array<'A' | 'K'> => (lbRoom.lbMyAiHands?.[ai.id] ?? []) as Array<'A' | 'K'>;
        void (async () => {
          await sleep(900 + Math.random() * 900);
          if (lb.phase === 'playing' && lb.turnRowId === ai.id) {
            const h = hand();
            if (h.length === 0) return;
            let card = await gameLbPlayCard(member, { hand: h, claim: lb.claim, pileCount: lb.pileCount, hp: lb.hp[ai.id] ?? 3, mode: lb.mode }).catch(() => null);
            if (!card || !h.includes(card)) card = h.includes(lb.claim) ? lb.claim : h[0];
            void onlineApi.gameLbPlay(lbRoom.id, ai.id, card).catch(() => undefined);
          } else if (lb.phase === 'challenge' && lb.turnRowId === ai.id) {
            const h = hand();
            let decision = await gameLbDecide(member, { hand: h, claim: lb.claim, pileCount: lb.pileCount, hp: lb.hp[ai.id] ?? 3, mode: lb.mode, lastName: lb.lastName }).catch(() => null);
            if (!decision) {
              const p = h.includes(lb.claim) ? 0.3 : 0.48;
              decision = Math.random() < p ? 'challenge' : 'believe';
            }
            if (decision === 'challenge') void onlineApi.gameLbChallenge(lbRoom.id, ai.id).catch(() => undefined);
            else void onlineApi.gameLbBelieve(lbRoom.id, ai.id).catch(() => undefined);
          } else if (lb.phase === 'roulette' && lb.rouletteLoserRowId === ai.id) {
            await sleep(800 + Math.random() * 700);
            void onlineApi.gameLbPull(lbRoom.id, ai.id).catch(() => undefined);
          }
        })();
      }
    }

    // ---- 看门狗（谁的浏览器先到点谁点；服务端权威 phaseAt 校验） ----
    const limit = LB_PHASE_SECONDS[lb.phase] ?? 60;
    const leftMs = lb.phaseAt + limit * 1000 - Date.now();
    const wKey = `${lbRoom.id}:${lb.turnSeq}`;
    if (leftMs <= 0 && lbWatchdogRef.current !== wKey) {
      lbWatchdogRef.current = wKey;
      void onlineApi.gameLbTimeup(lbRoom.id).catch(() => undefined);
    }
    void myMember;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lbRoom, lb]);

  // ---- AI 牌局冒话（翻牌对决/中弹时刻，我的 AI 按人设插一句） ----
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'playing' || !lb) return;
    const myAi = lbRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0) return;
    // 事件源：最新一次翻牌 or 最新一次中弹
    const lastPull = lb.pulls[lb.pulls.length - 1] ?? null;
    const evKey = lb.reveal ? `r:${lb.reveal.at}` : lastPull ? `p:${lastPull.at}` : '';
    if (!evKey || lbAiTalkRef.current === evKey) return;
    lbAiTalkRef.current = evKey;
    const involved = lb.reveal
      ? myAi.find((a) => a.id === lb.reveal?.byRowId || a.id === lb.reveal?.challengerRowId || a.id === lb.reveal?.loserRowId)
      : myAi.find((a) => a.id === lastPull?.rowId);
    if (!involved || Math.random() > 0.8) return;
    const member: GameAiMemberLite = { id: involved.id, name: involved.name, localCharId: involved.localCharId, snapshot: involved.snapshot };
    const nameOf = new Map(lbRoom.members.map((m) => [m.id, m.name]));
    const ctx = lb.reveal
      ? `${nameOf.get(lb.reveal.byRowId) ?? ''} 声称「${lb.reveal.claim === 'A' ? 'A' : '王'}」实翻「${lb.reveal.card === 'A' ? 'A' : '王'}」，${lb.reveal.lied ? '撒谎被抓' : '被冤枉质疑'}，${nameOf.get(lb.reveal.loserRowId) ?? ''} ${lb.mode === 'roulette' ? '要按左轮' : '扣 1 血'}`
      : `${nameOf.get(lastPull?.rowId ?? '') ?? ''} 按下左轮扣扳机，${lastPull?.fired ? '砰——中弹出局' : '空仓逃过一劫'}`;
    const trigger = { name: '系统', text: ctx, from: 'system' as const };
    void (async () => {
      const segs = await gameAiChatReply(member, {
        gameName: '骗子酒馆',
        gameContext: ctx,
        history: lbChat.slice(-16).map((m) => ({ name: m.senderName || '牌友', text: m.content, from: (m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system') as 'ai' | 'user' | 'system' })),
        trigger,
        roster: lbRoom.members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : '真人'}）`).join('、'),
      }).catch(() => [] as string[]);
      if (segs.length > 0) {
        const res = await onlineApi.gameChatSendAi(lbRoom.id, involved.id, 'text', segs[0].slice(0, 40)).catch(() => null);
        if (res) useOnline.getState().appendMsg(res.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lbRoom, lb]);

  const lbAiTalkRef = useRef('');

  // 联机对局结束 → 本地战绩记档（一次性）
  const lbOnlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!lbRoom || lbRoom.status !== 'ended') return;
    if (lbOnlineRecordedRef.current === lbRoom.id) return;
    lbOnlineRecordedRef.current = lbRoom.id;
    try {
      const result = (lbRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number }>; mode?: string };
      const myMember = lbRoom.members.find((m) => m.isMe);
      const mine = result.ranking?.find((x) => myMember && x.memberId === myMember.id);
      recordGameResult({
        kind: 'liarbar',
        rank: mine?.rank ?? 2,
        total: lbRoom.members.length,
        delta: (mine?.rank ?? 2) === 1 ? 10 + lbRoom.members.length * 3 : 2,
        outcome: mine?.rank === 1 ? 'win' : 'loss',
        players: lbRoom.members.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: `联机·${result.mode === 'roulette' ? '左轮轮盘' : '经典'} · 第 ${mine?.rank ?? '?'} 名`,
      });
    } catch { /* 记档不影响结算 */ }
  }, [lbRoom]);

  // ================= 联机房·等待大厅 =================
  if (lbRoom && lbRoom.status === 'waiting') {
    const seats = [...lbRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = lbRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    const canAdd = seats.length < 4;
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: lbRoom.id }).catch(() => undefined); }} aria-label="退出联机房" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">骗子酒馆 · 联机房</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55">2-4 人桌 · 孤家寡人自动补 AI</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70"><Skull className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-2 flex flex-col gap-2">
            {seats.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/70 bg-white/85 px-4 py-3">
                {m.avatar ? <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-black">{m.name}{m.isMe ? '（我）' : ''}</p>
                  <p className="text-[10px] font-bold text-[#2b2620]/45">{m.kind === 'ai' ? 'AI 牌友 · 按人设耍诈' : '同桌'}</p>
                </div>
                {m.userId === lbRoom.hostUserId && <span className="rounded-full bg-[#F5C86E] px-2 py-0.5 text-[10px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">房主</span>}
                {m.kind === 'ai' && (lbRoom.hostUserId === (useOnline.getState().me?.userId ?? '')) && (
                  <button type="button" onClick={() => { void lbRoomAction('removeMember', { memberRowId: m.id }); }} className="rounded-full border-2 border-[#2b2620]/20 px-2 py-0.5 text-[10px] font-black text-[#2b2620]/50 active:scale-95">请离桌</button>
                )}
              </div>
            ))}
          </div>
          {/* 模式（房主选） */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">玩法模式{!iAmHost && '（房主定）'}</p>
          <div className="flex gap-2">
            {([['classic', '经典 · 3 血'], ['roulette', '左轮轮盘 · 6发1弹']] as const).map(([mo, label]) => (
              <button key={mo} type="button" disabled={!iAmHost} onClick={() => setRoomMode(mo)} className={`flex-1 rounded-full border-2 py-2.5 text-[12.5px] font-black transition active:scale-[0.97] disabled:opacity-50 ${roomMode === mo ? 'border-[#2b2620] bg-[#F5C86E] text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.7)]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 px-1 text-[10.5px] font-bold text-[#2b2620]/45">{roomMode === 'roulette' ? '左轮规则：挑战输家当众扣扳机，空仓存活、中弹出局，中弹后重新装弹' : '经典规则：每人 3 血，被抓包/质疑失败扣 1 血，血尽出局'}</p>

          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => setInviteSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97]">
              <Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />邀请好友
            </button>
            <button type="button" disabled={!iAmHost || !canAdd || roomBusy} onClick={() => setAiSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97] disabled:opacity-40">
              <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />拉 AI 牌友
            </button>
          </div>
          {iAmHost ? (
            <button type="button" data-testid="lb-online-start" disabled={roomBusy} onClick={() => { hapticCard(); void onlineApi.gameCall('start', { roomId: lbRoom.id, lbMode: roomMode }).then((r) => { const rr = r as { room?: GameRoomView }; if (rr?.room) useOnline.getState().setGameRoom(rr.room); }).catch((e: Error) => showToast(e.message || '开局失败')); }} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
              <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />开始对局（{seats.length} 人在桌{seats.length < 2 ? ' · 自动补 AI' : ''}）
            </button>
          ) : (
            <p className="mt-3 text-center text-[12px] font-bold text-[#2b2620]/50">等房主开局…</p>
          )}
          {toast && <Toast text={toast} />}
        </div>
        {/* 好友邀请列表 */}
        {inviteSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setInviteSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">邀请好友进房</p>
              <div className="mt-3 flex flex-col gap-2">
                {(useOnline.getState().friends ?? []).map((f) => (
                  <button key={f.userId} type="button" onClick={() => { void onlineApi.gameInvite(lbRoom.id, f.userId).then(() => showToast(`已邀请 ${f.nickname || '好友'}`)).catch(() => showToast('邀请失败')); setInviteSheet(false); }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {f.avatar ? <img src={f.avatar} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(f.nickname || '友').slice(0, 1)}</span>}
                    <span className="flex-1 truncate text-[13.5px] font-black">{f.nickname || f.userId.slice(-6)}</span>
                    <Send className="h-4 w-4 text-[#C88A18]" strokeWidth={2.3} />
                  </button>
                ))}
                {(useOnline.getState().friends ?? []).length === 0 && <p className="py-6 text-center text-[12px] font-bold text-[#2b2620]/45">还没有联机好友——去联机大厅加好友后再来</p>}
              </div>
            </div>
          </div>
        )}
        {/* AI 牌友（联系人角色，按人设代跑） */}
        {aiSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setAiSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">拉 AI 牌友上桌（按人设耍诈）</p>
              <div className="mt-3 flex flex-col gap-2">
                {candidates.map((c) => (
                  <button key={c.id} type="button" disabled={roomBusy} onClick={() => {
                    hapticCard();
                    void onlineApi.gameAddAi(lbRoom.id, {
                      name: displayNameOf(c, 'wx') || c.name,
                      avatar: avatarFor(c, 'wx'),
                      persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                      customRules: c.customRules, relation: c.relation, occupation: c.occupation,
                      gender: c.gender, age: c.age, region: c.region, nickname: c.nickname,
                      localCharId: c.id,
                    }).then(() => showToast('AI 牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {avatarFor(c, 'wx') ? <img src={avatarFor(c, 'wx') ?? ''} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                      <span className="block truncate text-[10.5px] font-bold text-[#2b2620]/45">{c.persona?.slice(0, 26) ?? ''}</span>
                    </span>
                    <span className="rounded-full bg-[#F5C86E] px-2.5 py-1 text-[11px] font-black text-[#5b4212]">上桌</span>
                  </button>
                ))}
                {candidates.length === 0 && (
                  <button type="button" onClick={() => {
                    void onlineApi.gameAddAi(lbRoom.id, { name: STRANGER_POOL[randInt(STRANGER_POOL.length)].name, persona: STRANGER_POOL[0].persona }).then(() => showToast('陌生人牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="mt-1 w-full rounded-2xl border-2 border-dashed border-[#C9A96A] bg-white/70 py-3 text-[13px] font-black">
                    没有联系人角色——拉一位陌生人牌友上桌
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ================= 联机房·对局 =================
  if (lbRoom && lbRoom.status === 'playing' && lb) {
    const members = [...lbRoom.members].sort((a, b) => a.seat - b.seat);
    const myMember = members.find((m) => m.isMe) ?? null;
    const myHand = lbRoom.lbMyHand ?? [];
    const isMyTurn = !!myMember && lb.phase === 'playing' && lb.turnRowId === myMember.id;
    const isMyChoice = !!myMember && lb.phase === 'challenge' && lb.turnRowId === myMember.id;
    const isMyPull = !!myMember && lb.phase === 'roulette' && lb.rouletteLoserRowId === myMember.id;
    const outIds = new Set(lb.out);
    const isOut = (id: string): boolean => outIds.has(id);
    const lastPulls: number = (() => {
      let n = 0;
      for (let i = lb.pulls.length - 1; i >= 0; i--) { if (lb.pulls[i].fired) break; n += 1; }
      return n;
    })();
    const memberName = (id: string): string => members.find((m) => m.id === id)?.name ?? '牌友';
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: lbRoom.id }).catch(() => undefined); }} aria-label="退出牌局" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[15px] font-black">骗子酒馆 · 第 {lb.round} 轮</p>
            <p className="text-[9.5px] font-bold text-[#2b2620]/50">{lb.mode === 'roulette' ? '左轮轮盘 · 6发1弹' : '经典 · 3 血'}</p>
          </div>
          <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { localStorage.setItem('lb-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
            {sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
          </button>
        </div>

        {/* 同桌条 */}
        <div className="no-scrollbar shrink-0 overflow-x-auto px-3 pt-1">
          <div className="flex gap-2 pb-1">
            {members.map((m) => {
              const me = m.isMe;
              const out = isOut(m.id);
              const acting = lb.turnRowId === m.id && lb.phase !== 'over';
              return (
                <div key={m.id} className={`flex w-[104px] shrink-0 flex-col items-center gap-1 rounded-2xl border-2 px-2 py-2 ${out ? 'border-[#2b2620]/20 bg-white/40 opacity-45' : acting ? 'border-[#2b2620] bg-[#F5E6C4] shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/85'}`}>
                  <span className="relative">
                    {m.avatar ? <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>}
                    {out && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-[#c0392b] text-white ring-2 ring-white"><Skull className="h-3 w-3" strokeWidth={2.4} /></span>}
                  </span>
                  <span className="w-full truncate text-center text-[11px] font-black">{me ? '你' : m.name}</span>
                  {lb.mode === 'classic' ? (
                    <span className="flex gap-0.5">
                      {Array.from({ length: START_HP }, (_, k) => (
                        <Heart key={k} className={`h-3 w-3 ${k < (lb.hp[m.id] ?? 0) ? 'fill-[#c0392b] text-[#c0392b]' : 'text-[#2b2620]/25'}`} />
                      ))}
                    </span>
                  ) : (
                    <span className={`flex items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[9px] font-black ${out ? 'bg-[#2b2620]/10 text-[#2b2620]/40' : 'bg-[#8A6BB8]/15 text-[#6C4EA0]'}`}>
                      <Crosshair className="h-2.5 w-2.5" strokeWidth={2.5} />{out ? '出局' : '存活'}
                    </span>
                  )}
                  <span className="text-[9.5px] font-bold text-[#2b2620]/45">剩 {lb.handLens[m.id] ?? 0} 张</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 木桌卡 */}
        <div className="shrink-0 px-3 pt-2.5">
          <div className="relative rounded-[22px] border-[2.5px] border-[#2b2620] bg-[#F5E6C4] px-3.5 pb-3 pt-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">
              本轮声称牌型：{lb.claim === 'A' ? 'A' : '王'}
            </span>
            <p className="mt-1 text-center text-[12px] font-bold text-[#2b2620]/55">
              {lb.phase === 'playing' ? `${lb.turnName || '牌友'}出牌（背面朝上，可以撒谎）`
                : lb.phase === 'challenge' ? `「${lb.lastName || '?'}」刚出了一张牌——${lb.turnName} 相信还是质疑？`
                : lb.phase === 'roulette' ? `「${memberName(lb.rouletteLoserRowId)}」被挑战输——按下左轮扣扳机！`
                : '对局结束'}
            </p>
            {/* 牌堆（背面） + 翻牌揭示 */}
            <div className="mt-2.5 flex min-h-[64px] flex-wrap items-center justify-center gap-1.5">
              {lb.pileCount === 0 && lb.phase === 'playing' && <span className="text-[11.5px] font-bold text-[#2b2620]/40">桌面上还没有牌</span>}
              {Array.from({ length: Math.min(5, lb.pileCount) }, (_, i) => (
                <span key={i} className="grid h-14 w-10 place-items-center rounded-lg border-2 border-[#2b2620] bg-[#A0522D] text-[16px] font-black text-[#F5C86E] shadow-[2px_2px_0_rgba(43,38,32,0.5)]" style={{ marginLeft: i === 0 ? 0 : -12, transform: `rotate(${(i - 2) * 3}deg)` }}>
                  骗
                </span>
              ))}
              {lb.reveal && (
                <span className="flex items-center gap-2">
                  <span className="grid h-14 w-10 place-items-center rounded-lg border-2 border-dashed border-[#2b2620] bg-white font-serif text-[16px] font-black">{lb.reveal.card === 'A' ? 'A' : '王'}</span>
                  <span className={`text-[12px] font-black ${lb.reveal.lied ? 'text-[#c0392b]' : 'text-[#2e7d4f]'}`}>{lb.reveal.lied ? '撒谎被抓！' : '人家是诚实的'}</span>
                </span>
              )}
              {lb.mode === 'roulette' && lb.pulls.length > 0 && (
                <span className="flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-black text-[#6C4EA0] ring-1 ring-[#8A6BB8]/40">
                  <Crosshair className="h-3 w-3" strokeWidth={2.5} />弹巢第 {lastPulls + 1}/6 格
                </span>
              )}
            </div>
            {lb.reveal ? (
              <p className="mt-1.5 text-center text-[12px] font-bold">
                声称「{lb.reveal.claim === 'A' ? 'A' : '王'}」实翻「{lb.reveal.card === 'A' ? 'A' : '王'}」· <span className="text-[#c0392b]">{memberName(lb.reveal.loserRowId)} {lb.mode === 'roulette' ? '按下左轮' : '扣 1 血'}</span>
              </p>
            ) : (
              <p className="mt-1.5 text-center text-[11px] font-bold text-[#2b2620]/45">出牌必须声称本轮牌型（{lb.claim === 'A' ? 'A' : '王'}）——打别的就是撒谎</p>
            )}
          </div>
        </div>

        {/* 我的手牌 + 操作 */}
        <div className="mt-2 min-h-0 flex-1 px-3">
          <p className="mb-1 px-1 text-[11px] font-black text-[#5A6B4A]">我的手牌（{isMyTurn ? '点一张打出，背面朝上' : '等待中'}）</p>
          <div className="flex flex-wrap gap-2">
            {myHand.map((c, i) => (
              <button key={i} type="button" disabled={!isMyTurn || roomBusy} data-testid={`lb-online-card-${c}`} onClick={() => { hapticCard(); void lbRoomAction('lbPlay', { card: c }); }} className="grid h-16 w-12 place-items-center rounded-xl border-2 border-[#2b2620] bg-white font-serif text-[22px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-90 disabled:opacity-50">
                {c === 'A' ? 'A' : '王'}
              </button>
            ))}
            {isMyTurn && myHand.length === 0 && <p className="py-3 text-[12px] font-bold text-[#2b2620]/45">手牌空了——等这轮结束重发</p>}
          </div>
          {/* 相信 / 质疑 */}
          {isMyChoice && (
            <div className="mt-3 flex gap-2.5">
              <button type="button" data-testid="lb-believe" disabled={roomBusy} onClick={() => { hapticCard(); void lbRoomAction('lbBelieve'); }} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#3EDBA8] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60">相信</button>
              <button type="button" data-testid="lb-challenge" disabled={roomBusy} onClick={() => { hapticCard(); void lbRoomAction('lbChallenge'); }} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#F55B5B] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60">质疑</button>
            </div>
          )}
          {/* 左轮扣扳机（我） */}
          {isMyPull && (
            <button type="button" data-testid="lb-pull" disabled={roomBusy} onClick={() => { hapticHit(); void lbRoomAction('lbPull'); }} className="lb-pulse mt-3 w-full rounded-full border-[2.5px] border-[#2b2620] bg-[#8A6BB8] py-3.5 text-[16px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">
              <Crosshair className="mr-1.5 inline h-5 w-5" strokeWidth={2.4} />按下左轮 · 扣扳机（第 {lastPulls + 1}/6 格）
            </button>
          )}
          {lb.phase === 'roulette' && !isMyPull && (
            <p className="mt-3 text-center text-[12px] font-black text-[#6C4EA0]">等 {memberName(lb.rouletteLoserRowId)} 按下左轮…</p>
          )}

          {/* 牌局聊天 */}
          <div className="mt-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/70 px-3 py-2">
            <p className="flex items-center gap-1 text-[10.5px] font-black text-[#5A6B4A]"><MessageSquare className="h-3 w-3" strokeWidth={2.4} />牌桌</p>
            <div className="no-scrollbar mt-1 max-h-[76px] overflow-y-auto">
              {lbChat.slice(-6).map((m) => (
                <p key={m.id} className={`truncate text-[11px] font-bold leading-relaxed ${m.kind === 'system' ? 'text-[#A0522D]/70' : m.senderId === myMember?.id ? 'text-[#2e7d4f]' : 'text-[#2b2620]/75'}`}>
                  {m.kind === 'system' ? m.content : `${m.senderName || '牌友'}：${m.content}`}
                </p>
              ))}
              {lbChat.length === 0 && <p className="text-[11px] font-bold text-[#2b2620]/35">还没人说话</p>}
            </div>
            <div className="mt-1.5 flex gap-1.5">
              <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && chatInput.trim()) { void onlineApi.gameChatSend(lbRoom.id, 'text', chatInput.trim().slice(0, 60)).then((r) => { useOnline.getState().appendMsg(r.message); setChatInput(''); }).catch(() => undefined); } }} placeholder="说两句…" className="min-w-0 flex-1 rounded-full border-2 border-[#2b2620]/15 bg-white px-3 py-1.5 text-[12px] font-bold outline-none placeholder:text-[#2b2620]/30" />
              <button type="button" onClick={() => { if (!chatInput.trim()) return; void onlineApi.gameChatSend(lbRoom.id, 'text', chatInput.trim().slice(0, 60)).then((r) => { useOnline.getState().appendMsg(r.message); setChatInput(''); }).catch(() => undefined); }} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E] transition active:scale-90"><Send className="h-3.5 w-3.5" strokeWidth={2.4} /></button>
            </div>
          </div>
        </div>
        {toast && <Toast text={toast} />}
        <style>{lbCss}</style>
      </div>
    );
  }

  // ================= 联机房·结算 =================
  if (lbRoom && lbRoom.status === 'ended') {
    const result = (lbRoom.resultJson ?? {}) as { ranking?: Array<{ memberId: string; name: string; rank: number }>; winnerName?: string; mode?: string };
    const myMember = lbRoom.members.find((m) => m.isMe);
    const myRank = result.ranking?.find((x) => myMember && x.memberId === myMember.id)?.rank ?? 0;
    return (
      <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
        <ConfettiBurst burst={myRank === 1 ? 1 : 0} />
        <div className="wc-in w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-[#F5C86E]"><BookOpen className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
            <div>
              <p className="text-[16px] font-black">{myRank === 1 ? '你活到了最后！' : '酒馆落幕'}</p>
              <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">胜者：{result.winnerName || '?'} · {result.mode === 'roulette' ? '左轮轮盘' : '经典'}</p>
            </div>
          </div>
          <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] bg-[#F5E6C4] p-3.5 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
            <p className="text-[12px] font-black text-[#5b4212]">名次</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {(result.ranking ?? []).map((r) => (
                <div key={r.memberId} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2">
                  <span className="text-[13.5px] font-black">{r.rank}. {r.name}{myMember && r.memberId === myMember.id ? '（我）' : ''}</span>
                  <span className="text-[11px] font-black text-[#2b2620]/40">{r.rank === 1 ? '存活到最后' : `第 ${r.rank} 名`}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => { hapticCard(); void lbRoomAction('restart'); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
              <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
            </button>
            <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: lbRoom.id }).catch(() => undefined); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">退出</button>
          </div>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  const builder = players[turn];
  const myTurn = stage === 'playing' && builder?.me === true && !outSet.includes(0) && hp[0] > 0;
  const myChoiceStage = stage === 'challenge' && players[turn] && !players[turn].me && pile.length > 0;
  const cylNow = cylRef.current;
  const pullsSinceFire = (() => {
    let n = 0;
    for (let i = cylNow.fired.length - 1; i >= 0; i--) { if (cylNow.fired[i]) break; n += 1; }
    return n;
  })();
  void cylTick;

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
          {/* 联机对战入口（v4.9.111 机主令「骗子酒馆 联机版」） */}
          <div className="relative mt-2 rounded-2xl border-2 border-[#8A6BB8]/70 bg-[#EFE7F8] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#8A6BB8] px-3 py-[2px] text-[11px] font-black text-white ring-1 ring-[#2b2620]">联机对战</span>
            <p className="mt-1 text-[11.5px] font-bold leading-relaxed text-[#4A4234]">拉好友同桌 / 拉自己的 AI 角色按人设耍诈 / 匹配陌生人（15 秒凑不满自动补 AI 开局）。只有你一个人也直接开局。</p>
            <div className="mt-2.5 flex gap-2">
              <button type="button" data-testid="lb-online-create" disabled={roomBusy} onClick={() => { hapticCard(); void lbCreateRoom(); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-2.5 text-[12.5px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Swords className="mr-1 inline h-3.5 w-3.5 text-[#8A6BB8]" strokeWidth={2.3} />创建联机房
              </button>
              <button type="button" data-testid="lb-online-match" disabled={roomBusy} onClick={() => { hapticCard(); void lbMatch(); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-[#F5C86E] py-2.5 text-[12.5px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
                <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />匹配陌生人
              </button>
            </div>
          </div>

          {/* 规则卡 */}
          <div className="relative mt-3.5 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>1. 2-4 人围坐一桌，每人 3 点血；每轮发 3 张牌（只有 A 和 王，只能自己看）；</li>
              <li>2. 轮流背面出牌（本轮声称的牌型固定，轮换 A / 王，可以撒谎）；</li>
              <li>3. 下家「相信」则继续出牌，「质疑」则翻牌：诚实则质疑者扣血，撒谎则出牌者扣血；</li>
              <li>4. 血量归零淘汰，活到最后的人赢。</li>
              <li>5. 左轮模式：不扣血——被抓包者按下左轮扣扳机（6 发 1 弹、扣动之间不重旋），空仓存活、中弹出局。</li>
            </ol>
          </div>

          {/* 模式 + 难度 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">单机玩法模式</p>
          <div className="flex gap-2">
            {([['classic', '经典 · 3 血'], ['roulette', '左轮轮盘 · 6发1弹']] as const).map(([mo, label]) => (
              <button key={mo} type="button" onClick={() => setMode(mo)} className={`flex-1 rounded-full border-2 py-2.5 text-[13px] font-black transition active:scale-[0.97] ${mode === mo ? 'border-[#2b2620] bg-[#F5C86E] text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.7)]' : 'border-[#C9A96A]/60 bg-white/80'}`}>
                {label}
              </button>
            ))}
          </div>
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
          {candidates.length === 0 && <p className="py-4 text-center text-[11.5px] font-bold text-[#2b2620]/45">没有 AI 角色联系人也没关系——直接点下方「匹配陌生人 AI」开局</p>}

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

  // ================= 单机牌局 =================
  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('setup'); setEnd(null); }} aria-label="回骗子酒馆开局页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[15px] font-black">骗子酒馆 · 第 {roundNo} 轮</p>
          <p className="text-[9.5px] font-bold text-[#2b2620]/50">{mode === 'roulette' ? '左轮轮盘 · 6发1弹' : '经典 · 3 血'}</p>
        </div>
        <button type="button" aria-label={sound ? '关闭音效' : '开启音效'} onClick={() => { const v = !sound; setSound(v); try { localStorage.setItem('lb-sound', v ? '1' : '0'); } catch { /* 忽略 */ } }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] bg-white transition active:scale-95">
          {sound ? <Volume2 className="h-4 w-4" strokeWidth={2.2} /> : <VolumeX className="h-4 w-4" strokeWidth={2.2} />}
        </button>
      </div>

      {/* 同桌：头像 + 血量/存活 + 轮到谁 */}
      <div className="no-scrollbar shrink-0 overflow-x-auto px-3 pt-1">
        <div className="flex gap-2 pb-1">
          {players.map((p, i) => {
            const out = outSet.includes(i) || hp[i] <= 0;
            return (
              <div key={i} className={`flex w-[104px] shrink-0 flex-col items-center gap-1 rounded-2xl border-2 px-2 py-2 ${out ? 'border-[#2b2620]/20 bg-white/40 opacity-45' : turn === i && stage === 'playing' ? 'border-[#2b2620] bg-[#F5E6C4] shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/85'}`}>
                <span className="relative">
                  {p.avatar ? <img src={p.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] text-[14px] font-black ring-2 ring-[#2b2620]">{(p.name || '友').slice(0, 1)}</span>}
                  {out && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-[#c0392b] text-white ring-2 ring-white"><Skull className="h-3 w-3" strokeWidth={2.4} /></span>}
                </span>
                <span className="w-full truncate text-center text-[11px] font-black">{p.me ? '你' : p.name}</span>
                {mode === 'classic' ? (
                  <span className="flex gap-0.5">
                    {Array.from({ length: START_HP }, (_, k) => (
                      <Heart key={k} className={`h-3 w-3 ${k < hp[i] ? 'fill-[#c0392b] text-[#c0392b]' : 'text-[#2b2620]/25'}`} />
                    ))}
                  </span>
                ) : (
                  <span className={`flex items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[9px] font-black ${out ? 'bg-[#2b2620]/10 text-[#2b2620]/40' : 'bg-[#8A6BB8]/15 text-[#6C4EA0]'}`}>
                    <Crosshair className="h-2.5 w-2.5" strokeWidth={2.5} />{out ? '出局' : '存活'}
                  </span>
                )}
                <span className="text-[9.5px] font-bold text-[#2b2620]/45">剩 {(hands[i] ?? []).length} 张</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 木桌：声称牌型 + 牌堆 + 翻牌揭示 */}
      <div className="shrink-0 px-3 pt-2.5">
        <div className="relative rounded-[22px] border-[2.5px] border-[#2b2620] bg-[#F5E6C4] px-3.5 pb-3 pt-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
          <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">
            本轮声称牌型：{claim === 'A' ? 'A' : '王'}
          </span>
          <p className="mt-1 text-center text-[12px] font-bold text-[#2b2620]/55">
            {roul ? `${players[roul.loserIdx]?.me ? '你' : players[roul.loserIdx]?.name} 被挑战输——按下左轮扣扳机！`
              : stage === 'playing' ? `${builder?.me ? '轮到你' : (builder?.name ?? '牌友')}出牌（背面朝上，可以撒谎）`
                : `「${(pile.length > 0 && stage === 'challenge') ? (players[(turn - 1 + players.length) % players.length]?.me ? '你' : players[(turn - 1 + players.length) % players.length]?.name ?? '?') : '?'}」刚出了一张牌——相信还是质疑？`}
          </p>
          {/* 牌堆（背面） */}
          <div className="mt-2.5 flex min-h-[64px] flex-wrap items-center justify-center gap-1.5">
            {pile.length === 0 && <span className="text-[11.5px] font-bold text-[#2b2620]/40">桌面上还没有牌</span>}
            {pile.slice(-5).map((_, i, arr) => (
              <span key={i} className="grid h-14 w-10 place-items-center rounded-lg border-2 border-[#2b2620] bg-[#A0522D] text-[16px] font-black text-[#F5C86E] shadow-[2px_2px_0_rgba(43,38,32,0.5)]" style={{ marginLeft: i === 0 ? 0 : -12, transform: `rotate(${(i - arr.length / 2) * 3}deg)` }}>
                骗
              </span>
            ))}
            {/* 翻牌揭示 */}
            {reveal && (
              <span className="flex items-center gap-2">
                <span className="grid h-14 w-10 place-items-center rounded-lg border-2 border-dashed border-[#2b2620] bg-white font-serif text-[16px] font-black">{reveal.card === 'A' ? 'A' : '王'}</span>
                <span className={`text-[12px] font-black ${reveal.lied ? 'text-[#c0392b]' : 'text-[#2e7d4f]'}`}>{reveal.lied ? '撒谎被抓！' : '人家是诚实的'}</span>
              </span>
            )}
            {mode === 'roulette' && cylNow.fired.length > 0 && (
              <span className="flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-black text-[#6C4EA0] ring-1 ring-[#8A6BB8]/40">
                <Crosshair className="h-3 w-3" strokeWidth={2.5} />弹巢第 {pullsSinceFire + 1}/6 格
              </span>
            )}
          </div>
          {/* 声称与结果 */}
          {reveal ? (
            <p className="mt-1.5 text-center text-[12px] font-bold">
              声称「{reveal.claim === 'A' ? 'A' : '王'}」实翻「{reveal.card === 'A' ? 'A' : '王'}」· <span className="text-[#c0392b]">{reveal.loserName} {mode === 'roulette' ? '按下左轮' : '扣 1 血'}</span>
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
        {/* 左轮扣扳机（轮到我按） */}
        {roul && players[roul.loserIdx]?.me && (
          <button type="button" data-testid="lb-local-pull" onClick={() => { void pressTrigger(roul.loserIdx); }} className="lb-pulse mt-3 w-full rounded-full border-[2.5px] border-[#2b2620] bg-[#8A6BB8] py-3.5 text-[16px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">
            <Crosshair className="mr-1.5 inline h-5 w-5" strokeWidth={2.4} />按下左轮 · 扣扳机（第 {pullsSinceFire + 1}/6 格）
          </button>
        )}
        {roul && !players[roul.loserIdx]?.me && (
          <p className="mt-3 text-center text-[12px] font-black text-[#6C4EA0]">等 {players[roul.loserIdx]?.name} 按下左轮…</p>
        )}
        {/* 相信 / 质疑（AI 出牌后我选；v4.9.111 根修：v1 两按钮实参装反） */}
        {myChoiceStage && !roul && (
          <div className="mt-3 flex gap-2.5">
            <button type="button" onClick={() => void myChoice(false)} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#3EDBA8] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">相信</button>
            <button type="button" data-testid="lb-challenge" onClick={() => void myChoice(true)} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] bg-[#F55B5B] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none">质疑</button>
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
                <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50">胜者：{end.winner} · 共 {roundNo} 轮 · {mode === 'roulette' ? '左轮轮盘' : '经典'}</p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between rounded-2xl border-[2.5px] border-[#2b2620] bg-white px-4 py-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <span className="text-[12.5px] font-black">得分入战绩</span>
              <span className="text-[16px] font-black text-[#C88A18]">{end.win ? `+${10 + players.length * 3}` : '+2'}</span>
            </div>
            <div className="mt-4 flex gap-2.5">
              <button type="button" onClick={() => { setEnd(null); startGame(picked.length > 0 ? false : true); }} className="flex-1 rounded-full border-2 border-[#2b2620] bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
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
@keyframes lb-pulse-kf { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.035); } }
.lb-pulse { animation: lb-pulse-kf 1.1s ease-in-out infinite; }
`;
