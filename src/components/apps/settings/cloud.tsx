'use client';

// ClawBot 页（v2.5.6 机主令「把 ClawBot 界面美化一下，不要收缩风格了，怎么美观怎么好看
// 怎么来，弹窗，毛玻璃胶囊毛玻璃风格」；v2.5.8 删企微 + 删启动按钮/自动回复开关；
// v2.5.9 机主令「变成两个 tab，毛玻璃胶囊，在底部，界面再美化一下」——通道/文档双 tab +
// 底部悬浮毛玻璃胶囊 tab 栏；v2.6.1 机主令「通道总览删除，用微信通道发一句测试…
// 应该在下面」——通道总览卡删除、测试发送输入行挪到 tab 底部）：
// - 两张毛玻璃胶囊卡一页排开（微信 / QQ），状态/操作全部直出；
// - 凭证收进「弹窗」（毛玻璃 Dialog：QQ 凭证「保存并启动」）；
// - 蓝色主题 + 毛玻璃层次（胶囊圆角 26px、白玻璃 0.6~0.72、backdrop-blur-2xl、内高光、
//   蓝调弥散影）；按钮/徽标全部胶囊化（rounded-full）。
// （v2.5.4 单页化 + 扫码接入全屏浮层内嵌接入页的形态保留。）

import {
  useEffect,
  useRef,
  useState,
} from 'react';

import type { ReactNode } from 'react';

import {
  ArrowUp,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  MessageCircleHeart,
  Settings2,
} from 'lucide-react';

import nextDynamic from 'next/dynamic';

import { Input } from '@/components/ui/input';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';

import { listContactsFor } from '@/lib/ios/contacts-store';

import {
  withDisplayNames,
  type ContactRecord,
} from '@/lib/contacts';

import {
  LocalToast,
  useLocalToast,
} from '../page-toast';

// 云端助手（微信 7x24 自动回复）：部署到用户自己的 Supabase。
// 状态中心 + 部署管线都在 src/lib/ios/wx-cloud/，凭证只在用户浏览器密文保存。
import { useWxCloud } from '@/lib/ios/wx-cloud/store';

// v18 全局错误中心：云端失败态一行小字指示（v25 中性化；点击进详情弹窗）
import { useErrorCenter } from '@/lib/error-center';

// v2.5.0：Supabase 部署管线已下线（机主令）；仅保留运行包本地直推（网关 402 自愈用）
import { ensureLocalGatewayConfig } from '@/lib/ios/wx-cloud/supabase';

// v2.5.0 MCP 两通道（真微信/真QQ）：状态 + 测试发送（v2.5.8 删企微 + 删启动按钮/自动回复
// 开关——通道常驻自动恢复，自动回复永远开着）
import {
  fetchAllImChannels,
  imChannelOp,
  imChannelSend,
  IM_CHANNELS,
  type ImChannelKind,
  type ImChannelStatus,
} from '@/lib/ios/im-channels';

// v2.6 悬浮球避让：ClawBot 页挂载期间隐藏全局语音悬浮球（步骤二二维码卡不被遮挡）
import { setAgentBallSuppressed } from '@/lib/ios/agent-ball-suppress';

// v2.5.14 微信顶部卡「点击直达聊天」：已接入时点卡片切到微信 App 并进入 TA 的会话
import { useUI } from '@/lib/ios/store';
import { useWxConnect } from '@/lib/ios/weixin-connect';
// v2.5.15 QQ 顶部卡状态感知（已接入点卡片直达 QQ 会话）：QQ 连接 store（与微信同款口径）
import { useQqConnect } from '@/lib/ios/qq-connect';

// 内置 IM 网关（v7：免费·免配置——QQ 走官方 WebSocket 长连接，微信长轮询 7×24；
// v2.5.7 机主令「不需要开关，一直开着」：挂载即拉起 + 掉线自愈常驻）
import {
  ensureImGatewayRunning,
  fetchImGatewayStatus,
  type ImGatewayStatus,
} from '@/lib/ios/wx-cloud/gateway';

import {
  TONE_GRAY,
  DetailShell,
  FieldLabel,
  SectionLabel,
} from './shared';

// v2.5.9 ClawBot 页双 tab：「文档」tab 直接内嵌使用文档正文（小模块静态引入；它反向引
// 本文件的 CloudFold/CLOUD_CARD_CLS——两边都只在渲染期互访，加载环安全）
import { ClawBotDocContent } from './clawbot-doc';


// ---------------- 云端助手（部署用户自己的 Supabase） ----------------

// v22 真机接入子页（微信/QQ 两个接入界面收拢进云端助手）：动态加载——独立 chunk 不拖重
// 设置页首包，也避开与 weixin-connect / qq-connect 的静态模块环（同 pingAndSync 动态 import 口径）
export const WeixinConnectPage = nextDynamic(() => import('../wx-app/connect').then((m) => m.WeixinConnectPage), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[13px] text-zinc-500">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
      正在打开微信接入…
    </div>
  ),
});
export const QqConnectPage = nextDynamic(() => import('../qq-app/connect').then((m) => m.QqConnectPage), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[13px] text-zinc-500">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
      正在打开 QQ 接入…
    </div>
  ),
});

/** 真机接入子页的角色候选（kind==='char' 联系人，App 投影 + 展示名口径同微信/QQ App 内）。
 *  enabled=false（主视图）不拉取——打开子页才读 IndexedDB。 */
