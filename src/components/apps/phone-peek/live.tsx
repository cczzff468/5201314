'use client';

/**
 * 「查手机」实时互动层（v4.9.84 第八轮机主令）：
 * - 帮助函数：把「TA 的人设 + 记忆」组装进 /api/phone-peek/live 的四种模式
 *   （call 打电话给 TA 的亲友 / chat 在 TA 的微信·短信里发消息 / book 翻开 TA 的书 /
 *    calllog 展开一通电话的通话内容）；书籍与通话记录按联系人缓存 IndexedDB；
 * - PeekCallScreen：通话全屏界面（克隆机主微信语音通话的深色风格：方形圆角头像 +
 *   时长 + 底部三圆钮），机主可以「代表 TA」打字说话，也可以自报身份——
 *   对面由 AI 按人设回应，有的人会察觉不是 TA 本人（界面给出「起疑/没察觉」提示）；
 * - PeekPeerChatPage：给 TA 的某位亲友发消息的聊天页（微信/短信两套气泡皮肤）；
 * - PeekBookReader：TA 书架上的书的阅读器（纸张底 + 宋体 + 章节翻页 + TA 读到哪了）。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle, BookOpen, ChevronLeft, Loader2, Mic, PhoneOff, RefreshCw, SendHorizontal, Volume2,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { BackToHome } from '@/components/ios/BackToHome';
import { IOSNavBar } from '@/components/ios/IOSNavBar';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { recallRelevantMemories } from '@/lib/ios/memory-recall-engine';
import { useSettings } from '@/lib/ios/store';
import { avatarFor, type ContactRecord } from '@/lib/contacts';
import type { PeekPageCtx } from './pages';

// ---------------- 基础帮助（人设/记忆/配置 + POST） ----------------

export interface PeekLiveBase {
  contact: ContactRecord;
  charName: string;
  ownerName: string;
}

/** 对方（TA 的亲友）信息 */
export interface PeekPeer {
  name: string;
  relation: string;
  /** TA 与对方最近的聊天（格式化好的行，供对方「熟悉TA近况」） */
  lines?: string[];
}

/** 人设 + 记忆按联系人缓存（同一联系人反复请求不重复组装） */
const baseCache = new WeakMap<ContactRecord, { persona: string; memories: string }>();

function liveBase(b: PeekLiveBase): { persona: string; memories: string } {
  let cached = baseCache.get(b.contact);
  if (!cached) {
    let persona = '';
    try {
      persona = buildPersonaSystemPrompt(b.contact, { channel: '查手机', userName: b.ownerName || null });
    } catch { /* 人设组装异常退化为仅名字 */ }
    let memories = '';
    try {
      memories = recallRelevantMemories(b.contact.id, `${b.ownerName} 我们 约会 见面 纪念日 生日 最近聊天 心情`, { maxRows: 8, minScore: 0 })
        .map((h) => `- ${h.content}`)
        .join('\n')
        .slice(0, 2400);
    } catch { /* 记忆库异常不阻塞 */ }
    cached = { persona, memories };
    baseCache.set(b.contact, cached);
  }
  return cached;
}

/** 与 /api/phone-peek 同口径：把设置里的聊天 API 配置带给服务端（书籍要更大的 maxTokens） */
function liveConfig(minTokens = 1200) {
  const cfg = useSettings.getState().apiConfig;
  return { ...cfg, maxTokens: Math.max(cfg.maxTokens || 0, minTokens) };
}

async function livePost(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch('/api/phone-peek/live', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : '请求失败');
  return data;
}

// ---------------- 四种模式的客户端封装 ----------------

/** 打电话：对方接电话的回应（text=说的话；aware=是否察觉不是TA本人；hangup=对方挂断） */
export async function peekLiveCall(
  b: PeekLiveBase,
  peer: PeekPeer,
  turns: { me: boolean; text: string }[],
): Promise<{ text: string; aware: boolean; hangup: boolean }> {
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'call',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    peer: { name: peer.name, relation: peer.relation, lines: peer.lines ?? [] },
    turns,
  });
  const r = (data.reply ?? {}) as Record<string, unknown>;
  return {
    text: typeof r.text === 'string' ? r.text : '',
    aware: r.aware === true,
    hangup: r.hangup === true,
  };
}

/** 发消息：对方在微信/短信里的回复 */
export async function peekLiveChat(
  b: PeekLiveBase,
  peer: PeekPeer,
  turns: { me: boolean; text: string }[],
  scene: 'wx' | 'sms',
): Promise<string> {
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'chat',
    scene,
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    peer: { name: peer.name, relation: peer.relation, lines: peer.lines ?? [] },
    turns,
  });
  const r = (data.reply ?? {}) as Record<string, unknown>;
  return typeof r.text === 'string' ? r.text : '';
}

