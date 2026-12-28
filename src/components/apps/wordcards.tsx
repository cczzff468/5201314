'use client';

/**
 * 词卡组句 v2（机主令第三轮改版）——成语接龙 App 的第 5 模式内嵌视图（独立 App 注册已撤）。
 *
 * v2 机主令：每回合 LLM 现发字牌（失败回落内置）；邀请联系人 AI 角色当牌友（按人设出牌/投票/聊天）；
 * 轮流填——我填时不显示赞同反对（AI 牌友投），AI 填完后我选；投票区逐位展示头像名字+票向；
 * 每回合 50% 带 1-2 个必用目标字（用上加 3/字）；手牌横向左右滑动；牌局聊天条；
 * 结算画面垂直居中；图标全 lucide 无 emoji；擂主/机主/AI 标签已删。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Lightbulb, MessageSquare, RotateCcw, Send, Swords, Timer, Trophy, Users } from 'lucide-react';
import { useSettings } from '@/lib/ios/store';
import { recordGameResult } from '@/lib/games/records';
import { sndCombo, sndConfetti, sndInk, sndWcFlip, sndWcScore, sndWcVote } from '@/lib/games/game-audio';
import { hapticCard, hapticHit, hapticWin } from '@/lib/games/game-audio';
import { gameSoundAllOn } from '@/lib/games/records';
import { callSoupLlm } from '@/lib/games/turtlesoup';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';
import { listContacts } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import {
  dealRound, joinSentence, wcAiReady, wcBuildSystem, wcChatSystem, wcGenerateRound,
  wcJudgeOffline, wcJudgeSystem, wcSentenceScore, wcValidateAiBuild, wcVoteSystem,
  type CardItem, type RoundDeal,
} from '@/lib/games/wordcards';
import { gameSnapshotPersonaLine, type GameAiMemberLite } from '@/lib/games/game-ai';
import { ConfettiBurst } from './confetti-burst';
import { WordCardsInviteSheet } from './local-game-invite-sheet';
import { useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { useUI } from '@/lib/ios/store';
import type { GameRoomView } from '@/lib/online/types';

/** 总倒计时（秒）——归零自动结算 */
const TOTAL_SECONDS = 150;

interface Player {
  idx: number;
  me: boolean;
  name: string;
  avatar: string | null;
  /** AI 牌友的联系人记录（人设提示词现场组装） */
  contact?: ContactRecord;
}

interface VoteRow {
  voterIdx: number;
  agree: boolean | null;
}

interface MadeEntry {
  text: string;
  byName: string;
  gain: number;
}

interface ChatMsg {
  name: string;
  text: string;
  me: boolean;
  avatar: string | null;
}

