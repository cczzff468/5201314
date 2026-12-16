'use client';

/**
 * 查手机 App（v4.9.78 机主令全链重制）。
 *
 * 机主令（v4.9.78 原话）：「查手机界面再美化一下，要单独的界面，要我们的UI 不要单独创作UI，
 * 主界面有的APP，ai手机里面都要有，整体风格变成毛玻璃胶囊毛玻璃风格，iOS风格，
 * 查手机里面的顶部状态栏删除，用整体的就可以了」——
 *
 * - 入口页（pick）：列出全部 AI 联系人（角色 char + 配角 npc），毛玻璃胶囊卡片，点谁看谁的手机；
 * - 连接页（boot）：首次进入没有缓存时，把「TA 人设 + 双方记忆 + 最近真实聊天」交给
 *   /api/phone-peek 生成 TA 的整部手机内容包（进度文案轮换的毛玻璃等待页）；
 * - TA 的手机（phone）：与机主手机【同款 UI】的一整部手机（不再是自创界面）——
 *   · 自绘状态栏整件删除：全局状态栏（机主手机的系统状态栏）浮在 TA 的壁纸上，用整体的；
 *   · 主屏 = 机主 HomeScreen 同款：ClockGridWidget 大时钟小组件 + 毛玻璃小组件
 *     （TA 的天气 / TA 置顶的机主 / TA 的信息卡 / 对话气泡 / 日历 / 音乐 / 黑胶）+
 *     4 列 App 图标网格（AppIconById——跟机主手机同一套图标与名称，跟随全局图标样式）+
 *     页点 / 搜索胶囊（点开 Spotlight 搜 TA 的应用）/ 底部毛玻璃 Dock；
 *   · 机主主界面有的 App TA 手机里全都有（分页排布与机主默认桌面同构：第 1~3 页同款
 *     应用聚落 + 小组件镜像，第 4 页收纳其余 App，Dock 同款四件）；
 *   · 每个图标都点得开：微信（我们=真实聊天 / TA 的好友 / TA 的朋友圈 三胶囊 Tab）、
 *     照片/相机（生图管线带锁脸）、备忘录、日历、音乐、电话、信息、设置（心里话彩蛋）、
 *     联系人（TA 置顶的机主 + TA 的亲友）；其余 App 打开即按 AppId 懒生成通用卡片
 *     （首次自动生成，右上角「换一批」随时换）；
 * - 内容包按联系人缓存 IndexedDB（二次秒进）。
 *
 * 视角约定：TA 的手机里 TA 自己的消息永远靠右（绿泡）——包括「我们」里的真实聊天
 * （那份数据虽然存在机主手机里，但展示按「在 TA 手机里看到的样子」）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight, Heart, Loader2, LogOut, Music2, PhoneMissed, RefreshCw, Search, Sun, X,
} from 'lucide-react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { ClockGridWidget } from '@/components/ios/WidgetGallery';
import { DefaultAvatar } from '@/components/apps/default-avatar';
import { APPS, APP_MAP, DOCK_APPS, AppIconById } from '@/components/apps/registry';
import {
  type RealChatLine,
  PeekAlbumPage, PeekCallsPage, PeekCameraPage, PeekContactsPage, PeekGenericAppPage,
  PeekNotesPage, PeekSecretPage, PeekSmsPage, PeekSongsPage, PeekThemesPage, PeekWeatherPage,
  PeekWxPage, weatherIsPlaceholder, type PeekPageCtx,
} from './pages';
import {
  PeekCalculatorPage, PeekCalendarPage, PeekClockPage, PeekRecorderPage, PeekRemindersPage,
} from './owner-pages-a';
import { PeekBrowserPage, PeekForumPage, PeekReadingPage } from './owner-pages-b';
import { PeekCouplePage, PeekMeituanPage, PeekTaobaoPage } from './owner-pages-c';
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
import { useSettings, useUI, type AppId } from '@/lib/ios/store';
import { avatarFor, displayNameOf, type ContactRecord } from '@/lib/contacts';

// ---------------- 视觉令牌 ----------------

const GLASS = 'border border-white/70 bg-white/70 backdrop-blur-xl dark:bg-white/10 dark:border-white/10';
const GLASS_SOFT = 'border border-white/60 bg-white/50 backdrop-blur-lg dark:bg-white/5 dark:border-white/10';
const INK = 'text-[#22262b] dark:text-[#e8eaec]';
const INK_SOFT = 'text-[#5b6167] dark:text-[#a8adb2]';
const INK_BTN = 'bg-gradient-to-b from-[#4a5057] to-[#23272c] text-white shadow-[0_3px_10px_rgba(35,39,44,0.35)] active:scale-95 transition';
/** 壁纸上的毛玻璃胶囊（TA 主屏顶栏/小组件底座） */
const WALL_PILL = 'border border-white/35 bg-white/20 shadow-sm backdrop-blur-xl';
/** 壁纸上的白字 */
const WALL_TEXT = 'text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.6)]';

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