// ---------------- 书籍内容（缓存 IndexedDB） ----------------

export interface PeekBookData {
  author: string;
  intro: string;
  chapters: { title: string; paras: string[] }[];
}

export const peekBookKey = (cid: string, title: string) => `phone-peek-book-v1:${cid}:${title.slice(0, 24)}`;

/** 翻开一本书（缓存优先；force=重新生成） */
export async function peekLiveBook(
  b: PeekLiveBase,
  book: { title: string; author?: string; note?: string },
  force = false,
): Promise<PeekBookData> {
  const key = peekBookKey(b.contact.id, book.title);
  if (!force) {
    const cached = kvGet<PeekBookData>(key);
    if (cached?.chapters?.length) return cached;
  }
  const { persona } = liveBase(b);
  const data = await livePost({
    config: liveConfig(3000),
    mode: 'book',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    book: { title: book.title, author: book.author ?? '', note: book.note ?? '' },
  });
  const bk = (data.book ?? {}) as Record<string, unknown>;
  const chapters = Array.isArray(bk.chapters)
    ? (bk.chapters as unknown[]).map((c) => {
        const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
        const paras = Array.isArray(oc.paras)
          ? (oc.paras as unknown[]).filter((p): p is string => typeof p === 'string' && p.trim()).slice(0, 8)
          : [];
        return { title: typeof oc.title === 'string' ? oc.title : '正文', paras };
      }).filter((c) => c.paras.length)
    : [];
  const out: PeekBookData = {
    author: typeof bk.author === 'string' ? bk.author : book.author ?? '',
    intro: typeof bk.intro === 'string' ? bk.intro : '',
    chapters,
  };
  if (chapters.length) kvSet(key, out);
  return out;
}

// ---------------- 通话记录展开（缓存 IndexedDB） ----------------

export interface PeekCallLogData {
  lines: { me: boolean; text: string }[];
  dur: string;
}

export const peekCallLogKey = (cid: string, name: string, when: string) =>
  `phone-peek-calllog-v1:${cid}:${name}:${when}`;

/** 展开一通电话的通话内容（缓存优先；force=重新生成） */
export async function peekLiveCallLog(
  b: PeekLiveBase,
  peer: PeekPeer,
  call: { kind: 'miss' | 'in' | 'out'; when: string },
  force = false,
): Promise<PeekCallLogData> {
  const key = peekCallLogKey(b.contact.id, peer.name, call.when);
  if (!force) {
    const cached = kvGet<PeekCallLogData>(key);
    if (cached?.lines?.length) return cached;
  }
  const { persona, memories } = liveBase(b);
  const data = await livePost({
    config: liveConfig(),
    mode: 'calllog',
    charName: b.charName,
    persona,
    ownerName: b.ownerName,
    memories,
    peer: { name: peer.name, relation: peer.relation, lines: peer.lines ?? [] },
    call,
  });
  const log = (data.log ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(log.lines)
    ? (log.lines as unknown[]).map((l) => {
        const ol = l && typeof l === 'object' ? (l as Record<string, unknown>) : {};
        return { me: ol.me === true, text: typeof ol.text === 'string' ? ol.text : '' };
      }).filter((l) => l.text)
    : [];
  const out: PeekCallLogData = {
    lines,
    dur: typeof log.dur === 'string' ? log.dur : '',
  };
  if (lines.length) kvSet(key, out);
  return out;
}

// ---------------- 通用小件 ----------------

/** 轻量吐司（样式同 pages.tsx 的 PeekToast） */
function LiveToast({ msg }: { msg: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute left-1/2 top-[92px] z-[90] -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-4 py-1.5 text-[13px] text-white ring-1 ring-white/[0.14] backdrop-blur-xl"
    >
      {msg}
    </div>
  );
}

function useLiveToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState('');
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const show = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(''), 2600);
  }, []);
  return [msg, show];
}

/** TA 头像（微信 → 短信 → 全局） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar, [contact]);
}

/** 对方头像：无真图 → 暖色渐变圆 + 名字首字 */
const PEER_GRADS = [
  'from-[#f3a884] to-[#d0684b]',
  'from-[#f2b8c6] to-[#c96a8e]',
  'from-[#eccf8f] to-[#c99a4a]',
  'from-[#b9d3a8] to-[#7fa465]',
  'from-[#d9c0a8] to-[#a3815e]',
  'from-[#f0a8a8] to-[#b8625c]',
];
function peerGrad(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PEER_GRADS[h % PEER_GRADS.length];
}

