'use client';

/**
 * 查手机 App（v4.9.77 新 App · 机主令全链）。
 *
 * 产品主线（机主原话：「添加一个查手机APP，点击选择进入哪个ai联系人的手机，
 * ai联系人的手机跟我们的手机一样，和我们的APPUI一样，可以生成内容，
 * 根据人设记忆上下文来生成他的手机内容」）：
 *
 * - 入口页（pick）：列出全部 AI 联系人（角色 char + 配角 npc），点谁看谁的手机；
 * - 连接页（boot）：首次进入没有缓存时，把「TA 人设 + 双方记忆 + 最近真实聊天」交给
 *   /api/phone-peek 生成 TA 的整部手机内容包（进度文案轮换的等待动画）；
 * - TA 的手机（phone）：自绘 iOS 界面——顶部状态栏（TA 的运营商/真实时钟/TA 的电量）、
 *   AI 生成的壁纸（配了生图时；否则按联系人哈希暖色渐变兜底）、大时钟、
 *   4 列 App 图标网格 + 毛玻璃 dock——和机主手机同一套 UI 语言；
 * - 九个内容页（pages.tsx）：微信（「我们」＝TA 手机里存的那份真实聊天 +「TA 的好友」＝生成）/ 朋友圈 /
 *   相册（生图管线，带锁脸）/ 备忘录 / 日历 / 最近播放 / 短信 / 通话记录 / 关于 TA 的手机（心里话彩蛋）；
 * - 内容包按联系人缓存 IndexedDB（二次秒进）；每个内容页「换一批」按 section 重新生成，
 *   其余段保留。
 *
 * 视角约定：TA 的手机里 TA 自己的消息永远靠右（绿泡）——包括「我们」里的真实聊天
 * （那份数据虽然存在机主手机里，但展示按「在 TA 手机里看到的样子」）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Aperture, CalendarDays, ChevronRight, FileText, Heart, Image as ImageIcon,
  Loader2, MessageCircle, MessageSquare, Music2, Phone as PhoneGlyph, PhoneMissed,
  RefreshCw, Settings as SettingsGlyph, Signal, X,
} from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import {
  type RealChatLine,
  PeekAlbumPage, PeekCallsPage, PeekEventsPage, PeekMomentsPage, PeekNotesPage,
  PeekSecretPage, PeekSmsPage, PeekSongsPage, PeekWxPage, type PeekPageCtx,
} from './pages';
import {
  emptyPeekPack, mergePeekPack, normalizePeekPack, peekPackKey, peekWallKey,
  PEEK_SECTIONS, type PeekPack, type PeekSection,
} from '@/lib/phone-peek';
import { generateCharacterPhoto, imgGenConfigReady } from '@/lib/imggen';
import { kvGet, kvSet } from '@/lib/ios/idb-kv';
import { listContactsFor } from '@/lib/ios/contacts-store';
import { buildPersonaSystemPrompt } from '@/lib/ios/persona';
import { recallRelevantMemories } from '@/lib/ios/memory-recall-engine';
import { useMyGlobalIdentity } from '@/lib/games/identity';
import { useSettings, useUI } from '@/lib/ios/store';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';

// ---------------- 视觉令牌 ----------------

const GLASS = 'border border-white/70 bg-white/70 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/50 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
const INK_BTN = 'bg-gradient-to-b from-[#4a5057] to-[#23272c] text-white shadow-[0_3px_10px_rgba(35,39,44,0.35)] active:scale-95 transition';

/** 无生图时的壁纸暖色渐变（按联系人 id 哈希稳定取一档；无蓝靛） */
const WALL_GRADS = [
  'linear-gradient(160deg,#f3c9a5 0%,#e8977c 45%,#c96f66 100%)',
  'linear-gradient(160deg,#f8d3cf 0%,#eba3b4 45%,#c97a95 100%)',
  'linear-gradient(160deg,#f7dfae 0%,#eab668 45%,#c98d4a 100%)',
  'linear-gradient(160deg,#d9e4c4 0%,#a3bf8f 45%,#7d9a6a 100%)',
  'linear-gradient(160deg,#e9ddca 0%,#c4ab8d 45%,#9a7f60 100%)',
  'linear-gradient(160deg,#f4c6c6 0%,#e08f7c 45%,#a86a5c 100%)',
];

function gradOf(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return WALL_GRADS[h % WALL_GRADS.length];
}