const BOOT_STEPS = [
  '正在连接 TA 的手机…',
  '翻阅 TA 的生活碎片…',
  '看一看 TA 最近在想什么…',
  '快好了，别急…',
];

// ---------------- TA 主屏分页（与机主默认桌面同构；分页应用 = 机主桌面的同款聚落） ----------------

/** v4.9.79 机主令：这些 App 不出现在 TA 的手机里（管理类/审查类工具对 TA 不存在，查手机本身也不套娃） */
const TA_HIDDEN_APPS = new Set<AppId>([
  'worldbook', // 世界书
  'memory', // 记忆库
  'appstore', // App Store
  'review', // 审核
  'mcp', // MCP
  'phonepeek', // 查手机
]);

/** Dock 与机主同款四件（信息 / 联系人 / 电话 / 设置） */
const DOCK_IDS: AppId[] = DOCK_APPS.map((a) => a.id);
/** 第 1~3 页应用（机主默认桌面的同款顺序；v4.9.79 移除 App Store/记忆库/世界书） */
const FRONT_APP_IDS: AppId[][] = [
  ['weather', 'themes', 'browser', 'notes', 'camera', 'photos', 'files', 'calculator'],
  ['reminders', 'recorder', 'calendar', 'clock'],
  ['music', 'wechat', 'meituan', 'couple', 'forum', 'reading'],
];
/** 第 4 页 = 机主主界面其余 App 全部补位（机主有的 TA 手机里都有；隐藏清单除外） */
const TAIL_APP_IDS: AppId[] = APPS
  .map((a) => a.id)
  .filter((id) => !TA_HIDDEN_APPS.has(id) && !DOCK_IDS.includes(id) && !FRONT_APP_IDS.some((p) => p.includes(id)));
