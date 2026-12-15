'use client';

/**
 * 「查手机」内容页组件集（v4.9.77）。
 *
 * 每个页面 = TA 手机里的一个 App：iOS 风格毛玻璃导航条（返回主屏 / 标题 / 换一批）+
 * 内容列表。全部是展示组件，数据由 PhonePeekApp 从内容包（LLM 生成 + kv 缓存）传入。
 * 相册页自带生图管线（配置了图像生成时逐张为 TA 生成真实照片，带锁脸参考图）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture, ArrowLeft, BatteryFull, CalendarDays, FileText, Heart, Image as ImageIcon,
  MessageCircle, MessageSquare, Music2, PhoneIncoming, PhoneMissed, PhoneOutgoing,
  RefreshCw, Signal,
} from 'lucide-react';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { peekAlbumKey, type PeekPack, type PeekSection } from '@/lib/phone-peek';
import { generateCharacterPhoto, imgGenConfigReady } from '@/lib/imggen';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { useSettings } from '@/lib/ios/store';
import { avatarFor, type ContactRecord } from '@/lib/contacts';

// ---------------- 视觉令牌（灰白毛玻璃，与 wish-list 同源） ----------------

const GLASS = 'border border-white/70 bg-white/70 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/50 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
/** 琥珀功能色（TA 侧点缀，非主按钮色） */
const AMBER_TXT = 'text-[#a17207] dark:text-[#ffd35c]';

export interface PeekPageCtx {
  /** 当前内容包 */
  pack: PeekPack;
  /** TA（被查看的联系人） */
  contact: ContactRecord;
  /** TA 的显示名 */
  charName: string;
  /** 机主名 */
  ownerName: string;
  /** 机主头像（微信「我们」页机主消息靠右展示用；null = 兜底剪影） */
  ownerAvatar: string | null;
  /** 「换一批」进行中（转圈禁点） */
  busySection: PeekSection | null;
  /** 换一批某段 */
  onRefresh: (section: PeekSection) => void;
  /** 返回 TA 的主屏 */
  onBack: () => void;
}

/** 真实聊天行（机主手机里存的那份记录；me=true 为机主发的） */
export interface RealChatLine {
  me: boolean;
  text: string;
  time: number;
}

// ---------------- 公共外壳 ----------------

