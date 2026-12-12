'use client';

/**
 * 全局悬浮工具（v4.9.11 悬浮助手；v4.9.15 紧凑版；v4.9.17 机主令专项再改版）：
 * 手机右下角常驻可拖拽悬浮球（桌宠皮肤），点按随机动作演完后在球旁弹出
 * 「快捷控制」紧凑面板（卡片化、灰白基调、无描边）：
 *
 * - v146 快捷操作自定义（机主令）：快捷操作宫格支持增删/排序（编辑模式 + localStorage 持久）；
 *   相机→相机 App、相册→相册 App（QQ 项已随 QQ App 下线移除）；音乐项打开新音乐面板；
 * - v146 音乐面板（机主令）：封面 + 歌名 + 上一首/下一首 + 歌词快进快退（±5s，当前句高亮）；
 * - v146 提示词查看器（机主令）：查看本次会话实际发送给大模型的完整提示词（buildChatPreview
 *   与真实发送同一套拼装），不再跳设置›提示词预设页；
 * - v146 删「即点即生效 · 演完动作再弹」副标；
 * - v4.9.18 快捷操作宫格（回主屏/锁屏/日夜主题/微信/音乐…；QQ 项已随 QQ App 下线移除）；
 * - 当前 API 卡：点按 = 快捷操作二级弹窗（API 预设/世界书/模型快切）；
 * - 悬浮球大小/透明度双滑杆；
 * - 面板避让按「立绘皮肤整只」算。
 *
 * 层级 z-[56]：高于 App 窗口（z-40）与迷你播放器（z-55），低于多任务切换器（z-60）/
 * 锁屏（z-65）——锁定/熄屏/多任务时隐藏。data-suppress-edge-gesture：防止拖球触发
 * 底部边缘多任务手势（PhoneShell L281 起手跳过带此标记的元素）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Code2,
  Copy,
  House,
  Images,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Minus,
  Moon,
  Music,
  Pause,
  Play,
  Plus,
  Rewind,
  FastForward,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { useSettings, useUI } from '@/lib/ios/store';
// v4.9.7 悬浮球唯一形象：DeepSeek娘·小鲸鲸全身皮肤（机主令「样式全删，就做一个」）；
// v4.9.8 升级桌宠：点按随机动作/双击翻滚/长按摸头/抓住左右甩会晕
import { useBallPet, BallSkinLayer } from './FloatBallSkin';
// v4.9.11 悬浮助手面板共享区块（v4.9.17 只留 API 模型快切：听歌胶囊已按机主令删除）
import { FAApiModelsSection } from './float-assist-sections';
import { getActiveProactiveChats } from '@/lib/ios/proactive-msg';
// v146 提示词查看器：本次会话实际提示词（buildChatPreview 与真实发送同一套拼装库）
import { buildChatPreview, CHANNEL_LABELS, listPreviewContacts, resolvePreviewChannel, type PreviewResult } from '@/lib/ios/prompt-preview';
// v146 音乐面板：封面/歌名/上一首下一首/歌词快进快退（±5s）
import { useMusic } from '@/lib/ios/music-store';
import { songCover } from '@/lib/ios/music-api';
import { loadBooks, saveBooks, getBoundBookIds, setBoundBookIds, type WorldBook } from '@/lib/ios/worldbook';
import { listContacts } from '@/lib/ios/contacts-store';
import type { ApiConfig, ApiPreset } from '@/lib/ios/store';
import { Slider } from '@/components/ui/slider';

// ---------------- 常量 ----------------

/** 内置 API 预设（与 settings.tsx ApiPage 同一份清单；点击只换 baseUrl+model，保留已填的 Key） */
const BUILTIN_API_PRESETS: { name: string; baseUrl: string; model: string }[] = [
  { name: 'OpenAI 官方', baseUrl: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-chat' },
  { name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
  { name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
];

/** 悬浮球位置持久化（相对右下锚点的 x/y 偏移；localStorage） */
const BALL_POS_KEY = 'assist-ball-pos';

/** 球尺寸与右下偏移（与 className 同步：h/w-52 + right-14 / bottom-104） */
const BALL_SIZE = 52;
const BALL_RIGHT = 14;
const BALL_BOTTOM = 104;

/** v4.9.15 紧凑面板宽度（机主令「面板太大」：从 316 收窄到 288，卡片化紧凑布局） */
const PANEL_W = 288;

// ---------------- v146 快捷操作自定义（增删/排序，localStorage 持久） ----------------

/** 快捷项池：全部可放进宫格的功能（key 唯一；act 点击即生效）。
 *  相机/相册项进入对应系统 App（QQ 项已随 QQ App 下线移除）；
 *  音乐项不再直接开音乐 App，而是打开音乐控制面板（面板里可跳音乐 App）。 */
interface QuickItem {
  key: string;
  label: string;
  icon: typeof House;
  act: () => void;
}

const QUICK_ITEM_POOL: QuickItem[] = [
  { key: 'home', label: '回主屏', icon: House, act: () => useUI.getState().closeApp() },
  { key: 'lock', label: '锁屏', icon: Lock, act: () => useUI.getState().lock() },
  { key: 'wechat', label: '微信', icon: MessageSquare, act: () => { const ui = useUI.getState(); if (ui.activeApp === 'wechat') return; ui.closeApp(); window.setTimeout(() => useUI.getState().openApp('wechat'), 90); } },
  { key: 'music', label: '音乐', icon: Music, act: () => undefined }, // 宫格内由 onOpenMusic 覆盖（打开音乐控制面板）
  { key: 'theme', label: '日夜间', icon: Sun, act: () => { const cur = useSettings.getState().theme; useSettings.getState().setTheme(cur === 'dark' ? 'light' : 'dark'); } },
  { key: 'camera', label: '相机', icon: Camera, act: () => useUI.getState().openApp('camera') },
  { key: 'photos', label: '相册', icon: Images, act: () => useUI.getState().openApp('photos') },
];

/** 默认宫格（QQ 项已随 QQ App 下线移除） */
const DEFAULT_QUICK_ITEMS = ['home', 'lock', 'theme', 'wechat', 'music'];
const QUICK_ITEMS_KEY = 'assist-quick-items';

/** 读取用户自定义顺序（过滤失效 key；空数组回默认） */
function loadQuickItems(): string[] {
  try {
    const raw = window.localStorage.getItem(QUICK_ITEMS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) {
        const valid = arr.filter((k) => typeof k === 'string' && QUICK_ITEM_POOL.some((it) => it.key === k));
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    /* 坏数据回默认 */
  }
  return DEFAULT_QUICK_ITEMS;
}

function saveQuickItems(keys: string[]): void {
  try {
    window.localStorage.setItem(QUICK_ITEMS_KEY, JSON.stringify(keys));
  } catch {
    /* 存储不可用仅本次会话生效 */
  }
}

/** 把悬浮球偏移钳回层内（球完全保持在手机框内，与 dragConstraints 同一约束盒） */
function clampBallPos(x: number, y: number, layerW: number, layerH: number): { x: number; y: number } {
  return {
    x: Math.min(Math.max(x, -(layerW - BALL_RIGHT - BALL_SIZE)), BALL_RIGHT),
    y: Math.min(Math.max(y, -(layerH - BALL_BOTTOM - BALL_SIZE)), BALL_BOTTOM),
  };
}

/** 当前 apiConfig 是否就是某份预设配置（baseUrl+model+key 三者一致才算「当前选中」） */
function sameConfig(a: ApiConfig, b: Partial<ApiConfig>): boolean {
  return a.baseUrl.trim() === (b.baseUrl ?? '').trim() && a.model.trim() === (b.model ?? '').trim() && a.apiKey === (b.apiKey ?? '');
}

// ---------------- 灰白风格样式片段（与悬浮助手面板同一设计语言：无描边、卡片轻底） ----------------

/** 弹窗主体：灰白磨砂玻璃大圆角面板（无描边——机主令「外面没有边框」） */
const GLASS_SHEET =
  'bg-[#F4F4F6]/[0.94] backdrop-blur-2xl shadow-[0_-12px_56px_rgba(0,0,0,0.24)] dark:bg-[#2A2A2D]/[0.92]';
/** 弹窗内小容器（列表/代码块外框）：更轻的灰白底，无描边 */
const GLASS_GROUP =
  'bg-zinc-500/[0.08] backdrop-blur-xl dark:bg-white/[0.06]';

// ---------------- 底部弹窗外壳 ----------------

function SheetShell({
  title,
  subtitle,
  icon,
  onClose,
  children,
  testId,
}: {
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <motion.div
      // 关键：外层 layer 是 pointer-events-none，这里必须显式恢复，否则整个弹窗点击穿透
      className="pointer-events-auto absolute inset-0 z-[90] flex flex-col justify-end"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      data-testid={testId}
    >
      <button type="button" aria-label="关闭" className="absolute inset-0 cursor-default bg-black/30 backdrop-blur-[3px]" onClick={onClose} />
      <motion.div
        initial={{ y: 60, opacity: 0.6 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 80, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 420, damping: 38 }}
        className={`relative mx-2 mb-2 flex max-h-[76%] flex-col overflow-hidden rounded-[30px] ${GLASS_SHEET}`}
      >
        {/* iOS 抓手条 */}
        <span aria-hidden className="mx-auto mt-2 block h-[5px] w-9 shrink-0 rounded-full bg-black/[0.12] dark:bg-white/20" />
        {/* 标题栏（灰白线条风：裸线性图标，无圆片底） */}
        <div className="flex items-center gap-2.5 px-4 pb-2.5 pt-2">
          <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center text-zinc-500 dark:text-zinc-300" aria-hidden>
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16.5px] font-bold leading-tight text-foreground">{title}</span>
            {subtitle ? <span className="block truncate text-[11.5px] leading-tight text-muted-foreground">{subtitle}</span> : null}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-500/10 active:bg-zinc-500/15 dark:text-zinc-300 dark:hover:bg-white/10 dark:active:bg-white/15"
          >
            <X className="h-[17px] w-[17px]" strokeWidth={2.1} />
          </button>
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5">{children}</div>
      </motion.div>
    </motion.div>
  );
}

// ---------------- 快捷操作弹窗（API 预设 + 世界书 + API 模型快切） ----------------

/** 列表行（API / 世界书共用）：灰白胶囊行（无描边），当前选中 = 深灰底高亮 */
function QuickRow({ label, value, active, onClick, testId }: { label: string; value?: string; active: boolean; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={`flex min-h-[46px] w-full items-center gap-2.5 rounded-full px-3.5 py-2 text-left transition-all ${
        active
          ? 'bg-zinc-500/[0.14] dark:bg-white/[0.13]'
          : 'active:bg-zinc-500/[0.10] dark:active:bg-white/[0.08]'
      }`}
    >
      <span className="min-w-0 flex-1 text-foreground">
        <span className="block truncate text-[14px] font-semibold leading-tight">{label}</span>
        {value ? <span className="mt-0.5 block truncate text-[11px] leading-tight text-muted-foreground">{value}</span> : null}
      </span>
      {active ? (
        <Check className="h-[15px] w-[15px] shrink-0 text-zinc-600 dark:text-zinc-200" strokeWidth={2.6} />
      ) : (
        <span className="w-[22px]" />
      )}
    </button>
  );
}

function QuickOpsSheet({ onClose }: { onClose: () => void }) {
  const apiConfig = useSettings((s) => s.apiConfig);
  const apiPresets = useSettings((s) => s.apiPresets);
  const updateApiConfig = useSettings((s) => s.updateApiConfig);

  // 书单/当前聊天都是同步 kv 读：懒初始化，不用 effect（打开弹窗时给首帧，无级联渲染）
  const [books, setBooks] = useState<WorldBook[] | null>(() => loadBooks());
  const [activeChat, setActiveChat] = useState<{ app: 'wx' | 'sms'; cid: string; name: string } | null>(() => {
    const act = getActiveProactiveChats();
    return act.length > 0 ? { app: act[act.length - 1].app, cid: act[act.length - 1].cid, name: act[act.length - 1].cid } : null;
  });
  const [boundIds, setBoundIds] = useState<string[]>(() => {
    const act = getActiveProactiveChats();
    return act.length > 0 ? getBoundBookIds(act[act.length - 1].cid) : [];
  });
  const [hint, setHint] = useState('');

  // 当前聊天角色名（异步补齐）
  useEffect(() => {
    if (!activeChat) return;
    let alive = true;
    void listContacts().then((all) => {
      if (!alive) return;
      const hit = all.find((c) => c.id === activeChat.cid);
      if (hit) setActiveChat((cur) => (cur && cur.cid === hit.id ? { ...cur, name: hit.name } : cur));
    });
    return () => {
      alive = false;
    };
  }, [activeChat?.cid]);

  /** 当前 apiConfig 是否匹配内置预设（baseUrl+model；Key 保留用户已填值，故不比对 key） */
  const builtinActive = (p: (typeof BUILTIN_API_PRESETS)[number]): boolean =>
    apiConfig.baseUrl.trim() === p.baseUrl && apiConfig.model.trim() === p.model;
  const userPresetActive = (p: ApiPreset): boolean => sameConfig(apiConfig, p.config);
  const anyPresetActive =
    BUILTIN_API_PRESETS.some(builtinActive) || apiPresets.some(userPresetActive);

  /** 世界书是否对当前聊天生效（局部/专属 = 已挂载且启用；全局 = 启用） */
  const bookActiveForChat = (b: WorldBook): boolean => {
    if (b.scope === 'global') return b.enabled;
    return activeChat != null && b.enabled && boundIds.includes(b.id);
  };

  const toggleBook = (b: WorldBook) => {
    if (!books) return;
    if (!activeChat) {
      setHint('先打开一个聊天（微信/QQ/信息），再点世界书即可应用到该聊天');
      window.setTimeout(() => setHint(''), 2600);
      return;
    }
    if (b.scope === 'global') {
      // 全局书：切换的是总开关（对所有聊天生效）
      const next = books.map((x) => (x.id === b.id ? { ...x, enabled: !x.enabled } : x));
      saveBooks(next);
      setBooks(next);
      setHint(b.enabled ? `已停用全局世界书「${b.name}」` : `已启用全局世界书「${b.name}」`);
    } else {
      // 局部/专属书：挂载到当前聊天（再点 = 取消挂载）
      const next = boundIds.includes(b.id) ? boundIds.filter((x) => x !== b.id) : [...boundIds, b.id];
      setBoundBookIds(activeChat.cid, next);
      setBoundIds(next);
      setHint(boundIds.includes(b.id) ? `已从当前聊天移除「${b.name}」` : `「${b.name}」已应用到当前聊天，下次发送即生效`);
    }
    window.setTimeout(() => setHint(''), 2600);
  };

  const clearBindings = () => {
    if (!activeChat) return;
    setBoundBookIds(activeChat.cid, []);
    setBoundIds([]);
    setHint('已清空当前聊天的世界书挂载');
    window.setTimeout(() => setHint(''), 2600);
  };

  const Row = QuickRow;

  return (
    <SheetShell
      title="快捷操作"
      subtitle="全局默认"
      icon={<SlidersHorizontal className="h-[19px] w-[19px]" strokeWidth={1.9} />}
      onClose={onClose}
      testId="assist-quickops-sheet"
    >
      {/* ---- API 区块（灰白线条风：裸 Code2 线性图标） ---- */}
      <div className="flex items-center gap-2 px-1 pb-1.5 pt-0.5">
        <span className="flex h-[22px] w-[22px] items-center justify-center text-zinc-500 dark:text-zinc-300" aria-hidden>
          <Code2 className="h-[15px] w-[15px]" strokeWidth={2} />
        </span>
        <span className="text-[13.5px] font-bold text-foreground">API</span>
        <span className="ml-auto truncate text-[11px] text-muted-foreground">{apiConfig.baseUrl ? apiConfig.model || apiConfig.baseUrl : '未设置'}</span>
      </div>
      <div className={`rounded-[24px] p-1.5 ${GLASS_GROUP}`} >
        {!anyPresetActive ? (
          <Row
            label="当前自定义配置"
            value={`${apiConfig.baseUrl || '未设置地址'} · ${apiConfig.model || '未设置模型'}`}
            active
            testId="assist-api-custom"
            onClick={() => {
              useUI.getState().setPendingSettingsPage('api');
              useUI.getState().switchToApp('settings');
            }}
          />
        ) : null}
        {BUILTIN_API_PRESETS.map((p) => (
          <Row
            key={p.name}
            label={p.name}
            value={p.model}
            active={builtinActive(p)}
            testId={`assist-api-builtin-${p.name}`}
            onClick={() => updateApiConfig({ baseUrl: p.baseUrl, model: p.model })}
          />
        ))}
        {apiPresets.map((p) => (
          <Row
            key={p.id}
            label={p.name}
            value={`${p.config.model} · ${p.config.baseUrl.includes('openai.com') ? 'OpenAI 兼容' : '自定义地址'}`}
            active={userPresetActive(p)}
            testId={`assist-api-preset-${p.id}`}
            onClick={() => updateApiConfig(p.config)}
          />
        ))}
      </div>
      <p className="mt-1.5 px-2 text-[10.5px] leading-relaxed text-muted-foreground/70">
        点击立即切换全局模型（保留已填的 Key；自定义 Key 在 设置 › 开发者 › API 配置 里填）。切换后下一次发送即生效。
      </p>

      {/* ---- 世界书区块（灰白线条风：裸 BookOpen 线性图标） ---- */}
      <div className="mt-4 flex items-center gap-2 px-1 pb-1.5">
        <span className="flex h-[22px] w-[22px] items-center justify-center text-zinc-500 dark:text-zinc-300" aria-hidden>
          <BookOpen className="h-[15px] w-[15px]" strokeWidth={2} />
        </span>
        <span className="text-[13.5px] font-bold text-foreground">世界书</span>
        {activeChat ? (
          <span className="ml-auto flex min-w-0 items-center gap-2">
            <span className="truncate text-[11px] text-muted-foreground">
              当前聊天：{activeChat.app === 'wx' ? '微信' : '信息'} · {activeChat.name}
            </span>
            <button type="button" onClick={clearBindings} className="shrink-0 rounded-full bg-zinc-500/10 px-2.5 py-[3px] text-[11px] font-semibold text-zinc-600 active:bg-zinc-500/20 dark:bg-white/10 dark:text-zinc-200 dark:active:bg-white/20">
              清空
            </button>
          </span>
        ) : (
          <span className="ml-auto text-[11px] text-muted-foreground">未打开聊天</span>
        )}
      </div>
      <div className={`rounded-[24px] p-1.5 ${GLASS_GROUP}`} data-testid="assist-wb-list">
        {books == null ? (
          <p className="px-4 py-3 text-[12.5px] text-muted-foreground">正在读取…</p>
        ) : books.length === 0 ? (
          <p className="px-4 py-4 text-center text-[12.5px] text-muted-foreground">暂无世界书</p>
        ) : (
          books.map((b) => (
            <Row
              key={b.id}
              label={b.name}
              value={`${b.entries.length} 条 · ${b.scope === 'global' ? '全局' : b.scope === 'exclusive' ? '专属' : '挂载'}${b.enabled ? '' : ' · 已停用'}`}
              active={bookActiveForChat(b)}
              testId={`assist-wb-${b.id}`}
              onClick={() => toggleBook(b)}
            />
          ))
        )}
      </div>
      <p className="mt-1.5 px-2 text-[10.5px] leading-relaxed text-muted-foreground/70">
        {activeChat
          ? '点击世界书挂载到当前聊天（再点移除），下次发送即生效；全局书点击 = 启用/停用。'
          : '先在微信/QQ/信息里打开一个聊天，这里就能一键把世界书挂上去。'}
      </p>

      {/* ---- 识图/语音/生图模型快切（v4.9.15 从球旁面板收进这里——面板保持紧凑） ---- */}
      <div className="mt-4">
        <FAApiModelsSection />
      </div>
      {hint ? (
        <p className="mt-2.5 rounded-full bg-zinc-500/[0.10] px-4 py-2.5 text-center text-[12px] font-medium text-foreground/85 backdrop-blur-xl dark:bg-white/[0.09] dark:text-white/85" data-testid="assist-quickops-hint">
          {hint}
        </p>
      ) : null}
    </SheetShell>
  );
}

// ---------------- 听歌弹窗已删（v4.9.17 机主令「听歌删除」） ----------------

// ---------------- 紧凑面板：悬浮球大小 / 透明度（v4.9.17 机主令「在面板上面添加」） ----------------

/** 悬浮球调节：双滑杆即拖即生效（三球同步；与悬浮助手页同一套 settings kv） */
function BallTuneRow() {
  const scale = useSettings((s) => s.floatBallScale);
  const setScale = useSettings((s) => s.setFloatBallScale);
  const opacity = useSettings((s) => s.floatBallOpacity);
  const setOpacity = useSettings((s) => s.setFloatBallOpacity);
  return (
    <div className="rounded-[18px] bg-zinc-500/[0.07] px-3 py-2 dark:bg-white/[0.06]" data-testid="assist-ball-tune">
      <p className="pb-1.5 text-[10.5px] font-semibold text-foreground">悬浮球</p>
      <div className="flex items-center gap-2">
        <span className="w-[30px] shrink-0 text-[10px] text-muted-foreground">大小</span>
        <Slider
          className="min-w-0 flex-1"
          value={[scale]}
          min={0.8}
          max={1.6}
          step={0.05}
          onValueChange={(v) => setScale(v[0] ?? 1)}
          aria-label="悬浮球大小"
          data-testid="assist-tune-scale"
        />
        <span className="w-[36px] shrink-0 text-right text-[10px] font-semibold tabular-nums text-foreground/80">{Math.round(scale * 100)}%</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="w-[30px] shrink-0 text-[10px] text-muted-foreground">透明</span>
        <Slider
          className="min-w-0 flex-1"
          value={[opacity]}
          min={0.35}
          max={1}
          step={0.05}
          onValueChange={(v) => setOpacity(v[0] ?? 1)}
          aria-label="悬浮球透明度"
          data-testid="assist-tune-opacity"
        />
        <span className="w-[36px] shrink-0 text-right text-[10px] font-semibold tabular-nums text-foreground/80">{Math.round(opacity * 100)}%</span>
      </div>
    </div>
  );
}

// ---------------- v4.9.18 快捷操作宫格（v146 自定义：增删/排序，机主令） ----------------

/** 快捷操作行：可自定义的功能宫格（默认 回主屏/锁屏/日夜间/QQ/微信/音乐）——
 *  全部本地即时生效、点完面板不收（可连续操作）；打开 App 与锁屏全走既有 UI store
 *  通道（锁屏时面板随层隐藏，解锁后回来——语义与真机一致）。
 *  v146 编辑模式：「编辑」按钮进入——已添加项可删（–）/可上下移；未添加项在下方点 + 加入；
 *  顺序存 localStorage（assist-quick-items），「恢复默认」一键回位。 */
function QuickOpsRow({ onOpenMusic }: { onOpenMusic: () => void }) {
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  const dark = theme === 'dark';
  /** 已启用的快捷项（有序） */
  const [enabled, setEnabled] = useState<string[]>(() => loadQuickItems());
  /** v146 编辑模式（增删/排序） */
  const [editing, setEditing] = useState(false);

  const commit = (next: string[]): void => {
    setEnabled(next);
    saveQuickItems(next);
  };

  /** 项渲染信息（theme 项动态日/夜间） */
  const itemOf = (key: string): { label: string; icon: typeof House; act: () => void } | null => {
    if (key === 'theme') {
      return { label: dark ? '日间' : '夜间', icon: dark ? Sun : Moon, act: () => setTheme(dark ? 'light' : 'dark') };
    }
    const hit = QUICK_ITEM_POOL.find((it) => it.key === key);
    if (!hit) return null;
    if (key === 'music') return { label: hit.label, icon: hit.icon, act: onOpenMusic };
    return hit;
  };

  const move = (idx: number, dir: -1 | 1): void => {
    const to = idx + dir;
    if (to < 0 || to >= enabled.length) return;
    const next = [...enabled];
    const [it] = next.splice(idx, 1);
    next.splice(to, 0, it);
    commit(next);
  };

  return (
    <div className="rounded-[18px] bg-zinc-500/[0.07] px-2.5 py-2 dark:bg-white/[0.06]" data-testid="assist-quickrow">
      <div className="flex items-center pb-1.5 pl-0.5">
        <p className="text-[10.5px] font-semibold text-foreground">快捷操作</p>
        {/* v146 自定义入口：编辑（增删/排序）/ 完成 */}
        <button
          type="button"
          data-testid="assist-quick-edit"
          aria-label={editing ? '完成编辑' : '编辑快捷操作'}
          onClick={() => setEditing((v) => !v)}
          className={`ml-auto rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition-colors active:scale-95 ${
            editing ? 'bg-zinc-800 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'bg-zinc-500/[0.12] text-foreground/75 dark:bg-white/[0.10] dark:text-white/80'
          }`}
        >
          {editing ? '完成' : '编辑'}
        </button>
        {editing && (
          <button
            type="button"
            data-testid="assist-quick-reset"
            aria-label="恢复默认快捷操作"
            onClick={() => commit(DEFAULT_QUICK_ITEMS)}
            className="ml-1.5 rounded-full bg-zinc-500/[0.12] px-2.5 py-1 text-[10.5px] font-semibold text-foreground/75 transition-colors active:scale-95 dark:bg-white/[0.10] dark:text-white/80"
          >
            恢复默认
          </button>
        )}
      </div>
      {/* 已启用项（编辑模式可删可排序） */}
      <div className="grid grid-cols-3 gap-1" data-testid="assist-quick-grid">
        {enabled.map((key, idx) => {
          const it = itemOf(key);
          if (!it) return null;
          return (
            <div key={key} className="relative">
              <button
                type="button"
                onClick={editing ? undefined : it.act}
                aria-label={it.label}
                data-testid={`assist-quick-${key}`}
                className="flex min-h-[46px] w-full flex-col items-center justify-center gap-1 rounded-[12px] py-1 text-foreground/85 transition-all active:bg-zinc-500/[0.14] dark:text-white/85 dark:active:bg-white/[0.12]"
              >
                <it.icon className="h-[17px] w-[17px]" strokeWidth={1.9} aria-hidden />
                <span className="text-[9.5px] font-medium leading-none">{it.label}</span>
              </button>
              {editing && (
                <>
                  <button
                    type="button"
                    aria-label={`移除${it.label}`}
                    data-testid={`assist-quick-del-${key}`}
                    onClick={() => commit(enabled.filter((k) => k !== key))}
                    className="absolute -left-0.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#FA5151] text-white shadow active:scale-90"
                  >
                    <Minus className="h-3 w-3" strokeWidth={2.6} />
                  </button>
                  <div className="absolute -right-0.5 top-0 flex flex-col gap-[2px]">
                    <button
                      type="button"
                      aria-label={`${it.label}上移`}
                      onClick={() => move(idx, -1)}
                      className="flex h-[15px] w-[15px] items-center justify-center rounded-full bg-zinc-500/25 text-foreground/80 active:scale-90 dark:bg-white/20 dark:text-white/80"
                    >
                      <ChevronUp className="h-2.5 w-2.5" strokeWidth={2.6} />
                    </button>
                    <button
                      type="button"
                      aria-label={`${it.label}下移`}
                      onClick={() => move(idx, 1)}
                      className="flex h-[15px] w-[15px] items-center justify-center rounded-full bg-zinc-500/25 text-foreground/80 active:scale-90 dark:bg-white/20 dark:text-white/80"
                    >
                      <ChevronDown className="h-2.5 w-2.5" strokeWidth={2.6} />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
        {enabled.length === 0 && (
          <p className="col-span-3 py-3 text-center text-[11px] text-muted-foreground">没有快捷项了——下面添加</p>
        )}
      </div>
      {/* 编辑模式：未启用的项（点 + 加入宫格末尾） */}
      {editing && (
        <div className="mt-1.5 border-t border-black/[0.05] pt-1.5 dark:border-white/10" data-testid="assist-quick-pool">
          <p className="pb-1 pl-0.5 text-[10px] text-muted-foreground">可添加</p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_ITEM_POOL.filter((p) => !enabled.includes(p.key)).map((p) => (
              <button
                key={p.key}
                type="button"
                data-testid={`assist-quick-add-${p.key}`}
                onClick={() => commit([...enabled, p.key])}
                className="flex items-center gap-1 rounded-full bg-zinc-500/[0.10] px-2.5 py-[5px] text-[10.5px] font-medium text-foreground/85 transition active:scale-95 dark:bg-white/[0.10] dark:text-white/85"
              >
                <Plus className="h-3 w-3" strokeWidth={2.4} aria-hidden />
                {p.key === 'theme' ? '日夜间' : p.label}
              </button>
            ))}
            {QUICK_ITEM_POOL.every((p) => enabled.includes(p.key)) && (
              <span className="py-1 text-[10.5px] text-muted-foreground">全部已添加</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- 悬浮球 + 快捷控制紧凑面板 ----------------

/** 面板位置：相对 layer 的左偏移 + 上/下锚 + 最大高度（跟随球被拖后的实际位置） */
interface MenuPos {
  left: number;
  bottom?: number;
  top?: number;
  maxH: number;
}

export default function AssistiveTools() {
  const locked = useUI((s) => s.locked);
  const screenOff = useUI((s) => s.screenOff);
  const switcherOpen = useUI((s) => s.switcherOpen);
  // v4.9.57 机主令「悬浮助手弄一个开关，可以关闭，还有弄一个只显示悬浮球的选择，不显示面板」：
  // full=球+面板 / ballOnly=只球（点按不弹面板）/ off=完全隐藏（设置›悬浮工具›悬浮助手可切）
  const faMode = useSettings((s) => s.floatAssistantMode);
  // v4.9.17：面板里新增了大小/透明度滑杆——面板开着时拖大小会变皮肤框宽，
  // 面板位置要跟着重排（否则长出来的皮肤右翼又会压回面板上）
  const ballScale = useSettings((s) => s.floatBallScale);

  // v4.9.8 小鲸鲸桌宠：点按随机动作先演完再弹面板；双击翻滚；长按摸头（不弹面板）；甩晕
  const pet = useBallPet();
  const origTimer = useRef<number>(0);

  const layerRef = useRef<HTMLDivElement | null>(null);
  const ballRef = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPos | null>(null);
  // v146 弹窗：quickops=API 预设/世界书/模型快切；music=音乐控制面板；prompts=提示词查看器
  const [sheet, setSheet] = useState<'quickops' | 'music' | 'prompts' | null>(null);
  // 拖拽位置（相对右下锚点的偏移；与 MusicGlobalMini 唱片同款模式）——
  // localStorage 恢复放懒初始化（组件 dynamic ssr:false，window 必然可用），无 effect
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const raw = window.localStorage.getItem(BALL_POS_KEY);
      if (raw) {
        const p = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof p.x === 'number' && typeof p.y === 'number') return { x: p.x, y: p.y };
      }
    } catch {
      /* 坏数据回默认位置 */
    }
    return null;
  });
  const dragMovedRef = useRef(false);

  // v72.3 一次性自愈：老版本（v72.2 及之前）存过越界偏移会让球停在手机框外
  // （被框体裁剪到不可见/点不到）——挂载后按层尺寸拉回框内并回写存储。
  // 拖拽落点已在上锁钳位，这里对正常 pos 是无操作，不会循环
  useEffect(() => {
    if (!pos) return;
    const lr = layerRef.current?.getBoundingClientRect();
    if (!lr || lr.width === 0 || lr.height === 0) return;
    const p = clampBallPos(pos.x, pos.y, lr.width, lr.height);
    if (p.x !== pos.x || p.y !== pos.y) {
      setPos(p);
      try {
        window.localStorage.setItem(BALL_POS_KEY, JSON.stringify(p));
      } catch {
        /* 存储不可用仅本次会话生效 */
      }
    }
  }, [pos]);

  // v4.9.11 悬浮助手常驻：不再需要开关——球始终在场（锁定/熄屏/多任务时隐藏）
  // v4.9.57 模式开关：off → 整层隐藏；ballOnly → 球在场但点按不弹面板
  const visible = !locked && !screenOff && !switcherOpen && faMode !== 'off';

  // 模式切走（off / ballOnly）时收起已打开的面板与二级弹窗
  useEffect(() => {
    if (faMode !== 'full') {
      setMenuOpen(false);
      setSheet(null);
    }
  }, [faMode]);

  const openTool = (k: 'quickops' | 'music' | 'prompts') => {
    setMenuOpen(false);
    setSheet(k);
  };

  /** v4.9.17 机主令「点击当前API等于点击快捷操作」：当前 API 卡点按 = 快捷操作二级弹窗
 *  （API 预设/世界书/模型快切；不再整页跳设置——整页跳在部分状态下被拦截无反应） */
  const openApiQuick = () => openTool('quickops');

  /** v146 音乐控制面板（机主令：点击音乐进入新面板——可前进/后退音乐、前进/后退歌词、
   *  显示歌名和封面；面板里仍可一键进音乐 App） */
  const openMusicPanel = () => openTool('music');

  /** v146 提示词查看器（机主令：查看本次会话实际使用的提示词，而非进入默认预设界面）——
   *  弹窗内用 buildChatPreview 现场拼装当前聊天会话的完整 Prompt（与真实发送同一套库函数） */
  const openPromptsPage = () => openTool('prompts');

  /** 面板避让布局（读当前实际几何）：面板贴皮肤左侧 12px，放不下翻右侧；
   *  两侧都放不下（放大后的立绘占半屏宽）→ 放到立绘头顶上方；
   *  上方空间不足层高 45% 时翻球下方；高度上限 = 所在方向实际可用空间 */
  const layoutMenu = () => {
    const layer = layerRef.current;
    const ball = ballRef.current;
    if (layer && ball) {
      const lr = layer.getBoundingClientRect();
      const br = ball.getBoundingClientRect();
      const skin = (ball.querySelector('[data-testid="float-ball-whale-skin"]') ?? null) as HTMLElement | null;
      const sr = skin?.getBoundingClientRect();
      const skinL = sr ? sr.left - lr.left : br.left - lr.left;
      const skinR = sr ? sr.right - lr.left : br.right - lr.left;
      const skinT = sr ? sr.top - lr.top : br.top - lr.top;
      const relTop = br.top - lr.top;
      const spaceAbove = relTop + br.height;
      const below = spaceAbove < lr.height * 0.45;
      const maxH = Math.max(
        216,
        below ? lr.height - (relTop + br.height) - 16 : spaceAbove - 16,
      );
      // 左右：默认在皮肤左侧 12px；左边放不下（球被拖到左半屏）→ 翻到皮肤右侧；
      // 右侧也放不下（放大后的立绘占半屏宽）→ 放到立绘头顶上方（面板永不压住立绘）
      let left = skinL - PANEL_W - 12;
      if (left < 8) {
        const leftR = skinR + 12;
        if (leftR + PANEL_W <= lr.width - 8) {
          left = leftR;
        } else {
          // 头顶上方：水平居中夹进屏内，底边锚在立绘顶上 12px
          left = Math.min(Math.max(br.left + br.width / 2 - PANEL_W / 2, 8), Math.max(lr.width - PANEL_W - 8, 8));
          setMenuPos({
            left,
            bottom: Math.max(12, lr.height - skinT + 12),
            maxH: Math.max(216, skinT - 16),
          });
          return;
        }
      }
      setMenuPos(
        below
          ? { left, top: relTop + br.height + 10, maxH }
          : { left, bottom: lr.height - relTop - br.height + Math.round(br.height * 0.2), maxH },
      );
    }
  };

  /** 点按悬浮球：按球的当前实际位置（含拖拽 transform）在球旁弹出快捷控制面板。
   *  v4.9.17 机主令「悬浮球有时候会挡住面板里面的按钮」：避让改按「立绘皮肤整只」算——
   *  皮肤框（约球径×2 宽）比 52px 命中区宽得多，旧「按钮左缘 -10px」间隙下皮肤右翼
   *  压在面板右缘上（球 z-10 > 面板 z-5）挡按钮/挡点击；现取皮肤真实包围盒做间隙，
   *  面板与立绘零重叠（头顶台词气泡也顺带永不入面板）；其余上下/翻侧逻辑不变 */
  const toggleMenu = () => {
    // v4.9.57 只显示悬浮球模式：点按不弹面板（球只做桌宠互动，别把面板弹出来）
    if (faMode !== 'full') return;
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    layoutMenu();
    setMenuOpen(true);
  };

  // 面板开着时拖大小滑杆（皮肤框变宽）→ 重排避让位置，皮肤右翼不压回面板
  useEffect(() => {
    if (menuOpen) layoutMenu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ballScale]);

  return (
    <div
      ref={layerRef}
      className="pointer-events-none absolute inset-0"
      // v4.9.15 层级：常态 z-[56]（高于 App 窗口 z-40/迷你播放器 z-55，低于切换器 z-60/
      // 锁屏 z-65）；二级弹窗（快捷操作/听歌）打开时抬到 z-[58]——盖过语音助手球层（z-[57]），
      // 弹窗背板才算真正的模态（否则语音球/样式胶囊会压在弹窗上挡住关闭按钮）
      style={{ visibility: visible ? 'visible' : 'hidden', zIndex: sheet ? 58 : 56 }}
      data-testid="assist-tools-layer"
      data-suppress-edge-gesture
    >
      {/* 面板打开时的透明背板：点面板外任意处收起（iOS 辅助触控同款消费型关闭） */}
      {menuOpen ? (
        <button
          type="button"
          aria-label="收起快捷控制"
          className="pointer-events-auto absolute inset-0 cursor-default"
          onClick={() => setMenuOpen(false)}
          data-testid="assist-menu-backdrop"
        />
      ) : null}

      {/* 悬浮球：DeepSeek娘·小鲸鲸桌宠皮肤（v4.9.11 悬浮助手常驻球）。
          v4.9.12 手势喂指针事件：双指同按 = 捏脸蛋（连捏 3 次捏狠了委屈低头）。
          v4.9.13 z-10 高于面板 z-[5]：球体连同头顶台词气泡整层压在面板之上——
          面板贴球弹出时不再遮住说话气泡（机主令），拖动层级不变 */}
      <motion.button
        type="button"
        aria-label="悬浮助手"
        drag
        dragConstraints={layerRef}
        dragElastic={0.12}
        dragMomentum={false}
        whileTap={{ scale: 0.92 }}
        onPointerDown={(e) => {
          dragMovedRef.current = false;
          pet.onPointerDown(e);
        }}
        onPointerUp={(e) => {
          // 没怎么移动的松手 = 点按（拖动交给 framer-motion；位移阈值内视为 tap）
          if (!dragMovedRef.current) {
            // v4.9.8 小鲸鲸先做动作，演完再弹面板；双击翻滚；长按摸头不弹面板
            // v4.9.12 闹别扭时戳她 = 偷偷侧眼瞟你（不弹面板）
            if (pet.onPointerUp(true, e)) {
              window.clearTimeout(origTimer.current);
              origTimer.current = window.setTimeout(toggleMenu, 540);
            }
          } else {
            pet.onPointerUp(false, e);
          }
        }}
        onDrag={(_e, info) => {
          if (Math.abs(info.offset.x) > 6 || Math.abs(info.offset.y) > 6) {
            dragMovedRef.current = true;
            setMenuOpen(false);
          }
          pet.onDragMove(info);
        }}
        onDragEnd={(_e, info) => {
          pet.onDragEnd();
          // v72.3 修复：不能用 info.offset 直接当位置（只是本次手势的位移，会丢掉
          // 拖前的历史偏移，松手后球会瞬移）——累加到上次保存的位置，再钳回层内
          // （与 dragConstraints 同一约束盒，弹性越界也一并修正），松手原地定格无跳变
          const lr = layerRef.current?.getBoundingClientRect();
          const base = pos ?? { x: 0, y: 0 };
          const raw = { x: base.x + info.offset.x, y: base.y + info.offset.y };
          const p = lr && lr.width > 0 ? clampBallPos(raw.x, raw.y, lr.width, lr.height) : raw;
          setPos(p);
          try {
            window.localStorage.setItem(BALL_POS_KEY, JSON.stringify(p));
          } catch {
            /* 存储不可用仅本次会话生效 */
          }
        }}
        animate={pos ? { x: pos.x, y: pos.y } : undefined}
        transition={{ duration: 0.16 }}
        className="pointer-events-auto absolute bottom-[104px] right-[14px] z-10 flex h-[52px] w-[52px] touch-none select-none items-center justify-center rounded-full"
        data-testid="assist-ball"
        ref={ballRef}
      >
        {/* v4.9.8 小鲸鲸桌宠：全局状态 + 本球点按动作 + 待机生命感（眨眼/碎碎念/视线跟随） */}
        <BallSkinLayer face={pet.face} action={pet.action} ballSize={BALL_SIZE} />
      </motion.button>

      {/* 快捷控制紧凑面板（v4.9.16 机主令再精简再美化）：
          当前 API 卡（点按整页跳 设置›API）+ 聊天快捷开关 2×2（黑点开关）+
          底部三胶囊（听歌/提示词查看器/快捷操作）；字体/随机听歌/球调节已删；
          层级压在球之下（z-[5] < 球 z-10，球头顶的说话气泡永不被面板盖住）；
          灰白卡片化、无描边、轻柔大圆角磨砂 */}
      <AnimatePresence>
        {menuOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            style={
              menuPos
                ? {
                    left: menuPos.left,
                    ...(menuPos.bottom != null ? { bottom: menuPos.bottom } : { top: menuPos.top ?? 10 }),
                    maxHeight: Math.round(menuPos.maxH),
                  }
                : { right: 12, bottom: 170 }
            }
            className="pointer-events-auto absolute z-[5] flex w-[288px] flex-col overflow-hidden rounded-[26px] bg-[#F4F4F6]/[0.96] shadow-[0_16px_44px_rgba(24,26,32,0.16),0_3px_10px_rgba(24,26,32,0.08)] backdrop-blur-2xl dark:bg-[#2A2A2D]/[0.92]"
            data-testid="assist-panel"
          >
            {/* 面板头：快捷控制 + 关闭（v146 机主令删「即点即生效 · 演完动作再弹」副标） */}
            <div className="flex items-center gap-2.5 px-3.5 pb-2 pt-3">
              <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center text-zinc-500 dark:text-zinc-300" aria-hidden>
                <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15.5px] font-bold leading-tight text-foreground">快捷控制</span>
              </span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="关闭快捷控制"
                data-testid="assist-panel-close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-500/10 active:bg-zinc-500/15 dark:text-zinc-300 dark:hover:bg-white/10 dark:active:bg-white/15"
              >
                <X className="h-[17px] w-[17px]" strokeWidth={2.2} />
              </button>
            </div>
            {/* 紧凑内容：API 卡（点按 = 快捷操作弹窗）+ 快捷操作宫格（v146 可自定义）+ 球调节双滑杆 + 提示词胶囊 */}
            <div className="thin-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-3 pb-3">
              <CurrentApiCard onOpen={openApiQuick} />
              <QuickOpsRow onOpenMusic={openMusicPanel} />
              <BallTuneRow />
              <PromptPill onOpenPrompts={openPromptsPage} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 二级弹窗：快捷操作（API 预设/世界书/模型快切） */}
      <AnimatePresence>
        {sheet === 'quickops' ? <QuickOpsSheet key="quickops" onClose={() => setSheet(null)} /> : null}
      </AnimatePresence>

      {/* v146 音乐控制面板（机主令：前进/后退音乐、前进/后退歌词、歌名封面） */}
      <AnimatePresence>
        {sheet === 'music' ? <MusicPanelSheet key="music" onClose={() => setSheet(null)} /> : null}
      </AnimatePresence>

      {/* v146 提示词查看器（机主令：本次会话实际使用的提示词） */}
      <AnimatePresence>
        {sheet === 'prompts' ? <PromptViewerSheet key="prompts" onClose={() => setSheet(null)} /> : null}
      </AnimatePresence>
    </div>
  );
}

// ---------------- 紧凑面板的卡片区块 ----------------

/** 当前 API 卡（机主样式：图标片 + 「当前 API」小标 + 预设名粗体 + 模型 + ›）。
 *  v4.9.17 机主令「点击当前API等于点击快捷操作」：点按 = 快捷操作二级弹窗
 *  （API 预设即点即切 / 世界书挂载 / 识图·语音·生图模型快切） */
function CurrentApiCard({ onOpen }: { onOpen: () => void }) {
  const apiConfig = useSettings((s) => s.apiConfig);
  const apiPresets = useSettings((s) => s.apiPresets);
  const name = (() => {
    const b = BUILTIN_API_PRESETS.find(
      (p) => apiConfig.baseUrl.trim() === p.baseUrl && apiConfig.model.trim() === p.model,
    );
    if (b) return b.name;
    const u = apiPresets.find((p) => sameConfig(apiConfig, p.config));
    return u ? u.name : '自定义配置';
  })();
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="assist-panel-api"
      aria-label={`当前 API：${name}，点按打开快捷操作`}
      className="flex w-full items-center gap-2.5 rounded-[18px] bg-zinc-500/[0.09] px-3 py-2.5 text-left transition-all active:scale-[0.98] active:bg-zinc-500/[0.16] dark:bg-white/[0.07] dark:active:bg-white/[0.13]"
    >
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[12px] bg-zinc-500/[0.14] text-zinc-600 dark:bg-white/[0.12] dark:text-zinc-200" aria-hidden>
        <Layers className="h-[18px] w-[18px]" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-medium leading-tight text-muted-foreground">当前 API</span>
        <span className="block truncate text-[14px] font-bold leading-tight text-foreground">{name}</span>
        <span className="block truncate text-[10.5px] leading-tight text-muted-foreground/85">
          {apiConfig.model || apiConfig.baseUrl || '未设置'}
        </span>
      </span>
      <ChevronRight className="h-[15px] w-[15px] shrink-0 text-zinc-400" strokeWidth={2} />
    </button>
  );
}

/** v4.9.17 提示词胶囊（唯一胶囊；听歌/快捷操作胶囊已按机主令删除，其能力并进 API 卡）：
 *  v146 改为弹「本次会话实际提示词」查看器（不再跳设置›提示词预设页） */
function PromptPill({ onOpenPrompts }: { onOpenPrompts: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpenPrompts}
      data-testid="assist-pill-prompts"
      aria-label="提示词查看器：查看本次会话实际使用的提示词"
      className="flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full bg-zinc-500/[0.07] px-2 text-[11px] font-semibold text-foreground/90 transition-all active:scale-[0.96] active:bg-zinc-500/[0.14] dark:bg-white/[0.06] dark:active:bg-white/[0.12]"
    >
      <ScrollText className="h-[13px] w-[13px] text-zinc-500 dark:text-zinc-300" strokeWidth={2} aria-hidden />
      提示词查看器
    </button>
  );
}

// ---------------- v146 音乐控制面板（机主令：前进/后退音乐 · 歌词快进快退 · 歌名封面） ----------------

/** 歌词当前句：按播放位置找最后一条 t ≤ position 的行 */
function activeLyricIndex(lines: Array<{ t: number; text: string }>, pos: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].t <= pos + 0.2) idx = i;
    else break;
  }
  return idx;
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

function MusicPanelSheet({ onClose }: { onClose: () => void }) {
  const music = useMusic();
  const current = music.current;
  const playing = music.playing;
  const position = music.position;
  const duration = music.duration || (current?.duration ? current.duration / 1000 : 0);
  const artists =
    current?.artists?.map((a) => a.name).filter(Boolean).join('/') ||
    (current?.ar ? (Array.isArray(current.ar) ? current.ar.map((a) => a.name).join('/') : current.ar.name) : '') ||
    '';
  const lyricIdx = activeLyricIndex(music.lyricLines, position);
  const curLine = lyricIdx >= 0 ? music.lyricLines[lyricIdx] : null;

  /** 歌词快进快退（±5s，同步播放进度——歌词跟着走；头尾夹紧） */
  const nudge = (dt: number): void => {
    const to = Math.min(Math.max(0, position + dt), duration > 0 ? duration - 0.5 : position + dt);
    music.seek(to);
  };

  return (
    <SheetShell
      title="音乐"
      subtitle={current ? `${current.name}${artists ? ' · ' + artists : ''}` : '还没在放歌'}
      icon={<Music className="h-[19px] w-[19px]" strokeWidth={1.9} />}
      onClose={onClose}
      testId="assist-music-panel"
    >
      {current ? (
        <>
          {/* 封面 + 歌名（点封面进音乐 App） */}
          <div className="flex items-center gap-3.5 pb-3 pt-1">
            <button
              type="button"
              aria-label="打开音乐 App"
              data-testid="assist-music-open-app"
              onClick={() => {
                onClose();
                const ui = useUI.getState();
                if (ui.activeApp === 'music') return;
                ui.closeApp();
                window.setTimeout(() => useUI.getState().openApp('music'), 90);
              }}
              className="relative h-[92px] w-[92px] shrink-0 overflow-hidden rounded-[18px] bg-zinc-500/[0.12] shadow-lg transition active:scale-95"
            >
              {songCover(current) ? (
                <img src={songCover(current)} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-zinc-400">
                  <Music className="h-8 w-8" strokeWidth={1.6} aria-hidden />
                </span>
              )}
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[17px] font-bold leading-tight text-foreground" data-testid="assist-music-song">{current.name}</p>
              <p className="mt-1 truncate text-[12.5px] text-muted-foreground">{artists || '未知歌手'}</p>
              <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground" data-testid="assist-music-time">
                {fmtSec(position)} / {fmtSec(duration)}
              </p>
            </div>
          </div>

          {/* 进度条（只读展示；拖动由歌词快进快退按钮完成） */}
          <div
            className="mb-3 h-[5px] overflow-hidden rounded-full bg-zinc-500/[0.16] dark:bg-white/[0.12]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={Math.max(1, Math.round(duration))}
            aria-valuenow={Math.round(position)}
          >
            <div
              className="h-full rounded-full bg-zinc-500 transition-[width] duration-300 dark:bg-zinc-300"
              style={{ width: `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%` }}
            />
          </div>

          {/* 歌词区（当前句高亮 + 上下文；快进快退 ±5s） */}
          <div className={`rounded-[20px] p-3 ${GLASS_GROUP}`} data-testid="assist-music-lyric">
            <div className="flex items-center justify-between pb-2">
              <span className="text-[12.5px] font-bold text-foreground">歌词</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="歌词后退 5 秒"
                  data-testid="assist-music-lyric-back"
                  onClick={() => nudge(-5)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-500/[0.12] text-foreground/85 transition active:scale-90 dark:bg-white/[0.10] dark:text-white/85"
                >
                  <Rewind className="h-[15px] w-[15px]" strokeWidth={2.2} />
                </button>
                <span className="min-w-[52px] text-center text-[10.5px] tabular-nums text-muted-foreground">±5s</span>
                <button
                  type="button"
                  aria-label="歌词前进 5 秒"
                  data-testid="assist-music-lyric-fwd"
                  onClick={() => nudge(5)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-500/[0.12] text-foreground/85 transition active:scale-90 dark:bg-white/[0.10] dark:text-white/85"
                >
                  <FastForward className="h-[15px] w-[15px]" strokeWidth={2.2} />
                </button>
              </div>
            </div>
            {music.lyricLoading ? (
              <p className="flex items-center justify-center gap-2 py-4 text-[12px] text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> 歌词加载中…
              </p>
            ) : music.lyricLines.length > 0 ? (
              <div className="max-h-[132px] space-y-1.5 overflow-hidden">
                {[-2, -1, 0, 1, 2].map((off) => {
                  const line = music.lyricLines[lyricIdx + off];
                  if (!line) return <p key={off} className="h-[18px]" />;
                  const active = off === 0;
                  return (
                    <p
                      key={`${line.t}-${off}`}
                      className={`truncate text-center leading-[18px] transition-all ${
                        active ? 'text-[14px] font-semibold text-foreground' : 'text-[12px] text-muted-foreground/70'
                      }`}
                    >
                      {line.text || '♪'}
                    </p>
                  );
                })}
              </div>
            ) : (
              <p className="py-4 text-center text-[12px] text-muted-foreground">这首歌暂无歌词</p>
            )}
            {curLine?.tr ? <p className="pt-1 text-center text-[10.5px] text-muted-foreground/60">{curLine.tr}</p> : null}
          </div>

          {/* 播放控制：上一首 / 播放暂停 / 下一首 */}
          <div className="flex items-center justify-center gap-9 pt-4">
            <button
              type="button"
              aria-label="上一首"
              data-testid="assist-music-prev"
              onClick={() => void music.prev()}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-500/[0.12] text-foreground/90 transition active:scale-90 dark:bg-white/[0.10] dark:text-white/90"
            >
              <Rewind className="h-[22px] w-[22px]" strokeWidth={2.2} />
            </button>
            <button
              type="button"
              aria-label={playing ? '暂停' : '播放'}
              data-testid="assist-music-toggle"
              onClick={music.toggle}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-zinc-800 text-white transition active:scale-90 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {playing ? <Pause className="h-[24px] w-[24px]" strokeWidth={2.2} /> : <Play className="h-[24px] w-[24px] translate-x-[1px]" strokeWidth={2.2} />}
            </button>
            <button
              type="button"
              aria-label="下一首"
              data-testid="assist-music-next"
              onClick={() => void music.next()}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-500/[0.12] text-foreground/90 transition active:scale-90 dark:bg-white/[0.10] dark:text-white/90"
            >
              <FastForward className="h-[22px] w-[22px]" strokeWidth={2.2} />
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center gap-3 py-8">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-zinc-500/[0.10] text-zinc-400">
            <Music className="h-7 w-7" strokeWidth={1.8} aria-hidden />
          </span>
          <p className="text-[13px] text-muted-foreground">还没在放歌</p>
          <button
            type="button"
            data-testid="assist-music-open-app-empty"
            onClick={() => {
              onClose();
              const ui = useUI.getState();
              if (ui.activeApp === 'music') return;
              ui.closeApp();
              window.setTimeout(() => useUI.getState().openApp('music'), 90);
            }}
            className="rounded-full bg-zinc-800 px-5 py-2 text-[12.5px] font-semibold text-white transition active:scale-95 dark:bg-zinc-100 dark:text-zinc-900"
          >
            去音乐 App 选一首
          </button>
        </div>
      )}
    </SheetShell>
  );
}

// ---------------- v146 提示词查看器（本次会话实际提示词） ----------------

/** 提示词查看器弹窗：默认预览「当前打开的聊天」（无会话则列角色让用户选）。
 *  buildChatPreview 与真实发送链路同一套库函数同一拼装顺序——看到的即发送的。 */
function PromptViewerSheet({ onClose }: { onClose: () => void }) {
  /** 可选角色（异步加载；含当前活跃聊天置顶） */
  const [contacts, setContacts] = useState<Array<{ id: string; name: string; avatar?: string }>>([]);
  const [sel, setSel] = useState<{ app: 'wx' | 'sms'; cid: string; name: string } | null>(null);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showMessages, setShowMessages] = useState(false);

  // 打开时：加载角色清单 + 默认选中当前活跃聊天（没有则提示先选）
  useEffect(() => {
    let alive = true;
    void (async () => {
      const act = getActiveProactiveChats();
      const list = await listPreviewContacts();
      if (!alive) return;
      setContacts(list.map((c) => ({ id: c.id, name: c.name, avatar: (c.avatar ?? undefined) || undefined })));
      if (act.length > 0) {
        const last = act[act.length - 1];
        const hit = list.find((c) => c.id === last.cid);
        setSel({ app: last.app, cid: last.cid, name: hit?.name ?? last.cid });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // 选中变化 → 现场拼装完整提示词（渠道自动推导：正在聊哪个 App 就预览哪个）
  useEffect(() => {
    if (!sel) {
      setResult(null);
      return;
    }
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const r = await buildChatPreview(sel.app, sel.cid);
        if (alive) setResult(r);
      } catch {
        if (alive) setResult(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [sel?.app, sel?.cid]);

  const copyAll = () => {
    if (!result) return;
    const text = result.messages.map((m) => `[${m.role}]\n${m.content}`).join('\n\n');
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <SheetShell
      title="提示词查看器"
      subtitle="本次会话实际发送给大模型的完整提示词"
      icon={<ScrollText className="h-[19px] w-[19px]" strokeWidth={1.9} />}
      onClose={onClose}
      testId="assist-prompt-viewer"
    >
      {/* 会话选择器：正在聊的置顶标记；全部角色可选 */}
      <div className="pb-2 pt-1">
        <div className="flex items-center gap-2 pb-1.5">
          <span className="text-[12.5px] font-bold text-foreground">会话</span>
          {sel && result && (
            <span className="truncate text-[11px] text-muted-foreground">
              {result.contactName} · {CHANNEL_LABELS[sel.app]}
            </span>
          )}
        </div>
        <div className="thin-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" data-testid="assist-prompt-contacts">
          {contacts.map((c) => {
            const active = sel?.cid === c.id;
            return (
              <button
                key={c.id}
                type="button"
                data-testid={`assist-prompt-contact-${c.id}`}
                onClick={() => {
                  const ch = resolvePreviewChannel(c.id);
                  setSel({ app: ch, cid: c.id, name: c.name });
                }}
                className={`shrink-0 rounded-full px-3 py-[6px] text-[11.5px] font-semibold transition-all active:scale-95 ${
                  active
                    ? 'bg-zinc-800 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'bg-zinc-500/[0.10] text-foreground/80 dark:bg-white/[0.10] dark:text-white/85'
                }`}
              >
                {c.name}
              </button>
            );
          })}
          {contacts.length === 0 && <span className="py-2 text-[11.5px] text-muted-foreground">还没有可预览的角色</span>}
        </div>
      </div>

      {loading ? (
        <p className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted-foreground" data-testid="assist-prompt-loading">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> 拼装提示词中…
        </p>
      ) : !sel ? (
        <p className="py-10 text-center text-[13px] text-muted-foreground">打开一个聊天再来看，或上面选一个角色</p>
      ) : result ? (
        <>
          {/* 状态摘要 */}
          <div className={`flex flex-wrap gap-1.5 rounded-[18px] p-2.5 ${GLASS_GROUP}`} data-testid="assist-prompt-stats">
            <span className="rounded-full bg-zinc-500/[0.10] px-2.5 py-1 text-[10.5px] font-medium text-foreground/75 dark:bg-white/[0.10] dark:text-white/80">
              系统提示词 {result.systemFull.length} 字
            </span>
            <span className="rounded-full bg-zinc-500/[0.10] px-2.5 py-1 text-[10.5px] font-medium text-foreground/75 dark:bg-white/[0.10] dark:text-white/80">
              历史消息 {result.messages.length - 1} 条
            </span>
            {result.replyCount > 1 && (
              <span className="rounded-full bg-zinc-500/[0.10] px-2.5 py-1 text-[10.5px] font-medium text-foreground/75 dark:bg-white/[0.10] dark:text-white/80">
                连发 {result.replyCount} 条
              </span>
            )}
            {result.stickersOn && <span className="rounded-full bg-zinc-500/[0.10] px-2.5 py-1 text-[10.5px] font-medium text-foreground/75 dark:bg-white/[0.10] dark:text-white/80">贴纸开</span>}
            {result.anxietyOn && <span className="rounded-full bg-zinc-500/[0.10] px-2.5 py-1 text-[10.5px] font-medium text-foreground/75 dark:bg-white/[0.10] dark:text-white/80">追发开</span>}
          </div>

          {/* 分块字符统计（记忆/世界书有没有注入一目了然） */}
          {result.sections.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {result.sections.map((s) => (
                <span key={s.key} className="rounded-full bg-zinc-500/[0.07] px-2 py-[3px] text-[10px] text-muted-foreground">
                  {s.label} {s.chars}
                </span>
              ))}
            </div>
          )}

          {/* 复制全部 */}
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              data-testid="assist-prompt-copy"
              onClick={copyAll}
              className="flex items-center gap-1.5 rounded-full bg-zinc-500/[0.12] px-3 py-1.5 text-[11px] font-semibold text-foreground/85 transition active:scale-95 dark:bg-white/[0.10] dark:text-white/85"
            >
              {copied ? <Check className="h-3 w-3" strokeWidth={2.6} aria-hidden /> : <Copy className="h-3 w-3" strokeWidth={2.2} aria-hidden />}
              {copied ? '已复制' : '复制全部'}
            </button>
          </div>

          {/* 完整 System Prompt（滚动阅读） */}
          <pre
            className={`mt-1 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded-[18px] p-3 text-[11px] leading-[1.6] text-foreground/85 ${GLASS_GROUP}`}
            data-testid="assist-prompt-system"
          >
            {result.systemFull}
          </pre>

          {/* 消息序列（发送给模型的完整数组：历史消息；默认折叠） */}
          <button
            type="button"
            data-testid="assist-prompt-messages-toggle"
            onClick={() => setShowMessages((v) => !v)}
            className="mt-2.5 flex w-full items-center justify-between rounded-full bg-zinc-500/[0.10] px-3.5 py-2 text-[11.5px] font-semibold text-foreground/85 active:scale-[0.98] dark:bg-white/[0.10] dark:text-white/85"
          >
            <span>本次将发送的消息序列（{result.messages.length} 条）</span>
            <span className="text-muted-foreground">{showMessages ? '收起' : '展开'}</span>
          </button>
          {showMessages && (
            <div className="mt-1.5 space-y-2">
              {result.messages.map((m, i) => (
                <div key={i} className={`rounded-[14px] px-3 py-2 ${GLASS_GROUP}`}>
                  <p className="pb-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{m.role}</p>
                  <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-[1.55] text-foreground/80">{m.content}</pre>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="py-10 text-center text-[13px] text-muted-foreground">拼装失败——换一个会话试试</p>
      )}
    </SheetShell>
  );
}