const HOME_APP_PAGES: AppId[][] = [...FRONT_APP_IDS, TAIL_APP_IDS];
/** TA 手机的完整 App 清单（Spotlight 搜索数据源；隐藏清单除外） */
const TA_APPS = APPS.filter((a) => !TA_HIDDEN_APPS.has(a.id));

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
  /** 当前打开的 App（TA 手机里的，AppId 与机主手机同套） */
  const [subPage, setSubPage] = useState<AppId | null>(null);
  const [busySection, setBusySection] = useState<PeekSection | null>(null);
  const [busyApp, setBusyApp] = useState<string | null>(null);
  const [bootStep, setBootStep] = useState(0);
  const [bootError, setBootError] = useState('');
  const [wall, setWall] = useState<{ desc: string; src: string | null } | null>(null);
  const [realMsgs, setRealMsgs] = useState<RealChatLine[]>([]);
  const [realSource, setRealSource] = useState('微信');
  const [clock, setClock] = useState(() => new Date());
  /** TA 主屏当前页 + 页点显隐（翻页/滑动后短暂显示页点，平时显示搜索胶囊——同机主主屏） */
  const [homePage, setHomePage] = useState(0);
  const [dotsVisible, setDotsVisible] = useState(false);
  const [spotOpen, setSpotOpen] = useState(false);
  const [spotQuery, setSpotQuery] = useState('');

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

  // 时钟（30s 一跳：日历小组件用；主屏大钟由 ClockGridWidget 自跳）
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
  const taAvatar = useMemo(
    () => (contact ? avatarFor(contact, 'wx') ?? avatarFor(contact, 'sms') ?? contact.avatar : null),
    [contact],
  );

  // ---------- 上下文组装 + 生成 ----------

  const generate = useCallback(async (c: ContactRecord, sections: PeekSection[], appTargets?: string[]) => {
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
        ...(appTargets && appTargets.length > 0 ? { appTargets } : {}),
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
    setHomePage(0);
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
      const partial = await generate(c, PEEK_SECTIONS.filter((s) => s !== 'apps'));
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
    if (!contact || busySection || busyApp) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusySection(section);
    try {
      const partial = await generate(contact, [section]);
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
    } catch { /* 换一批失败静默（保留旧内容），下次再点 */ }
    finally { setBusySection(null); }
  }, [busyApp, busySection, contact, generate, pack]);

  /** 生成/换一批某个通用 App（apps 段按 AppId 懒生成） */
  const refreshApp = useCallback(async (appId: string) => {
    if (!contact || busySection || busyApp) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusyApp(appId);
    try {
      const partial = await generate(contact, ['apps'], [appId]);
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
    } catch { /* 失败静默：通用页显示空态，可点「换一批」重试 */ }
    finally { setBusyApp(null); }
  }, [busyApp, busySection, contact, generate, pack]);

  /** 空包兜底重生成（生成彻底失败进来的「重新生成 TA 的手机内容」） */
  const regenerateAll = useCallback(async () => {
    if (!contact || busySection) return;
    const name = displayNameOf(contact, 'wx') || contact.name;
    setBusySection('device');
    try {
      const partial = await generate(contact, PEEK_SECTIONS.filter((s) => s !== 'apps'));
      const merged = mergePeekPack(pack ?? emptyPeekPack(name), partial, name);
      kvSet(peekPackKey(contact.id), merged);
      setPack(merged);
    } catch { /* 仍然失败：保留空包态提示 */ }
    finally { setBusySection(null); }
  }, [busySection, contact, generate, pack]);

  // ---------- 壁纸生成（配了生图 & 无缓存时异步补） ----------

  useEffect(() => {
    if (stage !== 'phone' || !contact || !pack?.device?.wallpaper) return;
    const desc = pack.device.wallpaper;
    // v4.9.80：机主上传的壁纸优先（desc='机主上传'），AI 生成管线不得覆写它
    if (wall && wall.desc === '机主上传' && wall.src) return;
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
    setSpotOpen(false);
    setPack(null);
    setContact(null);
  }, []);

  /** 打开 TA 手机里的一个 App（从主屏图标 / Dock / 小组件 / Spotlight；相机胶卷跳相册等页内也用它） */
  const openTaApp = useCallback((id: AppId) => {
    setSpotOpen(false);
    setSubPage(id);
  }, []);

  /** v4.9.80 机主令「TA 的壁纸可以从手机上传」：机主选图上传 → 全局生效并缓存 IndexedDB */
  const uploadWall = useCallback((src: string) => {
    if (!contact) return;
    const next = { desc: '机主上传', src };
    setWall(next);
    kvSet(peekWallKey(contact.id), next);
  }, [contact]);

  /** 换回 AI 生成的壁纸（清掉机主上传的那张；描述回接 AI 壁纸生成管线） */
  const resetWall = useCallback(() => {
    if (!contact) return;
    const next = { desc: pack?.device?.wallpaper ?? '', src: null };
    setWall(next);
    kvSet(peekWallKey(contact.id), next);
  }, [contact, pack?.device?.wallpaper]);

  const ctx: PeekPageCtx | null = useMemo(() => {
    if (!contact || !pack || !charName) return null;
    return {
      pack, contact, charName,
      ownerName: me.name || '',
      ownerAvatar: me.avatar,
      busySection,
      busyApp,
      onRefresh: refreshSection,
      onRefreshApp: refreshApp,
      onBack: () => setSubPage(null),
      onOpenApp: openTaApp,
      wall,
      onWallUpload: uploadWall,
      onWallReset: resetWall,
    };
  }, [busyApp, busySection, charName, contact, me.avatar, me.name, openTaApp, pack, refreshApp, refreshSection, resetWall, uploadWall, wall]);

  // ---------- 翻页手势与页点（滑动 + 页点/搜索胶囊互换，同机主主屏交互） ----------

  const trackRef = useRef<HTMLDivElement | null>(null);
  const swipe = useRef<{ x0: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const dotsTimer = useRef<number | null>(null);
  const showDots = useCallback(() => {
    setDotsVisible(true);
    if (dotsTimer.current) window.clearTimeout(dotsTimer.current);
    dotsTimer.current = window.setTimeout(() => setDotsVisible(false), 1400);
  }, []);
  useEffect(() => () => { if (dotsTimer.current) window.clearTimeout(dotsTimer.current); }, []);
  const flipTo = useCallback((p: number) => {
    setHomePage(Math.max(0, Math.min(HOME_APP_PAGES.length - 1, p)));
    showDots();
  }, [showDots]);

  const spotFiltered = useMemo(() => {
    const q = spotQuery.trim();
    return q ? TA_APPS.filter((a) => a.name.includes(q)) : TA_APPS;
  }, [spotQuery]);

  // ---------------- 入口页 ----------------

  if (stage === 'pick') {
    return (
      <IOSScreen>
        <div className={`flex items-end justify-between px-5 pb-2 pt-[54px] ${INK}`}>
          <div className="mx-auto flex w-full max-w-[520px] items-end justify-between">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">查手机</h1>
            <p className={`mt-1 text-[12px] ${INK_SOFT}`}>选一位 AI 联系人，翻翻 TA 的手机</p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => useUI.getState().closeApp()}
            className={`rounded-full p-2 transition active:scale-95 ${GLASS_SOFT} ${INK_SOFT}`}
          >
            <X className="h-4 w-4" />
          </button>
          </div>
        </div>
        <div className="mx-auto min-h-0 w-full max-w-[520px] flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-2">
          {contacts.length === 0 ? (
            <div className={`mt-12 rounded-[22px] px-6 py-10 text-center ${GLASS_SOFT}`}>
              <div className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${GLASS}`}>
                <PhoneMissed className={`h-6 w-6 ${INK_SOFT}`} />
              </div>
              <p className={`mt-3 text-[14px] font-medium ${INK}`}>还没有可以查看的 AI 联系人</p>
              <p className={`mt-1 text-[12px] ${INK_SOFT}`}>先去「联系人」App 创建一个 AI 角色吧</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {contacts.map((c) => {
                const av = avatarFor(c, 'wx') ?? avatarFor(c, 'sms') ?? c.avatar;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void openPhone(c)}
                    className={`flex w-full items-center gap-3 rounded-[22px] p-3.5 text-left transition active:scale-[0.98] ${GLASS}`}
                  >
                    {av ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={av} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover ring-1 ring-black/5" />
                    ) : (
                      <DefaultAvatar size={48} className="shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-[15px] font-semibold ${INK}`}>{displayNameOf(c, 'wx') || c.name}</p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span className={`rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] ${INK_SOFT} dark:bg-white/10`}>
                          {c.kind === 'npc' ? '配角' : c.relation || 'AI 角色'}
                        </span>
                        {c.occupation ? (
                          <span className={`rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] ${INK_SOFT} dark:bg-white/10`}>
                            {c.occupation}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <span className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium ${GLASS_SOFT} ${INK_SOFT}`}>
                      TA 的手机
                      <ChevronRight className="h-3.5 w-3.5" />
                    </span>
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
          <div className="relative flex h-40 w-24 items-center justify-center rounded-[28px] border-[5px] border-[#3a3f45] bg-gradient-to-b from-[#f3efe7]/90 to-[#e3ded3]/90 shadow-xl backdrop-blur-xl dark:border-[#565c63] dark:from-[#2a2d33]/90 dark:to-[#1f2226]/90">
            {taAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={taAvatar} alt="" className="h-14 w-14 rounded-full object-cover" />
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
              <div className={`mt-3 flex items-center gap-2 rounded-full px-4 py-2 text-[13px] ${GLASS_SOFT}`}>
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

  // ---------------- TA 的手机（与机主手机同款 UI） ----------------

  if (!pack || !contact) return null;
  const d = pack.device;
  const weekday = `周${'日一二三四五六'[clock.getDay()]}`;

  /** TA 手机里的某个 App 打开哪个内容页（v4.9.80：微信/信息/电话/照片/相机/备忘录/天气/主题
   *  + 日历/提醒事项/时钟/语音备忘录/计算器/浏览器/阅读/X论坛/情侣空间/美团/淘宝 与机主 App 同款 UI） */
  const renderSub = (id: AppId) => {
    if (!ctx) return null;
    switch (id) {
      case 'wechat': return <PeekWxPage ctx={ctx} realMsgs={realMsgs} realSource={realSource} />;
      case 'photos': return <PeekAlbumPage ctx={ctx} />;
      case 'camera': return <PeekCameraPage ctx={ctx} />;
      case 'notes': return <PeekNotesPage ctx={ctx} />;
      case 'calendar': return <PeekCalendarPage ctx={ctx} />;
      case 'reminders': return <PeekRemindersPage ctx={ctx} />;
      case 'clock': return <PeekClockPage ctx={ctx} />;
      case 'recorder': return <PeekRecorderPage ctx={ctx} />;
      case 'calculator': return <PeekCalculatorPage ctx={ctx} />;
      case 'browser': return <PeekBrowserPage ctx={ctx} />;
      case 'reading': return <PeekReadingPage ctx={ctx} />;
      case 'forum': return <PeekForumPage ctx={ctx} />;
      case 'couple': return <PeekCouplePage ctx={ctx} />;
      case 'meituan': return <PeekMeituanPage ctx={ctx} />;
      case 'taobao': return <PeekTaobaoPage ctx={ctx} />;
      case 'music': return <PeekSongsPage ctx={ctx} />;
      case 'phone': return <PeekCallsPage ctx={ctx} />;
      case 'chat': return <PeekSmsPage ctx={ctx} />;
      case 'weather': return <PeekWeatherPage ctx={ctx} />;
      case 'themes': return <PeekThemesPage ctx={ctx} />;
      case 'contacts': return <PeekContactsPage ctx={ctx} />;
      case 'settings': return <PeekSecretPage ctx={ctx} />;
      default: return <PeekGenericAppPage ctx={ctx} appId={id} title={APP_MAP[id]?.name ?? id} />;
    }
  };

  // ---------- TA 主屏小组件（毛玻璃，镜像机主桌面小组件位） ----------

  /** 壁纸小组件底座 */
  const tileBase = `relative flex flex-col text-left ${WALL_PILL} transition active:scale-[0.97]`;

  const WeatherTile = (
    <button
      type="button"
      aria-label="打开 TA 的天气"
      onClick={() => openTaApp('weather')}
      className={`${tileBase} col-span-2 h-[132px] justify-between rounded-[20px] p-3.5`}
    >
      <div className="flex items-center justify-between">
        <Sun className="h-6 w-6 text-white/95" strokeWidth={2.2} />
        <span className="rounded-full bg-white/25 px-2 py-0.5 text-[10px] font-medium text-white">TA 的天气</span>
      </div>
      <div>
        <p className={`truncate text-[15px] font-semibold ${WALL_TEXT}`}>
          {!weatherIsPlaceholder(pack.weather)
            ? `${pack.weather.city} · ${pack.weather.temp}°`
            : (pack.apps?.weather?.[0]?.title || 'TA 所在的城市')}
        </p>
        <p className={`mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-white/85 ${WALL_TEXT}`}>
          {!weatherIsPlaceholder(pack.weather)
            ? `${pack.weather.cond}，今天 ${pack.weather.low}~${pack.weather.high}°，点开看看 TA 那边的天气`
            : (pack.apps?.weather?.[0]?.text || '点开看看 TA 那边的天气')}
        </p>
      </div>
    </button>
  );

  const ContactTile = (
    <button
      type="button"
      aria-label={`查看 TA 和${me.name || '机主'}的聊天`}
      onClick={() => openTaApp('wechat')}
      className={`${tileBase} col-span-2 h-[132px] items-center justify-center gap-1 rounded-[20px] px-3`}
    >
      {me.avatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={me.avatar} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-white/60" />
      ) : (
        <DefaultAvatar size={36} />
      )}
      <p className={`text-[13px] font-semibold ${WALL_TEXT}`}>{me.name || '机主'}</p>
      <span className="rounded-full bg-[#34c759] px-3 py-[3px] text-[11px] font-semibold text-white shadow-sm">看聊天</span>
      <p className="text-[9.5px] text-white/75">TA 置顶的那个人</p>
    </button>
  );

  const ProfileTile = (
    <button
      type="button"
      aria-label={`查看${charName}的手机`}
      onClick={() => openTaApp('settings')}
      className={`${tileBase} col-span-4 h-[216px] items-center justify-center gap-1.5 rounded-[22px] p-4`}
    >
      {taAvatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={taAvatar} alt="" className="h-16 w-16 rounded-full object-cover ring-2 ring-white/60" />
      ) : (
        <DefaultAvatar size={64} />
      )}
      <p className={`mt-1 text-[19px] font-bold ${WALL_TEXT}`}>{charName}</p>
      <p className="text-[11.5px] text-white/85">
        {[
          contact.kind === 'npc' ? '配角' : contact.relation || '',
          contact.occupation || '',
        ].filter(Boolean).join(' · ') || 'TA 的手机'}
      </p>
      <span className={`mt-1 rounded-full bg-white/25 px-3 py-1 text-[10.5px] ${WALL_TEXT}`}>TA 的手机 · {d.model}</span>
    </button>
  );

  const taLastLine = [...realMsgs].reverse().find((m) => !m.me);
  const meLastLine = [...realMsgs].reverse().find((m) => m.me);
  const BubbleTile = (
    <button
      type="button"
      aria-label="查看 TA 和你的最新对话"
      onClick={() => openTaApp('wechat')}
      className={`${tileBase} col-span-2 h-[132px] justify-center gap-1.5 rounded-[20px] px-3`}
    >
      <div className="flex items-center gap-1.5">
        {taAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={taAvatar} alt="" className="h-[22px] w-[22px] shrink-0 rounded-full object-cover" />
        ) : (
          <DefaultAvatar size={22} />
        )}
        <span className={`max-w-[72%] truncate rounded-full bg-white/25 px-2.5 py-1 text-[10px] ${WALL_TEXT}`}>
          {taLastLine?.text ?? '（还没说话）'}
        </span>
      </div>
      <div className="flex items-center justify-end gap-1.5">
        <span className={`max-w-[72%] truncate rounded-full bg-white/25 px-2.5 py-1 text-[10px] ${WALL_TEXT}`}>
          {meLastLine?.text ?? '（还没有对话）'}
        </span>
        {me.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={me.avatar} alt="" className="h-[22px] w-[22px] shrink-0 rounded-full object-cover" />
        ) : (
          <DefaultAvatar size={22} />
        )}
      </div>
      <p className="text-center text-[9.5px] text-white/70">TA 和你的最新对话</p>
    </button>
  );

  const CalendarTile = (
    <button
      type="button"
      aria-label="打开 TA 的日历"
      onClick={() => openTaApp('calendar')}
      className="col-span-2 flex h-[132px] flex-col justify-center rounded-[20px] border border-white/70 bg-white/85 px-3.5 text-left shadow-sm backdrop-blur-xl transition active:scale-[0.97]"
    >
      <p className="text-[11.5px] font-medium text-[#d24545]">{weekday}</p>
      <p className="text-[30px] font-bold leading-none text-[#22262b]">{clock.getDate()}</p>
      <p className="mt-1 truncate text-[11px] text-[#7b828a]">
        {pack.events[0] ? `${pack.events[0].what} · ${pack.events[0].when}` : '今天没有安排'}
      </p>
    </button>
  );

  const firstSong = pack.songs[0];
  const MusicTile = (
    <button
      type="button"
      aria-label="打开 TA 的音乐"
      onClick={() => openTaApp('music')}
      className={`${tileBase} col-span-4 h-[132px] flex-row items-center gap-3.5 rounded-[22px] px-4`}
    >
      <span className="flex h-[96px] w-[96px] shrink-0 items-center justify-center rounded-full bg-[#2b2b30] shadow-inner ring-4 ring-black/30">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90">
          <Music2 className="h-4 w-4 text-[#c96f66]" strokeWidth={2.4} />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[10.5px] text-white/80">TA 最近在听</p>
        <p className={`mt-0.5 truncate text-[16px] font-semibold ${WALL_TEXT}`}>{firstSong?.song ?? '还没有播放记录'}</p>
        <p className="truncate text-[11.5px] text-white/80">{firstSong?.artist ?? '点开看看 TA 的歌单'}</p>
      </div>
    </button>
  );

  const VinylTile = (
    <button
      type="button"
      aria-label="打开 TA 的音乐"
      onClick={() => openTaApp('music')}
      className={`${tileBase} col-span-2 h-[212px] items-center justify-center gap-2.5 rounded-[22px] px-3`}
    >
      <span className="relative flex h-[120px] w-[120px] items-center justify-center rounded-full bg-[#26262b] shadow-[inset_0_0_18px_rgba(0,0,0,0.6)] ring-4 ring-black/30">
        <span className="absolute inset-[18px] rounded-full border border-white/10" aria-hidden="true" />
        <span className="absolute inset-[38px] rounded-full border border-white/10" aria-hidden="true" />
        {taAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={taAvatar} alt="" className="h-11 w-11 rounded-full object-cover ring-2 ring-white/70" />
        ) : (
          <DefaultAvatar size={44} />
        )}
      </span>
      <p className={`text-[11px] ${WALL_TEXT}`}>{charName} 的黑胶</p>
    </button>
  );

  // ---------- 主屏图标格子（与机主主屏同款：60px 图标 + 11px 白标签） ----------

  const renderHomeAppIcon = (id: AppId) => {
    const app = APP_MAP[id];
    if (!app) return null;
    return (
      <button
        key={id}
        type="button"
        aria-label={`打开${app.name}`}
        onClick={() => openTaApp(id)}
        className="flex w-[68px] flex-col items-center gap-[5px] transition-transform duration-150 active:scale-90"
      >
        <span className="block h-[60px] w-[60px] overflow-hidden rounded-[15px]">
          <AppIconById id={id} />
        </span>
        <span className={`max-w-[74px] truncate text-center text-[11px] font-medium leading-none ${WALL_TEXT}`}>
          {app.name}
        </span>
      </button>
    );
  };

  const onViewportDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressClick.current = false; // 新手势清场：上一轮翻页残留不再误吃本次点击
    swipe.current = { x0: e.clientX, active: true };
  };
  const onViewportUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || !s.active) return;
    const dx = e.clientX - s.x0;
    if (Math.abs(dx) > 12) suppressClick.current = true; // 翻页手势不吃图标点击
    if (Math.abs(dx) > 36) flipTo(homePage + (dx < 0 ? 1 : -1));
  };
  const onViewportClickCapture = (e: React.SyntheticEvent) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      e.stopPropagation();
      e.preventDefault();
    }
  };

  // ---------- 渲染 ----------

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: wall?.src ? undefined : gradOf(contact.id) }}>
      {wall?.src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={wall.src} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/5 to-black/30" />

      <div className={`relative z-10 flex h-full flex-col ${subPage ? '' : 'pt-[54px]'}`}>
        {/* v4.9.80 机主令「顶部状态栏没有全屏显示」根修：内容页打开时容器不再叠 54px 顶垫，
            页面自带 pt-[54px] 且页面底色从物理屏顶 y=0 铺满——天气蓝渐变/相机黑机身/品牌色
            头部真正全屏，全局状态栏浮在页面底色上（同机主 App 的 data-bleed 口径） */}
        {/* 顶部悬浮胶囊行（全局状态栏正下方）：TA 的身份胶囊 + 退出胶囊（宽屏与机主主屏同款收敛列） */}
        {!subPage && (
          <div className="mx-auto w-full max-w-[520px] shrink-0 items-center justify-between px-4 pb-1 pt-1.5 flex">
            <div className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 ${WALL_PILL}`}>
              {taAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={taAvatar} alt="" className="h-[22px] w-[22px] rounded-full object-cover" />
              ) : (
                <DefaultAvatar size={22} />
              )}
              <span className={`flex items-center gap-1 text-[12px] font-semibold ${WALL_TEXT}`}>
                <Heart className="h-3 w-3 fill-white/80 text-white/80" />
                {charName} 的手机
              </span>
            </div>
            <button
              type="button"
              aria-label="退出 TA 的手机，返回联系人选择"
              onClick={backToPick}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-white transition active:scale-95 ${WALL_PILL}`}
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={2.4} />
              退出
            </button>
          </div>
        )}

        {subPage ? (
          /* 打开的 App 内容页（v4.9.80：铺满整屏、页面自管状态栏顶垫） */
          <div key={subPage} className="peek-page-in min-h-0 flex-1">{renderSub(subPage)}</div>
        ) : (
          <>
            {/* 分页视口（横向滑动翻页；页内容超出按机主主屏口径裁切不滚动） */}
            <div
              className="relative min-h-0 flex-1 overflow-hidden [touch-action:pan-y]"
              onPointerDown={onViewportDown}
              onPointerUp={onViewportUp}
              onPointerCancel={() => { swipe.current = null; }}
              onClickCapture={onViewportClickCapture}
            >
              <div
                ref={trackRef}
                data-testid="peek-pages-track"
                className="flex h-full w-full transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
                style={{ transform: `translateX(-${homePage * 100}%)` }}
              >
                {HOME_APP_PAGES.map((ids, p) => (
                  <div key={p} className="h-full w-full shrink-0 overflow-hidden" aria-hidden={p !== homePage} inert={p !== homePage}>
                    <div className="mx-auto grid h-fit w-full max-w-[520px] grid-cols-4 items-start gap-x-2 gap-y-[14px] px-5 pt-[18px]">
                      {p === 0 && (
                        <>
                          <div className="col-span-4 flex h-[168px] items-center justify-center">
                            <ClockGridWidget />
                          </div>
                          {WeatherTile}
                          {ContactTile}
                        </>
                      )}
                      {p === 1 && (
                        <>
                          {ProfileTile}
                          {BubbleTile}
                          {CalendarTile}
                        </>
                      )}
                      {p === 2 && (
                        <>
                          {MusicTile}
                          {VinylTile}
                        </>
                      )}
                      {ids.map((id) => renderHomeAppIcon(id))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Spotlight 搜索覆盖层（同机主主屏搜索胶囊入口，搜 TA 手机里的应用） */}
              {spotOpen && (
                <div
                  role="dialog"
                  aria-label="搜索 TA 的应用"
                  className="absolute inset-0 z-30 bg-black/45 backdrop-blur-2xl"
                  onClick={() => setSpotOpen(false)}
                >
                  <div className="mx-auto w-full max-w-[520px] px-5 pt-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2.5 rounded-full border border-white/60 bg-white/90 px-4 py-2.5 shadow-lg dark:border-white/20 dark:bg-white/15">
                      <Search className="h-4 w-4 shrink-0 text-[#8a8f95]" />
                      <input
                        autoFocus
                        value={spotQuery}
                        onChange={(e) => setSpotQuery(e.target.value)}
                        placeholder="搜索 TA 的应用"
                        aria-label="搜索 TA 的应用"
                        className="w-full bg-transparent text-[14px] text-[#22262b] outline-none placeholder:text-[#b0b5bb] dark:text-white"
                      />
                      {spotQuery && (
                        <button
                          type="button"
                          aria-label="清空搜索"
                          onClick={() => setSpotQuery('')}
                          className="shrink-0 rounded-full p-0.5 text-[#8a8f95] transition active:scale-90"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mx-auto mt-5 grid max-h-[62%] w-full max-w-[520px] grid-cols-4 items-start gap-y-4 overflow-y-auto px-6" onClick={(e) => e.stopPropagation()}>
                    {spotFiltered.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        aria-label={`打开${a.name}`}
                        onClick={() => openTaApp(a.id)}
                        className="flex w-[68px] flex-col items-center gap-[5px] transition active:scale-90"
                      >
                        <span className="block h-[60px] w-[60px] overflow-hidden rounded-[15px]">
                          <AppIconById id={a.id} />
                        </span>
                        <span className={`max-w-[74px] truncate text-center text-[11px] font-medium leading-none ${WALL_TEXT}`}>{a.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 页点/搜索互换区（翻页后页点短暂显示，平时显示搜索胶囊——同机主主屏交互） */}
            <div className="relative h-[34px] w-full shrink-0">
              <div
                aria-hidden={!dotsVisible}
                className={`absolute inset-0 flex items-center justify-center gap-[7px] pb-[10px] transition-all duration-200 ${
                  dotsVisible ? 'scale-100 opacity-100' : 'pointer-events-none scale-90 opacity-0'
                }`}
              >
                {HOME_APP_PAGES.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`第 ${i + 1} 页`}
                    aria-current={i === homePage}
                    onClick={() => flipTo(i)}
                    className={`h-[7px] rounded-full transition-all duration-200 ${
                      i === homePage ? 'w-[20px] bg-white' : 'w-[7px] bg-white/40'
                    }`}
                  />
                ))}
              </div>
              <div
                aria-hidden={dotsVisible}
                className={`absolute inset-0 flex items-center justify-center pb-[10px] transition-all duration-200 ${
                  dotsVisible ? 'pointer-events-none scale-90 opacity-0' : 'scale-100 opacity-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => { setSpotQuery(''); setSpotOpen(true); }}
                  className="flex items-center gap-[6px] rounded-full bg-black/45 px-[16px] py-[7px] text-[13px] font-medium text-white backdrop-blur-xl transition-transform duration-150 active:scale-95"
                  aria-label="搜索 TA 的应用"
                >
                  <Search className="h-[13px] w-[13px]" aria-hidden="true" />
                  搜索
                </button>
              </div>
            </div>

            {/* Dock（与机主主屏同款毛玻璃底座与四件 App；容器 pointer-events-none 穿透——
                矮视口下网格底行图标会伸进 Dock 背板，不穿透的话底行 App 按压全被 Dock 截胡） */}
            <div className="pointer-events-none shrink-0 px-5 pb-4 pt-1">
              <div className="pointer-events-none mx-auto flex w-fit min-w-[120px] items-center gap-[18px] rounded-[32px] bg-white/[0.16] px-[14px] py-[13px] shadow-[0_4px_18px_rgba(0,0,0,0.18)] ring-1 ring-white/[0.12] backdrop-blur-2xl">
                {DOCK_IDS.map((id) => {
                  const app = APP_MAP[id];
                  if (!app) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-label={`打开${app.name}`}
                      onClick={() => openTaApp(id)}
                      className="pointer-events-auto relative block h-[58px] w-[58px] transition active:scale-90"
                    >
                      <span className="block h-full w-full overflow-hidden rounded-[15px]">
                        <AppIconById id={id} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {/* 空包提示（生成彻底失败时进来的兜底态） */}
      {pack.createdAt === 0 && !busySection && !subPage && (
        <button
          type="button"
          onClick={() => void regenerateAll()}
          className="absolute bottom-[132px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/40 bg-black/45 px-4 py-2 text-[12px] font-medium text-white backdrop-blur-xl transition active:scale-95"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          重新生成 TA 的手机内容
        </button>
      )}
    </div>
  );
}