/** iOS 风格内容页外壳：毛玻璃导航条（返回 / 标题 / 换一批）+ 滚动区 */
function PageShell({
  title, ctx, section, children, subline,
}: {
  title: string;
  ctx: PeekPageCtx;
  section: PeekSection;
  children: React.ReactNode;
  subline?: string;
}) {
  const busy = ctx.busySection === section;
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-gradient-to-b from-[#f6f5f2] to-[#eceae5] dark:from-[#1c1e22] dark:to-[#14161a]">
      <div className={`flex items-center gap-2 border-b border-black/5 px-3 pb-2.5 pt-2 ${INK}`}>
        <button
          type="button"
          onClick={ctx.onBack}
          className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[14px] font-medium text-[#b25c09] transition active:scale-95 dark:text-[#ffab40]"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2.4} />
          主屏幕
        </button>
        <div className="flex-1 truncate text-center text-[16px] font-semibold">{title}</div>
        <button
          type="button"
          aria-label={`换一批${title}`}
          disabled={busy}
          onClick={() => ctx.onRefresh(section)}
          className={`flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium ${AMBER_TXT} transition active:scale-95 disabled:opacity-50`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
          换一批
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        {subline ? <p className={`mb-2 text-center text-[11px] ${INK_SOFT}`}>{subline}</p> : null}
        {children}
      </div>
    </div>
  );
}

/** 空段提示卡 */
function EmptyHint({ text }: { text: string }) {
  return (
    <div className={`mt-10 rounded-2xl px-6 py-8 text-center text-[13px] ${GLASS_SOFT} ${INK_SOFT}`}>
      {text}
      <div className="mt-1 text-[11px]">点右上角「换一批」重新生成</div>
    </div>
  );
}

/** TA 头像（微信槽位优先） */
function useTaAvatar(contact: ContactRecord): string | null {
  return useMemo(() => avatarFor(contact, 'wx') ?? avatarFor(contact, 'chat') ?? contact.avatar, [contact]);
}

function TaAvatar({ contact, size, className = '' }: { contact: ContactRecord; size: number; className?: string }) {
  const src = useTaAvatar(contact);
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" className={`shrink-0 rounded-full object-cover ${className}`} style={{ width: size, height: size }} />;
  }
  return <DefaultAvatar size={size} className={`shrink-0 ${className}`} />;
}

// ---------------- 微信页 ----------------

const WX_KIND_COLOR = 'bg-[#a5c94f]';

/** 气泡（TA 手机视角：TA 自己的消息靠右绿泡，别人靠左白泡带头像） */
function WxBubble({
  me, text, avatar, name,
}: { me: boolean; text: string; avatar: React.ReactNode; name?: string }) {
  return (
    <div className={`flex w-full items-end gap-1.5 ${me ? 'justify-end' : 'justify-start'}`}>
      {!me && avatar}
      <div className={`max-w-[78%] ${me ? 'items-end' : 'items-start'} flex flex-col gap-0.5`}>
        {!me && name ? <span className="pl-1 text-[11px] font-semibold text-[#8a8f95]">{name}：</span> : null}
        <div
          className={`rounded-[14px] px-3 py-2 text-[14px] leading-relaxed shadow-sm ${me ? `${WX_KIND_COLOR} rounded-br-[4px] text-white` : `rounded-bl-[4px] bg-white text-[#1f2328]`}`}
        >
          {text}
        </div>
      </div>
      {me && avatar}
    </div>
  );
}

/** 微信：上方双 tab——「我们」＝机主手机里存的那份真实聊天；「TA 的好友」＝TA 与亲友的聊天（LLM 生成） */
export function PeekWxPage({ ctx, realMsgs, realSource }: { ctx: PeekPageCtx; realMsgs: RealChatLine[]; realSource: string }) {
  const [tab, setTab] = useState<'ours' | 'ta'>('ours');
  const { pack, contact, charName, ownerName, ownerAvatar } = ctx;
  const taAvatarEl = <TaAvatar contact={contact} size={34} />;
  const meAvatarEl = ownerAvatar ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={ownerAvatar} alt="" className="shrink-0 rounded-full object-cover" style={{ width: 34, height: 34 }} />
  ) : (
    <DefaultAvatar size={34} className="shrink-0" />
  );

  return (
    <PageShell
      title="微信"
      ctx={ctx}
      section="wxChats"
      subline={tab === 'ours' ? `这是机主手机里存的那份真实聊天记录（${realSource}）` : `${charName}手机里的其他聊天`}
    >
      <div className={`mb-3 flex gap-2 ${INK}`}>
        {([['ours', `我们（${realMsgs.length}）`], ['ta', `TA 的好友（${pack.wxChats.length}）`]] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`flex-1 rounded-full py-1.5 text-[13px] font-medium transition active:scale-95 ${tab === k ? `${GLASS} ${INK} shadow-sm` : `${GLASS_SOFT} ${INK_SOFT}`}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'ours' ? (
        realMsgs.length === 0 ? (
          <EmptyHint text={`你们还没有聊过天，${realSource}里没有存下记录`} />
        ) : (
          <div className="flex flex-col gap-2.5">
            {realMsgs.map((m, i) => (
              m.me ? (
                <WxBubble key={i} me={false} text={m.text} avatar={meAvatarEl} name={ownerName || '机主'} />
              ) : (
                <WxBubble key={i} me text={m.text} avatar={taAvatarEl} />
              )
            ))}
            <p className="mt-1 text-center text-[11px] text-[#9aa0a6]">
              ↑ 保存在 {charName} 手机里的真实记录 · {charName} 发的在右边
            </p>
          </div>
        )
      ) : (
        pack.wxChats.length === 0 ? (
          <EmptyHint text="还没翻到 TA 的其他聊天" />
        ) : (
          <div className="flex flex-col gap-4">
            {pack.wxChats.map((chat, ci) => (
              <div key={ci} className={`rounded-2xl p-3 ${GLASS_SOFT}`}>
                <div className={`mb-2 flex items-center gap-2 text-[13px] ${INK}`}>
                  <span className="text-[15px]">{chat.peer}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] ${GLASS} ${INK_SOFT}`}>{chat.relation}</span>
                </div>
                <div className="flex flex-col gap-2">
                  {chat.lines.map((ln, li) => (
                    <WxBubble
                      key={li}
                      me={ln.me}
                      text={ln.text}
                      avatar={ln.me ? taAvatarEl : <DefaultAvatar size={34} />}
                      name={ln.me ? undefined : chat.peer}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </PageShell>
  );
}

// ---------------- 朋友圈页 ----------------

export function PeekMomentsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, contact, charName } = ctx;
  return (
    <PageShell title="朋友圈" ctx={ctx} section="moments" subline={`${charName}最近发的动态`}>
      {pack.moments.length === 0 ? (
        <EmptyHint text="TA 最近没发朋友圈" />
      ) : (
        <div className="flex flex-col gap-3">
          {pack.moments.map((m, i) => (
            <article key={i} className={`rounded-2xl p-3.5 ${GLASS_SOFT}`}>
              <div className="flex items-start gap-2.5">
                <TaAvatar contact={contact} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-[#5f7ac2]">{charName}</span>
                    <span className="text-[11px] text-[#9aa0a6]">{m.when}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#1f2328]">{m.text}</p>
                  {(m.likes.length > 0 || m.comments.length > 0) && (
                    <div className="mt-2 rounded-xl bg-black/[0.04] px-2.5 py-1.5 text-[12px] leading-relaxed text-[#6b7178]">
                      {m.likes.length > 0 && <div>♡ {m.likes.join('、')}</div>}
                      {m.comments.map((c, ci) => (
                        <div key={ci}>
                          <span className="font-medium text-[#5f7ac2]">{c.name}</span>：{c.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 相册页（生图管线） ----------------

/** desc 哈希 → 稳定 emoji 占位图案 */
function emojiOf(desc: string): string {
  const pool = ['🌇', '🍜', '🐈', '🌷', '🌙', '🍰', '📸', '🍂', '🧋', '☀️', '🐾', '🕯️'];
  let h = 0;
  for (let i = 0; i < desc.length; i++) h = (h * 31 + desc.charCodeAt(i)) >>> 0;
  return pool[h % pool.length];
}

/** 暖色系占位渐变（按 desc 哈希稳定取一档；无蓝靛） */
const GRADS = [
  'linear-gradient(135deg,#f6d9c0,#e8a87c)', 'linear-gradient(135deg,#f7c8c8,#e8a2b8)',
  'linear-gradient(135deg,#f5e3b8,#dfb56a)', 'linear-gradient(135deg,#d8e6c8,#a3c293)',
  'linear-gradient(135deg,#f0e0d2,#c9b295)', 'linear-gradient(135deg,#f9d7b8,#e8926e)',
];

export function PeekAlbumPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, contact } = ctx;
  const cfg = useSettings((s) => s.imgGenConfig);
  const canGen = cfg.enabled && imgGenConfigReady(cfg);
  const fingerprint = useMemo(() => pack.album.map((a) => a.desc).join('¦'), [pack.album]);
  const [imgs, setImgs] = useState<(string | null)[]>([]);
  const [trying, setTrying] = useState(false);
  const runRef = useRef('');

  const loadCache = useCallback(() => {
    const cached = kvGet<{ fp: string; imgs: (string | null)[] } | null>(peekAlbumKey(contact.id));
    if (cached && cached.fp === fingerprint && Array.isArray(cached.imgs)) {
      setImgs(cached.imgs);
      return cached.imgs;
    }
    setImgs(pack.album.map(() => null));
    return null;
  }, [contact.id, fingerprint, pack.album]);

  // 缓存命中 / 重置（fingerprint 随「换一批」变化，旧图自动作废）
  useEffect(() => {
    runRef.current = fingerprint;
    loadCache();
  }, [loadCache]);

  // 生图管线：逐张串行生成（不阻塞 UI；150s 客户端超时由 imggen 层兜底）
  useEffect(() => {
    if (!canGen || trying) return;
    if (runRef.current !== fingerprint) return;
    const idx = imgs.findIndex((x) => x == null);
    if (idx < 0 || idx >= pack.album.length) return;
    let alive = true;
    setTrying(true);
    (async () => {
      const photo = pack.album[idx];
      try {
        const r = await generateCharacterPhoto({
          cfg,
          contactId: contact.id,
          desc: `${photo.desc}，手机随手拍的生活照片，真实自然`,
          charName: ctx.charName,
        });
        if (!alive || runRef.current !== fingerprint) return;
        const next = [...imgs];
        next[idx] = r.src;
        setImgs(next);
        kvSet(peekAlbumKey(contact.id), { fp: fingerprint, imgs: next });
      } catch {
        if (!alive || runRef.current !== fingerprint) return;
        const next = [...imgs];
        next[idx] = '__failed__';
        setImgs(next);
        kvSet(peekAlbumKey(contact.id), { fp: fingerprint, imgs: next });
      } finally {
        if (alive) setTrying(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canGen, trying, imgs, fingerprint]);

  if (pack.album.length === 0) return <PageShell title="相册" ctx={ctx} section="album"><EmptyHint text="相册是空的" /></PageShell>;

  return (
    <PageShell title="相册" ctx={ctx} section="album">
      {!canGen && (
        <div className={`mb-3 rounded-xl px-3 py-2 text-[11px] leading-relaxed ${GLASS_SOFT} ${INK_SOFT}`}>
          在「设置 → 图像生成」配置好生图后，AI 能按这些描述真的画出 TA 的照片；现在先看照片描述
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        {pack.album.map((p, i) => {
          const src = imgs[i];
          const failed = src === '__failed__';
          return (
            <figure key={i} className={`overflow-hidden rounded-2xl ${GLASS}`}>
              {src && src !== '__failed__' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={src} alt={p.title} className="aspect-square w-full object-cover" />
              ) : (
                <div className="relative flex aspect-square w-full items-center justify-center" style={{ background: GRADS[i % GRADS.length] }}>
                  <span className={failed ? 'text-5xl opacity-80' : 'animate-pulse text-5xl'}>{failed ? emojiOf(p.desc) : '📷'}</span>
                  {failed && <span className="absolute bottom-1.5 right-2 text-[10px] text-white/80">生成失败</span>}
                </div>
              )}
              <figcaption className="px-2.5 py-2">
                <div className="text-[12.5px] font-semibold text-[#22262b] dark:text-[#e8eaec]">{p.title}</div>
                <div className="mt-0.5 line-clamp-3 text-[11px] leading-relaxed text-[#7b828a]">{p.desc}</div>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </PageShell>
  );
}

// ---------------- 备忘录页 ----------------

export function PeekNotesPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  return (
    <PageShell title="备忘录" ctx={ctx} section="notes">
      {pack.notes.length === 0 ? (
        <EmptyHint text="TA 没记什么东西" />
      ) : (
        <div className="flex flex-col gap-2.5">
          {pack.notes.map((n, i) => (
            <article key={i} className="rounded-2xl border-l-4 border-[#f2cf66] bg-[#fdf9ea] p-3.5 shadow-sm dark:border-[#8a7433] dark:bg-[#2c2a1e]">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-[#3d3a1f] dark:text-[#efe9c8]">{n.title}</h3>
                {n.when ? <span className="text-[11px] text-[#a09a77] dark:text-[#9c9470]">{n.when}</span> : null}
              </div>
              <p className="mt-1.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[#57513a] dark:text-[#d8d2b4]">{n.text}</p>
            </article>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 日历页 ----------------

const TAG_TONE: Record<string, string> = {
  约会: 'bg-[#f7c8c8] text-[#a24545]',
  纪念日: 'bg-[#f5dcb8] text-[#a17207]',
  工作: 'bg-[#d8e0e6] text-[#4a6470]',
  生活: 'bg-[#d8e6c8] text-[#4a7048]',
};

export function PeekEventsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  return (
    <PageShell title="日历" ctx={ctx} section="events" subline="TA 最近的日程">
      {pack.events.length === 0 ? (
        <EmptyHint text="日程是空的" />
      ) : (
        <div className="flex flex-col gap-2.5">
          {pack.events.map((e, i) => (
            <div key={i} className={`flex items-center gap-3 rounded-2xl p-3.5 ${GLASS_SOFT}`}>
              <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl bg-white shadow-sm dark:bg-white/10">
                <CalendarDays className="h-4 w-4 text-[#d24545]" strokeWidth={2.2} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-[#22262b] dark:text-[#e8eaec]">{e.what}</p>
                <p className="mt-0.5 text-[12px] text-[#7b828a]">{e.when}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${TAG_TONE[e.tag] ?? TAG_TONE['生活']}`}>{e.tag}</span>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 音乐页 ----------------

export function PeekSongsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  return (
    <PageShell title="最近播放" ctx={ctx} section="songs" subline="TA 的最近播放列表">
      {pack.songs.length === 0 ? (
        <EmptyHint text="TA 最近没听歌" />
      ) : (
        <div className={`flex flex-col gap-1 rounded-2xl p-1.5 ${GLASS_SOFT}`}>
          {pack.songs.map((s, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition hover:bg-white/60 dark:hover:bg-white/10">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#f08a8a] to-[#e8619c] shadow-sm">
                <Music2 className="h-4 w-4 text-white" strokeWidth={2.2} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-[#22262b] dark:text-[#e8eaec]">{s.song}</p>
                <p className="truncate text-[12px] text-[#7b828a]">{s.artist}</p>
              </div>
              <span className="shrink-0 text-[12px] text-[#b0b5bb]">{String(i + 1).padStart(2, '0')}</span>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 短信页 ----------------

export function PeekSmsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  return (
    <PageShell title="短信" ctx={ctx} section="sms">
      {pack.sms.length === 0 ? (
        <EmptyHint text="收件箱是空的" />
      ) : (
        <div className="flex flex-col gap-2">
          {pack.sms.map((s, i) => (
            <div key={i} className={`rounded-2xl p-3.5 ${GLASS_SOFT}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13.5px] font-semibold text-[#22262b] dark:text-[#e8eaec]">{s.from}</span>
                {s.when ? <span className="shrink-0 text-[11px] text-[#9aa0a6]">{s.when}</span> : null}
              </div>
              <p className="mt-1 break-words text-[13px] leading-relaxed text-[#5b6167] dark:text-[#a8adb2]">{s.text}</p>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 通话记录页 ----------------

export function PeekCallsPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack } = ctx;
  const iconOf = (kind: 'miss' | 'in' | 'out') =>
    kind === 'miss' ? <PhoneMissed className="h-4 w-4 text-[#d24545]" strokeWidth={2.2} />
      : kind === 'in' ? <PhoneIncoming className="h-4 w-4 text-[#3e8e5a]" strokeWidth={2.2} />
        : <PhoneOutgoing className="h-4 w-4 text-[#7b828a]" strokeWidth={2.2} />;
  const labelOf = (kind: 'miss' | 'in' | 'out') => (kind === 'miss' ? '未接来电' : kind === 'in' ? '呼入' : '呼出');
  return (
    <PageShell title="通话记录" ctx={ctx} section="calls">
      {pack.calls.length === 0 ? (
        <EmptyHint text="没有通话记录" />
      ) : (
        <div className="flex flex-col gap-1.5">
          {pack.calls.map((c, i) => (
            <div key={i} className={`flex items-center gap-3 rounded-2xl p-3 ${GLASS_SOFT}`}>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white shadow-sm dark:bg-white/10">
                {iconOf(c.kind)}
              </div>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-[14.5px] font-medium ${c.kind === 'miss' ? 'text-[#d24545]' : 'text-[#22262b] dark:text-[#e8eaec]'}`}>{c.name}</p>
                <p className="text-[12px] text-[#9aa0a6]">{labelOf(c.kind)}</p>
              </div>
              <span className="shrink-0 text-[12px] text-[#9aa0a6]">{c.when}</span>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}

// ---------------- 设置 / 关于 TA 的手机页（彩蛋） ----------------

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
      <span className="text-[13.5px] text-[#5b6167] dark:text-[#a8adb2]">{label}</span>
      <span className="min-w-0 truncate text-[13.5px] font-medium text-[#22262b] dark:text-[#e8eaec]">{value}</span>
    </div>
  );
}

export function PeekSecretPage({ ctx }: { ctx: PeekPageCtx }) {
  const { pack, charName, ownerName } = ctx;
  const d = pack.device;
  return (
    <PageShell title="关于 TA 的手机" ctx={ctx} section="secret">
      <div className={`mb-3 flex items-center gap-2 rounded-2xl px-3.5 py-3 ${GLASS}`}>
        <Signal className="h-4 w-4 text-[#8a8f95]" strokeWidth={2.2} />
        <span className="text-[13px] font-medium text-[#22262b] dark:text-[#e8eaec]">{d.carrier}</span>
        <span className="ml-auto flex items-center gap-1.5 text-[12.5px] text-[#5b6167] dark:text-[#a8adb2]">
          <BatteryFull className="h-4 w-4 text-[#3e8e5a]" strokeWidth={2.2} />
          {d.battery}%
        </span>
      </div>

      <div className={`mb-3 divide-y divide-black/5 overflow-hidden rounded-2xl ${GLASS_SOFT}`}>
        <InfoRow label="机型" value={d.model} />
        <InfoRow label="壁纸" value={d.wallpaper} />
        {d.storage ? <InfoRow label="存储空间" value={d.storage} /> : null}
        <InfoRow label="电量" value={`${d.battery}%`} />
        {pack.remark ? <InfoRow label={`给${ownerName || '机主'}的备注`} value={pack.remark} /> : null}
      </div>

      {pack.secret ? (
        <div className="relative overflow-hidden rounded-2xl border border-[#f2c1c1] bg-gradient-to-br from-[#fdf1f1] to-[#fbe4e4] p-4 shadow-sm dark:border-[#5c3535] dark:from-[#332323] dark:to-[#2b1c1c]">
          <div className="flex items-center gap-2">
            <Heart className="h-4 w-4 fill-[#e8617c] text-[#e8617c]" />
            <span className="text-[13px] font-semibold text-[#a2454f] dark:text-[#f0b8c0]">TA 藏在手机里的心里话</span>
          </div>
          <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-[#7a3b44] dark:text-[#e8cbd0]">{pack.secret}</p>
          <p className="mt-2 text-right text-[11px] text-[#c49aa0] dark:text-[#7a5a60]">—— {charName}</p>
        </div>
      ) : (
        <EmptyHint text="TA 没藏什么心里话（点右上角换一批试试）" />
      )}

      <p className="mt-4 text-center text-[11px] leading-relaxed text-[#b0b5bb]">
        内容由 AI 按 {charName} 的人设与你们的记忆生成 · 仅供娱乐
      </p>
    </PageShell>
  );
}

