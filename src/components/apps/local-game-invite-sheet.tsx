'use client';

/**
 * 新游戏（海龟汤/成语接龙）的「邀请好友」弹层：
 * 列出微信里的 AI 好友 → 点一位 → 往该会话落一张专属卡面的邀请卡
 * （appendLocalGameCard；kind='turtlesoup'/'idiom' 两款本地新游戏，
 * 点聊天里的卡直接打开对应游戏 App）。
 */
import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { appendLocalGameCard } from '@/lib/games/game-invite';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { displayNameOf } from '@/lib/contacts';
import { AvatarImg } from './online/bubbles';

export interface InviteContact {
  id: string;
  name: string;
  avatar?: string;
}

export function LocalGameInviteSheet({
  open, onClose, gameKind, inviteNote, onToast,
}: {
  open: boolean;
  onClose: () => void;
  gameKind: 'turtlesoup' | 'idiom' | 'wordcards-local';
  /** 卡片邀请语（随游戏变化的口吻） */
  inviteNote: string;
  onToast: (m: string) => void;
}) {
  const [contacts, setContacts] = useState<InviteContact[]>([]);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void (async () => {
      try {
        const list = await listContactsFor('wx');
        setContacts(list.filter((c) => c.kind === 'char' || c.kind === 'npc').map((c) => ({ id: c.id, name: displayNameOf(c), avatar: c.avatar ?? undefined })));
      } catch {
        setContacts([]);
      }
    })();
  }, [open]);

  if (!open) return null;
  const gameName = gameKind === 'turtlesoup' ? '海龟汤' : '成语接龙';

  const send = (c: InviteContact): void => {
    if (sending) return;
    setSending(c.id);
    try {
      appendLocalGameCard('wx', c.id, {
        gameKind, roomId: null, contactId: c.id,
        fromName: '我', note: inviteNote, cardType: 'invite', mine: true, toName: c.name,
      });
      onToast(`已把${gameName}邀请卡发给 ${c.name}`);
    } catch {
      onToast('邀请卡发送失败了');
    }
    window.setTimeout(() => {
      setSending(null);
      onClose();
    }, 260);
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/45 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="max-h-[62vh] w-full max-w-[420px] rounded-t-3xl bg-[#1c2540] px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-4 ring-1 ring-white/15"
        onClick={(e) => e.stopPropagation()}
        data-testid="local-invite-sheet"
      >
        <div className="flex items-center justify-between">
          <p className="text-[15px] font-black text-white">邀请好友玩{gameName}</p>
          <button type="button" aria-label="关闭邀请面板" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full bg-white/10 text-white/70 transition active:scale-95">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-[11px] text-white/55">点一位好友，把邀请卡发进你们的聊天里</p>
        <div className="no-scrollbar mt-3 max-h-[44vh] overflow-y-auto">
          {contacts.length === 0 ? (
            <p className="py-8 text-center text-[12.5px] text-white/50">还没有可以邀请的 AI 好友<br />去联系人里添加一位吧</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {contacts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  data-testid={`local-invite-${c.id.slice(0, 8)}`}
                  onClick={() => send(c)}
                  disabled={sending !== null}
                  className="flex items-center gap-3 rounded-2xl bg-white/8 px-3 py-2.5 text-left ring-1 ring-white/10 transition active:scale-[0.98] disabled:opacity-50"
                >
                  <AvatarImg src={c.avatar} name={c.name} size={40} shape="circle" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-white/90">{c.name}</span>
                  <span className="shrink-0 rounded-full bg-[#4c7ec7]/60 px-3 py-1 text-[11px] font-bold text-white">
                    {sending === c.id ? '发送中…' : '发卡'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** 海龟汤侧的薄壳（固定邀请语集合） */
export function SoupInviteSheet({ open, onClose, onToast }: { open: boolean; onClose: () => void; onToast: (m: string) => void }) {
  const note = useCallback(() => {
    const pool = [
      '这锅汤很上头，来一起猜汤底？点卡片直接开玩！',
      '一道细思极恐的汤面等你来揭——点卡片进来喝汤！',
      '我这边锅都端上桌了，就差你这一勺——点卡开喝！',
    ];
    return pool[Math.floor(Math.random() * pool.length)];
  }, []);
  return <LocalGameInviteSheet open={open} onClose={onClose} gameKind="turtlesoup" inviteNote={note()} onToast={onToast} />;
}

/** 成语接龙侧的薄壳 */
export function IdiomInviteSheet({ open, onClose, onToast }: { open: boolean; onClose: () => void; onToast: (m: string) => void }) {
  const note = useCallback(() => {
    const pool = [
      '来跟我接一局成语？看谁的词库更厚——点卡片开局！',
      '我出了个「一」字头，接得上吗？点卡片来战！',
      '成语接龙房间开好了，就等你来连击——点卡进！',
    ];
    return pool[Math.floor(Math.random() * pool.length)];
  }, []);
  return <LocalGameInviteSheet open={open} onClose={onClose} gameKind="idiom" inviteNote={note()} onToast={onToast} />;
}

/** 词卡组句侧的薄壳（v4.9.107 机主令「词卡邀请卡」） */
export function WordCardsInviteSheet({ open, onClose, onToast }: { open: () => void | boolean; onClose: () => void; onToast: (m: string) => void } & { open: boolean }) {
  const note = useCallback(() => {
    const pool = [
      '一起玩词卡组句吗？拼字成句、大家投票，点卡片进来！',
      '我开好牌桌了，就差你来拼一句封神——点卡开局！',
      '一人拼句全桌投票，超欢乐！点卡片来一起玩~',
    ];
    return pool[Math.floor(Math.random() * pool.length)];
  }, []);
  return <LocalGameInviteSheet open={open} onClose={onClose} gameKind="wordcards-local" inviteNote={note()} onToast={onToast} />;
}