export function PeerAvatar({ name, size = 44, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 select-none place-items-center overflow-hidden rounded-full bg-gradient-to-br ${peerGrad(name)} font-semibold text-white ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** mm:ss */
function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// ============================================================================
// 通话全屏界面（代表 TA 打电话 / 自报身份；对面 AI 按人设接电话，有人会察觉）
// ============================================================================

export function PeekCallScreen({
  ctx,
  peer,
  onEnd,
  onClose,
}: {
  ctx: PeekPageCtx;
  peer: PeekPeer;
  /** 通话结束（含挂断）：onEnd(时长文案) */
  onEnd?: (dur: string) => void;
  onClose: () => void;
}) {
  const { charName, ownerName } = ctx;
  const taAvatar = useTaAvatar(ctx.contact);
  const [phase, setPhase] = useState<'dialing' | 'active' | 'ended'>('dialing');
  const [endNote, setEndNote] = useState('');
  const [turns, setTurns] = useState<{ me: boolean; text: string }[]>([]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [aware, setAware] = useState(false);
  const [toastMsg, showToast] = useLiveToast();
  const listRef = useRef<HTMLDivElement | null>(null);
  const aliveRef = useRef(true);
  const turnsRef = useRef<{ me: boolean; text: string }[]>([]);
  turnsRef.current = turns;
  const busyRef = useRef(false);

  // 卸载保护
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // 拨号 → 2.2s 接通，开始计时并要对方的第一句
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!aliveRef.current) return;
      setPhase('active');
      void (async () => {
        setTyping(true);
        try {
          const r = await peekLiveCall({ contact: ctx.contact, charName, ownerName }, peer, []);
          if (!aliveRef.current) return;
          setTurns([{ me: false, text: r.text }]);
          setAware(r.aware);
        } catch (err) {
          if (!aliveRef.current) return;
          setTurns([{ me: false, text: '……' }]);
          showToast(err instanceof Error ? err.message : '电话信号不太好');
        } finally {
          if (aliveRef.current) setTyping(false);
        }
      })();
    }, 2200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 通话计时
  useEffect(() => {
    if (phase !== 'active') return;
    const t = window.setInterval(() => {
      if (aliveRef.current) setSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  // 新消息滚到底
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, typing]);

  const hangup = useCallback(
    (note: string) => {
      if (!aliveRef.current) return;
      setPhase('ended');
      setEndNote(note);
      onEnd?.(fmtSec(seconds));
      window.setTimeout(() => {
        if (aliveRef.current) onClose();
      }, 1300);
    },
    [onClose, onEnd, seconds],
  );

  /** 发一句（替 TA 说 / 自报身份） */
  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || phase !== 'active' || busyRef.current) return;
      setInput('');
      const next = [...turnsRef.current, { me: true, text }];
      setTurns(next);
      setTyping(true);
      busyRef.current = true;
      void (async () => {
        try {
          const r = await peekLiveCall({ contact: ctx.contact, charName, ownerName }, peer, next);
          if (!aliveRef.current) return;
          setTurns((cur) => [...cur, { me: false, text: r.text }]);
          setAware(r.aware);
          if (r.hangup) hangup(`${peer.name} 挂断了通话`);
        } catch (err) {
          if (!aliveRef.current) return;
          showToast(err instanceof Error ? err.message : '对方没听清，再说说');
        } finally {
          busyRef.current = false;
          if (aliveRef.current) setTyping(false);
        }
      })();
    },
    [charName, hangup, ownerName, peer, phase, showToast, ctx.contact],
  );

  const quickChips = useMemo(
    () => [`喂，是我呀`, `我是${ownerName || '机主'}，TA的对象`, `现在方便说话吗`, `想你了，聊聊`],
    [ownerName],
  );

  return (
    <div
      className="absolute inset-0 z-[80] flex flex-col overflow-hidden bg-gradient-to-b from-[#2b2b30] via-[#1c1c1e] to-[#101012]"
      data-testid="peek-call-screen"
      role="dialog"
      aria-label={`与${peer.name}通话`}
    >
      {/* 顶部：对方名 + 关系 + 状态 */}
      <div className="flex shrink-0 flex-col items-center gap-1 px-6 pt-[64px]">
        <p className="text-[21px] font-bold text-white" data-testid="peek-call-name">
          {peer.name}
        </p>
        <p className="text-[12px] text-white/55">{peer.relation}</p>
        <p className="mt-1 text-[13px] tabular-nums text-white/75" data-testid="peek-call-status">
          {phase === 'dialing' ? '正在呼叫…' : phase === 'active' ? fmtSec(seconds) : endNote || '通话结束'}
        </p>
        {phase === 'active' && turns.length >= 2 && (
          <span
            className={`mt-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium backdrop-blur-md ${
              aware ? 'bg-[#F5A623]/20 text-[#F7C06B] ring-1 ring-[#F5A623]/40' : 'bg-white/10 text-white/60 ring-1 ring-white/15'
            }`}
            data-testid="peek-call-aware"
          >
            {aware ? `${peer.name}好像有点疑惑…` : `${peer.name}还没听出不对劲`}
          </span>
        )}
      </div>

      {/* 头像（拨号中呼吸光圈；接通后静止） */}
      <div className="flex shrink-0 justify-center pt-4">
        <span className={`relative block ${phase === 'dialing' ? 'animate-pulse' : ''}`}>
          <span
            className="block overflow-hidden rounded-[26px] ring-1 ring-white/15"
            style={{ width: 88, height: 88 }}
          >
            <PeerAvatar name={peer.name} size={88} className="!rounded-[26px]" />
          </span>
          {phase === 'dialing' && (
            <span
              aria-hidden="true"
              className="absolute inset-[-8px] animate-ping rounded-[32px] border border-white/25"
            />
          )}
        </span>
      </div>

      {/* 字幕区（通话内容：你说的在右、对方在左） */}
      <div
        ref={listRef}
        className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pt-4"
        data-testid="peek-call-turns"
        aria-live="polite"
      >
        <div className="mx-auto flex max-w-[320px] flex-col gap-2.5 pb-2">
          {turns.map((t, i) => (
            <div key={i} className={`flex ${t.me ? 'justify-end' : 'justify-start'}`}>
              <p
                className={`max-w-[86%] rounded-[16px] px-3.5 py-2 text-[14px] leading-relaxed ${
                  t.me
                    ? 'rounded-br-[5px] bg-[#3d8f63]/85 text-white'
                    : 'rounded-bl-[5px] bg-white/[0.13] text-white/95 ring-1 ring-white/10'
                }`}
              >
                {t.text}
              </p>
            </div>
          ))}
          {typing && (
            <div className="flex justify-start">
              <span className="flex items-center gap-1.5 rounded-[16px] rounded-bl-[5px] bg-white/[0.13] px-3.5 py-2.5 ring-1 ring-white/10">
                {[0, 1, 2].map((k) => (
                  <span
                    key={k}
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/70"
                    style={{ animationDelay: `${k * 0.15}s` }}
                  />
                ))}
              </span>
            </div>
          )}
          {phase === 'dialing' && (
            <p className="pt-2 text-center text-[11.5px] text-white/40">从 TA 的手机拨出 · 对面会以为是 TA 打来的</p>
          )}
        </div>
      </div>

      {/* 快捷话术 */}
      <div className="no-scrollbar flex shrink-0 gap-2 overflow-x-auto px-4 pb-2">
        {quickChips.map((c) => (
          <button
            key={c}
            type="button"
            disabled={phase !== 'active' || typing}
            onClick={() => send(c)}
            className="shrink-0 rounded-full bg-white/[0.09] px-3.5 py-[7px] text-[12.5px] text-white/85 ring-1 ring-white/15 backdrop-blur-md transition active:scale-95 disabled:opacity-40"
          >
            {c}
          </button>
        ))}
      </div>

      {/* 输入行（替 TA 说话 / 自报身份） */}
      <div className="flex shrink-0 items-center gap-2 px-4 pb-3">
        <div className="flex h-[40px] min-w-0 flex-1 items-center rounded-full bg-white/[0.12] px-4 ring-1 ring-white/15 backdrop-blur-md">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send(input);
            }}
            disabled={phase !== 'active'}
            placeholder={phase === 'active' ? '替 TA 说一句，或直接自报身份…' : '等待接通…'}
            aria-label="通话输入"
            data-testid="peek-call-input"
            className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/40 disabled:opacity-50"
          />
        </div>
        <button
          type="button"
          aria-label="发送"
          disabled={phase !== 'active' || !input.trim() || typing}
          onClick={() => send(input)}
          data-testid="peek-call-send"
          className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-[#34C759] text-white transition active:scale-95 disabled:opacity-40"
        >
          <SendHorizontal className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* 底部三圆钮（麦克风 / 挂断 / 扬声器——机主微信通话同款布局） */}
      <div className="flex shrink-0 items-center justify-center gap-9 px-8 pb-[max(26px,env(safe-area-inset-bottom))] pt-1">
        <button
          type="button"
          aria-label="静音"
          onClick={() => showToast('装装样子：已经帮你静音了')}
          className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-white/[0.12] text-white/90 ring-1 ring-white/15 backdrop-blur-md transition active:scale-95"
        >
          <Mic className="h-[24px] w-[24px]" />
        </button>
        <button
          type="button"
          aria-label="挂断"
          data-testid="peek-call-hangup"
          onClick={() => hangup('通话结束')}
          className="flex h-[62px] w-[62px] items-center justify-center rounded-full bg-[#FA5151] text-white shadow-[0_8px_24px_rgba(250,81,81,0.45)] transition active:scale-95"
        >
          <PhoneOff className="h-[26px] w-[26px]" />
        </button>
        <button
          type="button"
          aria-label="免提"
          onClick={() => showToast('免提开着呢')}
          className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-white/[0.12] text-white/90 ring-1 ring-white/15 backdrop-blur-md transition active:scale-95"
        >
          <Volume2 className="h-[24px] w-[24px]" />
        </button>
      </div>

      {toastMsg && <LiveToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 给 TA 的亲友发消息的聊天页（微信 / 短信两套皮肤；TA 的消息靠右）
// ============================================================================

export function PeekPeerChatPage({
  ctx,
  peer,
  initialLines,
  initialTime,
  scene,
  onBack,
}: {
  ctx: PeekPageCtx;
  peer: PeekPeer;
  /** TA 手机里已存的记录（me=true 为 TA 发的） */
  initialLines: { me: boolean; text: string }[];
  initialTime?: string;
  scene: 'wx' | 'sms';
  onBack: () => void;
}) {
  const { charName, ownerName } = ctx;
  const taAvatar = useTaAvatar(ctx.contact);
  const [lines, setLines] = useState<{ me: boolean; text: string }[]>(initialLines);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [toastMsg, showToast] = useLiveToast();
  const listRef = useRef<HTMLDivElement | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const busyRef = useRef(false);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [lines, typing]);

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || busyRef.current) return;
      setInput('');
      const next = [...linesRef.current, { me: true, text }];
      setLines(next);
      setTyping(true);
      busyRef.current = true;
      void (async () => {
        try {
          const reply = await peekLiveChat({ contact: ctx.contact, charName, ownerName }, peer, next, scene);
          if (reply) setLines((cur) => [...cur, { me: false, text: reply }]);
        } catch (err) {
          showToast(err instanceof Error ? err.message : '消息好像没发出去');
        } finally {
          busyRef.current = false;
          setTyping(false);
        }
      })();
    },
    [charName, ctx.contact, ownerName, peer, scene, showToast],
  );

  const isWx = scene === 'wx';
  return (
    <div
      className={`peek-page-in relative flex h-full w-full flex-col overflow-hidden ${
        isWx ? 'bg-[#EDEDED] text-black dark:bg-[#111111] dark:text-white' : 'bg-[#F2F2F7] text-black dark:bg-black dark:text-white'
      }`}
      data-testid="peek-peer-chat"
    >
      <IOSNavBar
        inline
        title={peer.name}
        left={<BackToHome className="static!" onClick={onBack} />}
        right={
          <span className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] text-black/55 dark:bg-white/10 dark:text-white/60">
            {peer.relation}
          </span>
        }
      />
      <div ref={listRef} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-live="polite">
        {initialTime && <p className="pb-2 text-center text-[11px] text-black/40 dark:text-white/40">{initialTime}</p>}
        <div className="flex flex-col gap-3">
          {lines.map((ln, i) =>
            isWx ? (
              <div key={i} className={`flex items-end gap-2 ${ln.me ? 'justify-end' : 'justify-start'}`}>
                {!ln.me && <PeerAvatar name={peer.name} size={34} />}
                <p
                  className={`max-w-[76%] whitespace-pre-wrap break-words rounded-[10px] px-3 py-2 text-[15px] leading-relaxed ${
                    ln.me
                      ? 'bg-[#95EC69] text-black dark:bg-[#2E7B4F] dark:text-white'
                      : 'bg-white text-black ring-1 ring-black/[0.04] dark:bg-[#2C2C2E] dark:text-white dark:ring-white/[0.08]'
                  }`}
                >
                  {ln.text}
                </p>
                {ln.me &&
                  (taAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={taAvatar} alt={charName} className="h-[34px] w-[34px] shrink-0 rounded-full object-cover" />
                  ) : (
                    <DefaultAvatar size={34} />
                  ))}
              </div>
            ) : (
              <div key={i} className={`flex ${ln.me ? 'justify-end' : 'justify-start'}`}>
                <p
                  className={`max-w-[78%] whitespace-pre-wrap break-words rounded-[18px] px-3.5 py-2 text-[15px] leading-relaxed ${
                    ln.me
                      ? 'rounded-br-[5px] bg-[#34C759] text-white'
                      : 'rounded-bl-[5px] bg-[#E9E9EB] text-black dark:bg-[#26262A] dark:text-white'
                  }`}
                >
                  {ln.text}
                </p>
              </div>
            ),
          )}
          {typing && (
            <div className={`flex ${isWx ? 'items-end gap-2 justify-start' : 'justify-start'}`}>
              {isWx && <PeerAvatar name={peer.name} size={34} />}
              <span
                className={`flex items-center gap-1.5 px-3.5 py-2.5 ${
                  isWx ? 'rounded-[10px] bg-white ring-1 ring-black/[0.04] dark:bg-[#2C2C2E]' : 'rounded-[18px] rounded-bl-[5px] bg-[#E9E9EB] dark:bg-[#26262A]'
                }`}
                aria-label="对方正在输入"
              >
                {[0, 1, 2].map((k) => (
                  <span
                    key={k}
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-black/40 dark:bg-white/50"
                    style={{ animationDelay: `${k * 0.15}s` }}
                  />
                ))}
              </span>
            </div>
          )}
        </div>
      </div>
      {/* 输入条（替 TA 发 / 自报身份都行——对面按人设回） */}
      <div
        className={`flex shrink-0 items-center gap-2 px-3 py-2 pb-[max(10px,env(safe-area-inset-bottom))] ${
          isWx ? 'border-t border-black/10 bg-[#F7F7F7] dark:border-white/10 dark:bg-[#1A1A1A]' : 'bg-[#F2F2F7] dark:bg-[#111111]'
        }`}
      >
        <div className="flex h-[38px] min-w-0 flex-1 items-center rounded-full bg-white px-4 ring-1 ring-black/[0.08] dark:bg-[#2C2C2E] dark:ring-white/10">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send(input);
            }}
            placeholder={isWx ? '替 TA 回一句，或说说你是谁…' : '替 TA 回条短信…'}
            aria-label="消息输入"
            data-testid="peek-peer-chat-input"
            className="w-full bg-transparent text-[15px] outline-none placeholder:text-black/35 dark:placeholder:text-white/35"
          />
        </div>
        <button
          type="button"
          aria-label="发送"
          disabled={!input.trim() || typing}
          onClick={() => send(input)}
          data-testid="peek-peer-chat-send"
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#34C759] text-white transition active:scale-90 disabled:opacity-40"
        >
          <SendHorizontal className="h-[16px] w-[16px]" />
        </button>
      </div>
      {toastMsg && <LiveToast msg={toastMsg} />}
    </div>
  );
}

