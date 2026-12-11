'use client';

/**
 * 斗地主 App（v4.9.44）：
 * - 单机：本机 + 2 个 AI 角色联系人（人设+记忆驱动发言）；
 * - 联机房间：房主邀联机好友 + 拉自己的 AI（3 人桌；AI 归属人浏览器代跑回合）；
 * - 匹配陌生人：15s 凑不满自动补 AI 路人开局；
 * - 局内聊天：文字 + 语音（AI 按人设/记忆/牌局语境分句回复）；牌局事件插话（炸弹/春天/胜负）；
 * - 赛后记忆写入 + 钱包结算（联机）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, Loader2, LogOut, MessageCircle, Mic, Plus, RefreshCw, Bot, Send,
  Sparkles, Swords, Users, Crown, Volume2,
} from 'lucide-react';
import { IOSNavBar, IOSScreen } from '@/components/ios/IOSNavBar';
import { AvatarImg } from '@/components/apps/online/bubbles';
import { useVoiceRecorder } from '@/components/apps/voice-input';
import { onlineApi } from '@/lib/online/api';
import { useOnline } from '@/lib/online/store';
import { listContactsFor } from '@/lib/ios/contacts-store';
import type { ContactRecord } from '@/lib/contacts';
import type { GameRoomView, OnlineMsg } from '@/lib/online/types';
import {
  applyBid, applyPass, applyPlay, beats, cardName, cardRank, cardSuit, classify, decideBid, decideMoveState,
  finalizeBidding, genMoves, initDdz, isRedSuit, type CardId, type DdzState, type MoveShape,
} from '@/lib/games/ddz';
import { gameAiChatReply, gameMemoryWrite, pickTableTalk, type GameChatMsg } from '@/lib/games/game-ai';

type Screen = 'home' | 'lobby' | 'local' | 'online';

/** 叫分步进（含成局定地主/流局重发）——单机本地用 */
function applyBidStep(st: DdzState, seat: number, bid: number): void {
  const r = applyBid(st, seat, bid);
  if (r.redeal) {
    const ns = initDdz(`${st.seed}:r${st.redeal}`, st.players.map((p) => p.key), st.players.map((p) => p.name));
    Object.assign(st, ns);
  } else if (r.done) {
    finalizeBidding(st);
  }
}

// ---------------- 卡牌视图 ----------------
function CardView({ id, small, selected, onClick, dim }: {
  id: CardId; small?: boolean; selected?: boolean; onClick?: () => void; dim?: boolean;
}) {
  const r = cardRank(id);
  const isJoker = id >= 52;
  const red = isJoker ? id === 53 : isRedSuit(id);
  const label = cardName(id);
  const suit = cardSuit(id);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={isJoker ? label : `${label}${suit}`}
      className={`relative shrink-0 rounded-[6px] border border-neutral-200 bg-white shadow-sm transition-transform ${small ? 'h-[52px] w-[37px]' : 'h-[70px] w-[50px]'} ${selected ? '-translate-y-4 border-[#f59e0b]' : ''} ${dim ? 'opacity-45' : ''}`}
    >
      <span className={`absolute left-[3px] top-[1px] font-bold leading-tight ${small ? 'text-[10px]' : 'text-[13px]'} ${red ? 'text-red-500' : 'text-neutral-800'}`}>
        {isJoker ? '王' : label}
      </span>
      <span className={`absolute left-[4px] top-[13px] ${small ? 'text-[10px]' : 'text-[13px]'} ${red ? 'text-red-500' : 'text-neutral-700'}`}>
        {isJoker ? (id === 53 ? '大' : '小') : suit}
      </span>
      {isJoker && (
        <span className={`absolute bottom-[2px] right-[3px] text-[9px] font-bold ${id === 53 ? 'text-red-500' : 'text-neutral-600'}`}>JOKER</span>
      )}
    </button>
  );
}

function CardsRow({ cards, small }: { cards: CardId[]; small?: boolean }) {
  return (
    <div className="flex flex-wrap items-end gap-[2px]">
      {cards.map((c, i) => (
        <div key={`${c}-${i}`} className={i > 0 ? '-ml-[24px]' : ''} style={{ zIndex: 20 - i }}>
          <CardView id={c} small={small} />
        </div>
      ))}
    </div>
  );
}