type Stage = 'pick' | 'boot' | 'phone';
type SubPage = 'wx' | 'moments' | 'album' | 'notes' | 'events' | 'songs' | 'sms' | 'calls' | 'secret';

const SUB_SECTION: Record<SubPage, PeekSection> = {
  wx: 'wxChats', moments: 'moments', album: 'album', notes: 'notes',
  events: 'events', songs: 'songs', sms: 'sms', calls: 'calls', secret: 'secret',
};

const BOOT_STEPS = [
  '正在连接 TA 的手机…',
  '翻阅 TA 的生活碎片…',
  '看一看 TA 最近在想什么…',
  '快好了，别急…',
];

// ---------------- 真实聊天读取（宽容解析三端消息） ----------------

interface StoredMsgLike {
  role?: unknown;
  content?: unknown;
  text?: unknown;
  time?: unknown;
  kind?: unknown;
  error?: unknown;
  stk?: { meaning?: unknown } | null;
}

function toRealLines(raw: unknown): RealChatLine[] {
  if (!Array.isArray(raw)) return [];
  const out: RealChatLine[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const o = m as StoredMsgLike;
    if (o.error === true) continue;
    const kind = typeof o.kind === 'string' ? o.kind : 'text';
    let text = '';
    if (kind === 'voice') text = '[语音]';
    else if (kind === 'image') text = '[图片]';
    else if (kind === 'sticker') text = typeof o.stk?.meaning === 'string' ? `[表情包] ${o.stk.meaning}` : '[表情包]';
    else if (kind === 'redpacket') text = '[红包]';
    else if (kind === 'text') text = typeof o.content === 'string' ? o.content : '';
    else if (kind === undefined || kind === '' || kind === 'text') text = typeof o.content === 'string' ? o.content : (typeof o.text === 'string' ? o.text : '');
    else continue; // 其余卡片/工具类消息不进展示
    const t = text.trim();
    if (!t) continue;
    out.push({ me: o.role === 'user' || o.role === 'me', text: t.slice(0, 220), time: typeof o.time === 'number' ? o.time : 0 });
  }
  return out;
}

/** 读取 TA 与机主的真实聊天（微信 > 信息 > QQ 三端顺位），TA 手机视角转行 */
function readRealChats(contactId: string): { msgs: RealChatLine[]; source: string } {
  const tries: [string, string][] = [
    [`wx-chat-msgs:${contactId}`, '微信'],
    [`ios-chat-msgs:sms:c:${contactId}`, '信息'],
    [`qq-chat-msgs:${contactId}`, 'QQ'],
  ];
  for (const [key, label] of tries) {
    try {
      const raw = kvGet<unknown>(key);
      const msgs = toRealLines(raw);
      if (msgs.length > 0) return { msgs: msgs.slice(-30), source: label };
    } catch { /* 坏档静默，试下一端 */ }
  }
  return { msgs: [], source: '微信' };
}

// ---------------- 组件 ----------------

