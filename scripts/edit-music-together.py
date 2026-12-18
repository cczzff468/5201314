# -*- coding: utf-8 -*-
# v4.9.94 音乐一起听双视图重构（机主令「和机主一样的，底部两个tab，一个一起听，一个聊天」）：
# 用行号区间替换 owner-pages-d.tsx 里的 PeekTogetherPlayer 整个函数。
import io

P = '/home/z/my-project/src/components/apps/phone-peek/owner-pages-d.tsx'

OLD_START = 'function PeekTogetherPlayer('
END_MARK = '// TA 的音乐 App 主页（四 tab + 播放页 + 歌单页 + 迷你条）'

NEW = '''function PeekTogetherPlayer({ ctx, onBack, onToast }: { ctx: PeekPageCtx; onBack: () => void; onToast: (m: string) => void }) {
  const { tg, current, playing, position, duration } = useTogetherWith(ctx);
  const taAvatar = useTaAvatar(ctx.contact);
  const msgs = useMusic((s) => s.togetherMsgs);
  /* v4.9.94 机主令「我想要那种和机主一样的，底部两个tab，一个一起听，一个聊天」：
   * 与机主音乐 App 同口径——进入默认显示一起听（音乐）视图，点右侧聊天图标切聊天视图；
   * 底部常驻「一起听 | 聊天」双 tab 胶囊（机主 modeCapsule 同款样式）。 */
  const [view, setView] = useState<'together' | 'chat'>('together');
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, view]);
  if (!tg) return null;
  const name = current?.name ?? '';
  const artist = current ? songArtistText(current) : '';
  /** 真封面（网易云）→ TA 头像 → 暖色渐变（盘标三层兜底，与播放页同口径） */
  const cover = current ? songCover(current) : '';
  const durSec = duration > 0 ? duration : current ? Math.max(1, songDurationMs(current) / 1000) : 0;
  const pct = durSec > 0 ? Math.min(100, ((position ?? 0) / durSec) * 100) : 0;

  /** 替 TA 在一起听里说话：真落进会话（机主手机同步看到；联机房间以机主端为准） */
  const sendDraft = () => {
    const t = draft.trim();
    if (!t) return;
    if (tg.online) {
      onToast('联机房间以机主的手机为准');
      return;
    }
    try {
      useMusic.setState((s) => ({
        togetherMsgs: [...s.togetherMsgs, { id: `pk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, role: 'peer', text: t, time: Date.now() }],
      }));
      setDraft('');
      try {
        pushPeekAction(ctx.contact.id, `在你们的一起听里替TA发了一条消息：“${t}”`);
      } catch { /* 日志失败不阻塞 */ }
    } catch {
      onToast('没发出去，再试一次');
    }
  };

  const Av = ({ src }: { src: string | null }) =>
    src ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" draggable={false} className="h-9 w-9 shrink-0 rounded-full object-cover" />
    ) : (
      <DefaultAvatar size={36} />
    );

  /* 底部双 tab 胶囊（机主 modeCapsule 同款：白10%底 + 圆角10 + 白25%选中态；
   * 左右各留 8x8 占位对齐机主布局——机主右侧是歌曲面板三个点，TA 这边没有面板就留白） */
  const tabs = (
    <div className="flex shrink-0 items-center justify-between px-6 pb-4 pt-1">
      <span className="h-8 w-8 shrink-0" aria-hidden="true" />
      <div className="flex items-center gap-1 rounded-[10px] bg-white/10 p-1">
        <button
          type="button"
          onClick={() => setView('together')}
          data-testid="peek-music-tg-tab-together"
          aria-label="一起听视图"
          className={`flex h-8 w-11 items-center justify-center rounded-[6px] transition ${
            view === 'together' ? 'bg-white/25 text-white' : 'text-white/55'
          }`}
        >
          <Music2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setView('chat')}
          data-testid="peek-music-tg-tab-chat"
          aria-label="聊天视图"
          className={`flex h-8 w-11 items-center justify-center rounded-[6px] transition ${
            view === 'chat' ? 'bg-white/25 text-white' : 'text-white/55'
          }`}
        >
          <MessageCircle className="h-4 w-4" />
        </button>
      </div>
      <span className="h-8 w-8 shrink-0" aria-hidden="true" />
    </div>
  );

  return (
    <div className="absolute inset-0 z-[60] flex flex-col overflow-hidden" data-testid="peek-music-together-player">
      <div className="absolute inset-0 bg-gradient-to-b from-[#3C3C41] via-[#26262A] to-[#101012]" />
      <div className="absolute inset-0 bg-black/35" />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 顶栏：下箭头收起 + 居中标题 + 右占位（机主同款） */}
        <div className="flex items-center gap-3 px-5 pb-1 pt-[54px]">
          <button type="button" onClick={onBack} aria-label="收起一起听" data-testid="peek-music-together-back">
            <ChevronDown className="h-7 w-7 text-white/85" />
          </button>
          <div className="min-w-0 flex-1 text-center text-[13px] font-semibold text-white/90">一起听</div>
          <span className="w-6" aria-hidden="true" />
        </div>

        {view === 'together' ? (
          <>
            {/* 黑胶（机主唱片视图同款大盘；真封面优先，随真实播放态转/停） */}
            <div className="flex min-h-0 flex-1 items-center justify-center px-8 pt-2">
              <div className="relative aspect-square h-full max-h-[248px] w-auto max-w-full shrink-0">
                <div className="absolute inset-[-7%] rounded-full bg-black/30 blur-2xl" aria-hidden="true" />
                <div className="absolute inset-0 rounded-full bg-[#060606] shadow-[0_18px_44px_rgba(0,0,0,0.6)] ring-1 ring-white/10" />
                <div
                  className="absolute inset-[1.8%] animate-spin overflow-hidden rounded-full [animation-duration:10s]"
                  style={{
                    background:
                      'repeating-radial-gradient(circle at 50% 50%, #101010 0px, #1f1f1f 0.8px, #0a0a0a 1.6px, #161616 2.4px), radial-gradient(circle, transparent 0%, transparent 38.5%, rgba(255,255,255,0.045) 39.3%, transparent 40.2%, transparent 53.5%, rgba(255,255,255,0.035) 54.3%, transparent 55.2%, transparent 69.5%, rgba(255,255,255,0.03) 70.3%, transparent 71.2%, transparent 83.5%, rgba(255,255,255,0.028) 84.3%, transparent 85.2%), radial-gradient(circle, #191919 0%, #131313 36%, #171717 60%, #0e0e0e 82%, #181818 100%)',
                    animationPlayState: playing ? 'running' : 'paused',
                  }}
                >
                  <div className="absolute inset-[20.5%] overflow-hidden rounded-full ring-[3px] ring-black/80">
                    {cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={mediaProxyUrl(cover)} alt="" draggable={false} className="h-full w-full object-cover" />
                    ) : taAvatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={taAvatar} alt="" draggable={false} className="h-full w-full object-cover" />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-[#f2a3a3] to-[#C20C0C]" aria-hidden="true" />
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 歌名 + 歌手（机主唱片视图同款行：左歌名 + 右小字歌手） */}
            <div className="flex items-end justify-between gap-2 pl-5 pr-8 pb-1">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[19px] font-bold text-white" data-testid="peek-music-tg-song">{name || '正在选歌…'}</h2>
                <p className="mt-0.5 truncate text-[12px] text-white/60">{artist}</p>
              </div>
            </div>

            {/* 进度条（只读镜像机主真实播放；TA 的手机控制不了机主的播放） */}
            <div className="px-6 pt-1">
              <div className="relative h-5 w-full" aria-label="一起听播放进度">
                <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-white/20" />
                <div className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#EC4141]" style={{ width: `${pct}%` }} />
                <div className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${pct}%` }} />
              </div>
              <div className="mt-1 flex justify-between text-[10px] tabular-nums text-white/50">
                <span>{fmtClock(Math.floor(position ?? 0))}</span>
                <span>{fmtClock(Math.round(durSec))}</span>
              </div>
            </div>

            {/* 双头像 + 相距/累计（机主同款 TogetherHead；TA 视角 readOnly） */}
            <div className="mt-1">
              <TogetherHead session={{ ...tg, avatar: ctx.ownerAvatar || '' }} myAvatar={taAvatar} readOnly />
            </div>

            {/* 播放态说明（机主的手机在放；TA 这边只能一起听） */}
            <p className="pb-1 pt-1 text-center text-[10px] text-white/35" data-testid="peek-music-tg-state">
              {playing ? '正在播放' : '已暂停'} · 播控在机主的手机上
            </p>

            <div className="min-h-0 flex-1" aria-hidden="true" />
            {tabs}
          </>
        ) : (
          <>
            {/* 双头像 + 相距/累计（机主聊天视图同款：顶栏下第一行） */}
            <div className="mt-1">
              <TogetherHead session={{ ...tg, avatar: ctx.ownerAvatar || '' }} myAvatar={taAvatar} readOnly />
            </div>

            {/* 正在听的歌行（机主聊天视图同款：左歌名/歌手，右红心+播放列表） */}
            <div className="flex items-end justify-between gap-3 px-5 pb-2.5 pt-2">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[17px] font-bold text-white">{name || '正在选歌…'}</h2>
                <p className="mt-0.5 truncate text-[11px] text-white/55">{artist}</p>
              </div>
              <div className="flex shrink-0 items-center gap-5 pb-0.5">
                <button type="button" onClick={() => onToast('在机主的手机里点红心')} aria-label="红心" className="active:scale-90">
                  <Heart className="h-[22px] w-[22px] text-white/75" />
                </button>
                <button type="button" onClick={() => onToast('播放列表跟机主的手机走')} aria-label="播放列表" className="active:scale-90">
                  <ListMusic className="h-[22px] w-[22px] text-white/85" strokeWidth={1.9} />
                </button>
              </div>
            </div>
            <div className="mx-5 shrink-0 border-t border-white/10" />

            {/* 消息流（机主 TogetherChat 同款：双方同款深灰半透明气泡；TA 手机里 TA 自己靠右） */}
            <div ref={listRef} className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3" data-testid="peek-music-tg-msgs">
              {msgs.length === 0 ? (
                <p className="pt-2 text-center text-[12px] leading-relaxed text-white/40">
                  正在和机主一起听这首歌
                  <br />
                  聊聊这首歌的感受吧
                </p>
              ) : null}
              {msgs.map((m) => {
                if (m.role === 'recs') return null; /* 推荐卡在 TA 手机里不重复渲染 */
                const mine = m.role === 'peer';
                return (
                  <div key={m.id} className={`flex items-end gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
                    {mine ? <Av src={taAvatar} /> : <Av src={ctx.ownerAvatar} />}
                    <p
                      className={`max-w-[72%] whitespace-pre-wrap break-words rounded-2xl bg-white/10 px-3.5 py-2.5 text-[14px] leading-relaxed text-white/95 backdrop-blur-xl ${
                        mine ? 'rounded-br-md' : 'rounded-bl-md'
                      }`}
                    >
                      {m.text}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* 输入条（机主 TogetherChatInput 同款：说点什么… + 推荐入口 + 红色发送） */}
            <div className="flex shrink-0 items-center gap-2 px-4 pb-1 pt-2">
              <button
                type="button"
                aria-label="推荐歌曲"
                onClick={() => onToast('让TA推荐就回机主的手机里推')}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/60 transition active:scale-90"
              >
                <ListMusic className="h-5 w-5" strokeWidth={1.9} />
              </button>
              <div className="flex h-10 min-w-0 flex-1 items-center rounded-full bg-white/10 px-4 ring-1 ring-white/10">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) sendDraft();
                  }}
                  placeholder="说点什么…"
                  aria-label="一起听聊天输入"
                  className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/35"
                />
              </div>
              {draft.trim() ? (
                <button
                  type="button"
                  aria-label="发送"
                  onClick={sendDraft}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#C20C0C] text-white transition active:scale-90"
                >
                  <SendHorizonal className="h-4 w-4" strokeWidth={2.2} />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="表情"
                  onClick={() => onToast('一起听里就先发表情啦')}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/60 transition active:scale-90"
                >
                  <Smile className="h-5 w-5" strokeWidth={1.9} />
                </button>
              )}
            </div>
            {tabs}
          </>
        )}
      </div>
    </div>
  );
}

'''

with io.open(P, 'r', encoding='utf-8') as f:
    lines = f.readlines()

start = end = None
for i, ln in enumerate(lines):
    if start is None and ln.startswith(OLD_START):
        start = i
    if END_MARK in ln:
        end = i
        break

assert start is not None and end is not None and end > start, (start, end)
# start 前的注释块保留（从 start 到 end-1 是函数体+空行，全部替换）
new_lines = lines[:start] + [NEW] + lines[end:]
with io.open(P, 'w', encoding='utf-8') as f:
    f.writelines(new_lines)
print('replaced lines', start + 1, 'to', end, '(1-indexed)')
