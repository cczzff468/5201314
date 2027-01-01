/**
 * 牌桌右侧聊天抽屉（v4.9.124 机主令「在右下角添加一个信息按钮，点击出现一个抽屉面板可以聊天，
 * 是左右的抽屉面板，不是上下的」）：大富翁 / 飞行棋共用。
 * - SideChatFab：右下角圆形「信息」按钮（带未读角标）
 * - SideChatDrawer：从右边缘滑入的面板（遮罩点击关闭），内含气泡列表 + 输入框
 * - ChatBubbleList：气泡渲染（我的靠右绿底 / 其他人靠左白底带头像名字 / 系统行居中）
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronRight, MessageCircle, Send } from 'lucide-react';

export interface SideChatLine {
  id: string;
  name: string;
  text: string;
  system?: boolean;
  me?: boolean;
  avatar?: string | null;
}

export function ChatBubbleList({ lines, empty, theme = 'paper', testid = 'side-chat-log' }: { lines: SideChatLine[]; empty: string; theme?: 'paper' | 'night'; testid?: string }) {
  const night = theme === 'night';
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [lines.length]);
  const Av = ({ src, name, me }: { src?: string | null; name: string; me?: boolean }) => (
    src ? <img src={src} alt="" className={`h-6 w-6 shrink-0 rounded-full object-cover ${night ? 'ring-2 ring-white/70' : 'ring-1 ring-[#2b2620]/20'}`} />
      : <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[9px] font-black ${me ? 'bg-[#C6D97E] text-[#2b2620]' : night ? 'bg-[#4FB3F0] text-white' : 'bg-[#C6D97E] text-[#2b2620]'}`}>{(name || '友').slice(0, 1)}</span>
  );
  return (
    <div ref={ref} className={`no-scrollbar min-h-0 flex-1 overflow-y-auto px-2.5 py-2 ${night ? '' : ''}`} data-testid={testid}>
      {lines.length === 0 && <p className={`py-6 text-center text-[11px] font-bold ${night ? 'text-white/45' : 'text-[#2b2620]/35'}`}>{empty}</p>}
      {lines.slice(-60).map((m) => m.system ? (
        <p key={m.id} className={`my-[3px] text-center text-[10px] font-bold leading-snug ${night ? 'text-[#F9CB3B]/80' : 'text-[#A0522D]/60'}`}>{m.text}</p>
      ) : m.me ? (
        <div key={m.id} className="my-[5px] flex items-end justify-end gap-1.5">
          <span className={`max-w-[78%] whitespace-pre-wrap rounded-2xl rounded-br-[6px] px-2.5 py-[5px] text-[12.5px] font-bold leading-snug ${night ? 'bg-[#4ECB8D] text-[#0F2A1A]' : 'bg-[#95EC69] text-[#2b2620]'}`} data-testid="side-chat-mine">{m.text}</span>
          <Av src={m.avatar} name={m.name} me />
        </div>
      ) : (
        <div key={m.id} className="my-[5px] flex items-end gap-1.5">
          <Av src={m.avatar} name={m.name} />
          <span className="flex max-w-[78%] flex-col items-start">
            <span className={`mb-[2px] text-[9.5px] font-bold leading-none ${night ? 'text-white/55' : 'text-[#2b2620]/45'}`}>{m.name}</span>
            <span className={`whitespace-pre-wrap rounded-2xl rounded-bl-[6px] px-2.5 py-[5px] text-[12.5px] font-bold leading-snug ${night ? 'bg-white text-[#1E3E92]' : 'border border-[#2b2620]/10 bg-white text-[#2b2620]'}`}>{m.text}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function SideChatFab({ unread, onClick, open, label = '牌桌聊天', testid = 'side-chat-fab', night = false, bottom = 14 }: { unread: number; onClick: () => void; open: boolean; label?: string; testid?: string; night?: boolean; bottom?: number }) {
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={label}
      onClick={onClick}
      style={{ bottom }}
      className={`pointer-events-auto absolute right-3 z-[38] grid h-11 w-11 place-items-center rounded-full shadow-[0_4px_12px_rgba(0,0,0,0.3)] transition active:scale-95 ${open ? 'opacity-0 pointer-events-none' : ''} ${night ? 'bg-white text-[#2A6FD6]' : 'bg-[#F5C86E] text-[#5b4212] ring-2 ring-white'}`}
    >
      <MessageCircle className="h-5 w-5" strokeWidth={2.4} />
      {unread > 0 && <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#F65E5E] px-1 text-[10px] font-black text-white ring-2 ring-white" data-testid="side-chat-unread">{unread > 9 ? '9+' : unread}</span>}
    </button>
  );
}

export function SideChatDrawer({ open, onClose, lines, input, onInput, onSend, title = '牌桌聊天', theme = 'paper', testidPrefix = 'side', placeholder = '说两句…' }: {
  open: boolean; onClose: () => void; lines: SideChatLine[]; input: string; onInput: (v: string) => void; onSend: () => void;
  title?: string; theme?: 'paper' | 'night'; testidPrefix?: string; placeholder?: string;
}) {
  const night = theme === 'night';
  if (!open) return null;
  return (
    <div className="absolute inset-0 z-[40]" data-testid={`${testidPrefix}-chat-drawer`}>
      <div className="absolute inset-0 bg-black/35" onClick={onClose} />
      <div data-testid={`${testidPrefix}-chat-panel`} className={`side-chat-in absolute bottom-0 right-0 top-0 flex w-[82%] max-w-[340px] flex-col shadow-[-8px_0_24px_rgba(0,0,0,0.25)] ${night ? 'bg-[#17307E] text-white ring-1 ring-white/15' : 'bg-[#FAF7EE] text-[#2b2620]'}`} style={{ paddingTop: 'max(54px, env(safe-area-inset-top))' }}>
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2">
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${night ? 'bg-white/15' : 'bg-[#F5C86E]/60'}`}><MessageCircle className="h-4 w-4" strokeWidth={2.4} /></span>
          <p className="min-w-0 flex-1 truncate text-[14px] font-black">{title}<span className={`ml-1.5 text-[10px] font-black ${night ? 'text-white/50' : 'text-[#2b2620]/45'}`}>{lines.filter((l) => !l.system).length} 条</span></p>
          <button type="button" aria-label="收起聊天" data-testid={`${testidPrefix}-chat-close`} onClick={onClose} className={`grid h-8 w-8 shrink-0 place-items-center rounded-full active:scale-95 ${night ? 'bg-white/15' : 'bg-white ring-1 ring-[#2b2620]/15'}`}><ChevronRight className="h-4 w-4" strokeWidth={2.6} /></button>
        </div>
        <div className={`mx-2 h-px shrink-0 ${night ? 'bg-white/10' : 'bg-[#2b2620]/8'}`} />
        <ChatBubbleList lines={lines} empty="牌桌聊天——说两句激将一下" theme={night ? 'night' : 'paper'} testid={`${testidPrefix}-drawer-log`} />
        <div className={`flex shrink-0 gap-1.5 px-2.5 pb-[max(10px,env(safe-area-inset-bottom))] pt-2 ${night ? '' : 'border-t border-[#2b2620]/8'}`}>
          <input
            value={input}
            data-testid={`${testidPrefix}-chat-input`}
            onChange={(e) => onInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && input.trim()) onSend(); }}
            placeholder={placeholder}
            className={`min-w-0 flex-1 rounded-full px-3 py-[7px] text-[12.5px] font-bold outline-none ${night ? 'bg-white/15 text-white placeholder:text-white/40' : 'border border-[#2b2620]/15 bg-white placeholder:text-[#2b2620]/30'}`}
          />
          <button type="button" aria-label="发送" data-testid={`${testidPrefix}-chat-send`} onClick={onSend} disabled={!input.trim()} className={`grid h-8 w-9 shrink-0 place-items-center rounded-full transition active:scale-90 disabled:opacity-40 ${night ? 'bg-[#F9CB3B] text-[#5b4212]' : 'border border-[#2b2620]/20 bg-[#F5C86E]'}`}><Send className="h-3.5 w-3.5" strokeWidth={2.4} /></button>
        </div>
      </div>
    </div>
  );
}

/** 右侧抽屉滑入动画 */
export const SIDE_CHAT_CSS = `
@keyframes side-chat-in-kf { from { transform: translateX(100%); } to { transform: translateX(0); } }
.side-chat-in { animation: side-chat-in-kf 0.24s cubic-bezier(.2,.8,.2,1) both; }
`;