export default function PhonePeekApp() {
  const me = useMyGlobalIdentity();
  const imgCfg = useSettings((s) => s.imgGenConfig);
  const [stage, setStage] = useState<Stage>('pick');
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [contact, setContact] = useState<ContactRecord | null>(null);
  const [pack, setPack] = useState<PeekPack | null>(null);
  const [subPage, setSubPage] = useState<SubPage | null>(null);
  const [busySection, setBusySection] = useState<PeekSection | null>(null);
  const [bootStep, setBootStep] = useState(0);
  const [bootError, setBootError] = useState('');
  const [wall, setWall] = useState<{ desc: string; src: string | null } | null>(null);
  const [realMsgs, setRealMsgs] = useState<RealChatLine[]>([]);
  const [realSource, setRealSource] = useState('微信');
  const [clock, setClock] = useState(() => new Date());

  // 联系人列表（char + npc；机主本人除外）
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const all = await listContactsFor('wx');
        if (alive) setContacts(all.filter((c) => c.kind !== 'user'));
      } catch {
        if (alive) setContacts([]);
      }
    })();
    return () => { alive = false; };
  }, []);

  // 时钟（30s 一跳，TA 状态栏/主屏大钟共用）
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // boot 等待动画文案轮换
  useEffect(() => {
    if (stage !== 'boot') return;
    const t = setInterval(() => setBootStep((s) => (s + 1) % BOOT_STEPS.length), 2600);
    return () => clearInterval(t);
  }, [stage]);

  const charName = useMemo(() => (contact ? displayNameOf(contact, 'wx') || contact.name : ''), [contact]);

  // ---------- 上下文组装 + 生成 ----------

  const generate = useCallback(async (c: ContactRecord, sections: PeekSection[]) => {
    const name = displayNameOf(c, 'wx') || c.name;
    const real = readRealChats(c.id);
    const historyLines = real.msgs.slice(-16).map((m) => `${m.me ? `${me.name || '机主'}：` : `${name}：`}${m.text}`);
    let memories = '';
    try {
      memories = recallRelevantMemories(c.id, `${me.name} 我们 约会 见面 纪念日 生日 最近聊天 心情`, { maxRows: 8, minScore: 0 })
        .map((h) => `- ${h.content}`)
        .join('\n')
        .slice(0, 2400);
    } catch { /* 记忆库异常不阻塞生成 */ }
    let persona = '';
    try {
      persona = buildPersonaSystemPrompt(c, { channel: '查手机', userName: me.name || null });
    } catch { /* 人设组装异常退化为仅名字 */ }
    const res = await fetch('/api/phone-peek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        charName: name,
        persona,
        ownerName: me.name || '',
        history: historyLines,
        memories,
        sections,
        // 与 game-ai 同口径：把设置里的聊天 API 配置带给服务端（未配置时后端报中文错误）；
        // maxTokens 强制 ≥4000——整部手机的内容包是一次性大 JSON，默认 2048 会把 JSON 截断
        config: (() => {
          const cfg = useSettings.getState().apiConfig;
          return { ...cfg, maxTokens: Math.max(cfg.maxTokens, 4000) };
        })(),
      }),
    });
    const data = (await res.json()) as { pack?: Partial<PeekPack>; error?: string };
    if (!res.ok || !data.pack) throw new Error(data.error || '生成失败');
    return data.pack;
  }, [me.name]);

  /** 首次进入 TA 的手机（有缓存秒进，否则走 boot 生成） */
  const openPhone = useCallback(async (c: ContactRecord) => {
    setContact(c);
    setSubPage(null);
    setBootError('');
    setBootStep(0);
    const real = readRealChats(c.id);
    setRealMsgs(real.msgs);
    setRealSource(real.source);
    const name = displayNameOf(c, 'wx') || c.name;
    const cached = normalizePeekPack(kvGet<unknown>(peekPackKey(c.id)), name);
    const cachedWall = kvGet<{ desc: string; src: string | null } | null>(peekWallKey(c.id));
    setWall(cachedWall ?? { desc: '', src: null });
    if (cached && cached.createdAt > 0) {
      setPack(cached);
      setStage('phone');
      return;
    }
    setPack(null);
    setStage('boot');
    try {
      const partial = await generate(c, PEEK_SECTIONS);
      const merged = mergePeekPack(null, partial, name);
      kvSet(peekPackKey(c.id), merged);
      setPack(merged);
      setStage('phone');
    } catch (err) {
      setBootError(err instanceof Error ? err.message : '生成失败');
    }
  }, [generate]);

  /** 换一批某段（内容页右上角；其余段保留） */
  const refreshSection = useCallback(async (section: PeekSection) => {
    if (!contact || busySection) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusySection(section);
    try {
      const partial = await generate(contact, [section]);
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
    } catch { /* 换一批失败静默（保留旧内容），下次再点 */ }
    finally { setBusySection(null); }
  }, [busySection, contact, generate, pack]);

  // ---------- 壁纸生成（配了生图 & 无缓存时异步补） ----------

  useEffect(() => {
    if (stage !== 'phone' || !contact || !pack?.device?.wallpaper) return;
    const desc = pack.device.wallpaper;
    if (wall && wall.src && wall.desc === desc) return;
    const canGen = imgCfg.enabled && imgGenConfigReady(imgCfg);
    if (!canGen) {
      if (!wall || wall.desc !== desc) setWall({ desc, src: null });
      return;
    }
    let alive = true;
    (async () => {
      try {
        const r = await generateCharacterPhoto({
          cfg: imgCfg,
          contactId: contact.id,
          desc: `${desc}，竖版手机壁纸，唯美光影，无文字`,
          charName: displayNameOf(contact, 'wx') || contact.name,
          useRef: false,
        });
        if (!alive) return;
        const next = { desc, src: r.src };
        setWall(next);
        kvSet(peekWallKey(contact.id), next);
      } catch {
        if (alive && (!wall || wall.desc !== desc)) setWall({ desc, src: null });
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, contact, pack?.device?.wallpaper]);

  // ---------- 渲染辅助 ----------

  const backToPick = useCallback(() => {
    setStage('pick');
    setSubPage(null);
    setPack(null);
    setContact(null);
  }, []);

  const hhmm = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
  const dateText = `${clock.getMonth() + 1}月${clock.getDate()}日 周${['日', '一', '二', '三', '四', '五', '六'][clock.getDay()]}`;

  const ctx: PeekPageCtx | null = useMemo(() => {
    if (!contact || !pack || !charName) return null;
    return {
      pack, contact, charName,
      ownerName: me.name || '',
      ownerAvatar: me.avatar,
      busySection,
      onRefresh: refreshSection,
      onBack: () => setSubPage(null),
    };
  }, [busySection, charName, contact, me.avatar, me.name, pack, refreshSection]);

  // ---------------- 入口页 ----------------

  if (stage === 'pick') {
    return (
      <IOSScreen>
        <div className={`flex items-end justify-between px-5 pb-2 pt-[54px] ${INK}`}>
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">查手机</h1>
            <p className={`mt-0.5 text-[12px] ${INK_SOFT}`}>选一位 AI 联系人，翻翻 TA 的手机</p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => useUI.getState().closeApp()}
            className={`rounded-full p-2 ${GLASS_SOFT} ${INK_SOFT} transition active:scale-95`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-2">
          {contacts.length === 0 ? (
            <div className={`mt-12 rounded-2xl px-6 py-10 text-center ${GLASS_SOFT}`}>
              <div className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${GLASS}`}>
                <PhoneMissed className={`h-6 w-6 ${INK_SOFT}`} />
              </div>
              <p className={`mt-3 text-[14px] font-medium ${INK}`}>还没有可以查看的 AI 联系人</p>
              <p className={`mt-1 text-[12px] ${INK_SOFT}`}>先去「联系人」App 创建一个 AI 角色吧</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {contacts.map((c) => {
                const av = avatarFor(c, 'wx') ?? avatarFor(c, 'chat') ?? c.avatar;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void openPhone(c)}
                    className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left transition active:scale-[0.98] ${GLASS}`}
                  >
                    {av ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={av} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
                    ) : (
                      <DefaultAvatar size={48} className="shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-[15px] font-semibold ${INK}`}>{displayNameOf(c, 'wx') || c.name}</p>
                      <p className={`mt-0.5 truncate text-[12px] ${INK_SOFT}`}>
                        {[c.kind === 'npc' ? '配角' : c.relation || 'AI 角色', c.occupation].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <ChevronRight className={`h-5 w-5 shrink-0 ${INK_SOFT}`} />
                  </button>
                );
              })}
              <p className={`mt-4 text-center text-[11px] leading-relaxed ${INK_SOFT}`}>
                TA 手机里的内容由 AI 按人设与你们的记忆生成 · 与「我们」聊天相关的内容取自真实聊天记录
              </p>
            </div>
          )}
        </div>
      </IOSScreen>
    );
  }

  // ---------------- 连接/生成中 ----------------

  if (stage === 'boot') {
    return (
      <IOSScreen className="bg-gradient-to-b from-[#f6f5f2] to-[#eceae5] dark:from-[#1c1e22] dark:to-[#14161a]">
        <div className={`flex flex-1 flex-col items-center justify-center px-8 pt-[54px] ${INK}`}>
          <div className="relative flex h-40 w-24 items-center justify-center rounded-[28px] border-[5px] border-[#3a3f45] bg-gradient-to-b from-[#f3efe7] to-[#e3ded3] shadow-xl dark:border-[#565c63] dark:from-[#2a2d33] dark:to-[#1f2226]">
            {contact && (avatarFor(contact, 'wx') ?? avatarFor(contact, 'chat') ?? contact.avatar) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={(avatarFor(contact, 'wx') ?? avatarFor(contact, 'chat') ?? contact.avatar) || ''} alt="" className="h-14 w-14 rounded-full object-cover" />
            ) : (
              <DefaultAvatar size={56} />
            )}
            <span className="absolute inset-x-0 top-2 mx-auto h-1.5 w-10 rounded-full bg-[#3a3f45]/40" />
          </div>
          <p className="mt-5 text-[16px] font-semibold">{charName || 'TA'} 的手机</p>
          {bootError ? (
            <>
              <p className="mt-2 text-center text-[13px] leading-relaxed text-[#c96a5c]">{bootError}</p>
              <div className="mt-4 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => contact && void openPhone(contact)}
                  className={`rounded-full px-4 py-2 text-[13px] font-semibold ${INK_BTN}`}
                >
                  重试
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPack(emptyPeekPack(charName || 'TA'));
                    setStage('phone');
                  }}
                  className={`rounded-full px-4 py-2 text-[13px] font-semibold ${GLASS_SOFT} ${INK}`}
                >
                  先进 TA 的手机
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="mt-3 flex items-center gap-2 text-[13px]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {BOOT_STEPS[bootStep]}
              </div>
              <p className={`mt-2 text-[11px] ${INK_SOFT}`}>AI 正在按 TA 的人设和你们的记忆编排内容，约需半分钟</p>
            </>
          )}
        </div>
      </IOSScreen>
    );
  }

  // ---------------- TA 的手机 ----------------

  const d = pack?.device;
  const battery = d?.battery ?? 68;

  /** 主屏图标位 */
  const icons: { key: SubPage; label: string; node: React.ReactNode }[] = [
    { key: 'wx', label: '微信', node: <MessageCircle className="h-8 w-8 text-white" strokeWidth={2.1} /> },
    { key: 'moments', label: '朋友圈', node: <Aperture className="h-8 w-8 text-white" strokeWidth={2.1} /> },
    { key: 'album', label: '相册', node: <ImageIcon className="h-8 w-8 text-[#e8864a]" strokeWidth={2.1} /> },
    { key: 'notes', label: '备忘录', node: <FileText className="h-8 w-8 text-[#7a5b22]" strokeWidth={2.1} /> },
    { key: 'events', label: '日历', node: <CalendarDays className="h-8 w-8 text-[#d24545]" strokeWidth={2.1} /> },
    { key: 'songs', label: '音乐', node: <Music2 className="h-8 w-8 text-white" strokeWidth={2.1} /> },
    { key: 'sms', label: '短信', node: <MessageSquare className="h-8 w-8 text-white" strokeWidth={2.1} /> },
    { key: 'calls', label: '电话', node: <PhoneGlyph className="h-8 w-8 text-white" strokeWidth={2.1} /> },
    { key: 'secret', label: '关于TA', node: <SettingsGlyph className="h-8 w-8 text-white" strokeWidth={2.1} /> },
  ];

  /** 图标底色 */
  const iconBg: Record<SubPage, string> = {
    wx: 'bg-gradient-to-b from-[#1fc25c] to-[#07a344]',
    moments: 'bg-gradient-to-b from-[#f8cd53] to-[#ee9f27]',
    album: 'bg-gradient-to-b from-[#fbfaf7] to-[#e9e6df]',
    notes: 'bg-gradient-to-b from-[#f9e39a] to-[#f2cb62]',
    events: 'bg-gradient-to-b from-[#fcfcfc] to-[#ececec]',
    songs: 'bg-gradient-to-b from-[#fb6a76] to-[#ec3a52]',
    sms: 'bg-gradient-to-b from-[#3fd467] to-[#1fae45]',
    calls: 'bg-gradient-to-b from-[#54dd75] to-[#2fbe50]',
    secret: 'bg-gradient-to-b from-[#a9b0b8] to-[#7f868f]',
  };

  const dockIcons: SubPage[] = ['calls', 'sms', 'wx', 'songs'];

  const subPageNode = (() => {
    if (!subPage || !ctx) return null;
    switch (subPage) {
      case 'wx': return <PeekWxPage ctx={ctx} realMsgs={realMsgs} realSource={realSource} />;
      case 'moments': return <PeekMomentsPage ctx={ctx} />;
      case 'album': return <PeekAlbumPage ctx={ctx} />;
      case 'notes': return <PeekNotesPage ctx={ctx} />;
      case 'events': return <PeekEventsPage ctx={ctx} />;
      case 'songs': return <PeekSongsPage ctx={ctx} />;
      case 'sms': return <PeekSmsPage ctx={ctx} />;
      case 'calls': return <PeekCallsPage ctx={ctx} />;
      case 'secret': return <PeekSecretPage ctx={ctx} />;
    }
  })();

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden" style={{ background: wall?.src ? undefined : gradOf(contact?.id ?? '') }}>
      {wall?.src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wall.src} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/5 via-transparent to-black/25" />

      {/* TA 手机状态栏 */}
      <div className="relative z-10 flex items-center justify-between px-6 pb-1 pt-[54px] text-[12.5px] font-semibold text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.45)]">
        <span className="flex items-center gap-1">
          <Signal className="h-3.5 w-3.5" strokeWidth={2.4} />
          {d?.carrier || '中国移动'}
        </span>
        <span>{hhmm}</span>
        <span className="flex items-center gap-1">
          {battery}%
          <span className="relative inline-block h-[11px] w-[22px] rounded-[3px] border border-white/80">
            <span className="absolute inset-[1.5px] rounded-[1px] bg-white" style={{ width: `${Math.max(6, (battery / 100) * 18 - 2)}px` }} />
          </span>
        </span>
      </div>

      {/* 顶部退出胶囊 */}
      <div className="relative z-10 flex justify-end px-4">
        <button
          type="button"
          onClick={backToPick}
          className="flex items-center gap-1 rounded-full bg-black/25 px-3 py-1.5 text-[12px] font-medium text-white backdrop-blur-md transition active:scale-95"
        >
          <X className="h-3.5 w-3.5" />
          退出 TA 的手机
        </button>
      </div>

      {/* 主屏时钟 + 名字 */}
      <div className="relative z-10 flex flex-col items-center px-6 pt-4 text-white">
        <p className="text-[64px] font-light leading-none tracking-tight [text-shadow:0_2px_12px_rgba(0,0,0,0.35)]">{hhmm}</p>
        <p className="mt-1.5 text-[14px] font-medium [text-shadow:0_1px_4px_rgba(0,0,0,0.4)]">{dateText}</p>
        <p className="mt-0.5 flex items-center gap-1 text-[12px] opacity-95 [text-shadow:0_1px_4px_rgba(0,0,0,0.4)]">
          <Heart className="h-3 w-3 fill-white/80 text-white/80" />
          这里是 {charName} 的手机 · {d?.model || 'iPhone'}
        </p>
      </div>

      {/* 图标网格 / 内容页 */}
      {subPage ? (
        <div className="relative z-10 min-h-0 flex-1 pt-1">{subPageNode}</div>
      ) : (
        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6">
          <div className="mx-auto grid max-w-[320px] grid-cols-4 gap-x-4 gap-y-5">
            {icons.map((it) => (
              <button
                key={it.key}
                type="button"
                aria-label={it.label}
                onClick={() => setSubPage(it.key)}
                className="flex flex-col items-center gap-1.5 transition active:scale-90"
              >
                <span className={`flex h-[58px] w-[58px] items-center justify-center rounded-[17px] shadow-[0_4px_10px_rgba(0,0,0,0.22)] ${iconBg[it.key]}`}>
                  {it.node}
                </span>
                <span className="text-[11.5px] font-medium text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.5)]">{it.label}</span>
              </button>
            ))}
          </div>
          <p className="mt-6 text-center text-[10.5px] text-white/85 [text-shadow:0_1px_3px_rgba(0,0,0,0.4)]">
            内容由 AI 按 {charName} 的人设与你们的记忆生成 · 每页可换一批
          </p>
        </div>
      )}

      {/* dock（仅主屏） */}
      {!subPage && (
        <div className="relative z-10 flex justify-center px-5 pb-4 pt-2">
          <div className="flex w-full max-w-[320px] items-center justify-around rounded-[26px] border border-white/30 bg-white/25 px-3 py-2.5 backdrop-blur-xl">
            {dockIcons.map((k) => {
              const it = icons.find((x) => x.key === k)!;
              return (
                <button
                  key={k}
                  type="button"
                  aria-label={it.label}
                  onClick={() => setSubPage(k)}
                  className={`flex h-[52px] w-[52px] items-center justify-center rounded-[15px] shadow-[0_3px_8px_rgba(0,0,0,0.22)] transition active:scale-90 ${iconBg[k]}`}
                >
                  {it.node}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 空包提示（生成彻底失败时进来的兜底态） */}
      {pack && pack.createdAt === 0 && !busySection && (
        <button
          type="button"
          onClick={() => contact && void refreshSection('secret')}
          className="absolute bottom-24 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/45 px-4 py-2 text-[12px] font-medium text-white backdrop-blur-md"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          重新生成 TA 的手机内容
        </button>
      )}
    </div>
  );
}