// ============================================================================
// 书籍阅读器（翻开 TA 书架上的一本书）
// ============================================================================

export function PeekBookReader({
  ctx,
  book,
  progressLine,
  onBack,
}: {
  ctx: PeekPageCtx;
  book: { title: string; author?: string; note?: string };
  /** 「TA 读到第 N 章」之类的进度文案 */
  progressLine?: string;
  onBack: () => void;
}) {
  const [data, setData] = useState<PeekBookData | null>(() =>
    kvGet<PeekBookData>(peekBookKey(ctx.contact.id, book.title)),
  );
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState('');
  const [chIdx, setChIdx] = useState(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      setError('');
      try {
        const d = await peekLiveBook({ contact: ctx.contact, charName: ctx.charName, ownerName: ctx.ownerName }, book, force);
        setData(d);
        setChIdx(0);
      } catch (err) {
        setError(err instanceof Error ? err.message : '翻开失败');
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book.title],
  );

  useEffect(() => {
    if (!data) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [chIdx]);

  const chapters = data?.chapters ?? [];
  const cur = chapters[chIdx];
  const last = chIdx >= chapters.length - 1;

  return (
    <div className="peek-page-in relative flex h-full w-full flex-col overflow-hidden bg-[#f6efe3] text-[#3a3428] dark:bg-[#1d1a15] dark:text-[#d8d2c4]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-1 px-3 pb-1 pt-[54px]">
        <button
          type="button"
          aria-label="返回"
          onClick={onBack}
          data-testid="peek-book-back"
          className="-ml-1 flex h-10 w-10 items-center justify-center rounded-full transition active:scale-90"
        >
          <ChevronLeft className="h-[23px] w-[23px]" strokeWidth={2.2} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-[15px] font-semibold">{book.title}</p>
          {data?.author && <p className="truncate text-[11px] opacity-60">{data.author} 著</p>}
        </div>
        <button
          type="button"
          aria-label="重新生成这本书的内容"
          onClick={() => void load(true)}
          className="-mr-1 flex h-10 w-10 items-center justify-center rounded-full transition active:scale-90"
        >
          <RefreshCw className={`h-[18px] w-[18px] opacity-70 ${loading ? 'animate-spin' : ''}`} strokeWidth={2} />
        </button>
      </div>

      {/* 正文 */}
      <div ref={bodyRef} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-6 pb-6" data-testid="peek-book-body">
        {loading ? (
          <div className="flex flex-col items-center gap-3 pt-24" aria-label="正在生成书的内容">
            <Loader2 className="h-7 w-7 animate-spin opacity-60" />
            <p className="text-[13.5px] opacity-70">正在翻开这本书…</p>
            <p className="text-[11.5px] opacity-45">第一次翻开要现排版，稍等一会儿</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-3 pt-24">
            <AlertCircle className="h-7 w-7 opacity-60" />
            <p className="px-8 text-center text-[13px] opacity-70">{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-full bg-[#3a3428]/10 px-5 py-2 text-[13px] font-medium dark:bg-white/10"
            >
              再试一次
            </button>
          </div>
        ) : !chapters.length ? (
          <div className="flex flex-col items-center gap-3 pt-24">
            <BookOpen className="h-7 w-7 opacity-50" />
            <p className="text-[13.5px] opacity-60">这本书没翻开成功</p>
          </div>
        ) : (
          <article className="font-serif">
            {data?.intro && chIdx === 0 && (
              <p className="mb-5 rounded-xl bg-[#3a3428]/[0.05] px-4 py-3 text-center text-[12.5px] leading-relaxed opacity-75 dark:bg-white/[0.05]">
                {data.intro}
              </p>
            )}
            <h2 className="mb-5 text-center text-[19px] font-bold tracking-wide">{cur.title}</h2>
            <div className="flex flex-col gap-4">
              {cur.paras.map((p, i) => (
                <p key={i} className="text-justify text-[16.5px] leading-[1.95] tracking-[0.01em]">
                  {p}
                </p>
              ))}
            </div>
            {last && (
              <div className="mt-8 rounded-2xl border border-dashed border-[#3a3428]/20 px-4 py-3 text-center dark:border-white/15">
                <p className="text-[12px] opacity-70">TA 也刚读到这儿</p>
                {progressLine && <p className="mt-1 text-[11px] opacity-45">{progressLine}</p>}
              </div>
            )}
            {!last && (
              <p className="pt-8 text-center text-[12px] opacity-40">—— 未完，翻到下一章 ——</p>
            )}
          </article>
        )}
      </div>

      {/* 底部章节导航 */}
      {!loading && !error && chapters.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#3a3428]/10 px-5 pb-[max(14px,env(safe-area-inset-bottom))] pt-2.5 dark:border-white/10">
          <button
            type="button"
            aria-label="上一章"
            disabled={chIdx === 0}
            onClick={() => setChIdx((i) => Math.max(0, i - 1))}
            className="rounded-full bg-[#3a3428]/[0.07] px-4 py-2 text-[13px] font-medium transition active:scale-95 disabled:opacity-30 dark:bg-white/[0.07]"
          >
            上一章
          </button>
          <span className="text-[12px] tabular-nums opacity-60">
            第 {chIdx + 1} / {chapters.length} 章
          </span>
          <button
            type="button"
            aria-label="下一章"
            disabled={last}
            onClick={() => setChIdx((i) => Math.min(chapters.length - 1, i + 1))}
            className="rounded-full bg-[#b3894d] px-4 py-2 text-[13px] font-medium text-white transition active:scale-95 disabled:opacity-30"
          >
            下一章
          </button>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 通话内容卡（把一通电话展开成对话记录；详情页内嵌用）
// ============================================================================

export function PeekCallLogCard({
  ctx,
  peer,
  call,
  onCall,
}: {
  ctx: PeekPageCtx;
  peer: PeekPeer;
  call: { kind: 'miss' | 'in' | 'out'; when: string };
  onCall?: () => void;
}) {
  const { charName, ownerName } = ctx;
  const [log, setLog] = useState<PeekCallLogData | null>(() =>
    kvGet<PeekCallLogData>(peekCallLogKey(ctx.contact.id, peer.name, call.when)),
  );
  const [loading, setLoading] = useState(!log);
  const [error, setError] = useState('');
  const triedRef = useRef(false);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      setError('');
      try {
        const d = await peekLiveCallLog({ contact: ctx.contact, charName, ownerName }, peer, call, force);
        setLog(d);
      } catch (err) {
        setError(err instanceof Error ? err.message : '还原失败');
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [peer.name, call.when, call.kind],
  );

  useEffect(() => {
    if (!log && !triedRef.current) {
      triedRef.current = true;
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="overflow-hidden rounded-[14px] bg-card ring-1 ring-border/60"
      data-testid="peek-call-log-card"
    >
      <div className="flex items-center gap-2 border-b border-border/50 bg-muted/40 px-3.5 py-2">
        <span className="text-[12px] font-semibold text-foreground">通话内容</span>
        {log?.dur && <span className="text-[11px] text-muted-foreground">· {log.dur}</span>}
        <span className="flex-1" />
        <button
          type="button"
          aria-label="换一段通话内容"
          onClick={() => void load(true)}
          className="flex items-center gap-1 rounded-full bg-foreground/[0.06] px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition active:scale-95"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} strokeWidth={2.2} />
          换内容
        </button>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-7 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在还原这通电话聊了什么…
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-2 px-4 py-6">
          <p className="text-center text-[12.5px] text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-full bg-foreground/[0.06] px-4 py-1.5 text-[12px] font-medium text-foreground"
          >
            再试一次
          </button>
        </div>
      ) : !log || log.lines.length === 0 ? (
        <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">这通电话没有留下内容</p>
      ) : (
        <div className="flex flex-col gap-2.5 px-3 py-3">
          {log.lines.map((ln, i) => (
            <div key={i} className={`flex ${ln.me ? 'justify-end' : 'justify-start'}`}>
              <p
                className={`max-w-[80%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-1.5 text-[13.5px] leading-relaxed ${
                  ln.me
                    ? 'rounded-br-[4px] bg-[#95EC69] text-black dark:bg-[#2E7B4F] dark:text-white'
                    : 'rounded-bl-[4px] bg-muted text-foreground'
                }`}
              >
                <span className="sr-only">{ln.me ? `${charName}说：` : `${peer.name}说：`}</span>
                {ln.text}
              </p>
            </div>
          ))}
          {onCall && (
            <button
              type="button"
              onClick={onCall}
              data-testid="peek-calllog-dial"
              className="mx-auto mt-1 flex items-center gap-1.5 rounded-full bg-[#34C759]/10 px-3.5 py-1.5 text-[12px] font-medium text-[#34C759] transition active:scale-95"
            >
              也替 TA 打给 {peer.name}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** 供详情页等地复用的小按钮行（打电话/发信息真入口） */
export function PeekActionButtons({
  onCall,
  onMessage,
  hint,
}: {
  onCall: (() => void) | null;
  onMessage: (() => void) | null;
  hint?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 pt-4">
      <div className="flex items-center justify-center gap-3">
        {onCall && (
          <button
            type="button"
            aria-label="打电话"
            onClick={onCall}
            data-testid="peek-detail-call"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#34C759]/12 ring-1 ring-[#34C759]/25 transition active:scale-90"
          >
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[#34C759] text-white">
              {/* 用一个简单的听筒图形 */}
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true">
                <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24 11.36 11.36 0 0 0 3.57.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.36 11.36 0 0 0 .57 3.57 1 1 0 0 1-.25 1.02z" />
              </svg>
            </span>
          </button>
        )}
        {onMessage && (
          <button
            type="button"
            aria-label="发信息"
            onClick={onMessage}
            data-testid="peek-detail-message"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#007AFF]/12 ring-1 ring-[#007AFF]/25 transition active:scale-90"
          >
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[#007AFF] text-white">
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true">
                <path d="M12 3c5.5 0 10 3.58 10 8 0 4.42-4.5 8-10 8-1.13 0-2.22-.15-3.24-.44L4 21l1.62-3.94C4.02 15.75 2 13.1 2 11c0-4.42 4.5-8 10-8z" />
              </svg>
            </span>
          </button>
        )}
      </div>
      {hint && <p className="text-center text-[11px] leading-relaxed text-muted-foreground/70">{hint}</p>}
    </div>
  );
}