/**
 * 整套：右下角信息按钮 + 右侧抽屉（自带开合状态与未读计数）。
 * 未读 = 关闭期间新进来的非系统消息条数；打开即清零。
 */
export function GameSideChat({ lines, input, onInput, onSend, theme = 'paper', testidPrefix = 'side', title = '牌桌聊天', placeholder = '说两句…', fabLabel, fabBottom = 14 }: {
  lines: SideChatLine[]; input: string; onInput: (v: string) => void; onSend: () => void;
  theme?: 'paper' | 'night'; testidPrefix?: string; title?: string; placeholder?: string; fabLabel?: string;
  /** 信息按钮离底部的距离（px）：避开底部的操作按钮 */
  fabBottom?: number;
}) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const seen = useRef(lines.filter((l) => !l.system).length);
  useEffect(() => {
    const n = lines.filter((l) => !l.system).length;
    if (open) { seen.current = n; return; }
    if (n > seen.current) setUnread((u) => u + (n - seen.current));
    else setUnread(0);
    seen.current = n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, open]);
  useEffect(() => { if (open) setUnread(0); }, [open]);
  return (
    <>
      <SideChatFab unread={unread} open={open} onClick={() => setOpen(true)} night={theme === 'night'} testid={`${testidPrefix}-chat-toggle`} label={fabLabel ?? title} bottom={fabBottom} />
      <SideChatDrawer open={open} onClose={() => setOpen(false)} lines={lines} input={input} onInput={onInput} onSend={() => { onSend(); }} theme={theme} testidPrefix={testidPrefix} title={title} placeholder={placeholder} />
    </>
  );
}