const SOUND_KEY = 'wc-sound';
const soundOn = (): boolean => {
  try { return window.localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
};

type Phase = 'setup' | 'play';

/** 内嵌视图：成语接龙 App 的「词卡组句」模式（自带顶栏返回键） */
export default function WordCardsGameView({ onExit }: { onExit: () => void }) {
  const profile = useSettings((s) => s.profile);

  const [phase, setPhase] = useState<Phase>('setup');
  const [candidates, setCandidates] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [hand, setHand] = useState<CardItem[]>([]);
  const [line, setLine] = useState<CardItem[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [stage, setStage] = useState<'building' | 'aiBuilding' | 'voting'>('building');
  const [sentence, setSentence] = useState('');
  const [builderIdx, setBuilderIdx] = useState(0);
  const [votes, setVotes] = useState<VoteRow[]>([]);
  const [myVoted, setMyVoted] = useState<boolean | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [timeLeft, setTimeLeft] = useState(TOTAL_SECONDS);
  const [score, setScore] = useState(0);
  const [made, setMade] = useState<MadeEntry[]>([]);
  const [turnCount, setTurnCount] = useState(0);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState('');
  const [end, setEnd] = useState<{ open: boolean; seconds: number } | null>(null);
  const [burst, setBurst] = useState(0);
  const aiReady = useMemo(() => wcAiReady(), [phase]);
  const settledRef = useRef(false);
  const startedAtRef = useRef(0);
  const scoreRef = useRef(0);
  const madeRef = useRef<MadeEntry[]>([]);
  const playersRef = useRef<Player[]>([]);
  const handRef = useRef<CardItem[]>([]);
  const targetsRef = useRef<string[]>([]);
  const targetIdsRef = useRef<string[]>([]);
  const myVoteRef = useRef<boolean | null>(null);
  const turnCountRef = useRef(0);
  const votesRef = useRef<VoteRow[]>([]);

  useEffect(() => { setSound(soundOn()); }, []);
  const gate = useCallback(() => gameSoundAllOn() && sound, [sound]);
  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 1900);
  }, []);

  // 同步 ref（异步投票/组句闭包里读最新值）
  playersRef.current = players;
  handRef.current = hand;
  targetsRef.current = targets;
  targetIdsRef.current = targetIds;
  myVoteRef.current = myVoted;
  turnCountRef.current = turnCount;
  votesRef.current = votes;

  // AI 角色候选（联系人里的 AI 角色）
  useEffect(() => {
    if (phase !== 'setup') return;
    void (async () => {
      try {
        const all = await listContacts();
        setCandidates(all.filter((c) => c.kind === 'char').slice(0, 12));
      } catch { /* 联系人读不到就算了 */ }
    })();
  }, [phase]);

  /** AI 牌友的人设提示词（联系人角色 → system 前缀） */
  const personaPromptOf = useCallback((p: Player): string => {
    if (!p.contact) return '';
    try {
      return buildPersonaSystemPrompt(p.contact, {
        userName: profile.name || null,
        ownerName: null,
        channel: '词卡组句',
        extraRules: ['正在玩词卡组句游戏，发言要贴合当前牌局'],
      });
    } catch {
      return '';
    }
  }, [profile.name]);

  /** AI 牌友的一票（人设+LLM；失败回落源句匹配） */
  const aiVotes = useCallback(async (voter: Player, s: string, builderName: string): Promise<boolean> => {
    if (!s.trim()) return false;
    if (aiReady && voter.contact) {
      try {
        const out = await callSoupLlm([
          { role: 'system', content: wcVoteSystem(personaPromptOf(voter), builderName, s) },
          { role: 'user', content: s },
        ]);
        const t = (out ?? '').trim();
        if (/反对|不通|不行/.test(t)) return false;
        if (/赞成|通顺|可以/.test(t)) return true;
      } catch { /* 回落 */ }
    }
    return wcJudgeOffline(s, targetsRef.current);
  }, [aiReady, personaPromptOf]);

  /** 等我的一票（AI 填句时）：轮询 myVoteRef，超时返回 null（弃权算赞成） */
  const waitMyVote = useCallback(async (timeoutMs: number): Promise<boolean | null> => {
    for (let t = 0; t < timeoutMs; t += 250) {
      if (myVoteRef.current !== null) return myVoteRef.current;
      await new Promise((r) => window.setTimeout(r, 250));
    }
    return null;
  }, []);

  /** 投票收口：过半得分 → 下一回合 */
  const resolveRound = useCallback(async (builderIdxNow: number, s: string) => {
    await new Promise((r) => window.setTimeout(r, 420));
    const vs = [...votesRef.current];
    let approve = 0;
    let reject = 0;
    for (const v of vs) {
      if (v.agree === true) approve += 1;
      if (v.agree === false) reject += 1;
    }
    if (approve > reject) {
      const han = s.replace(/[^一-龥]/g, '');
      let targetHit = 0;
      for (const id of targetIdsRef.current) {
        const c = handRef.current.find((x) => x.id === id);
        if (c && han.includes(c.ch)) targetHit += 1;
      }
      const gain = wcSentenceScore(s) + targetHit * 3;
      const builder = playersRef.current.find((p) => p.idx === builderIdxNow);
      const byName = builder ? (builder.me ? '我' : builder.name) : '牌友';
      madeRef.current = [...madeRef.current, { text: s, byName, gain }];
      setMade(madeRef.current);
      scoreRef.current += gain;
      setScore(scoreRef.current);
      sndWcScore(gate);
      hapticWin();
      showToast(`通过！${byName} +${gain} 分`);
    } else {
      hapticHit();
      showToast('没过半——这句不收');
    }
    await new Promise((r) => window.setTimeout(r, 520));
    const nextTurn = turnCountRef.current;
    void beginTurn(nextTurn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, showToast]);

  /** 回合：发牌（LLM 现生成→内置兜底）→ 轮到谁填 → 投票 → 下一回合 */
  const beginTurn = useCallback(async (turn: number) => {
    const ps = playersRef.current;
    if (ps.length === 0) return;
    const builder = ps[turn % ps.length];
    const nextTurnNo = turn + 1;
    turnCountRef.current = nextTurnNo;
    setTurnCount(nextTurnNo);
    setBuilderIdx(builder.idx);
    setMyVoted(null);
    myVoteRef.current = null;
    setSentence('');
    setLine([]);
    setVotes(ps.map((p) => ({ voterIdx: p.idx, agree: null })));
    // 发牌：LLM 现生成（机主令「不要内置词语，每局开头生成」），失败回落内置模板（保证可解）
    let deal: RoundDeal | null = null;
    if (aiReady) deal = await wcGenerateRound(8);
    if (!deal) deal = dealRound();
    setHand(deal.cards);
    handRef.current = deal.cards;
    setTargets(deal.targets);
    targetsRef.current = deal.targets;
    // 目标字：50% 概率 1-2 个（必用；用上 +3/字），其余回合自由拼
    const wordIds = deal.cards.filter((c) => c.type === 'word').map((c) => c.id);
    const needTarget = Math.random() < 0.5 && wordIds.length >= 4;
    const tid = needTarget ? wordIds.slice(0, 1 + Math.round(Math.random())) : [];
    setTargetIds(tid);
    targetIdsRef.current = tid;
    if (builder.me) {
      setStage('building');
      return;
    }
    // AI 牌友填（人设组句；校验不过回落目标句）
    setStage('aiBuilding');
    sndInk(gate);
    await new Promise((r) => window.setTimeout(r, 700 + Math.random() * 400));
    const chars = deal.cards.filter((c) => c.type === 'word').map((c) => c.ch);
    let aiSentence: string | null = null;
    if (aiReady && builder.contact) {
      try {
        const out = await callSoupLlm([
          { role: 'system', content: wcBuildSystem(personaPromptOf(builder), builder.name, chars) },
          { role: 'user', content: `手牌：${chars.join('、')}。拼一句话。` },
        ]);
        aiSentence = wcValidateAiBuild((out ?? '').trim(), chars);
      } catch { aiSentence = null; }
    }
    if (!aiSentence) {
      const usable = deal.targets.filter((t) => t.replace(/[^一-龥]/g, '').split('').every((ch) => chars.includes(ch)));
      if (usable.length > 0) aiSentence = usable[Math.floor(Math.random() * usable.length)];
      else if (chars.length >= 2) aiSentence = chars.slice(0, 2).join('');
      else aiSentence = '';
    }
    setSentence(aiSentence);
    setStage('voting');
    // 其他 AI 牌友投票
    for (const v of ps.filter((p) => !p.me && p.idx !== builder.idx)) {
      await new Promise((r) => window.setTimeout(r, 520 + Math.random() * 360));
      const agree = await aiVotes(v, aiSentence, builder.name);
      setVotes((vs) => vs.map((x) => (x.voterIdx === v.idx ? { ...x, agree } : x)));
      sndInk(gate);
    }
    // builder 是 AI：等我的票（最多 12 秒，超时弃权算赞成）
    const mine = await waitMyVote(12_000);
    if (mine === null) {
      setVotes((vs) => vs.map((x) => (x.voterIdx === 0 ? { ...x, agree: true } : x)));
    }
    await resolveRound(builder.idx, aiSentence);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiReady, personaPromptOf, aiVotes, resolveRound, waitMyVote, gate]);

  /** 开局：组装玩家桌（我 + 挑选的 AI 牌友） */
  const startGame = useCallback(() => {
    const aiPlayers: Player[] = picked
      .map((cid) => candidates.find((c) => c.id === cid))
      .filter((c): c is ContactRecord => !!c)
      .map((c, i) => ({
        idx: i + 1,
        me: false,
        name: displayNameOf(c, 'wx') || c.name,
        avatar: avatarFor(c, 'wx'),
        contact: c,
      }));
    const me: Player = { idx: 0, me: true, name: profile.name?.trim() || '你', avatar: profile.avatar };
    const ps = [me, ...aiPlayers];
    playersRef.current = ps;
    settledRef.current = false;
    startedAtRef.current = Date.now();
    scoreRef.current = 0;
    madeRef.current = [];
    setPlayers(ps);
    setScore(0);
    setMade([]);
    turnCountRef.current = 0;
    setTurnCount(0);
    setTimeLeft(TOTAL_SECONDS);
    setEnd(null);
    setChat([]);
    setPhase('play');
    void beginTurn(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, candidates, profile.name, profile.avatar]);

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
          note: made.length > 0
            ? `组句${made.length}句「${made.slice(0, 2).map((x) => x.text).join('」「')}」· ${score}分`
            : `组句 0 句 · ${score} 分`,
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
    if (stage !== 'building' || end?.open) return;
    sndWcFlip(gate);
    hapticCard();
    setHand((h) => h.filter((x) => x.id !== c.id));
    setLine((l) => [...l, c]);
  }, [stage, end, gate]);

  const takeBack = useCallback((c: CardItem) => {
    if (stage !== 'building' || end?.open) return;
    sndWcFlip(gate);
    hapticCard();
    setLine((l) => l.filter((x) => x.id !== c.id));
    setHand((h) => [...h, c]);
  }, [stage, end, gate]);

  // 出牌区拖动排序（指针事件：横向拖动跨过相邻牌即换位）
  const dragIdxRef = useRef<number | null>(null);
  const onTilePointerDown = useCallback((i: number) => (e: React.PointerEvent) => {
    if (stage !== 'building') return;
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

  // ---------------- 我出牌 → AI 牌友投票（我不投——机主令） ----------------
  const submitSentence = useCallback(async () => {
    if (stage !== 'building' || builderIdx !== 0 || end?.open) return;
    const han = line.filter((c) => c.type === 'word').map((c) => c.ch);
    if (han.length < 2) {
      showToast('至少用两个汉字拼一句');
      return;
    }
    let missing = 0;
    for (const id of targetIds) {
      const c = hand.find((x) => x.id === id) ?? line.find((x) => x.id === id);
      if (c && !han.includes(c.ch)) missing += 1;
    }
    if (missing > 0) {
      showToast('本回合目标字还没用上');
      return;
    }
    const s = joinSentence(line);
    setSentence(s);
    setStage('voting');
    sndInk(gate);
    hapticCard();
    const aiPlayers = playersRef.current.filter((p) => p.idx !== 0);
    if (aiPlayers.length === 0) {
      // 单练兜底：没有 AI 牌友时由裁判代投一票（LLM 判通顺，失败回落源句匹配）
      await new Promise((r) => window.setTimeout(r, 650));
      let agree: boolean | null = null;
      if (aiReady) {
        try {
          const out = await callSoupLlm([{ role: 'system', content: wcJudgeSystem(s) }, { role: 'user', content: s }]);
          const t = (out ?? '').trim();
          if (/反对|不通|不行/.test(t)) agree = false;
          else if (/赞成|通顺|可以/.test(t)) agree = true;
        } catch { /* 回落 */ }
      }
      if (agree === null) agree = wcJudgeOffline(s, targetsRef.current);
      setVotes((vs) => vs.map((x) => (x.voterIdx === 0 ? { ...x, agree } : x)));
      sndInk(gate);
    } else {
      // AI 牌友依次投票（我只看结果）
      for (const v of aiPlayers) {
        await new Promise((r) => window.setTimeout(r, 520 + Math.random() * 360));
        const agree = await aiVotes(v, s, profile.name || '你');
        setVotes((vs) => vs.map((x) => (x.voterIdx === v.idx ? { ...x, agree } : x)));
        sndInk(gate);
      }
    }
    await resolveRound(0, s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, builderIdx, line, targetIds, hand, showToast, gate, aiVotes, resolveRound, profile.name]);

  // 我的一票（只在 AI 填句时出现——机主令「别人填完我要选赞同/反对」）
  const voteMine = useCallback((agree: boolean) => {
    if (stage !== 'voting' || builderIdx === 0 || myVoted !== null) return;
    setMyVoted(agree);
    myVoteRef.current = agree;
    setVotes((vs) => vs.map((x) => (x.voterIdx === 0 ? { ...x, agree } : x)));
    sndInk(gate);
  }, [stage, builderIdx, myVoted, gate]);

  // ---------------- 牌局聊天（AI 人设回复） ----------------
  const sendChat = useCallback(async () => {
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    setChatInput('');
    setChat((c) => [...c, { name: profile.name || '你', text, me: true, avatar: profile.avatar }]);
    const aiPlayers = playersRef.current.filter((p) => !p.me);
    if (aiPlayers.length === 0) return;
    setChatBusy(true);
    const responder = aiPlayers[Math.floor(Math.random() * aiPlayers.length)];
    const recent = madeRef.current.slice(-3).map((m) => `${m.byName}：${m.text}`).join('；') || '刚开始';
    const ctx = `当前句子「${sentence || '组句中'}」；最近战况：${recent}`;
    let reply = '';
    if (aiReady && responder.contact) {
      try {
        reply = await callSoupLlm([
          { role: 'system', content: wcChatSystem(personaPromptOf(responder), ctx) },
          { role: 'user', content: text },
        ]);
      } catch { /* 回落 */ }
    }
    if (!reply.trim()) {
      reply = ['哈哈这牌有意思', '让我看看你的手牌', '这句我给过', '别催，想词中…', '就这？我上我也行'][Math.floor(Math.random() * 5)];
    }
    setChat((c) => [...c, { name: responder.name, text: reply.trim().slice(0, 40), me: false, avatar: responder.avatar }]);
    setChatBusy(false);
  }, [chatInput, chatBusy, aiReady, personaPromptOf, profile.name, profile.avatar, sentence]);

  const elapsedNow = startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : 0;

  // ================= 联机对战（v4.9.107 机主令：真·好友同桌轮流填+实时投票） =================
  const gameRoom = useOnline((s) => s.gameRoom);
  const closeAppForRoom = useUI((s) => s.closeApp);
  const [oline, setOLine] = useState<string[]>([]);
  const [roomBusy, setRoomBusy] = useState(false);
  const [inviteSheet, setInviteSheet] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const wcRoom = gameRoom?.kind === 'wordcards' ? gameRoom : null;

  // 房间回合切换时清空我的出牌区
  const wcState = (wcRoom?.wc ?? null) as { round: number; builderRowId: string; stage: string; hand: Array<{ id: string; ch: string; type: string }>; targetIds: string[]; sentence: string; votes: Record<string, boolean>; scores: Record<string, number>; made: Array<{ text: string; byName: string; gain: number }>; totalTurns: number; builderName: string; phaseAt: number; turnSeq: number } | null;
  const roomRoundKey = wcRoom ? `${wcRoom.id}-${wcState?.round ?? 0}-${wcState?.stage ?? ''}` : '';
  useEffect(() => { setOLine([]); }, [roomRoundKey]);
  // 联机对局结束 → 本地战绩记档（一次性；v4.9.108 机主令「战绩增强」）
  const onlineRecordedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!wcRoom || wcRoom.status !== 'ended') return;
    if (onlineRecordedRef.current === wcRoom.id) return;
    onlineRecordedRef.current = wcRoom.id;
    try {
      const result = (wcRoom.resultJson ?? {}) as { ranking?: Array<{ name: string; score: number; rank: number }>; made?: Array<{ text: string; byName: string }> };
      const myName = wcRoom.members.find((m) => m.isMe)?.name ?? '';
      const myIdx = result.ranking?.findIndex((x) => x.name === myName) ?? -1;
      const myScore = myIdx >= 0 ? (result.ranking?.[myIdx]?.score ?? 0) : 0;
      if (myIdx === 0) hapticWin();
      recordGameResult({
        kind: 'wordcards',
        rank: myIdx >= 0 ? myIdx + 1 : 2,
        total: result.ranking?.length ?? 2,
        delta: myScore,
        outcome: myIdx === 0 ? 'win' : 'loss',
        players: wcRoom.members.filter((m) => !m.isMe).map((m) => ({ name: m.name, avatar: m.avatar || undefined })),
        note: (result.made ?? []).length > 0 ? `联机·组句${result.made!.length}句「${result.made!.slice(0, 2).map((x) => x.text).join('」「')}」` : '联机对战',
      });
    } catch { /* 记档失败不影响结算展示 */ }
  }, [wcRoom]);



  const wcCreateRoom = useCallback(async () => {
    if (roomBusy) return;
    setRoomBusy(true);
    try {
      const r = await onlineApi.gameCreate('wordcards');
      if (r.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '建房失败');
    } finally {
      setRoomBusy(false);
    }
  }, [roomBusy, showToast]);

  const wcRoomAction = useCallback(async (act: string, payload: Record<string, unknown> = {}) => {
    if (!wcRoom || roomBusy) return;
    setRoomBusy(true);
    try {
      const r = (await onlineApi.gameCall(act, { roomId: wcRoom.id, ...payload })) as { room?: GameRoomView };
      if (r?.room) useOnline.getState().setGameRoom(r.room);
    } catch (e) {
      showToast((e as Error).message || '操作失败');
    } finally {
      setRoomBusy(false);
    }
  }, [wcRoom, roomBusy, showToast]);

  // ---------- v4.9.114 回合看门狗（谁的浏览器先到点谁点；服务端 phaseAt 权威校验）：
  //  building 60s 没拼 → 系统代拼；voting 30s 没投完 → 没投的算赞成 ----------
  const wcWatchdogRef = useRef('');
  useEffect(() => {
    if (!wcRoom || wcRoom.status !== 'playing' || !wcState) return;
    const limit = wcState.stage === 'voting' ? 30 : 60;
    const baseAt = wcState.phaseAt || 0;
    if (!baseAt) return; // 老房态没有计时起点——不启用看门狗（服务端也拿 updatedAt 兜底拒绝）
    const leftMs = baseAt + limit * 1000 - Date.now();
    const key = `${wcRoom.id}:${wcState.turnSeq ?? 0}:${wcState.stage}`;
    if (leftMs <= 0 && wcWatchdogRef.current !== key) {
      wcWatchdogRef.current = key;
      void onlineApi.gameWcTimeup(wcRoom.id).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wcRoom, wcState]);

  // ---------- v4.9.114 断线自愈兜底（对齐跳一跳/五子棋）：15s 轻量轮询拉权威房态；
  //  v4.9.115 加「回到页面立刻拉一次」——切后台回来/断网恢复不再干等下一个轮询tick ----------
  const wcResyncRef = useRef(false);
  useEffect(() => {
    if (!wcRoom || wcRoom.status !== 'playing') return;
    const resync = (): void => {
      if (wcResyncRef.current) return;
      wcResyncRef.current = true;
      void onlineApi.game()
        .then((r) => { if (r.room?.id === wcRoom.id) useOnline.getState().setGameRoom(r.room); })
        .catch(() => undefined)
        .finally(() => { wcResyncRef.current = false; });
    };
    const iv = window.setInterval(resync, 15_000);
    const onVis = (): void => { if (document.visibilityState === 'visible') resync(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', onVis); };
  }, [wcRoom?.id, wcRoom?.status]);

  // ---------- v4.9.111 机主令「词卡联机 AI 补位」：我的 AI 座位按人设代跑 ----------
  // 拼句（LLM 人设组句 → 硬校验 → 卡牌 id 映射）+ 投票（LLM 人设判定，兜底弃权算赞成）
  const [aiSheet, setAiSheet] = useState(false);
  const wcAiRanRef = useRef('');
  useEffect(() => {
    if (!wcRoom || wcRoom.status !== 'playing' || !wcState) return;
    const myAi = wcRoom.members.filter((m) => m.kind === 'ai' && m.mine);
    if (myAi.length === 0) return;
    const member = (a: typeof myAi[number]): GameAiMemberLite => ({ id: a.id, name: a.name, localCharId: a.localCharId, snapshot: a.snapshot });

    // 拼句：轮到我的 AI → 按人设现拼一句（服务端按 id 重组，不信客户端文本）
    if (wcState.stage === 'building') {
      const ai = myAi.find((a) => a.id === wcState.builderRowId);
      const key = `${wcRoom.id}:${wcState.round}:build`;
      if (ai && wcAiRanRef.current !== key) {
        wcAiRanRef.current = key;
        void (async () => {
          await new Promise((r) => window.setTimeout(r, 1200 + Math.random() * 800));
          const hand = wcState.hand;
          const wordChars = hand.filter((c) => c.type === 'word').map((c) => c.ch);
          const targetChars = wcState.targetIds.map((id) => hand.find((c) => c.id === id)?.ch ?? '').filter(Boolean);
          let sentence: string | null = null;
          if (aiReady) {
            try {
              const persona = gameSnapshotPersonaLine(member(ai));
              const out = await callSoupLlm([
                { role: 'system', content: wcBuildSystem(persona, ai.name, wordChars) },
                { role: 'user', content: `手牌：${wordChars.join('、')}。拼一句话。` },
              ]);
              sentence = wcValidateAiBuild((out ?? '').trim(), wordChars);
              if (sentence) {
                // 目标字必须全用上（服务端强校验）——缺了就把目标字补进去
                const han = sentence.replace(/[^一-龥]/g, '');
                const missing = targetChars.filter((ch) => !han.includes(ch));
                if (missing.length > 0) sentence = missing.join('') + han;
              }
            } catch { sentence = null; }
          }
          if (!sentence) {
            // 兜底：目标字 + 补到 3 字（保证可提交、过半与否交给同桌投票）
            const others = wordChars.filter((ch) => !targetChars.includes(ch));
            sentence = [...targetChars, ...others.slice(0, Math.max(0, 3 - targetChars.length))].join('').slice(0, 9);
          }
          const hanzi = sentence.replace(/[^一-龥]/g, '');
          if (hanzi.length < 2) return;
          const pool = [...hand];
          const ids: string[] = [];
          for (const ch of hanzi) {
            const i = pool.findIndex((c) => c.ch === ch && c.type === 'word');
            if (i < 0) return; // 字不在手牌（理论到不了这——wcValidateAiBuild 已校验）
            ids.push(pool[i].id);
            pool.splice(i, 1);
          }
          if (ids.filter((id) => hand.find((c) => c.id === id)?.type === 'word').length < 2) return;
          try {
            const r = (await onlineApi.gameCall('wcSubmit', { roomId: wcRoom.id, cards: ids, memberRowId: ai.id })) as { room?: GameRoomView };
            if (r?.room) useOnline.getState().setGameRoom(r.room);
          } catch { /* 被拒即拉权威房态自愈 */ }
        })();
      }
      return;
    }

    // 投票：builder 之外我的 AI 逐位投（人设判定；LLM 挂了弃权算赞成——v4.9.107 口径）
    const voters = myAi.filter((a) => a.id !== wcState.builderRowId && typeof wcState.votes[a.id] !== 'boolean');
    if (voters.length === 0) return;
    const key = `${wcRoom.id}:${wcState.round}:${wcState.sentence}:vote`;
    if (wcAiRanRef.current === key) return;
    wcAiRanRef.current = key;
    void (async () => {
      for (const a of voters) {
        await new Promise((r) => window.setTimeout(r, 800 + Math.random() * 600));
        let agree: boolean | null = null;
        if (aiReady) {
          try {
            const persona = gameSnapshotPersonaLine(member(a));
            const out = await callSoupLlm([
              { role: 'system', content: wcVoteSystem(persona, wcState.builderName, wcState.sentence) },
              { role: 'user', content: wcState.sentence },
            ]);
            const t = (out ?? '').trim();
            if (/反对|不通|不行/.test(t)) agree = false;
            else if (/赞成|通顺|可以/.test(t)) agree = true;
          } catch { agree = null; }
        }
        if (agree === null) agree = true;
        try {
          const r = (await onlineApi.gameCall('wcVote', { roomId: wcRoom.id, agree, memberRowId: a.id })) as { room?: GameRoomView };
          if (r?.room) useOnline.getState().setGameRoom(r.room);
        } catch { return; }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wcRoom, wcState, aiReady]);

  if (wcRoom && wcRoom.status === 'waiting') {
    const seats = [...wcRoom.members].sort((a, b) => a.seat - b.seat);
    const iAmHost = wcRoom.hostUserId === (useOnline.getState().me?.userId ?? '');
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); void onlineApi.gameCall('leave', { roomId: wcRoom.id }).catch(() => undefined); }} aria-label="退出房间" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">词卡组句 · 联机房</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55 dark:text-[#EDE5D8]/60">同桌轮流拼句 · 实时投票 · 孤家寡人自动补 AI</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70 dark:bg-[#3B342A]/70"><Users className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} /></span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          <div className="mt-2 flex flex-col gap-2">
            {seats.map((m) => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/70 bg-white/85 dark:bg-[#3B342A]/90 px-4 py-3">
                {m.avatar ? (
                  <img src={m.avatar} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-[#2b2620]" />
                ) : (
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-[#C6D97E] dark:bg-[#41522B] text-[14px] font-black ring-2 ring-[#2b2620]">{(m.name || '友').slice(0, 1)}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-black">{m.name}{m.isMe ? '（我）' : ''}</p>
                  <p className="text-[10px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">{m.kind === 'ai' ? 'AI 牌友' : '同桌'}</p>
                </div>
                {m.userId === wcRoom.hostUserId && <span className="rounded-full bg-[#F5C86E] px-2 py-0.5 text-[10px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">房主</span>}
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2.5">
            <button type="button" onClick={() => setInviteSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620]/20 bg-white/80 dark:bg-[#3B342A]/85 py-2.5 text-[13px] font-black text-[#2b2620]/75 transition active:scale-[0.97]">
              <Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />邀请好友
            </button>
            <button type="button" disabled={!iAmHost || roomBusy} onClick={() => setAiSheet(true)} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#3B342A]/85 py-2.5 text-[13px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.5)] transition active:scale-[0.97] disabled:opacity-40">
              <Users className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.3} />拉 AI 牌友
            </button>
          </div>
          {iAmHost ? (
            <button type="button" data-testid="wc-online-start" disabled={roomBusy} onClick={() => void wcRoomAction('start')} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none disabled:opacity-40">
              <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />开始对局（{seats.length} 人在桌{seats.length < 2 ? ' · 自动补 AI' : ''}）
            </button>
          ) : (
            <p className="mt-3 text-center text-[12px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">等房主开局…</p>
          )}
        </div>
        {/* 好友邀请列表 */}
        {inviteSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setInviteSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">邀请好友进房</p>
              <div className="mt-3 flex flex-col gap-2">
                {(useOnline.getState().friends ?? []).map((f) => (
                  <button key={f.userId} type="button" onClick={() => { void onlineApi.gameInvite(wcRoom.id, f.userId).then(() => showToast(`已邀请 ${f.nickname || '好友'}`)).catch(() => showToast('邀请失败')); setInviteSheet(false); }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 dark:bg-[#3B342A]/90 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {f.avatar ? <img src={f.avatar} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] dark:bg-[#41522B] text-[13px] font-black ring-2 ring-[#2b2620]">{(f.nickname || '友').slice(0, 1)}</span>}
                    <span className="flex-1 truncate text-[13.5px] font-black">{f.nickname || f.userId.slice(-6)}</span>
                    <Send className="h-4 w-4 text-[#C88A18]" strokeWidth={2.3} />
                  </button>
                ))}
                {(useOnline.getState().friends ?? []).length === 0 && <p className="py-6 text-center text-[12px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">还没有联机好友——去联机大厅加好友后再来</p>}
              </div>
            </div>
          </div>
        )}
        {/* AI 牌友（v4.9.111 机主令「词卡联机 AI 补位」——联系人角色上桌按人设拼句/投票） */}
        {aiSheet && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45" onClick={() => setAiSheet(false)}>
            <div className="no-scrollbar max-h-[60vh] w-full max-w-[420px] overflow-y-auto rounded-t-3xl bg-[#FAF7EE] px-4 pb-6 pt-4" onClick={(e) => e.stopPropagation()}>
              <p className="text-center text-[14px] font-black">拉 AI 牌友上桌（按人设拼句投票）</p>
              <div className="mt-3 flex flex-col gap-2">
                {candidates.map((c) => (
                  <button key={c.id} type="button" disabled={roomBusy} onClick={() => {
                    void onlineApi.gameAddAi(wcRoom.id, {
                      name: displayNameOf(c, 'wx') || c.name,
                      avatar: avatarFor(c, 'wx'),
                      persona: c.persona, background: c.background, expressStyle: c.expressStyle,
                      customRules: c.customRules, relation: c.relation, occupation: c.occupation,
                      gender: c.gender, age: c.age, region: c.region, nickname: c.nickname,
                      localCharId: c.id,
                    }).then(() => showToast('AI 牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="flex items-center gap-3 rounded-2xl border-2 border-[#C9A96A]/60 bg-white/85 dark:bg-[#3B342A]/90 px-4 py-2.5 text-left transition active:scale-[0.98]">
                    {avatarFor(c, 'wx') ? <img src={avatarFor(c, 'wx') ?? ''} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-[#2b2620]" /> : <span className="grid h-9 w-9 place-items-center rounded-full bg-[#C6D97E] dark:bg-[#41522B] text-[13px] font-black ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                      <span className="block truncate text-[10.5px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">{c.persona?.slice(0, 26) ?? ''}</span>
                    </span>
                    <span className="rounded-full bg-[#F5C86E] px-2.5 py-1 text-[11px] font-black text-[#5b4212]">上桌</span>
                  </button>
                ))}
                {candidates.length === 0 && (
                  <button type="button" onClick={() => {
                    void onlineApi.gameAddAi(wcRoom.id, { name: '陌生牌友', persona: '随和的陌生人，嘴上不饶人但牌品不错' }).then(() => showToast('陌生人牌友已上桌')).catch((e: Error) => showToast(e.message || '上桌失败'));
                    setAiSheet(false);
                  }} className="mt-1 w-full rounded-2xl border-2 border-dashed border-[#C9A96A] bg-white/70 dark:bg-[#3B342A]/70 py-3 text-[13px] font-black dark:text-[#EDE5D8]">
                    没有联系人角色——拉一位陌生人牌友上桌
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  if (wcRoom && wcRoom.status === 'playing' && wcState) {
    const myMember = wcRoom.members.find((m) => m.isMe);
    const builderIsMe = myMember && wcState.builderRowId === myMember.id;
    const myLine = wcState.hand.filter((c) => oline.includes(c.id));
    const voters = wcRoom.members.filter((m) => m.id !== wcState.builderRowId);
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
          <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); onExit(); }} aria-label="退出牌局" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[15px] font-black">联机 · 第 {wcState.round}/{wcState.totalTurns} 轮</p>
          </div>
          <span className="shrink-0 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-2.5 py-1 text-[12px] font-black">
            <Users className="mr-0.5 inline h-3.5 w-3.5 text-[#C88A18]" strokeWidth={2.3} />{wcRoom.members.length}
          </span>
        </div>

        {/* 气泡主卡 */}
        <div className="shrink-0 px-3">
          <div className={`relative rounded-[22px] border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 px-3.5 pb-3 pt-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)] ${builderIsMe && wcState.stage === 'building' ? 'bg-[#CFE8F5] dark:bg-[#263B4E]' : 'bg-[#F7E96B] dark:bg-[#57491E]'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-white px-2.5 py-1 ring-1 ring-black/10">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#F5C86E] text-[11px] font-black ring-2 ring-white">{(wcState.builderName || '友').slice(0, 1)}</span>
                <span className="truncate text-[11.5px] font-black">
                  {wcState.stage === 'building' ? (builderIsMe ? '轮到你拼句' : `${wcState.builderName}正在摆牌…`) : '已出牌，等投票'}
                </span>
              </span>
              {wcState.targetIds.length > 0 && (
                <span className="flex items-center gap-1 rounded-full bg-[#FFF6DF] dark:bg-[#3B3324] px-2 py-0.5 ring-1 ring-[#E8B04B]/60">
                  <Lightbulb className="h-3 w-3 text-[#C88A18]" strokeWidth={2.3} />
                  <span className="text-[10px] font-black text-[#9A6A1F]">目标字 {wcState.targetIds.map((id) => wcState.hand.find((c) => c.id === id)?.ch ?? '').join(' ')}（必用 +3/字）</span>
                </span>
              )}
            </div>

            {/* 出牌区：builder 看自己的牌序；其他人看句子 */}
            <div className="no-scrollbar mt-2.5 flex min-h-[52px] items-center gap-1.5 overflow-x-auto rounded-xl bg-white/60 dark:bg-[#3B342A]/70 px-2 py-1.5 ring-1 ring-black/8">
              {builderIsMe && wcState.stage === 'building'
                ? (myLine.length > 0
                  ? myLine.map((c) => (
                    <button key={c.id} type="button" onClick={() => setOLine((l) => l.filter((x) => x !== c.id))} className="wc-tile grid h-10 shrink-0 place-items-center rounded-xl border-2 border-dashed border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#FAF0B8] dark:bg-[#4E4426] font-serif text-[19px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.65)] transition active:scale-95" style={{ width: c.type === 'punct' ? 36 : 40 }}>
                      {c.ch}
                    </button>
                  ))
                  : <span className="px-1 text-[11.5px] font-bold text-[#8A9A78]">点下面的手牌拼一句话…</span>)
                : (wcState.sentence
                  ? <span className="mx-auto px-2 font-serif text-[16px] font-black leading-relaxed">{wcState.sentence}</span>
                  : <span className="px-1 text-[11.5px] font-bold text-[#8A9A78]">——</span>)}
            </div>

            {/* 投票区：同桌头像名字+票向；builder 之外我投 */}
            {wcState.stage === 'voting' && (
              <div className="mt-2.5 rounded-xl bg-white/70 dark:bg-[#3B342A]/70 px-3 py-3 ring-1 ring-black/10">
                <p className="flex items-center gap-1.5 text-[13px] font-black"><MessageSquare className="h-4 w-4 text-[#5A6B4A]" strokeWidth={2.2} />「{wcState.sentence}」通顺吗？</p>
                <div className="mt-2.5 flex flex-col gap-1.5">
                  {voters.map((m) => {
                    const v = wcState.votes[m.id];
                    return (
                      <div key={m.id} className="flex items-center gap-2">
                        {m.avatar ? <img src={m.avatar} alt="" className="h-7 w-7 rounded-full object-cover ring-2 ring-white" /> : <span className="grid h-7 w-7 place-items-center rounded-full bg-[#F5C86E] text-[12px] font-black ring-2 ring-white">{(m.name || '友').slice(0, 1)}</span>}
                        <span className="min-w-0 flex-1 truncate text-[12px] font-bold">{m.name}{m.isMe ? '（我）' : ''}</span>
                        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-black ring-1 ${v == null ? 'text-[#2b2620]/35 dark:text-[#EDE5D8]/40 ring-black/10' : v ? 'bg-[#3BA55D] text-white ring-[#2b7a4f]' : 'bg-[#F55B5B] text-white ring-[#b03a2f]'}`}>
                          {v == null ? '待投' : v ? '赞成' : '反对'}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {!builderIsMe && myMember && typeof wcState.votes[myMember.id] !== 'boolean' && (
                  <div className="mt-3 flex gap-2.5">
                    <button type="button" disabled={roomBusy} onClick={() => { sndWcVote(gate, false); hapticCard(); void wcRoomAction('wcVote', { agree: false }); }} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F55B5B] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60">反对</button>
                    <button type="button" disabled={roomBusy} onClick={() => { sndWcVote(gate, true); hapticCard(); void wcRoomAction('wcVote', { agree: true }); }} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#3EDBA8] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60">赞成</button>
                  </div>
                )}
              </div>
            )}

            {/* 我出牌按钮 */}
            {builderIsMe && wcState.stage === 'building' && (
              <button type="button" data-testid="wc-online-submit" disabled={roomBusy || oline.filter((id) => wcState.hand.find((c) => c.id === id)?.type === 'word').length < 2} onClick={() => { hapticCard(); void wcRoomAction('wcSubmit', { cards: oline }); }} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-2 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.98] active:shadow-none disabled:opacity-40">
                <Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.5} />出牌 · 全桌投票
              </button>
            )}
          </div>
        </div>

        {/* 手牌（builder 本人才可点） */}
        <div className="shrink-0 px-3 pt-2.5">
          <p className="mb-1 px-1 text-[11px] font-black text-[#5A6B4A]">共享手牌（{builderIsMe && wcState.stage === 'building' ? '点按加入出牌区' : '等待中'}）</p>
          <div className="flex flex-wrap gap-2 pb-2">
            {wcState.hand.map((c) => {
              const used = oline.includes(c.id);
              const isTarget = wcState.targetIds.includes(c.id);
              return (
                <button key={c.id} type="button" disabled={!builderIsMe || wcState.stage !== 'building' || roomBusy} onClick={() => setOLine((l) => (used ? l.filter((x) => x !== c.id) : [...l, c.id]))} className={`wc-tile grid h-12 shrink-0 place-items-center rounded-xl border-2 font-serif text-[20px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.45)] transition active:scale-90 disabled:active:scale-100 ${used ? 'border-[#2b2620]/25 bg-white/40 opacity-40' : isTarget ? 'border-dashed border-[#C88A18] bg-[#FFF6DF] dark:bg-[#3B3324]' : 'border-[#2b2620]/85 bg-white/90 dark:bg-[#3B342A]/90'}`} style={{ width: c.type === 'punct' ? 42 : 48 }}>
                  {c.ch}
                </button>
              );
            })}
          </div>
        </div>

        {/* 战况：组出的句子 */}
        <div className="no-scrollbar mt-2 min-h-0 flex-1 overflow-y-auto px-3">
          {wcState.made.length > 0 && (
            <div className="rounded-2xl border-2 border-[#C9A96A]/70 bg-white/70 dark:bg-[#3B342A]/70 px-3 py-2.5">
              <p className="text-[11px] font-black text-[#5A6B4A]">本局战况</p>
              <div className="mt-1.5 flex flex-col gap-1">
                {wcState.made.slice(-5).map((m, i) => (
                  <p key={i} className="text-[12px] font-bold">{m.text}<span className="ml-1.5 text-[10.5px] text-[#2b2620]/45 dark:text-[#EDE5D8]/50">{m.byName} +{m.gain}</span></p>
                ))}
              </div>
            </div>
          )}
        </div>
        {toast && <Toast text={toast} />}
        <style>{wcCss}</style>
      </div>
    );
  }

  if (wcRoom && wcRoom.status === 'ended') {
    const result = (wcRoom.resultJson ?? {}) as { ranking?: Array<{ name: string; score: number; rank: number }>; made?: Array<{ text: string; byName: string; gain: number }> };
    const myMember = wcRoom.members.find((m) => m.isMe);
    return (
      <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
        <div className="wc-in w-full max-w-[360px]">
          <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E]"><Trophy className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} /></span>
            <div>
              <p className="text-[16px] font-black">对局结束</p>
              <p className="mt-0.5 text-[11.5px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">第一名 {result.ranking?.[0]?.name ?? ''} · {result.ranking?.[0]?.score ?? 0} 分</p>
            </div>
          </div>
          <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F7E96B] dark:bg-[#57491E] p-4 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
            <p className="text-[12px] font-black text-[#5b4212]">排行</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {(result.ranking ?? []).map((r, i) => (
                <div key={i} className="flex items-center justify-between rounded-xl bg-white/85 dark:bg-[#3B342A]/90 px-3 py-2">
                  <span className="text-[13.5px] font-black">{i + 1}. {r.name}{r.name && myMember?.name === r.name ? '（我）' : ''}</span>
                  <span className="text-[13px] font-black text-[#C88A18]">{r.score} 分</span>
                </div>
              ))}
            </div>
          </div>
          {(result.made ?? []).length > 0 && (
            <div className="mt-3 rounded-2xl border-2 border-[#C9A96A] bg-white/85 dark:bg-[#3B342A]/90 px-3 py-2.5">
              <p className="text-[11px] font-black text-[#5A6B4A]">本局组出的句子</p>
              <div className="mt-1.5 flex flex-col gap-1">
                {(result.made ?? []).map((m, i) => (
                  <p key={i} className="text-[12px] font-bold">{m.text}<span className="ml-1.5 text-[10.5px] text-[#2b2620]/45 dark:text-[#EDE5D8]/50">{m.byName} +{m.gain}</span></p>
                ))}
              </div>
            </div>
          )}
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => void wcRoomAction('restart')} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
              <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一局
            </button>
            <button type="button" onClick={() => { useOnline.getState().setGameRoom(null); onExit(); }} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">退出</button>
          </div>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }

  // ================= 开局页：挑 AI 牌友 =================
  if (phase === 'setup') {
    const toggle = (cid: string): void => {
      setPicked((v) => (v.includes(cid) ? v.filter((x) => x !== cid) : v.length >= 3 ? v : [...v, cid]));
    };
    return (
      <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[54px]">
          <button type="button" onClick={onExit} aria-label="返回成语接龙首页" className="grid h-9 w-9 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
            <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[16px] font-black">词卡组句</p>
            <p className="text-[10.5px] font-bold text-[#2b2620]/55 dark:text-[#EDE5D8]/60">拼字成句 · 轮流填 · 牌友投票</p>
          </div>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/70 dark:bg-[#3B342A]/70">
            <Users className="h-4.5 w-4.5 text-[#A0522D]" strokeWidth={2.2} />
          </span>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8">
          {/* 演示牌面 */}
          <div className="mt-2 flex items-center justify-center gap-1.5" aria-hidden="true">
            {['你', '真', '好', '看'].map((ch, i) => (
              <span key={i} className={`grid h-11 w-11 place-items-center rounded-xl border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 font-serif text-[21px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.8)] ${i < 3 ? 'border-dashed bg-[#FAF0B8] dark:bg-[#4E4426]' : 'bg-white'}`}>{ch}</span>
            ))}
          </div>

          {/* 规则卡（奶油黄 + 卡其描边 + 丝带） */}
          <div className="relative mt-5 rounded-2xl border-2 border-[#C9A96A] bg-[#F5E6C4] dark:bg-[#2E251C] px-4 pb-3.5 pt-4">
            <span className="absolute -top-[11px] left-4 rounded-[7px] bg-[#F5C56A] px-3 py-[2px] text-[11px] font-black text-[#5b4212] ring-1 ring-[#2b2620]">玩法</span>
            <ol className="mt-1 flex flex-col gap-1.5 text-[12.5px] font-bold leading-relaxed text-[#4A4234]">
              <li>1. 每回合现发 8 张字牌（AI 现生成），可能带 1-2 个必用目标字；</li>
              <li>2. 轮到你填：点手牌拼一句通顺的话（拖动可调顺序）；</li>
              <li>3. 你填完由 AI 牌友投票；牌友填完由你选「赞同 / 反对」；过半得分；</li>
              <li>4. 下方聊天条可以随时和牌友说话；{Math.round(TOTAL_SECONDS / 60)} 分钟倒计时归零结算。</li>
            </ol>
          </div>

          {/* AI 牌友选择 */}
          <p className="mb-1.5 mt-4 px-1 text-[12px] font-black text-[#2b2620]/60">邀请 AI 牌友（最多 3 位 · 将按人设出牌）</p>
          <div className="grid grid-cols-2 gap-2">
            {candidates.map((c) => {
              const on = picked.includes(c.id);
              const av = avatarFor(c, 'wx');
              return (
                <button key={c.id} type="button" data-testid={`wc-pick-${c.id.slice(0, 8)}`} onClick={() => toggle(c.id)} className={`flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-left transition active:scale-[0.98] ${on ? 'border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] shadow-[2px_2px_0_rgba(43,38,32,0.5)]' : 'border-[#C9A96A]/60 bg-white/80 dark:bg-[#3B342A]/85'}`}>
                  {av ? (
                    <img src={av} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#2b2620]" />
                  ) : (
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#C6D97E] dark:bg-[#41522B] text-[13px] font-black text-[#2b2620] ring-2 ring-[#2b2620]">{(c.name || '友').slice(0, 1)}</span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-black">{displayNameOf(c, 'wx') || c.name}</span>
                    <span className="block truncate text-[10px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">{personaSlice(c)}</span>
                  </span>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 text-[11px] font-black ${on ? 'border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] text-[#2b2620]' : 'border-[#2b2620]/25 text-transparent'}`}>{on ? '✓' : '+'}</span>
                </button>
              );
            })}
          </div>
          {candidates.length === 0 && (
            <p className="py-4 text-center text-[11.5px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">还没有 AI 角色联系人——可以先去联系人 App 添加，或直接开局单练</p>
          )}

          <button type="button" data-testid="wc-invite" onClick={() => setInviteOpen(true)} className="mt-4 w-full rounded-full border-2 border-[#2b2620]/20 bg-white/80 dark:bg-[#3B342A]/85 py-2.5 text-[13px] font-black text-[#2b2620]/75 transition active:scale-[0.97]">
            <Send className="mr-1 inline h-3.5 w-3.5 text-[#C88A18]" strokeWidth={2.3} />发邀请卡给 AI 好友
          </button>
          <button type="button" data-testid="wc-online-create" disabled={roomBusy} onClick={() => void wcCreateRoom()} className="mt-4 w-full rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white py-3 text-[15px] font-black shadow-[3px_3px_0_rgba(43,38,32,0.6)] transition active:scale-[0.97] active:shadow-none disabled:opacity-50">
            <Users className="mr-1.5 inline h-4 w-4 text-[#A0522D]" strokeWidth={2.3} />联机对战 · 邀好友同桌
          </button>
          <button type="button" data-testid="wc-start" onClick={startGame} className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-3 text-[15px] font-black text-[#5b4212] shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-[0.97] active:shadow-none">
            <Swords className="mr-1.5 inline h-4 w-4" strokeWidth={2.3} />开始对局{picked.length > 0 ? `（${picked.length + 1} 人桌）` : ''}
          </button>
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }


  // ================= 牌局（手账风 + 回合制） =================
  const builder = players.find((x) => x.idx === builderIdx);
  const builderIsMe = builderIdx === 0;
  const myTurn = stage === 'building' && builderIsMe;
  const targetChars = targetIds
    .map((id) => hand.find((x) => x.id === id)?.ch ?? line.find((x) => x.id === id)?.ch)
    .filter((x): x is string => typeof x === 'string');
  return (
    <div className="idm-paper relative flex h-full w-full flex-col overflow-hidden text-[#2b2620]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-[54px]">
        <button type="button" onClick={() => { setPhase('setup'); setEnd(null); }} aria-label="回词卡组句开局页" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white dark:bg-[#332B22] transition active:scale-95">
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="text-[15px] font-black">词卡组句 · 第 {turnCount} 轮</p>
        </div>
        <span className={`shrink-0 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-2.5 py-1 text-[13px] font-black tabular-nums ${timeLeft <= 20 ? 'text-[#D9382E]' : ''}`}>
          <Timer className="mr-0.5 inline h-3.5 w-3.5 text-[#C88A18]" />{Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, '0')}
        </span>
      </div>

      {/* 气泡主卡（我填=淡蓝 / AI 填或待投票=暖黄） */}
      <div className="shrink-0 px-3">
        <div className={`relative rounded-[22px] border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 px-3.5 pb-3 pt-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)] ${myTurn ? 'bg-[#CFE8F5] dark:bg-[#263B4E]' : 'bg-[#F7E96B] dark:bg-[#57491E]'}`}>
          {/* 状态行：谁的回合 + 目标字（擂主/机主标签已删——机主令） */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-white px-2.5 py-1 ring-1 ring-black/10">
              {builder?.avatar ? (
                <img src={builder.avatar} alt="" className="h-6 w-6 rounded-full object-cover ring-2 ring-white" />
              ) : (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#F5C86E] text-[11px] font-black ring-2 ring-white">{(builder?.name || '你').slice(0, 1)}</span>
              )}
              <span className="truncate text-[11.5px] font-black">
                {stage === 'building' ? '轮到你拼句' : stage === 'aiBuilding' ? `${builder?.name ?? '牌友'}正在摆牌…` : '已出牌，等投票'}
              </span>
            </span>
            {targetChars.length > 0 && (
              <span className="flex items-center gap-1 rounded-full bg-[#FFF6DF] dark:bg-[#3B3324] px-2 py-0.5 ring-1 ring-[#E8B04B]/60">
                <Lightbulb className="h-3 w-3 text-[#C88A18]" strokeWidth={2.3} />
                <span className="text-[10px] font-black text-[#9A6A1F]">目标字 {targetChars.join(' ')}（必用 +3/字）</span>
              </span>
            )}
          </div>

          {/* 出牌区：横向单行；AI 填时直接展示其拼好的句子 */}
          <div className="no-scrollbar mt-2.5 flex min-h-[52px] items-center gap-1.5 overflow-x-auto rounded-xl bg-white/60 dark:bg-[#3B342A]/70 px-2 py-1.5 ring-1 ring-black/8">
            {stage !== 'aiBuilding' && line.length === 0 && sentence === '' && (
              <span className="px-1 text-[11.5px] font-bold text-[#8A9A78]">{myTurn ? '点下面的手牌拼一句话…' : '——'}</span>
            )}
            {line.length > 0
              ? line.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  data-testid={`wc-line-${i}`}
                  onPointerDown={onTilePointerDown(i)}
                  onPointerMove={onTilePointerMove(i)}
                  onPointerUp={onTilePointerUp}
                  onPointerCancel={onTilePointerUp}
                  onClick={() => takeBack(c)}
                  className={`wc-tile grid h-10 shrink-0 place-items-center rounded-xl border-2 font-serif text-[19px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.65)] transition active:scale-95 ${c.type === 'punct' ? 'w-9 border-dashed border-[#2b2620]/60 bg-[#EDEDED] text-[#555]' : 'w-10 border-dashed border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#FAF0B8] dark:bg-[#4E4426]'}`}
                  style={{ touchAction: 'none' }}
                >
                  {c.ch}
                </button>
              ))
              : sentence && (
                <span className="mx-auto px-2 font-serif text-[16px] font-black leading-relaxed">{sentence}</span>
              )}
          </div>

          {/* 投票区：逐位头像名字+票向；builder 是 AI 时我投（机主令） */}
          {stage === 'voting' && (
            <div className="mt-2.5 rounded-xl bg-white/70 dark:bg-[#3B342A]/70 px-3 py-3 ring-1 ring-black/10">
              <p className="flex items-center gap-1.5 text-[13px] font-black">
                <MessageSquare className="h-4 w-4 text-[#5A6B4A]" strokeWidth={2.2} />
                「{sentence}」通顺吗？
              </p>
              <div className="mt-2.5 flex flex-col gap-1.5">
                {votes.map((v) => {
                  const pl = players.find((x) => x.idx === v.voterIdx);
                  return (
                    <div key={v.voterIdx} className="flex items-center gap-2">
                      {pl?.avatar ? (
                        <img src={pl.avatar} alt="" className="h-7 w-7 rounded-full object-cover ring-2 ring-white" />
                      ) : (
                        <span className="grid h-7 w-7 place-items-center rounded-full bg-[#F5C86E] text-[12px] font-black ring-2 ring-white">{(pl?.name || '你').slice(0, 1)}</span>
                      )}
                      <span className="min-w-0 flex-1 truncate text-[12px] font-bold">{pl?.me ? '你' : pl?.name ?? '牌友'}</span>
                      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-black ring-1 ${v.agree == null ? 'text-[#2b2620]/35 dark:text-[#EDE5D8]/40 ring-black/10' : v.agree ? 'bg-[#3BA55D] text-white ring-[#2b7a4f]' : 'bg-[#F55B5B] text-white ring-[#b03a2f]'}`}>
                        {v.agree == null ? '待投' : v.agree ? '赞成' : '反对'}
                      </span>
                    </div>
                  );
                })}
              </div>
              {!builderIsMe && (
                <div className="mt-3 flex gap-2.5">
                  <button type="button" disabled={myVoted !== null} onClick={() => voteMine(false)} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F55B5B] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60">
                    反对 {votes.filter((x) => x.agree === false).length}
                  </button>
                  <button type="button" disabled={myVoted !== null} onClick={() => voteMine(true)} className="flex-1 rounded-full border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#3EDBA8] py-2.5 text-[14px] font-black text-white shadow-[3px_3px_0_rgba(43,38,32,0.85)] transition active:scale-95 active:shadow-none disabled:opacity-60">
                    赞成 {votes.filter((x) => x.agree === true).length}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 我填时的出牌按钮 */}
          {myTurn && (
            <button
              type="button"
              data-testid="wc-submit"
              onClick={() => void submitSentence()}
              disabled={line.filter((c) => c.type === 'word').length < 2}
              className="mt-2.5 w-full rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-2 text-[13px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-[0.98] active:shadow-none disabled:opacity-40"
            >
              <Send className="mr-1 inline h-3.5 w-3.5" strokeWidth={2.5} />出牌 · 送投票
            </button>
          )}
        </div>
      </div>

      {/* 手牌（横向左右滑动——机主令） */}
      <div className="shrink-0 px-3 pt-2.5">
        <p className="mb-1 px-1 text-[11px] font-black text-[#5A6B4A]">手牌（点按加入出牌区{builderIsMe ? '' : ' · 等待中'}）</p>
        <div className="flex flex-wrap gap-2 pb-2" data-testid="wc-hand">
          {hand.map((c) => {
            const isTarget = targetIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => playCard(c)}
                className={`wc-tile grid h-12 shrink-0 place-items-center rounded-xl border-2 font-serif text-[20px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.45)] transition active:scale-90 ${isTarget ? 'border-dashed border-[#C88A18] bg-[#FFF6DF] dark:bg-[#3B3324]' : 'border-[#2b2620]/85 bg-white/90 dark:bg-[#3B342A]/90'}`}
                style={{ width: c.type === 'punct' ? 42 : 48 }}
              >
                {c.ch}
              </button>
            );
          })}
        </div>
      </div>

      {/* 底部计分 */}
      <div className="shrink-0 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-1.5">
        <div className="flex items-center justify-between rounded-full border-2 border-[#C9A96A] bg-[#F5E6C4] dark:bg-[#2E251C] px-3.5 py-1.5 text-[12px] font-black text-[#4A4234]">
          <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" strokeWidth={2.3} />{players.length} 人桌</span>
          <span>组出 {made.length} 句</span>
          <span>得分 {score} · {Math.floor(elapsedNow / 60)}:{String(elapsedNow % 60).padStart(2, '0')}</span>
        </div>
      </div>

      {/* 牌局聊天条（机主令「头像名字下添加输入框可以聊天」） */}
      <div className="mt-2 shrink-0 rounded-2xl border-2 border-[#C9A96A]/70 bg-[#F5E6C4] dark:bg-[#2E251C]/60 px-2.5 pb-2">
        <div className="no-scrollbar flex max-h-[86px] flex-col gap-1.5 overflow-y-auto">
          {chat.slice(-6).map((m, i) => (
            <div key={i} className={`flex items-end gap-1.5 ${m.me ? 'flex-row-reverse' : ''}`}>
              {m.avatar ? (
                <img src={m.avatar} alt="" className="h-6 w-6 rounded-full object-cover ring-1 ring-black/10" />
              ) : (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-[10px] font-black ring-1 ring-black/10">{m.name.slice(0, 1)}</span>
              )}
              <span className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-[12px] font-bold leading-relaxed ring-1 ring-black/8 ${m.me ? 'bg-[#C6D97E] dark:bg-[#41522B]' : 'bg-white'}`}>{m.text}</span>
            </div>
          ))}
          {chatBusy && <span className="py-0.5 text-[11px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">牌友正在输入…</span>}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void sendChat(); }}
            placeholder="和牌友聊两句…"
            className="min-w-0 flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-3.5 py-1.5 text-[12px] font-bold text-[#2b2620] placeholder-[#2b2620]/30 outline-none focus:border-[#C88A18]"
          />
          <button type="button" aria-label="发送聊天" onClick={() => void sendChat()} disabled={!chatInput.trim() || chatBusy} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] text-[#5b4212] transition active:scale-90 disabled:opacity-40">
            <Send className="h-3.5 w-3.5" strokeWidth={2.5} />
          </button>
        </div>
      </div>


      {/* 结算（垂直居中——机主令） */}
      {end?.open && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-y-auto px-4 py-6" style={{ background: 'linear-gradient(180deg, #FAF7EE 0%, #F5EDD8 100%)' }}>
          <ConfettiBurst burst={burst} />
          <div className="wc-in w-full max-w-[360px]">
            <div className="flex items-center gap-3 rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white p-4 shadow-[3px_3px_0_rgba(43,38,32,0.6)]">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E]">
                <BookOpen className="h-5 w-5 text-[#A0522D]" strokeWidth={2.3} />
              </span>
              <div>
                <p className="text-[16px] font-black">时间到！结算</p>
                <p className="mt-0.5 text-[11px] font-bold text-[#2b2620]/50 dark:text-[#EDE5D8]/55">组出 {made.length} 句 · 得分 {score} · 用时 {Math.floor((end.seconds || 0) / 60)}分{String((end.seconds || 0) % 60).padStart(2, '0')}秒</p>
              </div>
            </div>

            {made.length > 0 ? (
              <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F7E96B] dark:bg-[#57491E] p-4 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
                <p className="text-[12px] font-black text-[#5b4212]">本轮组出的句子</p>
                <div className="mt-2 flex flex-col gap-1.5">
                  {made.map((m, i) => (
                    <div key={i} className="flex items-center justify-between rounded-xl bg-white/85 dark:bg-[#3B342A]/90 px-3 py-2">
                      <span className="min-w-0 truncate text-[14px] font-black">{m.text}<span className="ml-1.5 text-[10.5px] font-bold text-[#2b2620]/45 dark:text-[#EDE5D8]/50">{m.byName}</span></span>
                      <span className="ml-2 shrink-0 rounded-lg bg-white px-1.5 py-0.5 text-[11px] font-black text-[#C88A18] ring-[1.5px] ring-[#E8B04B]">+{m.gain}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-3 rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white p-4 text-center shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
                <p className="text-[13px] font-bold text-[#5A6B4A]">这局没组出句子——再来一把？</p>
              </div>
            )}

            <div className="mt-3 flex items-center justify-between rounded-2xl border-[2.5px] border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-4 py-3 shadow-[3px_3px_0_rgba(43,38,32,0.28)]">
              <span className="text-[12.5px] font-black">得分入战绩</span>
              <span className="text-[16px] font-black text-[#C88A18]">{score >= 0 ? `+${score}` : score}</span>
            </div>

            <div className="mt-4 flex gap-2.5">
              <button type="button" onClick={() => { setEnd(null); setPhase('setup'); }} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white py-3 text-[14px] font-black shadow-[2px_2px_0_rgba(43,38,32,0.6)] transition active:scale-95">
                <RotateCcw className="mr-1 inline h-4 w-4" strokeWidth={2.3} />再来一把
              </button>
              <button type="button" onClick={onExit} className="flex-1 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-[#F5C86E] py-3 text-[14px] font-black text-[#5b4212] shadow-[2px_2px_0_rgba(43,38,32,0.85)] transition active:scale-95">回模式首页</button>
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
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-[90] -translate-x-1/2 rounded-full border-2 border-[#2b2620] dark:border-[#EDE5D8]/85 bg-white px-4 py-2 text-[12.5px] font-black text-[#2F3A26] shadow-[2px_2px_0_rgba(43,38,32,0.6)]">
      {text}
    </div>
  );
}

const wcCss = `
.dark .idm-paper, html.dark .idm-paper { background-color: #211B14; background-image: linear-gradient(rgba(237,229,216,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(237,229,216,0.045) 1px, transparent 1px); }

.wc-tile { animation: wc-tile-in 0.22s cubic-bezier(0.2, 0.9, 0.3, 1.25) both; }
@keyframes wc-tile-in { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.wc-in { animation: wc-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.1) both; }
@keyframes wc-in { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
`;

function personaSlice(c: ContactRecord): string {
  const t = (c.persona || c.background || '').replace(/\s+/g, ' ');
  return t.length > 18 ? `${t.slice(0, 18)}…` : t || 'AI 牌友';
}