export function useConnectContacts(app: 'wx' | 'qq', enabled: boolean): ContactRecord[] {
  const [list, setList] = useState<ContactRecord[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let dead = false;
    void listContactsFor(app)
      .then((raw) => {
        if (!dead) setList(withDisplayNames(raw, { social: true, app }));
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [app, enabled]);
  return list;
}

/** 云端助手 · 输入框样式（v2.6 主色统一 #4A9EF5：圆角胶囊 + 内高光 + 蓝调描边） */
export const CLOUD_INPUT_CLS =
  'h-11 rounded-[14px] border-[#4A9EF5]/15 bg-white text-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_3px_10px_rgba(74,158,245,0.06)] backdrop-blur-2xl';

/** 云端助手 · 白底胶囊按钮（次级动作）——v2.6 蓝色主题（蓝调描边 + 蓝影） */
export const CLOUD_BTN_CLS =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white/70 text-[15px] font-medium text-zinc-800 shadow-[0_6px_20px_rgba(74,158,245,0.08)] ring-1 ring-[#4A9EF5]/12 backdrop-blur-2xl transition-all active:scale-[0.98] active:bg-white/85 disabled:opacity-50';

/** 云端助手 · 主行动胶囊按钮（关键动作）——v2.6 主色统一：#4A9EF5 蓝底白字 */
export const CLOUD_BTN_BLUE_CLS =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#4A9EF5] text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(74,158,245,0.30)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-50';

/** 云端助手 · 表单分组卡（v2.6 卡片统一：纯白底 + 1px 极细描边 + 柔影；文档 tab 步骤卡同款） */
export const CLOUD_CARD_CLS =
  'flex flex-col gap-4 rounded-[24px] bg-white p-4 shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.06)] ring-1 ring-black/[0.04]';

/** 云端助手 · 结果提示框（v25 中性化：成功=中性灰玻璃，失败=暗红 #B94A4A 低饱和） */
export const CLOUD_OK_BOX_CLS =
  'rounded-[16px] border border-black/[0.06] bg-white/60 px-4 py-3 text-[13px] leading-relaxed text-zinc-700 backdrop-blur-xl';
export const CLOUD_ERR_BOX_CLS =
  'rounded-[16px] border border-[#B94A4A]/25 bg-[#B94A4A]/[0.07] px-4 py-3 text-[13px] leading-relaxed text-[#B94A4A] backdrop-blur-xl';

/** 云端助手 · 复制按钮（navigator.clipboard 优先，WebView 里 execCommand 兜底） */
export function CloudCopyButton({
  text,
  label = '复制',
  testId,
  onCopied,
}: {
  text: string;
  label?: string;
  testId?: string;
  onCopied?: (ok: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // WebView 剪贴板兜底：临时 textarea + execCommand 旧接口
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        ok = true;
      } catch {
        ok = false;
      }
    }
    setCopied(ok);
    onCopied?.(ok);
    if (ok) window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => void copy()}
      disabled={!text}
      className="flex shrink-0 items-center gap-1 rounded-full bg-black/[0.05] px-3 py-[6px] text-[11.5px] font-medium text-zinc-700 transition-colors active:bg-black/[0.08] disabled:opacity-40"
    >
      <ClipboardList className="h-3.5 w-3.5" />
      {copied ? '已复制' : label}
    </button>
  );
}

/** 云端操作失败 · 一行浅灰小字（v25 中性化）：暗红圆点 + 灰字「点击查看」；上报与打开
 *  详情口径与旧 InlineErrorChip 完全一致（点击进全局错误中心弹窗） */
function ErrDotLine({ label, msg, scope, className = '' }: { label: string; msg: string; scope: string; className?: string }) {
  const openError = useErrorCenter((s) => s.openError);
  const openList = useErrorCenter((s) => s.openList);
  const errIdRef = useRef<string | null>(null);
  useEffect(() => {
    errIdRef.current = useErrorCenter.getState().report(label, msg, scope);
  }, [label, msg, scope]);
  return (
    <button
      type="button"
      aria-label={`${label}，点击查看错误详情`}
      onClick={() => {
        const id = errIdRef.current;
        if (id) openError(id);
        else openList();
      }}
      className={`flex w-full items-center gap-1.5 px-1 py-1 text-left text-[12px] leading-[1.5] text-zinc-500 active:opacity-70 ${className}`}
    >
      <span className="inline-block h-[6px] w-[6px] shrink-0 rounded-full bg-[#B94A4A]" aria-hidden="true" />
      <span className="min-w-0 shrink">{label} · 点击查看</span>
    </button>
  );
}

/** 云端助手 · 简单结果提示（一键部署/HF 成功框内容多单独写；这里只包「灰/暗红一行消息」的结果。
 *  v18：失败态改极简指示器——机主定调「界面不铺错误长文」：失败只留可点击小字行，
 *  详情（原始错误全文）进全局错误中心弹窗看） */
export function CloudResultBox({ r, mt = false }: { r: { ok: boolean; msg: string } | null; mt?: boolean }) {
  if (!r) return null;
  if (!r.ok) {
    return <ErrDotLine label="云端操作失败" msg={r.msg} scope="cloud" className={mt ? 'mt-2' : ''} />;
  }
  return (
    <div className={`${CLOUD_OK_BOX_CLS}${mt ? ' mt-2' : ''}`}>
      <span className="flex items-start gap-1.5">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
        {r.msg}
      </span>
    </div>
  );
}

/**
 * 云端助手 · 收缩区块（仅文档页 FAQ 在用——主界面 v2.5.6 起不再收缩）：
 * 一行触发头（标题 + 可选右侧提示字），点击展开内容。
 */
export function CloudFold({
  title,
  hint,
  testid,
  children,
  defaultOpen = false,
}: {
  title: string;
  hint?: string;
  testid?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="rounded-[16px] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.04] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]">
      <CollapsibleTrigger
        data-testid={testid}
        className="group flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors active:bg-[#4A9EF5]/[0.04]"
      >
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-800">{title}</span>
        {hint ? <span className="shrink-0 truncate text-[11.5px] text-zinc-500/80">{hint}</span> : null}
        <ChevronDown
          className="h-[16px] w-[16px] shrink-0 text-[#4A9EF5]/60 transition-transform duration-200 group-data-[state=open]:rotate-180"
          strokeWidth={2}
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3.5 pb-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** 云端助手页挂载时自动恢复「自动在线」（v7）：服务重启/重连后网关掉线、又没人在接入页
 *  打开过时，进云端助手页即补开（幂等：已在跑则服务端直接返回，不产生副作用）。
 *  dep 变为 true 时执行一次；失败静默（开关/接入页会给出可见反馈）。
 *  v20 402 自愈：网关没跑时先本地直推一次最新运行包（local-config.json 落盘——Storage
 *  受限读不到云端运行包时网关用本地配置即起线），再拉起网关。构建/推送/拉起全静默。 */
export function AutoEnsureGatewayEffect({ dep }: { dep: boolean }) {
  const fired = useRef(false);
  useEffect(() => {
    if (!dep || fired.current) return;
    fired.current = true;
    void (async () => {
      try {
        const st = await fetchImGatewayStatus();
        if (!st?.running) await ensureLocalGatewayConfig();
      } catch {
        /* 直推静默：不影响下方拉起 */
      }
      void ensureImGatewayRunning('自动恢复在线').catch(() => undefined);
    })();
  }, [dep]);
  return null;
}

/**
 * ClawBot 页（v2.5.6 毛玻璃胶囊版；v2.5.8 删企微 + 删启动按钮/自动回复开关；
 * v2.5.9 双 tab 版——机主令「变成两个 tab，毛玻璃胶囊，在底部，界面再美化一下」）。
 *
 * - v2.5.9 两 tab：「通道」（两张通道卡）/「文档」（内嵌使用文档
 *   正文 ClawBotDocContent），底部悬浮毛玻璃胶囊 tab 栏切换（原顶部「使用文档」入口
 *   胶囊删除——文档成了 tab，不再单独跳页）；
 * - v2.6.1（机主令「通道总览删除，用微信通道发一句测试…应该在下面」）：通道总览卡
 *   删除，通道 tab 从通道卡直进；测试发送输入行挪出通道卡，放 tab 最底部（内嵌接入页
 *   下方）；
 * - 两张毛玻璃胶囊卡一页直出（无折叠交互）：微信（weixin-mcp）/ QQ（qqbot-mcp）；
 * - 状态徽标与接入页统一（机主令「接入QQ微信界面显示接入成功，ClawBot界面显示未接入」
 *   根修）：徽标并入内置网关通道状态——网关微信在跑或 MCP 微信有账号 = 在线；网关 QQ
 *   ready 或 MCP QQ 在跑 = 在线（接入页扫码连的是网关通道，两边不再各说各话）；
 * - 通道常驻：启动按钮/自动回复开关已删（服务自动恢复 + 自动回复永远开着）；
 * - 凭证收进弹窗（QQ：AppID/AppSecret + 保存并启动）；扫码接入走全屏浮层。
 *
 * 回复条数：真机各通道跟随网站对应会话选择的「回复条数」。回复人设：通道共用同一份
 * （各服务端 _shared/reply-engine 读 im-gateway/local-config.json），换人设一处生效。
 * 模型：聊天用「API 设置」的模型，识图优先「识图模型」（没配/不支持时主模型代看）。
 */
export function ClawBoxPage({ onBack }: { onBack: () => void }) {
  /** v2.4.52 三 tab（机主令「把微信和QQ变成两个tab吧」）：'wx'=微信 / 'qq'=QQ（内嵌接入
   *  界面）/ 'doc'=文档——底部悬浮毛玻璃胶囊 tab 栏切换。
   *  v2.5.11（机主令「微信那里为什么没有断开测试等等按钮」）：微信接入页与 QQ 同款内嵌
   *  在微信 tab（已连接 = 角色卡/测试连接/更换角色/断开接入；未连接 = 扫码流程） */
  const [tab, setTab] = useState<'wx' | 'qq' | 'doc'>('wx');

  // v2.6 悬浮球避让（机主反馈：悬浮球遮挡步骤二二维码卡）：本页挂载期间隐藏全局语音
  // 悬浮球（setAgentBallSuppressed pub/sub，悬浮球订阅即时消失）；离开本页自动恢复
  useEffect(() => {
    setAgentBallSuppressed(true);
    return () => setAgentBallSuppressed(false);
  }, []);

  /** 接入页角色候选（微信/QQ tab 打开时拉取） */
  const subContacts = useConnectContacts(tab === 'qq' ? 'qq' : 'wx', tab !== 'doc');

  const [toastMsg, showToast] = useLocalToast();

  // v2.5.14 微信顶部卡（机主令「已接入时显示 TA 正在微信等你，点击直达聊天」）：
  // 卡片文案状态感知 + 点卡片切到微信 App 并直接进入 TA 的会话（pendingChatContact 直达）
  const switchToApp = useUI((s) => s.switchToApp);
  const setPendingChatContact = useUI((s) => s.setPendingChatContact);
  const wxBoundId = useWxConnect((s) => s.login?.boundContactId ?? null);
  const goWxChat = () => {
    if (!wxBoundId) return;
    setPendingChatContact(wxBoundId);
    switchToApp('wechat');
  };
  // v2.5.15（QQ tab 顶部卡与微信同款状态感知）：已接入时点卡片直达 QQ 里的 TA 会话
  const qqBoundId = useQqConnect((s) => s.login?.boundContactId ?? null);
  const goQqChat = () => {
    if (!qqBoundId) return;
    setPendingChatContact(qqBoundId);
    switchToApp('qq');
  };

  // v2.5.0 MCP 两通道状态（10s 轮询） ——
  const [chStatus, setChStatus] = useState<Record<ImChannelKind, ImChannelStatus | null>>({
    weixin: null,
    qq: null,
  });
  const [chBusy, setChBusy] = useState<ImChannelKind | null>(null);
  /** 结果弹窗（通道操作失败：标题 + 正文 + 「知道了」） */
  const [resultDialog, setResultDialog] = useState<{ title: string; body: string } | null>(null);
  /** v2.5.6 配置弹窗：null=关；'qq'=QQ 凭证配置（毛玻璃弹窗） */
  const [cfgOpen, setCfgOpen] = useState<null | 'qq'>(null);

  // —— QQ 凭证草稿（输入框；qq 通道服务端 local-qq.json 持久化） ——
  const [qqAppId, setQqAppId] = useState('');
  const [qqSecret, setQqSecret] = useState('');
  const [qqShowSecret, setQqShowSecret] = useState(false);
  // 凭证回填标记（状态拉到已有凭证时回填一次，方便用户改）
  const credBackfilled = useRef(false);
  // —— 测试发送草稿（每通道一个） ——
  const [testDraft, setTestDraft] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  // v2.5.8 内置网关状态（与接入页统一）：既有轮询里顺带存下来——徽标与接入页同源
  const [gwStatus, setGwStatus] = useState<ImGatewayStatus | null>(null);

  // 拉两通道状态 + 回填已存凭证（页面打开即拉；凭证回填一次）
  useEffect(() => {
    let dead = false;
    const pull = async () => {
      const all = await fetchAllImChannels();
      if (dead) return;
      setChStatus(all);
      if (!credBackfilled.current) {
        credBackfilled.current = true;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 状态拉取后的一次性回填（store → 草稿）
        if (all.qq?.appId) setQqAppId(all.qq.appId);
      }
    };
    void pull();
    const timer = window.setInterval(pull, 10_000);
    return () => {
      dead = true;
      window.clearInterval(timer);
    };
  }, []);

  // —— 内置网关：状态轮询 + 掉线自愈（v2.5.0 无条件轮询——本地模式不依赖部署状态；
  // v2.5.7 机主令「内置网关不需要开关，一直开着」：卡片/开关 UI 已删，自愈逻辑保留；
  // v2.5.8 轮询里顺带存网关状态——徽标与接入页统一） ——
  const gwLastEnsureRef = useRef(0);
  useEffect(() => {
    let dead = false;
    let timer = 0;
    // v2.5.4 页面打开即本地直推一次最新配置（静默）：API 设置/识图模型改过但没部署云端时，
    // 进 ClawBot 页就刷新网关配置（op:push-config 热生效，通道引擎 60s 缓存后换模型）——
    // 不用等网关重启才吃到新模型
    void ensureLocalGatewayConfig();
    const tick = async () => {
      const s = await fetchImGatewayStatus();
      if (dead) return;
      setGwStatus(s);
      if (!s?.running && Date.now() - gwLastEnsureRef.current > 60000) {
        gwLastEnsureRef.current = Date.now();
        void ensureLocalGatewayConfig().then(() => {
          if (dead) return;
          void ensureImGatewayRunning('检测到掉线自动恢复');
        });
      }
      timer = window.setTimeout(tick, 6000);
    };
    void tick();
    return () => {
      dead = true;
      window.clearTimeout(timer);
    };
  }, []);

  /** 通道操作统一入口（busy 防重入 + 失败弹窗 + 成功后立即刷新状态） */
  const runChannelOp = async (kind: ImChannelKind, title: string, fn: () => Promise<{ ok: boolean; msg: string }>) => {
    if (chBusy) return;
    setChBusy(kind);
    try {
      const r = await fn();
      if (!r.ok) setResultDialog({ title, body: r.msg });
      else showToast(r.msg);
      const all = await fetchAllImChannels();
      setChStatus(all);
    } catch (e) {
      setResultDialog({ title, body: e instanceof Error ? e.message : String(e) });
    } finally {
      setChBusy(null);
    }
  };

  /** 通道状态徽标（在线/未接入/服务未启动 + 最近错误；err 态带详情——点击弹窗看，机主令
   *  v2.5.7「在线有异常弹出弹窗看，不需要显示在下面」）。
   *  v2.5.8 与接入页统一（机主令「接入页显示接入成功、ClawBot 界面显示未接入」根修）：
   *  徽标并入内置网关通道状态——接入页扫码连的是网关通道（微信 iLink / QQ 官方 WS），
   *  网关在跑/ready 就算在线，不再只看 MCP 通道自己的状态。
   *  v2.5.14（机主令「QQ 接入正常回复也正常，但还是显示 QQ 通道异常 · 网关连接中···」根修）：
   *  在线时另一条重复通道（MCP 子通道）的「连接中」类瞬态残错是噪音不是异常——QQ 官方
   *  WS 单连接，网关在线时 MCP 子通道必然互踢挂着「QQ 网关连接中…」，真收发走网关；
   *  在线只认绿色，只有非瞬态真错误（凭证有误/网关地址失败等）才挂「在线（有异常）」。 */
  const channelBadge = (kind: ImChannelKind): { tone: 'ok' | 'off' | 'err'; text: string; errDetail?: string } => {
    const st = chStatus[kind];
    const gwWxOn = Boolean(gwStatus?.running && gwStatus.wx?.running);
    const gwQqOn = gwStatus?.qq?.state === 'ready';
    const gwErr = kind === 'weixin' ? gwStatus?.wx?.lastError : gwStatus?.qq?.lastError;
    /** 瞬态「连接中」类文案（另一条重复通道的噪音；在线时不算异常，离线时灰徽标不吓人） */
    const isTransient = (t: string) => !t || t.includes('连接中') || t.includes('正在连接');
    if (!st) {
      // MCP 服务未起但网关通道在线：仍算在线（接入页成功的那条路就是网关）
      const gwOn = kind === 'weixin' ? gwWxOn : gwQqOn;
      if (gwOn) return { tone: 'ok', text: '在线' };
      if (gwErr) {
        if (isTransient(gwErr)) return { tone: 'off', text: '连接中' };
        return { tone: 'err', text: '异常', errDetail: gwErr };
      }
      return { tone: 'off', text: '服务未启动' };
    }
    // v2.5.2 凭证有误优先于一切（认证失败已停自动重试——重新填凭证才能恢复）
    if (st.authFailed) return { tone: 'err', text: '凭证有误', errDetail: st.lastError || 'QQ 官方返回凭证不正确' };
    const online = kind === 'qq' ? Boolean(st.running && st.gatewayReady) : Boolean(st.running);
    // v2.5.8 网关通道也算在线（与接入页统一）
    const unifiedOnline = online || (kind === 'weixin' ? gwWxOn : gwQqOn);
    const errText = st.lastError || gwErr || '';
    if (unifiedOnline) {
      // v2.5.14：在线即绿——瞬态「连接中」残错（MCP 子通道与网关互踢的常态噪音）不再挂
      // 「在线（有异常）」吓人；仅非瞬态真错误才提示
      if (errText && !isTransient(errText)) return { tone: 'err', text: '在线（有异常）', errDetail: errText };
      return { tone: 'ok', text: '在线' };
    }
    // v2.5.8「连接中」是瞬态不是异常——灰徽标直说（不再橙灯吓人）
    if (errText.includes('连接中')) return { tone: 'off', text: '连接中' };
    if (errText) return { tone: 'err', text: '异常', errDetail: errText };
    return { tone: 'off', text: kind === 'weixin' && !st.hasAccount && !gwWxOn ? '未接入' : '未连接' };
  };

  return (
    <DetailShell title="ClawBot" onBack={onBack} tone={TONE_GRAY}>
      {/* v2.5.9 双 tab（机主令「变成两个 tab，毛玻璃胶囊，在底部」）：'chan'=通道卡直出 /
          'doc'=内嵌文档正文；切换走底部悬浮 tab 栏（见下方）；原顶部「使用文档」
          入口胶囊已删（文档成了 tab，不再单独跳页）。
          v2.6 页面底色 #F5F8FC（负边距抵消 DetailShell 的 px-4/pb-44/pt-1 内衬，
          底色出血到边；卡片纯白 + 卡间统一 16px（space-y-4）） */}
      {tab !== 'doc' && (
        <div className="animate-in fade-in duration-200 -mx-4 -mt-1 -mb-[44px] space-y-4 bg-[#F5F8FC] px-4 pb-24 pt-3">
          {/* ============ 微信 tab（机主令「把微信和QQ变成两个tab吧」）：微信通道卡 ============ */}
          {tab === 'wx' && (
            <>
              {/* v2.5.14 微信顶部卡（机主令「已接入时显示 TA 正在微信等你，点击直达聊天」）：
                  状态感知文案——已接入 → 暖文案 + 点卡片直达微信 App 的 TA 会话；
                  未接入才显示扫码引导文案 */}
              <GlassChannelCard
                testid="im-weixin-fold"
                icon={<MessageCircle className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />}
                title="微信"
                hint={channelBadge('weixin').tone === 'ok' ? 'TA 正在微信等你 💬 · 点击去聊天' : '扫码登录小号，TA 就在微信里跟你聊'}
                hintLive={channelBadge('weixin').tone === 'ok'}
                onCardClick={channelBadge('weixin').tone === 'ok' ? goWxChat : undefined}
                badge={channelBadge('weixin')}
                onBadgeClick={() => {
                  const d = channelBadge('weixin');
                  if (d.errDetail) setResultDialog({ title: '微信通道异常详情', body: d.errDetail });
                }}
              />
              {/* 接入微信界面（v2.5.11 机主令「微信也要有断开/测试等按钮」）：与 QQ tab 同款
                  直接内嵌——已连接 = 角色信息卡/测试连接/更换角色/断开接入；未连接 = 扫码流程。
                  v2.6 卡片对齐：不再包外壳卡，负边距抵消内嵌页自身 px-4/py-3/pb-10 内衬，
                  接入页卡片直接落在页面 16px 网格与 #F5F8FC 底色上（与上方通道卡对齐）。
                  v2.6.1：下方跟测试输入行——-mb-10 依旧全额抵消接入页 pb-10 尾衬，输入行
                  作为 space-y-4 兄弟自带 16px 上距，接入页末卡到输入行正好 16px 卡间距 */}
              <div className="-mx-4 -mt-3 -mb-10">
                <WeixinConnectPage contacts={subContacts} onBack={() => undefined} embedded />
              </div>
              {/* 测试发送输入行（v2.6.1 机主令「用微信通道发一句测试…应该在下面」）：从通道卡
                  挪到微信 tab 最底部（内嵌接入页下方）；不在线时本区渲染空行，页面容器
                  pb-24 兜底避让底部悬浮 tab 栏 */}
              <ChannelActions
                kind="weixin"
                status={chStatus.weixin}
                onTestText={setTestDraft}
                testDrafts={testDraft}
                sending={sending}
                setSending={setSending}
                onResult={setResultDialog}
              />
            </>
          )}

          {/* ============ QQ tab（机主令「不要接入QQ界面了，接入QQ界面让他显示在ClawBot界面」）：
              QQ 通道卡 + 接入QQ界面直接内嵌 ============ */}
          {tab === 'qq' && (
            <>
              <GlassChannelCard
                testid="im-qq-fold"
                icon={<Bot className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />}
                title="QQ"
                hint={channelBadge('qq').tone === 'ok' ? 'TA 正在 QQ 等你 · 点击去聊天' : 'q.qq.com 机器人 AppID / AppSecret（9~11 位纯数字 AppID）'}
                hintLive={channelBadge('qq').tone === 'ok'}
                onCardClick={channelBadge('qq').tone === 'ok' ? goQqChat : undefined}
                badge={channelBadge('qq')}
                onBadgeClick={() => {
                  const d = channelBadge('qq');
                  if (d.errDetail) setResultDialog({ title: 'QQ 通道异常详情', body: d.errDetail });
                }}
                onConfigure={() => setCfgOpen('qq')}
                configureDisabled={chBusy === 'qq'}
              />
              {/* 接入QQ界面（原全屏浮层/独立接入页）：直接内嵌在 ClawBot 的 QQ tab——
                  选角色 / q.qq.com 指引全流程就地完成，不再跳页。
                  v2.6 卡片对齐：同微信 tab——负边距抵消内嵌页内衬，卡片直接落页面网格。
                  v2.6.1：下方跟测试输入行——-mb-[44px] 依旧全额抵消接入页 pb-[44px] 尾衬，
                  输入行作为 space-y-4 兄弟自带 16px 上距，接入页末卡到输入行正好 16px 卡间距 */}
              <div className="-mx-4 -mt-2 -mb-[44px]">
                <QqConnectPage contacts={subContacts} onBack={() => undefined} embedded />
              </div>
              {/* 测试发送输入行（v2.6.1 机主令「用微信通道发一句测试…应该在下面」）：从通道卡
                  挪到 QQ tab 最底部（内嵌接入页下方）；不在线时本区渲染空行，页面容器
                  pb-24 兜底避让底部悬浮 tab 栏 */}
              <ChannelActions
                kind="qq"
                status={chStatus.qq}
                onTestText={setTestDraft}
                testDrafts={testDraft}
                sending={sending}
                setSending={setSending}
                onResult={setResultDialog}
              />
            </>
          )}

        </div>
      )}

      {/* v2.5.9「文档」tab：正文内嵌 ClawBotDocContent（原独立使用文档页的正文；滚动仍走
          DetailShell 滚动区，「回 ClawBot 去扫码接入 / 都看完了，去通道干活」切回「通道」tab；
          pb-24 避让底部悬浮 tab 栏；v2.6 同款 #F5F8FC 底色出血） */}
      {tab === 'doc' && (
        <div className="animate-in fade-in duration-200 -mx-4 -mt-1 -mb-[44px] bg-[#F5F8FC] px-4 pb-24 pt-3">
          <ClawBotDocContent onGoChannels={() => setTab('wx')} />
        </div>
      )}

      {/* v2.4.52 底部悬浮 tab 栏（v2.6 卡片风格对齐：与卡片同款 rounded-[24px] + 1px 描边，
          白底 + backdrop-blur，选中胶囊 #4A9EF5 渐变白字）：PhoneShell 的 transform 让 fixed
          子元素相对手机屏锚定——全宽 wrapper pointer-events-none（两侧空白不挡内容点击），
          胶囊本体 pointer-events-auto；mb 兼顾 safe-area；层级 z-[100] 在页面内容之上、
          扫码浮层（z-[202]）之下；弹窗 portal 到 body 不受影响 */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100]">
        <div className="pointer-events-auto mx-auto mb-[max(14px,calc(env(safe-area-inset-bottom)+10px))] flex w-fit items-center gap-1 rounded-[24px] bg-white/85 p-[5px] shadow-[0_2px_8px_rgba(24,24,27,0.05),0_14px_44px_rgba(24,24,27,0.12)] ring-1 ring-black/[0.06] backdrop-blur-2xl backdrop-saturate-150">
          {([
            { key: 'wx', label: '微信', icon: MessageCircle, test: 'wx' },
            { key: 'qq', label: 'QQ', icon: Bot, test: 'qq' },
            { key: 'doc', label: '文档', icon: BookOpen, test: 'doc' },
          ] as const).map((t) => (
            <button
              key={t.key}
              type="button"
              data-testid={`clawbot-tab-${t.test}`}
              aria-pressed={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-medium transition-all active:scale-[0.96] ${
                tab === t.key
                  ? 'bg-gradient-to-br from-[#6FB2F8] to-[#4A9EF5] text-white shadow-[0_4px_12px_rgba(74,158,245,0.35)]'
                  : 'text-zinc-500'
              }`}
            >
              <t.icon className="h-4 w-4" strokeWidth={2.1} aria-hidden="true" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* v2.5.11 扫码接入浮层已删：微信接入页（与 QQ 同款）直接内嵌微信 tab，不再全屏跳页 */}

      {/* v2.5.6 QQ 凭证弹窗（毛玻璃）：AppID / AppSecret + 启动 */}
      <Dialog open={cfgOpen === 'qq'} onOpenChange={(o) => { if (!o) setCfgOpen(null); }}>
        <DialogContent className="w-[320px] gap-0 overflow-hidden rounded-[26px] border-black/[0.06] bg-white/[0.92] p-0 shadow-[0_20px_60px_rgba(74,158,245,0.20)] backdrop-blur-2xl sm:w-[320px] sm:max-w-[320px]">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-14 rounded-b-[36px] bg-gradient-to-b from-[#4A9EF5]/[0.10] to-transparent" aria-hidden="true" />
          <DialogHeader className="relative gap-1 px-5 pb-3 pt-5">
            <DialogTitle className="text-[16.5px] font-semibold text-zinc-900">QQ 机器人凭证</DialogTitle>
            <DialogDescription className="text-left text-[12px] leading-relaxed text-zinc-500">
              q.qq.com 创建机器人拿 AppID / AppSecret，填好点「保存并启动」即可（7×24 自动回复常开）。
            </DialogDescription>
          </DialogHeader>
          <div className="relative space-y-3 px-5">
            <div>
              <FieldLabel>AppID</FieldLabel>
              <Input
                value={qqAppId}
                onChange={(e) => setQqAppId(e.target.value)}
                placeholder="QQ 开放平台 → 机器人管理"
                className={CLOUD_INPUT_CLS}
                data-testid="im-qq-appid"
              />
            </div>
            <div>
              <FieldLabel>AppSecret</FieldLabel>
              <div className="relative">
                <Input
                  type={qqShowSecret ? 'text' : 'password'}
                  value={qqSecret}
                  onChange={(e) => setQqSecret(e.target.value)}
                  placeholder="机器人密钥"
                  className={CLOUD_INPUT_CLS + ' pr-10'}
                  data-testid="im-qq-secret"
                />
                <button onClick={() => setQqShowSecret((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-label="切换密钥可见性">
                  {qqShowSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
          <DialogFooter className="flex-row items-center justify-between gap-2 border-t border-black/[0.05] px-5 py-3.5 sm:flex-row">
            <button
              type="button"
              onClick={() => setCfgOpen(null)}
              className="h-10 rounded-full px-4 text-[14px] font-medium text-zinc-500 transition active:opacity-60"
            >
              关闭
            </button>
            <button
              type="button"
              data-testid="im-qq-cfg-save"
              disabled={chBusy === 'qq' || !qqAppId.trim() || !qqSecret.trim()}
              onClick={() => {
                void runChannelOp('qq', '启动通道失败', () => imChannelOp('qq', 'start', { appId: qqAppId, appSecret: qqSecret }))
                  .then(() => { setCfgOpen(null); });
              }}
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#4A9EF5] px-5 text-[14px] font-medium text-white shadow-[0_5px_16px_rgba(74,158,245,0.28)] transition-all active:scale-[0.97] active:bg-[#3B8BE8] disabled:opacity-40"
            >
              {chBusy === 'qq' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              保存并启动
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 结果弹窗（通道操作失败：标题 + 问题 + 知道了；v2.5.6 毛玻璃重绘） */}
      <AlertDialog open={!!resultDialog} onOpenChange={(o) => { if (!o) setResultDialog(null); }}>
        <AlertDialogContent className="w-[290px] gap-0 overflow-hidden rounded-[26px] border-black/[0.06] bg-white/[0.94] p-0 text-zinc-900 shadow-[0_20px_56px_rgba(74,158,245,0.18)] backdrop-blur-2xl sm:w-[290px] sm:max-w-[290px]">
          <AlertDialogHeader className="gap-2 px-5 pb-4 pt-5">
            <AlertDialogTitle className="text-center text-[17px] font-semibold leading-snug text-zinc-900">
              {resultDialog?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap break-words text-left text-[13px] leading-relaxed text-zinc-500!">
              {resultDialog?.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row gap-0 border-t border-black/[0.05] sm:flex-row">
            <AlertDialogCancel className="hidden" aria-hidden="true" tabIndex={-1} />
            <AlertDialogAction
              data-testid="cloud-result-dialog-ok"
              className="h-12 w-full flex-1 rounded-none border-0 bg-transparent text-[16px] font-medium text-[#4A9EF5] shadow-none hover:bg-transparent focus-visible:ring-0 active:bg-black/[0.05] sm:mt-0"
              onClick={() => setResultDialog(null)}
            >
              知道了
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <LocalToast msg={toastMsg} />
    </DetailShell>
  );
}

/* ---------------- 通道卡片通用件（v2.5.6 毛玻璃胶囊重绘） ---------------- */

/** 状态徽标（在线=绿 / 未接入=灰 / 异常=橙；胶囊形 + 状态点）。
 *  v2.5.7（机主令「点击在线有异常弹出弹窗看，不需要显示在下面」）：带 onClick 时
 *  渲染成胶囊按钮（err 态可点——弹窗看异常详情；其余态点击无动作不渲染成按钮）。 */
function Badge({ tone, children, onClick }: { tone: 'ok' | 'off' | 'err'; children: React.ReactNode; onClick?: () => void }) {
  const dot =
    tone === 'ok'
      ? 'bg-emerald-500'
      : tone === 'err'
        ? 'bg-amber-500'
        : 'bg-zinc-300';
  const cls =
    tone === 'ok'
      ? 'bg-emerald-500/[0.10] text-emerald-600 ring-emerald-500/[0.14]'
      : tone === 'err'
        ? 'bg-amber-500/[0.10] text-amber-600 ring-amber-500/[0.16]'
        : 'bg-black/[0.04] text-zinc-400 ring-black/[0.05]';
  const inner = (
    <>
      <span className={`inline-block h-[5px] w-[5px] rounded-full ${dot}`} aria-hidden="true" />
      {children}
    </>
  );
  if (onClick && tone === 'err') {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label="查看通道异常详情"
        className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition-all active:scale-[0.96] ${cls}`}
      >
        {inner}
      </button>
    );
  }
  return <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ${cls}`}>{inner}</span>;
}

/**
 * v2.6 通道卡（卡片统一重绘：纯白底 + rounded-[24px] + 1px 极细描边 + 柔影，
 * 主色 #4A9EF5——图标芯片渐变/「配置」胶囊/测试发送键同色）：
 * 内容常驻直出（不再折叠）：标题行 = 渐变图标芯片 + 名称/一行副提示 + 可选「配置」胶囊按钮
 * + 状态徽标（v2.5.7：err 态可点——弹窗看异常详情，机主令「不需要显示在下面」）。
 * v2.6.1（机主令「用微信通道发一句测试…应该在下面」）：测试输入行挪出通道卡放 tab 底部，
 * 通道卡只剩标题行（徽标/配置按钮直出），children 转可选（两处调用已不再传）。
 */
function GlassChannelCard({
  icon,
  title,
  hint,
  hintLive = false,
  badge,
  onBadgeClick,
  onCardClick,
  onConfigure,
  configureDisabled = false,
  testid,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  /** v2.5.14：hint 是否为「在线可点」的暖文案（品牌蓝上色 + 点击反馈） */
  hintLive?: boolean;
  badge?: { tone: 'ok' | 'off' | 'err'; text: string; errDetail?: string };
  /** 徽标点击（err 态弹窗看异常详情，v2.5.7 机主令） */
  onBadgeClick?: () => void;
  /** v2.5.14 卡片点击（已接入时点标题区直达聊天） */
  onCardClick?: () => void;
  /** 「配置」胶囊按钮（打开凭证弹窗）；不传 = 该通道无凭证配置 */
  onConfigure?: () => void;
  configureDisabled?: boolean;
  testid?: string;
  children?: ReactNode;
}) {
  return (
    <section
      data-testid={testid}
      className="relative overflow-hidden rounded-[24px] bg-white p-3.5 shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.06)] ring-1 ring-black/[0.04]"
    >
      <div className="relative flex flex-col gap-2.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-[#6FB2F8] to-[#4A9EF5] text-white shadow-[0_5px_14px_rgba(74,158,245,0.30)]">
            {icon}
          </span>
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-zinc-900">{title}</span>
            {hint ? (
              onCardClick ? (
                /* v2.5.14 可点直达：暖文案（品牌蓝）+ 整块可点 + 按下反馈 */
                <button
                  type="button"
                  onClick={onCardClick}
                  className="mt-0.5 -ml-1 flex max-w-full items-center gap-1 truncate rounded-full px-1 py-[2px] text-left text-[11.5px] leading-tight text-[#4A9EF5] transition-opacity active:opacity-55"
                >
                  <span className="truncate">{hint}</span>
                  <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : (
                <span className={`mt-0.5 block truncate text-[11.5px] leading-tight ${hintLive ? 'text-[#4A9EF5]' : 'text-zinc-500'}`}>{hint}</span>
              )
            ) : null}
          </div>
          {onConfigure ? (
            <button
              type="button"
              onClick={onConfigure}
              disabled={configureDisabled}
              aria-label={`配置${title}凭证`}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#4A9EF5]/[0.08] px-3 text-[12px] font-medium text-[#4A9EF5] ring-1 ring-[#4A9EF5]/15 transition-all active:scale-[0.96] active:bg-[#4A9EF5]/[0.13] disabled:opacity-40"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              配置
            </button>
          ) : null}
          {badge ? <Badge tone={badge.tone} onClick={onBadgeClick}>{badge.text}</Badge> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

/** 通道操作区（v2.5.8）：测试发送。
 *  v2.6.1（机主令「用微信通道发一句测试…应该在下面」）：从通道卡 children 挪出，渲染在
 *  各 tab 最底部（通道卡 → 内嵌接入页 → 本测试输入行）；不在线时渲染空行，底部由页面
 *  容器 pb-24 兜底避让悬浮 tab 栏。
 *  v2.5.14（机主规格「底部输入区升级」）：有温度的 placeholder「给 TA 发条消息试试…」+
 *  发送键禁用态浅灰/可用态品牌蓝（带按下缩放）+ 发送后「已送达微信/QQ」小字反馈。
 *  启动/停止按钮与自动回复开关已删（机主令「启动按钮删除」「自动回复开关删除，一直开着」）——
 *  通道服务常驻自动恢复（keeper + 启动自恢复），自动回复永远开着；QQ 通道的启动入口在
 *  「配置」弹窗的「保存并启动」，微信通道在扫码接入（save-token 即起轮询）。 */
function ChannelActions({
  kind,
  status,
  onTestText,
  testDrafts,
  sending,
  setSending,
  onResult,
}: {
  kind: ImChannelKind;
  status: ImChannelStatus | null;
  onTestText: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  testDrafts: Record<string, string>;
  sending: boolean;
  setSending: (v: boolean) => void;
  onResult: (d: { title: string; body: string } | null) => void;
}) {
  const online = kind === 'qq' ? Boolean(status?.running && status?.gatewayReady) : Boolean(status?.running);
  const draft = testDrafts[kind] ?? '';
  /** 发送成功反馈（「已送达微信/QQ」小字，2.5s 自动消失） */
  const [sentOk, setSentOk] = useState(false);
  useEffect(() => {
    if (!sentOk) return;
    const t = window.setTimeout(() => setSentOk(false), 2500);
    return () => window.clearTimeout(t);
  }, [sentOk]);
  const sendTest = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const r = await imChannelSend(kind, text);
      if (!r.ok) onResult({ title: '测试发送失败', body: r.msg });
      else {
        onTestText((prev) => ({ ...prev, [kind]: '' }));
        setSentOk(true);
      }
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="space-y-2">
      {/* 测试发送（通道在线才展示；v2.5.14 iMessage 风输入条：白卡胶囊 + 暖 placeholder +
          品牌蓝 ↑ 发送键——禁用态浅灰、可用态品牌蓝、按下缩放反馈） */}
      {online && (
        <div>
          <div className="flex items-center gap-2 rounded-[20px] bg-white p-[6px] pl-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:bg-[#1C1E23] dark:shadow-[0_2px_12px_rgba(0,0,0,0.25)]">
            <MessageCircleHeart className="h-[17px] w-[17px] shrink-0 text-[#4A9EF5]/70" strokeWidth={2} aria-hidden="true" />
            <input
              value={draft}
              onChange={(e) => onTestText((prev) => ({ ...prev, [kind]: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') void sendTest(); }}
              placeholder="给 TA 发条消息试试…"
              aria-label={`用${IM_CHANNELS[kind].label}通道发一句测试`}
              data-testid={`im-${kind}-test-input`}
              className="h-9 min-w-0 flex-1 bg-transparent text-[14px] text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
            <button
              type="button"
              data-testid={`im-${kind}-test-send`}
              disabled={!draft.trim() || sending}
              onClick={() => void sendTest()}
              aria-label="发送测试消息"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all active:scale-[0.90] ${
                draft.trim() && !sending
                  ? 'bg-[#4A9EF5] text-white shadow-[0_4px_12px_rgba(74,158,245,0.28)] active:bg-[#3B8BE8]'
                  : 'bg-black/[0.06] text-black/30 dark:bg-white/[0.08] dark:text-white/30'
              }`}
            >
              {sending ? <Loader2 className="h-[16px] w-[16px] animate-spin" aria-hidden="true" /> : <ArrowUp className="h-[17px] w-[17px]" strokeWidth={2.6} aria-hidden="true" />}
            </button>
          </div>
          {/* 发送成功反馈：「已送达微信/QQ」小字 */}
          {sentOk ? (
            <p className="mt-1.5 flex items-center gap-1 pl-1.5 text-[11.5px] font-medium text-[#1FA860]" data-testid={`im-${kind}-test-sent`}>
              <CheckCircle2 className="h-[12px] w-[12px]" strokeWidth={2.4} aria-hidden="true" />
              已送达{IM_CHANNELS[kind].label}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