export default function DouDizhuApp() {
  const [screen, setScreen] = useState<Screen>('home');
  const gameRoom = useOnline((s) => s.gameRoom);
  const gameInvite = useOnline((s) => s.gameInvite);
  const me = useOnline((s) => s.me);
  const [sheet, setSheet] = useState<'none' | 'friends' | 'ai' | 'localPick'>('none');
  const [busy, setBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  // 单机对局（本机状态 + 两个 AI）
  const [localPlayers, setLocalPlayers] = useState<Array<{ member: { id: string; name: string; avatar?: string; localCharId: string | null; snapshot: Record<string, unknown> | null } }>>([]);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2000);
  }, []);

  // 已有进行中的斗地主房间 → 直接进房
  useEffect(() => {
    if (gameRoom?.kind === 'ddz' && screen === 'home') {
      setScreen(gameRoom.status === 'waiting' ? 'lobby' : 'online');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameRoom?.id, gameRoom?.status, gameRoom?.kind]);

  // 收到斗地主邀请 → 自动接受
  useEffect(() => {
    if (gameInvite?.gameKind === 'ddz' && gameInvite.roomId) {
      void (async () => {
        try {
          const r = await onlineApi.gameAccept(gameInvite.roomId);
          if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
          setScreen('lobby');
        } catch (e) {
          toast((e as Error).message);
        } finally {
          useOnline.getState().clearGameInvite();
        }
      })();
    }
  }, [gameInvite, toast]);

  const createRoom = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameCreate('ddz');
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      setScreen('lobby');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const matchStranger = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameMatch('ddz');
      if (r.room) {
        useOnline.getState().setGameRoom(r.room as GameRoomView);
        setScreen('online');
      } else {
        toast('匹配中…人不够会自动补 AI 路人开局');
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const kindRoom = gameRoom?.kind === 'ddz' ? gameRoom : null;
  const inLobby = (screen === 'lobby' || screen === 'home') && kindRoom && kindRoom.status === 'waiting';
  const inOnline = (screen === 'online' || screen === 'lobby') && kindRoom && kindRoom.status !== 'waiting';

  return (
    <IOSScreen className="bg-[#f2f0ec] dark:bg-[#141416]">
      {toastMsg && (
        <div className="absolute left-1/2 top-[120px] z-50 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-[13px] text-white">{toastMsg}</div>
      )}
      {screen === 'home' && !kindRoom && (
        <DdzHome busy={busy} authed={!!me} onCreate={createRoom} onMatch={matchStranger} onLocal={() => setSheet('localPick')} />
      )}
      {inLobby && <DdzLobby room={kindRoom} onToast={toast} onExit={() => setScreen('home')} setSheet={setSheet} />}
      {inOnline && <OnlineGame room={kindRoom} onToast={toast} onExit={() => setScreen('home')} />}
      {screen === 'local' && localPlayers.length === 2 && (
        <LocalGame
          players={localPlayers}
          onExit={() => { setLocalPlayers([]); setScreen('home'); }}
        />
      )}
      {sheet === 'localPick' && (
        <LocalPickSheet
          onClose={() => setSheet('none')}
          onStart={(players) => { setLocalPlayers(players); setScreen('local'); setSheet('none'); }}
        />
      )}
      {sheet !== 'none' && sheet !== 'localPick' && kindRoom && (
        <InviteSheet room={kindRoom} mode={sheet} onClose={() => setSheet('none')} onToast={toast} />
      )}
    </IOSScreen>
  );
}

// ---------------- 首页 ----------------
function DdzHome({ busy, authed, onCreate, onMatch, onLocal }: {
  busy: boolean; authed: boolean; onCreate: () => void; onMatch: () => void; onLocal: () => void;
}) {
  return (
    <div className="flex h-full w-full flex-col">
      <IOSNavBar title="斗地主" large />
      <div className="flex-1 overflow-y-auto px-6 pb-10">
        <div className="mt-2 flex items-center justify-center gap-1">
          {[8, 24, 12].map((c) => <CardView key={c} id={c} />)}
        </div>
        <p className="mt-4 text-center text-[13px] text-neutral-500 dark:text-neutral-400">
          三人斗地主：叫分 / 炸弹 / 春天，AI 牌友按人设陪你聊天。
        </p>
        <div className="mt-6 space-y-3">
          <button
            type="button"
            onClick={onLocal}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Bot className="h-5 w-5 text-[#e05a3a]" /> 单机 · 和 AI 牌友</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">选 2 个 AI 角色联系人开局，边打边聊</div>
            </div>
            <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />
          </button>
          <button
            type="button"
            disabled={busy || !authed}
            onClick={onCreate}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 disabled:opacity-50 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Users className="h-5 w-5 text-[#3ec46d]" /> 多人房间</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">邀联机好友 + AI 凑 3 人桌（AI 也能聊天）</div>
            </div>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />}
          </button>
          <button
            type="button"
            disabled={busy || !authed}
            onClick={onMatch}
            className="flex w-full items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm active:opacity-70 disabled:opacity-50 dark:bg-[#1C1C1E]"
          >
            <div>
              <div className="flex items-center gap-2 text-[16px] font-semibold"><Swords className="h-5 w-5 text-[#f59e0b]" /> 匹配陌生人</div>
              <div className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">匹配全网玩家，人不够自动补 AI 路人</div>
            </div>
            <ChevronLeft className="h-5 w-5 rotate-180 text-neutral-300" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 单机开局选人 ----------------
function LocalPickSheet({ onClose, onStart }: {
  onClose: () => void;
  onStart: (players: Array<{ member: { id: string; name: string; avatar?: string; localCharId: string | null; snapshot: Record<string, unknown> | null } }>) => void;
}) {
  const [chars, setChars] = useState<ContactRecord[]>([]);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    void listContactsFor('wx')
      .then((list) => setChars(list.filter((c) => c.kind === 'char')))
      .catch(() => setChars([]));
  }, []);

  const toggle = (id: string): void => {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 2 ? [...p, id] : p));
  };

  const start = (): void => {
    const sel = chars.filter((c) => picked.includes(c.id));
    if (sel.length !== 2) return;
    onStart(sel.map((c) => ({
      member: {
        id: c.id,
        name: c.nickname || c.name,
        avatar: c.avatar ?? undefined,
        localCharId: c.id,
        snapshot: {
          persona: c.persona, background: c.background, expressStyle: c.expressStyle,
          customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
          occupation: c.occupation, region: c.region, nickname: c.nickname,
        },
      },
    })));
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-semibold">选 2 位 AI 牌友</div>
          <button type="button" aria-label="关闭" onClick={onClose} className="text-[13px] text-neutral-400">关闭</button>
        </div>
        {chars.length === 0
          ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有 AI 角色联系人</div>
          : chars.map((c) => {
            const on = picked.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => toggle(c.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left ${on ? 'bg-[#e05a3a]/10' : 'active:bg-neutral-100 dark:active:bg-[#2C2C2E]'}`}
              >
                <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.nickname || c.name}</div>
                  <div className="truncate text-[11px] text-neutral-400">{c.persona?.slice(0, 30) ?? 'AI 角色'}</div>
                </div>
                <div className={`h-5 w-5 rounded-full border ${on ? 'border-[#e05a3a] bg-[#e05a3a]' : 'border-neutral-300'}`} />
              </button>
            );
          })}
        <button
          type="button"
          disabled={picked.length !== 2}
          onClick={start}
          className="mt-4 w-full rounded-full bg-[#e05a3a] py-3 text-[16px] font-medium text-white disabled:opacity-40"
        >
          开局（{picked.length}/2）
        </button>
        <div className="h-3" />
      </div>
    </div>
  );
}

// ---------------- 房间大厅 ----------------
function DdzLobby({ room, onToast, onExit, setSheet }: {
  room: GameRoomView; onToast: (m: string) => void; onExit: () => void; setSheet: (s: 'none' | 'friends' | 'ai') => void;
}) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const iAmHost = room.hostUserId === myUserId;
  const [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];

  const start = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameStart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const leave = async (): Promise<void> => {
    try {
      await onlineApi.gameLeave(room.id);
      useOnline.getState().setGameRoom(null);
    } catch { /* 已散 */ }
    onExit();
  };

  return (
    <div className="relative flex h-full w-full flex-col">
      <IOSNavBar
        title="斗地主房间"
        large={false}
        left={
          <button type="button" aria-label="退出房间" onClick={() => void leave()} className="-ml-1 flex items-center text-[17px] text-foreground active:opacity-50">
            <LogOut className="h-5 w-5" /> 退出
          </button>
        }
        right={
          iAmHost && room.members.length === 3 ? (
            <button type="button" disabled={busy} onClick={() => void start()} className="rounded-full bg-[#e05a3a] px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {busy ? '发牌中…' : '开局'}
            </button>
          ) : null
        }
      />
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        <div className="mt-2 text-[13px] text-neutral-500 dark:text-neutral-400">
          成员 {room.members.length}/3 · {room.members.length < 3 ? '还差 ' + (3 - room.members.length) + ' 人（邀好友或添加 AI）' : '人已齐，等房主开局'}
        </div>
        <div className="mt-3 space-y-1 rounded-2xl bg-white p-2 dark:bg-[#1C1C1E]">
          {room.members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-2 py-2.5">
              <AvatarImg src={m.avatar || undefined} name={m.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">
                  {m.name}
                  {m.isMe && <span className="ml-2 rounded bg-[#e05a3a]/15 px-1.5 py-0.5 text-[10px] text-[#e05a3a]">我</span>}
                  {m.kind === 'ai' && <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-600">AI</span>}
                </div>
                <div className="text-[11px] text-neutral-400">{m.kind === 'ai' ? '智能牌友' : '联机玩家'} · 座位 {m.seat + 1}</div>
              </div>
              {iAmHost && room.status === 'waiting' && (
                <button type="button" aria-label={`移除 ${m.name}`} onClick={() => void onlineApi.gameRemoveMember(room.id, m.id).catch(() => undefined)} className="rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] text-neutral-500 dark:bg-[#2C2C2E]">
                  移除
                </button>
              )}
            </div>
          ))}
        </div>
        {iAmHost && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setSheet('friends')} className="flex items-center justify-center gap-2 rounded-2xl bg-[#3ec46d] py-3 text-[15px] font-medium text-white active:opacity-70">
              <Plus className="h-4 w-4" /> 邀请好友
            </button>
            <button type="button" onClick={() => setSheet('ai')} className="flex items-center justify-center gap-2 rounded-2xl bg-[#e05a3a] py-3 text-[15px] font-medium text-white active:opacity-70">
              <Bot className="h-4 w-4" /> 添加 AI
            </button>
          </div>
        )}
        {/* 大厅聊天 */}
        <button type="button" onClick={() => setChatOpen((v) => !v)} className="mt-4 flex w-full items-center justify-between rounded-2xl bg-white px-4 py-3 text-left shadow-sm dark:bg-[#1C1C1E]">
          <div className="flex items-center gap-2 text-[15px] font-medium"><MessageCircle className="h-4 w-4 text-[#e05a3a]" /> 房间闲聊</div>
          <div className="text-[12px] text-neutral-400">{msgs.length > 0 ? `${msgs.length} 条` : '开聊'} {chatOpen ? '收起' : ''}</div>
        </button>
        {chatOpen && (
          <GameChatPanel roomId={room.id} members={room.members} compact />
        )}
      </div>
    </div>
  );
}

// ---------------- 邀请浮层 ----------------
function InviteSheet({ room, mode, onClose, onToast }: {
  room: GameRoomView; mode: 'friends' | 'ai'; onClose: () => void; onToast: (m: string) => void;
}) {
  const friends = useOnline((s) => s.friends);
  const [chars, setChars] = useState<ContactRecord[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode === 'ai') {
      void listContactsFor('wx')
        .then((list) => setChars(list.filter((c) => c.kind === 'char')))
        .catch(() => setChars([]));
    }
  }, [mode]);

  const inviteFriend = async (peerId: string): Promise<void> => {
    try {
      await onlineApi.gameInvite(room.id, peerId);
      onToast('邀请已发出');
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const addAi = async (c: ContactRecord): Promise<void> => {
    setBusy(true);
    try {
      const r = await onlineApi.gameAddAi(room.id, {
        name: c.nickname || c.name,
        avatar: c.avatar ?? '',
        localCharId: c.id,
        persona: c.persona, background: c.background, expressStyle: c.expressStyle,
        customRules: c.customRules, relation: c.relation, gender: c.gender, age: c.age,
        occupation: c.occupation, region: c.region, nickname: c.nickname,
      });
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      onToast(`${c.nickname || c.name} 上桌了`);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div className="max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 dark:bg-[#1C1C1E]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-1 pb-3">
          <div className="text-[17px] font-semibold">{mode === 'friends' ? '邀请联机好友' : '添加 AI 牌友'}</div>
          <button type="button" aria-label="关闭" onClick={onClose} className="text-[13px] text-neutral-400">关闭</button>
        </div>
        {mode === 'friends' && (
          friends.length === 0
            ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有联机好友</div>
            : friends.map((f) => (
              <button key={f.userId} type="button" onClick={() => void inviteFriend(f.userId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-neutral-100 dark:active:bg-[#2C2C2E]">
                <AvatarImg src={f.avatar || undefined} name={f.nickname} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{f.nickname}</div>
                  <div className="text-[11px] text-neutral-400">{f.online ? '在线' : '离线'}</div>
                </div>
                <Plus className="h-4 w-4 text-[#3ec46d]" />
              </button>
            ))
        )}
        {mode === 'ai' && (
          chars.length === 0
            ? <div className="py-8 text-center text-[13px] text-neutral-400">还没有 AI 角色联系人</div>
            : chars.map((c) => (
              <button key={c.id} type="button" disabled={busy} onClick={() => void addAi(c)} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left active:bg-neutral-100 disabled:opacity-50 dark:active:bg-[#2C2C2E]">
                <AvatarImg src={c.avatar ?? undefined} name={c.nickname || c.name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-medium">{c.nickname || c.name}</div>
                  <div className="truncate text-[11px] text-neutral-400">{c.persona?.slice(0, 30) ?? 'AI 角色'}</div>
                </div>
                <Plus className="h-4 w-4 text-[#e05a3a]" />
              </button>
            ))
        )}
        <div className="h-4" />
      </div>
    </div>
  );
}

// ---------------- 公用：聊天面板（联机房间） ----------------
function GameChatPanel({ roomId, members, compact }: { roomId: string; members: GameRoomView['members']; compact?: boolean }) {
  const convKey = `k:${roomId}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const myUserId = useOnline((s) => s.me?.userId ?? '');

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length]);

  const send = async (): Promise<void> => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    setText('');
    try {
      const r = await onlineApi.gameChatSend(roomId, 'text', t);
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ } finally {
      setSending(false);
    }
  };

  const onVoice = async (voiceDataUrl: string, dur: number, wave: number[], transcript: string): Promise<void> => {
    try {
      const r = await onlineApi.gameChatSend(roomId, 'voice', '', { voice: voiceDataUrl, dur, wave, transcript });
      useOnline.getState().appendMsg(r.message);
    } catch { /* 失败静默 */ }
  };

  return (
    <div className="mt-2 flex flex-col rounded-2xl bg-white p-2 shadow-sm dark:bg-[#1C1C1E]">
      <div ref={listRef} className={`overflow-y-auto px-1 ${compact ? 'max-h-56' : 'flex-1'} `} style={{ maxHeight: compact ? 224 : undefined }}>
        {msgs.length === 0 && <div className="py-6 text-center text-[12px] text-neutral-400">还没人说话，发条消息开聊吧</div>}
        {msgs.map((m) => {
          const mine = m.senderKind === 'user' && m.senderId === myUserId;
          const p = m.payload as { voice?: string; dur?: number; transcript?: string };
          return (
            <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'} mb-2`}>
              <div className="mb-0.5 text-[10px] text-neutral-400">{m.senderName}{m.senderKind === 'ai' ? '（AI）' : ''}</div>
              {m.kind === 'system'
                ? <div className="rounded-lg bg-neutral-100 px-2.5 py-1 text-[12px] text-neutral-500 dark:bg-[#2C2C2E]">{m.content}</div>
                : m.kind === 'voice' && p?.voice
                  ? (
                    <button
                      type="button"
                      aria-label={`播放 ${Math.round(Number(p.dur ?? 0))} 秒语音`}
                      onClick={() => { void new Audio(p.voice as string).play().catch(() => undefined); }}
                      className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] ${mine ? 'bg-[#95ec69] text-neutral-900' : 'bg-neutral-100 dark:bg-[#2C2C2E]'}`}
                    >
                      <Volume2 className="h-4 w-4" /> {Math.round(Number(p.dur ?? 0))}&quot;
                    </button>
                  )
                  : (
                    <div className={`max-w-[80%] rounded-xl px-3 py-2 text-[14px] leading-snug ${mine ? 'bg-[#95ec69] text-neutral-900' : 'bg-neutral-100 text-neutral-800 dark:bg-[#2C2C2E] dark:text-neutral-100'}`}>
                      {m.content}
                    </div>
                  )}
            </div>
          );
        })}
      </div>
      <ChatInputRow text={text} setText={setText} onSend={() => void send()} onVoice={onVoice} />
      <div className="mt-1 text-[10px] text-neutral-400">
        {members.filter((m) => m.kind === 'ai').length > 0 ? 'AI 牌友会按人设接话（分句连发）' : ''}
      </div>
    </div>
  );
}

function ChatInputRow({ text, setText, onSend, onVoice }: {
  text: string; setText: (t: string) => void; onSend: () => void;
  onVoice: (voiceDataUrl: string, dur: number, wave: number[], transcript: string) => void;
}) {
  const [holdErr, setHoldErr] = useState('');
  const rec = useVoiceRecorder({
    onResult: (result) => {
      if (!result) return;
      const fr = new FileReader();
      fr.onload = (): void => {
        onVoice(String(fr.result), result.duration, result.wave, result.transcript ?? '');
      };
      fr.readAsDataURL(result.blob);
    },
    onStartError: (msg) => setHoldErr(msg),
  });

  return (
    <div className="relative mt-2 flex items-center gap-2 px-1">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') onSend(); }}
        placeholder="说点什么…"
        maxLength={400}
        className="min-w-0 flex-1 rounded-full bg-neutral-100 px-4 py-2 text-[14px] outline-none dark:bg-[#2C2C2E] dark:text-neutral-100"
      />
      <button type="button" aria-label="发送" onClick={onSend} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e05a3a] text-white">
        <Send className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label={rec.phase === 'recording' ? '松开结束录音' : '按住说话'}
        onPointerDown={(e) => { e.preventDefault(); rec.start(); }}
        onPointerUp={(e) => { e.preventDefault(); rec.finish(); }}
        onPointerLeave={() => { if (rec.phase === 'recording') rec.finish(); }}
        className={`flex h-9 shrink-0 touch-none select-none items-center gap-1 rounded-full px-3 text-[12px] font-medium ${rec.phase === 'recording' ? 'bg-red-500 text-white' : 'bg-neutral-200 text-neutral-600 dark:bg-[#3A3A3C] dark:text-neutral-300'}`}
      >
        <Mic className="h-4 w-4" />
        {rec.phase === 'recording' ? `${Math.floor(rec.seconds)}s` : '语音'}
      </button>
      {holdErr && <span className="absolute -top-5 left-1 text-[10px] text-red-400">{holdErr}</span>}
    </div>
  );
}

// ---------------- 联机对局 ----------------
function OnlineGame({ room, onToast, onExit }: { room: GameRoomView; onToast: (m: string) => void; onExit: () => void }) {
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  const ddz = room.ddz;
  const convKey = `k:${room.id}`;
  const msgs = useOnline((s) => s.msgs[convKey]) ?? [];
  const [chatOpen, setChatOpen] = useState(false);
  const [sel, setSel] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [tableTalk, setTableTalk] = useState<{ name: string; text: string; at: number }[]>([]);
  const aiRunRef = useRef<string>('');

  const members = room.members;
  const myMember = members.find((m) => m.isMe) ?? null;
  const myAi = members.filter((m) => m.kind === 'ai' && m.mine);
  const turnMember = ddz?.turnMemberRowId ? members.find((m) => m.id === ddz.turnMemberRowId) ?? null : null;
  const isMyTurn = !!turnMember && (turnMember.isMe || turnMember.mine);
  const landlord = ddz?.landlordMemberRowId ? members.find((m) => m.id === ddz.landlordMemberRowId) ?? null : null;
  const lastPlay = ddz?.lastPlay ?? null;
  const myHand = room.myHand ?? [];
  const phase = ddz?.phase ?? 'bidding';

  // 清空选择：手牌变化时
  useEffect(() => {
    setSel([]);
  }, [room.id, room.seed, phase]);

  // 我的回合是 AI 归属座位 → 代跑
  useEffect(() => {
    if (!ddz || !turnMember || !turnMember.mine || turnMember.kind !== 'ai') return;
    const lp = ddz.lastPlay ? ddz.lastPlay.cards.length : 0;
    const key = `${ddz.phase}:${ddz.seed}:${turnMember.id}:${ddz.history?.length ?? 0}:${ddz.passes}:${lp}`;
    if (aiRunRef.current === key) return;
    aiRunRef.current = key;
    const aiHand = room.myAiHands[turnMember.id] ?? [];
    const seatIdx = members.findIndex((m) => m.id === turnMember.id);
    const landlordIdx = ddz.landlordMemberRowId ? members.findIndex((m) => m.id === ddz.landlordMemberRowId) : -1;
    const timer = window.setTimeout(() => {
      if (ddz.phase === 'bidding') {
        const bid = decideBid(aiHand);
        void onlineApi.gameDdzBid(room.id, turnMember.id, bid).catch(() => undefined);
        return;
      }
      if (ddz.phase !== 'playing') return;
      // 重建 AI 视角状态跑策略
      const fake: DdzState = {
        phase: 'playing', seed: ddz.seed,
        players: members.map((m, i) => ({
          key: m.id, name: m.name,
          hand: m.id === turnMember.id ? aiHand : new Array(ddz.handLens[i] ?? 0).fill(0) as CardId[],
          playedCount: ddz.playedCounts[i] ?? 0, bid: ddz.bids[i] ?? 0, isOut: false,
        })),
        bottom: ddz.bottom, landlord: landlordIdx, turn: seatIdx,
        lastPlay: lastPlay && lastPlay.cards.length > 0
          ? { by: members.findIndex((m) => m.id === lastPlay.memberRowId), shape: (classify(lastPlay.cards) as MoveShape) }
          : null,
        passes: ddz.passes, multiplier: ddz.multiplier, baseUnit: ddz.baseUnit, bombCount: ddz.bombCount,
        history: [], result: null, bidTurn: 0, redeal: ddz.redeal,
      };
      if (fake.lastPlay && fake.lastPlay.by < 0) fake.lastPlay = null;
      const move = decideMoveState(fake, seatIdx);
      if (move) void onlineApi.gameDdzPlay(room.id, turnMember.id, move.cards).catch(() => undefined);
      else void onlineApi.gameDdzPass(room.id, turnMember.id).catch(() => undefined);
    }, 900 + Math.random() * 1100);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.phase, ddz?.turnMemberRowId, ddz?.seed, room.id]);

  // 牌局事件插话（炸弹/胜负）
  useEffect(() => {
    if (!ddz) return;
    const last = ddz.history[ddz.history.length - 1];
    if (!last) return;
    const talker = members.find((m) => m.id === last.memberRowId);
    if (!talker || talker.kind !== 'ai') return;
    let talk = '';
    if (last.type === 'rocket') talk = pickTableTalk('rocket');
    else if (last.type === 'bomb') talk = pickTableTalk('bomb');
    if (talk) {
      setTableTalk((t) => [...t.slice(-4), { name: talker.name, text: talk, at: Date.now() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ddz?.history?.length]);

  useEffect(() => {
    if (tableTalk.length === 0) return;
    const timer = window.setTimeout(() => setTableTalk((t) => t.slice(1)), 3200);
    return () => window.clearTimeout(timer);
  }, [tableTalk]);

  // AI 聊天回复（归属我的 AI 成员；聊天最后一条是真人时触发）
  const chatLast = msgs[msgs.length - 1];
  useEffect(() => {
    // 真人消息（含我自己的）→ 我归属的 AI 接话；AI 消息不再触发（防自嗨循环）
    if (!chatLast || chatLast.senderKind !== 'user') return;
    const myAiMembers = myAi.filter((a) => a.localCharId || a.snapshot);
    if (myAiMembers.length === 0) return;
    // 选 1 个（被 @ 优先，否则 75% 概率随机挑一个接话）
    const mentioned = myAiMembers.filter((a) => chatLast.content.includes(`@${a.name}`));
    const speakers = mentioned.length > 0 ? mentioned.slice(0, 1) : (Math.random() < 0.75 ? [myAiMembers[Math.floor(Math.random() * myAiMembers.length)]] : []);
    for (const sp of speakers) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 900 + Math.random() * 1400));
        const roster = members.map((m) => `${m.name}（${m.kind === 'ai' ? 'AI牌友' : m.isMe ? '你的主人' : '真人玩家'}）`).join('、');
        const history: GameChatMsg[] = msgs.slice(-20).map((m) => {
          const p = m.payload as { voice?: string; dur?: number; transcript?: string };
          const text = m.kind === 'voice' ? `[语音 ${Math.round(Number(p?.dur ?? 0))}秒]${p?.transcript ? ' ' + String(p.transcript) : ''}` : m.content;
          return { name: m.senderName, text, from: m.senderKind === 'ai' ? 'ai' : m.senderKind === 'user' ? 'user' : 'system' };
        });
        const gameContext = ddz
          ? `当前阶段：${phase === 'bidding' ? '叫分中' : phase === 'playing' ? '出牌中' : '已结束'}；${landlord ? `地主是${landlord.name}` : '地主未定'}；各人剩余牌数：${members.map((m, i) => `${m.name} ${ddz.handLens[i] ?? '?'}张`).join('、')}${lastPlay ? `；刚刚${lastPlay.name}出了${lastPlay.cards.map(cardName).join(' ')}` : ''}${ddz.result ? `；对局结束：${ddz.result.winner}号位赢了` : ''}。`
          : '牌局未开始';
        const segs = await gameAiChatReply(
          { id: sp.id, name: sp.name, localCharId: sp.localCharId, snapshot: sp.snapshot },
          { gameName: '斗地主', gameContext, history, trigger: { name: chatLast.senderName, text: chatLast.content, from: 'user' }, roster },
        );
        for (let i = 0; i < segs.length; i++) {
          if (i > 0) await new Promise((r) => setTimeout(r, 480 + Math.random() * 620));
          try {
            const r = await onlineApi.gameChatSendAi(room.id, sp.id, 'text', segs[i]);
            useOnline.getState().appendMsg(r.message);
          } catch { /* 发送失败静默 */ }
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatLast?.id]);

  // 出牌/过牌/叫分
  const doPlay = async (): Promise<void> => {
    if (!turnMember || !isMyTurn || busy) return;
    const cards = sel.map((i) => myHand[i]);
    const shape = classify(cards);
    if (!shape) return onToast('牌型不合法');
    if (lastPlay && !beats(shape, classify(lastPlay.cards))) return onToast('压不过上家');
    setBusy(true);
    try {
      await onlineApi.gameDdzPlay(room.id, turnMember.id, cards);
      setSel([]);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doPass = async (): Promise<void> => {
    if (!turnMember || !isMyTurn || busy) return;
    if (!lastPlay) return onToast('自由出牌，必须出');
    setBusy(true);
    try {
      await onlineApi.gameDdzPass(room.id, turnMember.id);
      setSel([]);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doBid = async (bid: number): Promise<void> => {
    if (!turnMember || !isMyTurn || busy || phase !== 'bidding') return;
    setBusy(true);
    try {
      await onlineApi.gameDdzBid(room.id, turnMember.id, bid);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const hint = (): CardId[] => {
    const shape = lastPlay && lastPlay.cards.length > 0 ? classify(lastPlay.cards) : null;
    const moves = genMoves(myHand, shape);
    return moves[0]?.cards ?? [];
  };

  const applyHint = (): void => {
    const cards = hint();
    setSel(cards.map((c) => myHand.indexOf(c)).filter((i) => i >= 0));
  };

  const leave = async (): Promise<void> => {
    try {
      await onlineApi.gameLeave(room.id);
    } catch { /* 已散 */ }
    useOnline.getState().setGameRoom(null);
    onExit();
  };

  const restart = async (): Promise<void> => {
    try {
      const r = await onlineApi.gameRestart(room.id);
      if (r.room) useOnline.getState().setGameRoom(r.room as GameRoomView);
      aiRunRef.current = '';
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  // 赛后记忆 + 事件插话
  const memDone = useRef(false);
  useEffect(() => {
    if (phase !== 'ended' || !ddz?.result || memDone.current) return;
    memDone.current = true;
    const myName = myMember?.name ?? '我';
    for (const m of members) {
      if (m.kind !== 'ai' || !m.mine || !m.localCharId) continue;
      const isWinner = m.id === members[ddz.result.winner]?.id;
      const summary = `和${members.filter((x) => x.id !== m.id).map((x) => x.name).join('、')}打了一局斗地主，${ddz.result.landlordWon ? '地主赢了' : '农民赢了'}，${isWinner ? '我是赢家' : '我输了'}，本局${ddz.multiplier}倍，${myName}是${members[ddz.result.winner]?.id === myMember?.id ? '赢家' : '输家'}。`;
      gameMemoryWrite({ id: m.id, name: m.name, localCharId: m.localCharId, snapshot: m.snapshot }, { gameName: '斗地主', summary, roomId: room.id });
      setTableTalk((t) => [...t.slice(-3), { name: m.name, text: pickTableTalk(isWinner ? 'win' : 'lose'), at: Date.now() }]);
    }
  }, [phase, ddz?.result, members, myMember, room.id]);

  const ended = phase === 'ended';
  const bidsView = ddz?.bids ?? [];

  return (
    <div className="flex h-full w-full flex-col pt-[54px]">
      {/* 顶栏 */}
      <div className="flex items-center justify-between px-4 pb-1">
        <button type="button" aria-label="退出房间" onClick={() => void leave()} className="flex items-center rounded-full bg-white/80 px-3 py-1.5 text-[14px] text-neutral-700 shadow-sm dark:bg-[#2C2C2E]/80 dark:text-neutral-200">
          <ChevronLeft className="h-5 w-5" /> 退出
        </button>
        <div className="flex items-center gap-2 text-[12px] text-neutral-500 dark:text-neutral-400">
          {ddz && <span className="rounded-full bg-white/80 px-2 py-0.5 shadow-sm dark:bg-[#2C2C2E]/80">底分 {ddz.baseUnit || '-'} · 倍数 ×{ddz.multiplier}</span>}
          <button type="button" aria-label="房间聊天" onClick={() => setChatOpen((v) => !v)} className={`flex items-center gap-1 rounded-full px-2.5 py-1 shadow-sm ${chatOpen ? 'bg-[#e05a3a] text-white' : 'bg-white/80 text-neutral-600 dark:bg-[#2C2C2E]/80 dark:text-neutral-300'}`}>
            <MessageCircle className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 座位区 */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* 对手两条 */}
        <div className="flex justify-between px-3 pt-1">
          {members.filter((m) => !m.isMe).map((m) => {
            const idx = members.indexOf(m);
            const isTurn = turnMember?.id === m.id;
            const playedCards = (ddz?.history ?? []).filter((h) => h.memberRowId === m.id).slice(-1)[0];
            return (
              <div key={m.id} className="flex max-w-[48%] flex-col items-center gap-1">
                <div className={`relative flex flex-col items-center rounded-2xl px-2 py-1.5 ${isTurn ? 'bg-[#e05a3a]/12 ring-1 ring-[#e05a3a]' : ''}`}>
                  <AvatarImg src={m.avatar || undefined} name={m.name} size={38} ring={m.id === landlord?.id} />
                  <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                    <span className="max-w-[84px] truncate">{m.name}</span>
                    {m.kind === 'ai' && <span className="text-[9px] text-emerald-500">AI</span>}
                    {m.id === landlord?.id && <Crown className="h-3 w-3 text-amber-500" />}
                  </div>
                  <div className="text-[10px] text-neutral-400">剩 {ddz?.handLens[idx] ?? '?'} 张{bidsView[idx] ? ` · 叫${bidsView[idx]}分` : ''}</div>
                  {/* 插话气泡 */}
                  {tableTalk.filter((t) => t.name === m.name).slice(-1).map((t, i) => (
                    <div key={i} className="absolute -bottom-7 left-1/2 z-20 max-w-[120px] -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[11px] text-neutral-700 shadow-md dark:bg-[#2C2C2E] dark:text-neutral-200">
                      {t.text}
                    </div>
                  ))}
                  {/* 最近出的牌 */}
                  {playedCards && playedCards.cards.length > 0 && (
                    <div className="mt-1 scale-75 origin-top">
                      <CardsRow cards={playedCards.cards} small />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 中央：底牌/上一手/提示 */}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4">
          {phase === 'bidding' && (
            <div className="text-center">
              <div className="text-[13px] text-neutral-500 dark:text-neutral-400">
                {turnMember ? `${turnMember.name} 正在叫分…` : '发牌完毕'}
              </div>
              {ddz && ddz.bottom.length === 3 && (
                <div className="mt-3 flex gap-1.5">
                  {ddz.bottom.map((c, i) => <CardView key={i} id={c} small dim />)}
                </div>
              )}
            </div>
          )}
          {phase === 'playing' && (
            <div className="flex flex-col items-center gap-2">
              {lastPlay && lastPlay.cards.length > 0 ? (
                <>
                  <div className="text-[11px] text-neutral-400">{lastPlay.name} 出的牌</div>
                  <CardsRow cards={lastPlay.cards} />
                </>
              ) : (
                <div className="text-[12px] text-neutral-400">{turnMember ? `${turnMember.name} 思考中…` : ''} 新一轮自由出牌</div>
              )}
              {landlord && (
                <div className="flex items-center gap-1.5 text-[11px] text-neutral-500">
                  <Crown className="h-3 w-3 text-amber-500" /> 地主：{landlord.name}（剩 {ddz?.handLens[members.indexOf(landlord)] ?? '?'} 张）
                  <div className="ml-2 flex gap-1">
                    {ddz?.bottom.map((c, i) => <CardView key={i} id={c} small />)}
                  </div>
                </div>
              )}
            </div>
          )}
          {ended && ddz?.result && (() => {
            const gameResult = ddz.result;
            const scores = gameResult.scores;
            const winnerIdx = gameResult.winner;
            return (
            <div className="w-full max-w-[300px] rounded-2xl bg-white p-5 text-center shadow-lg dark:bg-[#1C1C1E]">
              <div className="text-[15px] font-semibold">{gameResult.landlordWon ? '地主赢了' : '农民赢了'}</div>
              {gameResult.spring && <div className="mt-1 text-[12px] text-amber-500">春天！倍数翻倍</div>}
              {gameResult.antiSpring && <div className="mt-1 text-[12px] text-amber-500">反春！倍数翻倍</div>}
              <div className="mt-3 space-y-1.5">
                {members.map((m, i) => (
                  <div key={m.id} className="flex items-center justify-between text-[13px]">
                    <span className="truncate">{m.name}{m.id === landlord?.id ? '（地主）' : ''}</span>
                    <span className={`font-bold tabular-nums ${(scores[i] ?? 0) > 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                      {(scores[i] ?? 0) > 0 ? '+' : ''}{scores[i] ?? 0}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[11px] text-neutral-400">本局 ×{ddz.multiplier} · 累计分 {members.map((m) => m.score).join(' / ')} · 赢家 {members[winnerIdx]?.name ?? ''}</div>
              <button type="button" onClick={() => void restart()} className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#e05a3a] py-2.5 text-[15px] font-medium text-white active:opacity-70">
                <RefreshCw className="h-4 w-4" /> 再来一局
              </button>
            </div>
            );
          })()}
        </div>

        {/* 聊天抽屉 */}
        {chatOpen && (
          <div className="mx-3 mb-1 max-h-[46%] overflow-hidden">
            <GameChatPanel roomId={room.id} members={members} compact />
          </div>
        )}

        {/* 我的手牌 + 操作 */}
        <div className="shrink-0 border-t border-neutral-200/60 bg-[#f6f4f0] px-2 pb-3 pt-2 dark:border-[#2C2C2E] dark:bg-[#18181A]">
          {phase === 'bidding' && isMyTurn && turnMember?.isMe && (
            <div className="mb-2 flex items-center justify-center gap-2">
              <span className="text-[13px] text-neutral-500 dark:text-neutral-400">叫地主：</span>
              {[0, 1, 2, 3].map((b) => (
                <button key={b} type="button" disabled={busy} onClick={() => void doBid(b)} className="rounded-full bg-white px-3.5 py-1.5 text-[14px] font-medium text-[#e05a3a] shadow-sm disabled:opacity-50 dark:bg-[#2C2C2E]">
                  {b === 0 ? '不叫' : `${b} 分`}
                </button>
              ))}
            </div>
          )}
          {phase === 'bidding' && isMyTurn && turnMember && turnMember.kind === 'ai' && (
            <div className="mb-2 text-center text-[12px] text-neutral-400">{turnMember.name}（我的AI）正在替它叫分…</div>
          )}
          {phase === 'playing' && isMyTurn && turnMember?.isMe && (
            <div className="mb-2 flex items-center justify-center gap-2">
              <button type="button" onClick={applyHint} className="flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-[13px] text-neutral-600 shadow-sm dark:bg-[#2C2C2E] dark:text-neutral-300">
                <Sparkles className="h-3.5 w-3.5" /> 提示
              </button>
              <button type="button" disabled={sel.length === 0 || busy} onClick={() => void doPlay()} className="rounded-full bg-[#e05a3a] px-5 py-1.5 text-[14px] font-medium text-white shadow-sm disabled:opacity-40">
                出牌
              </button>
              <button type="button" disabled={!lastPlay || busy} onClick={() => void doPass()} className="rounded-full bg-white px-5 py-1.5 text-[14px] font-medium text-neutral-600 shadow-sm disabled:opacity-40 dark:bg-[#2C2C2E] dark:text-neutral-300">
                不要
              </button>
            </div>
          )}
          {phase === 'playing' && isMyTurn && turnMember && turnMember.kind === 'ai' && (
            <div className="mb-2 text-center text-[12px] text-neutral-400">{turnMember.name}（我的AI）正在出牌…</div>
          )}
          {phase === 'playing' && !isMyTurn && (
            <div className="mb-2 text-center text-[12px] text-neutral-400">等待 {turnMember?.name ?? '…'} 出牌</div>
          )}
          <div className="flex items-end justify-center">
            <div className="flex max-w-full flex-wrap items-end justify-center gap-0 overflow-x-auto px-1">
              {myHand.map((c, i) => (
                <div key={`${c}-${i}`} className={i > 0 ? '-ml-[26px]' : ''} style={{ zIndex: 20 - i }}>
                  <CardView
                    id={c}
                    selected={sel.includes(i)}
                    onClick={() => setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]))}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="mt-1 text-center text-[10px] text-neutral-400">
            我的牌（{myHand.length} 张）{myMember?.id === landlord?.id ? ' · 我是地主' : ''}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- 单机对局 ----------------
function LocalGame({ players, onExit }: {
  players: Array<{ member: { id: string; name: string; avatar?: string; localCharId: string | null; snapshot: Record<string, unknown> | null } }>;
  onExit: () => void;
}) {
  const myName = '我';
  const [gameKey, setGameKey] = useState(0);
  const [state, setState] = useState<DdzState | null>(null);
  const [sel, setSel] = useState<number[]>([]);
  const [chat, setChat] = useState<GameChatMsg[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [tableTalk, setTableTalk] = useState<{ name: string; text: string }[]>([]);
  const [tableVoiceUrl, setTableVoiceUrl] = useState<string | null>(null);
  const aiBusyRef = useRef('');

  // 局名（座位：0 我 / 1 AI A / 2 AI B）
  const names = useMemo(() => [myName, ...players.map((p) => p.member.name)], [players]);

  useEffect(() => {
    const st = initDdz(`local-${gameKey}-${Date.now().toString(36)}`, ['me', players[0].member.id, players[1].member.id], names);
    setState(st);
    setSel([]);
    setChat([]);
    setTableTalk([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameKey]);

  // AI 回合驱动（叫分 + 出牌）
  useEffect(() => {
    if (!state) return;
    if (state.phase === 'bidding' || state.phase === 'playing') {
      const turnSeat = state.turn;
      if (turnSeat === 0) return;
      const lp = state.lastPlay ? state.lastPlay.shape.cards.length : 0;
      const key = `${state.phase}:${state.seed}:${turnSeat}:${state.bidTurn}:${state.history.length}:${state.passes}:${lp}`;
      if (aiBusyRef.current === key) return;
      aiBusyRef.current = key;
      const timer = window.setTimeout(() => {
        setState((cur) => {
          if (!cur || cur.turn !== turnSeat || cur.phase !== (state.phase)) return cur;
          const clone = structuredClone(cur);
          if (clone.phase === 'bidding') {
            const bid = decideBid(clone.players[turnSeat].hand);
            applyBidStep(clone, turnSeat, bid);
            return clone;
          }
          const move = decideMoveState(clone, turnSeat);
          if (move) applyPlay(clone, turnSeat, move.cards);
          else applyPass(clone, turnSeat);
          return clone;
        });
      }, 1000 + Math.random() * 1200);
      return () => window.clearTimeout(timer);
    }
    // 结束
    if (state.phase === 'ended' && state.result) {
      const winner = state.players[state.result.winner].name;
      for (const p of players) {
        const seat = players.indexOf(p) + 1;
        const sc = state.result.scores[seat] ?? 0;
        const summary = `和${myName}、${players.filter((x) => x !== p).map((x) => x.member.name).join('、')}打了一局斗地主，${state.result.landlordWon ? '地主赢了' : '农民赢了'}，${sc > 0 ? '我赢了' : '我输了'}（${sc > 0 ? '+' : ''}${sc}分，${state.multiplier}倍）。`;
        gameMemoryWrite(
          { id: p.member.id, name: p.member.name, localCharId: p.member.localCharId, snapshot: p.member.snapshot },
          { gameName: '斗地主', summary, roomId: null },
        );
      }
      setTableTalk((t) => [...t.slice(-2), { name: winner, text: pickTableTalk(state.result?.landlordWon ? 'win' : 'win') }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (tableTalk.length === 0) return;
    const timer = window.setTimeout(() => setTableTalk((t) => t.slice(1)), 3200);
    return () => window.clearTimeout(timer);
  }, [tableTalk]);

  if (!state) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#e05a3a]" />
      </div>
    );
  }

  const myHand = state.players[0].hand;
  const lastPlay = state.lastPlay;
  const landlord = state.landlord;
  const turnSeat = state.turn;
  const phase = state.phase;

  const doPlay = (): void => {
    if (turnSeat !== 0 || phase !== 'playing') return;
    const cards = sel.map((i) => myHand[i]);
    const shape = classify(cards);
    if (!shape) return;
    setState((cur) => {
      if (!cur) return cur;
      const clone = structuredClone(cur);
      const r = applyPlay(clone, 0, cards);
      if (r.ok) setSel([]);
      return clone;
    });
  };

  const doPass = (): void => {
    if (turnSeat !== 0 || phase !== 'playing') return;
    setState((cur) => {
      if (!cur) return cur;
      const clone = structuredClone(cur);
      applyPass(clone, 0);
      return clone;
    });
    setSel([]);
  };

  const doBid = (bid: number): void => {
    if (turnSeat !== 0 || phase !== 'bidding') return;
    setState((cur) => {
      if (!cur) return cur;
      const clone = structuredClone(cur);
      applyBidStep(clone, 0, bid);
      return clone;
    });
  };

  const applyHint = (): void => {
    const shape = lastPlay ? lastPlay.shape : null;
    const moves = genMoves(myHand, shape);
    const cards = moves[0]?.cards ?? [];
    setSel(cards.map((c) => myHand.indexOf(c)).filter((i) => i >= 0));
  };

  // ---- 聊天 ----
  const sendChat = async (): Promise<void> => {
    const t = chatText.trim();
    if (!t) return;
    setChatText('');
    setChat((c) => [...c, { name: myName, text: t, from: 'user' }]);
    // AI 回复
    const speakers = players.filter((p) => t.includes(`@${p.member.name}`));
    const targets = speakers.length > 0 ? speakers : Math.random() < 0.85 ? [players[Math.floor(Math.random() * 2)]] : [];
    for (const p of targets) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1400));
        const roster = `${names.join('、')}（座位0是你的主人本人，其余是AI牌友）`;
        const gameContext = `当前阶段：${phase === 'bidding' ? '叫分中' : phase === 'playing' ? '出牌中' : '已结束'}；${landlord >= 0 ? `地主是${state.players[landlord].name}` : '地主未定'}；剩余牌数：${state.players.map((x) => x.hand.length).join('/')}张${lastPlay ? `；刚刚${state.players[lastPlay.by].name}出了${lastPlay.shape.cards.map(cardName).join(' ')}` : ''}${state.result ? `；对局结束` : ''}。`;
        const segs = await gameAiChatReply(
          { id: p.member.id, name: p.member.name, localCharId: p.member.localCharId, snapshot: p.member.snapshot },
          { gameName: '斗地主', gameContext, history: chat.slice(-20), trigger: { name: myName, text: t, from: 'user' }, roster },
        );
        for (const seg of segs) {
          await new Promise((r) => setTimeout(r, 500 + Math.random() * 700));
          setChat((c) => [...c, { name: p.member.name, text: seg, from: 'ai' }]);
          setTableTalk((tt) => [...tt.slice(-3), { name: p.member.name, text: seg.slice(0, 14) }]);
        }
      })();
    }
  };

  const onVoice = async (voiceDataUrl: string, dur: number, wave: number[], transcript: string): Promise<void> => {
    setChat((c) => [...c, { name: myName, text: `[语音 ${Math.round(dur)}秒]${transcript ? ' ' + transcript : ''}`, from: 'user' }]);
    setTableVoiceUrl(voiceDataUrl);
    // 语音也触发 AI 接话（把转写当文本）
    const text = transcript || `[发来一段${Math.round(dur)}秒语音]`;
    const targets = Math.random() < 0.85 ? [players[Math.floor(Math.random() * 2)]] : [];
    for (const p of targets) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1400));
        const roster = `${names.join('、')}（座位0是你的主人本人，其余是AI牌友）`;
        const gameContext = `当前阶段：${phase === 'bidding' ? '叫分中' : phase === 'playing' ? '出牌中' : '已结束'}；${landlord >= 0 ? `地主是${state.players[landlord].name}` : '地主未定'}。`;
        const segs = await gameAiChatReply(
          { id: p.member.id, name: p.member.name, localCharId: p.member.localCharId, snapshot: p.member.snapshot },
          { gameName: '斗地主', gameContext, history: chat.slice(-20), trigger: { name: myName, text, from: 'user' }, roster },
        );
        for (const seg of segs) {
          await new Promise((r) => setTimeout(r, 500 + Math.random() * 700));
          setChat((c) => [...c, { name: p.member.name, text: seg, from: 'ai' }]);
        }
      })();
    }
  };

  const restart = (): void => {
    aiBusyRef.current = '';
    setGameKey((k) => k + 1);
  };

  return (
    <div className="flex h-full w-full flex-col pt-[54px]">
      <div className="flex items-center justify-between px-4 pb-1">
        <button type="button" aria-label="退出" onClick={onExit} className="flex items-center rounded-full bg-white/80 px-3 py-1.5 text-[14px] text-neutral-700 shadow-sm dark:bg-[#2C2C2E]/80 dark:text-neutral-200">
          <ChevronLeft className="h-5 w-5" /> 退出
        </button>
        <div className="flex items-center gap-2 text-[12px] text-neutral-500 dark:text-neutral-400">
          <span className="rounded-full bg-white/80 px-2 py-0.5 shadow-sm dark:bg-[#2C2C2E]/80">底分 {state.baseUnit || '-'} · ×{state.multiplier}</span>
          <button type="button" aria-label="牌桌聊天" onClick={() => setChatOpen((v) => !v)} className={`flex items-center gap-1 rounded-full px-2.5 py-1 shadow-sm ${chatOpen ? 'bg-[#e05a3a] text-white' : 'bg-white/80 text-neutral-600 dark:bg-[#2C2C2E]/80 dark:text-neutral-300'}`}>
            <MessageCircle className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* 对手（两个 AI） */}
        <div className="flex justify-between px-3 pt-1">
          {[1, 2].map((seat) => {
            const p = players[seat - 1].member;
            const isTurn = phase !== 'ended' && turnSeat === seat;
            const playedCards = lastPlay && lastPlay.by === seat ? lastPlay.shape.cards : [];
            const aiTalk = tableTalk.filter((t) => t.name === p.name).slice(-1);
            return (
              <div key={seat} className={`relative flex max-w-[48%] flex-col items-center rounded-2xl px-2 py-1.5 ${isTurn ? 'bg-[#e05a3a]/12 ring-1 ring-[#e05a3a]' : ''}`}>
                <AvatarImg src={p.avatar || undefined} name={p.name} size={38} ring={landlord === seat} />
                <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                  <span className="max-w-[84px] truncate">{p.name}</span>
                  <span className="text-[9px] text-emerald-500">AI</span>
                  {landlord === seat && <Crown className="h-3 w-3 text-amber-500" />}
                </div>
                <div className="text-[10px] text-neutral-400">剩 {state.players[seat].hand.length} 张{state.players[seat].bid ? ` · 叫${state.players[seat].bid}分` : ''}</div>
                {aiTalk.map((t, i) => (
                  <div key={i} className="absolute -bottom-7 left-1/2 z-20 max-w-[130px] -translate-x-1/2 truncate rounded-full bg-white px-2.5 py-1 text-[11px] text-neutral-700 shadow-md dark:bg-[#2C2C2E] dark:text-neutral-200">
                    {t.text}
                  </div>
                ))}
                {playedCards.length > 0 && (
                  <div className="mt-1 origin-top scale-75">
                    <CardsRow cards={playedCards} small />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 中央 */}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4">
          {phase === 'bidding' && (
            <div className="text-center">
              <div className="text-[13px] text-neutral-500 dark:text-neutral-400">
                {turnSeat === 0 ? '轮到你叫分' : `${names[turnSeat]} 正在叫分…`}
              </div>
              <div className="mt-3 flex gap-1.5">
                {state.bottom.map((c, i) => <CardView key={i} id={c} small dim />)}
              </div>
            </div>
          )}
          {phase === 'playing' && (
            <div className="flex flex-col items-center gap-2">
              {lastPlay ? (
                <>
                  <div className="text-[11px] text-neutral-400">{names[lastPlay.by]} 出的牌</div>
                  <CardsRow cards={lastPlay.shape.cards} />
                </>
              ) : (
                <div className="text-[12px] text-neutral-400">新一轮自由出牌</div>
              )}
              {landlord >= 0 && (
                <div className="flex items-center gap-1.5 text-[11px] text-neutral-500">
                  <Crown className="h-3 w-3 text-amber-500" /> 地主：{names[landlord]}（剩 {state.players[landlord].hand.length} 张）
                  <div className="ml-2 flex gap-1">{state.bottom.map((c, i) => <CardView key={i} id={c} small />)}</div>
                </div>
              )}
            </div>
          )}
          {phase === 'ended' && state.result && (
            <div className="w-full max-w-[300px] rounded-2xl bg-white p-5 text-center shadow-lg dark:bg-[#1C1C1E]">
              <div className="text-[15px] font-semibold">{state.result.landlordWon ? '地主赢了' : '农民赢了'}</div>
              {state.result.spring && <div className="mt-1 text-[12px] text-amber-500">春天！</div>}
              {state.result.antiSpring && <div className="mt-1 text-[12px] text-amber-500">反春！</div>}
              <div className="mt-3 space-y-1.5">
                {(() => {
                  const scores = state.result?.scores ?? [0, 0, 0];
                  return names.map((n, i) => (
                    <div key={i} className="flex items-center justify-between text-[13px]">
                      <span>{n}{i === landlord ? '（地主）' : ''}</span>
                      <span className={`font-bold tabular-nums ${(scores[i] ?? 0) > 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                        {(scores[i] ?? 0) > 0 ? '+' : ''}{scores[i] ?? 0}
                      </span>
                    </div>
                  ));
                })()}
              </div>
              <button type="button" onClick={restart} className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[#e05a3a] py-2.5 text-[15px] font-medium text-white active:opacity-70">
                <RefreshCw className="h-4 w-4" /> 再来一局
              </button>
            </div>
          )}
        </div>

        {/* 聊天抽屉 */}
        {chatOpen && (
          <div className="mx-3 mb-1 rounded-2xl bg-white p-2 shadow-sm dark:bg-[#1C1C1E]">
            <div className="max-h-52 overflow-y-auto px-1">
              {chat.length === 0 && <div className="py-4 text-center text-[12px] text-neutral-400">和牌友聊聊？支持语音（AI 会听转写内容接话）</div>}
              {chat.map((m, i) => (
                <div key={i} className={`mb-1.5 flex flex-col ${m.from === 'user' ? 'items-end' : 'items-start'}`}>
                  <div className="mb-0.5 text-[10px] text-neutral-400">{m.name}{m.from === 'ai' ? '（AI）' : ''}</div>
                  <div className={`max-w-[80%] rounded-xl px-3 py-1.5 text-[13px] ${m.from === 'user' ? 'bg-[#95ec69] text-neutral-900' : 'bg-neutral-100 text-neutral-800 dark:bg-[#2C2C2E] dark:text-neutral-100'}`}>
                    {m.text}
                  </div>
                </div>
              ))}
            </div>
            <ChatInputRow text={chatText} setText={setChatText} onSend={() => void sendChat()} onVoice={(u, d, w, tr) => void onVoice(u, d, w, tr)} />
            {tableVoiceUrl && (
              <button
                type="button"
                className="mt-1 text-[11px] text-[#e05a3a]"
                onClick={() => { void new Audio(tableVoiceUrl).play().catch(() => undefined); }}
              >
                重播我刚才的语音
              </button>
            )}
          </div>
        )}

        {/* 手牌 */}
        <div className="shrink-0 border-t border-neutral-200/60 bg-[#f6f4f0] px-2 pb-3 pt-2 dark:border-[#2C2C2E] dark:bg-[#18181A]">
          {phase === 'bidding' && turnSeat === 0 && (
            <div className="mb-2 flex items-center justify-center gap-2">
              <span className="text-[13px] text-neutral-500 dark:text-neutral-400">叫地主：</span>
              {[0, 1, 2, 3].map((b) => (
                <button key={b} type="button" onClick={() => doBid(b)} className="rounded-full bg-white px-3.5 py-1.5 text-[14px] font-medium text-[#e05a3a] shadow-sm dark:bg-[#2C2C2E]">
                  {b === 0 ? '不叫' : `${b} 分`}
                </button>
              ))}
            </div>
          )}
          {phase === 'playing' && turnSeat === 0 && (
            <div className="mb-2 flex items-center justify-center gap-2">
              <button type="button" onClick={applyHint} className="flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-[13px] text-neutral-600 shadow-sm dark:bg-[#2C2C2E] dark:text-neutral-300">
                <Sparkles className="h-3.5 w-3.5" /> 提示
              </button>
              <button type="button" disabled={sel.length === 0} onClick={doPlay} className="rounded-full bg-[#e05a3a] px-5 py-1.5 text-[14px] font-medium text-white shadow-sm disabled:opacity-40">
                出牌
              </button>
              <button type="button" disabled={!lastPlay} onClick={doPass} className="rounded-full bg-white px-5 py-1.5 text-[14px] font-medium text-neutral-600 shadow-sm disabled:opacity-40 dark:bg-[#2C2C2E] dark:text-neutral-300">
                不要
              </button>
            </div>
          )}
          {phase === 'playing' && turnSeat !== 0 && (
            <div className="mb-2 text-center text-[12px] text-neutral-400">{names[turnSeat]} 思考中…</div>
          )}
          <div className="flex items-end justify-center">
            <div className="flex max-w-full flex-wrap items-end justify-center overflow-x-auto px-1">
              {myHand.map((c, i) => (
                <div key={`${c}-${i}`} className={i > 0 ? '-ml-[26px]' : ''} style={{ zIndex: 20 - i }}>
                  <CardView id={c} selected={sel.includes(i)} onClick={() => setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]))} />
                </div>
              ))}
            </div>
          </div>
          <div className="mt-1 text-center text-[10px] text-neutral-400">
            我的牌（{myHand.length} 张）{landlord === 0 ? ' · 我是地主' : ''}
          </div>
        </div>
      </div>
    </div>
  );
}
