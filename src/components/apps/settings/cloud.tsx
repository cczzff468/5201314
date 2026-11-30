'use client';

// ClawBot 页（v2.5.6 机主令「把 ClawBot 界面美化一下，不要收缩风格了，怎么美观怎么好看
// 怎么来，弹窗，毛玻璃胶囊毛玻璃风格」）：
// - 去掉通道卡的 Collapsible 收缩交互——四张毛玻璃胶囊卡一页排开，状态/统计/操作全部直出；
// - 凭证/后台配置收进「弹窗」（毛玻璃 Dialog：QQ 凭证 / 企微 5 项凭证 + 三步配置）；
// - 蓝色主题 + 毛玻璃层次（胶囊圆角 26px、白玻璃 0.6~0.72、backdrop-blur-2xl、内高光、
//   蓝调弥散影）；统计条/按钮/徽标全部胶囊化（rounded-full）。
// （v2.5.4 单页化 + 扫码接入全屏浮层内嵌接入页的形态保留。）

import {
  useEffect,
  useRef,
  useState,
} from 'react';

import type { ReactNode } from 'react';

import {
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  QrCode,
  Send,
  Settings2,
} from 'lucide-react';

import nextDynamic from 'next/dynamic';

import { Input } from '@/components/ui/input';

import { Switch } from '@/components/ui/switch';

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

// v2.5.0 MCP 三通道（真微信/真QQ/企微）：状态 + 启停 + 测试发送
import {
  fetchAllImChannels,
  fetchWecomEgressIp,
  imChannelOp,
  imChannelSend,
  IM_CHANNELS,
  type ImChannelKind,
  type ImChannelStatus,
} from '@/lib/ios/im-channels';

// 内置 IM 网关（v7：免费·免配置——QQ 走官方 WebSocket 长连接，微信长轮询 7×24；
// 替换旧「腾讯云境内出口」与「云端轮询 pg_cron」两条路）
// v20 网站回复同步真机（每通道独立开关，默认开启）
import {
  ensureImGatewayRunning,
  fetchImGatewayStatus,
  startImGateway,
  stopImGateway,
  type ImGatewayStatus,
} from '@/lib/ios/wx-cloud/gateway';

import {
  TONE_GRAY,
  DetailShell,
  FieldLabel,
  SectionLabel,
} from './shared';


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

/** 云端助手 · 输入框样式（v2.5.4 蓝色毛玻璃统一配方：圆角胶囊 + 内高光 + 蓝调描边） */
export const CLOUD_INPUT_CLS =
  'h-11 rounded-[14px] border-[#2E7CF6]/15 bg-white text-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_3px_10px_rgba(30,111,255,0.06)] backdrop-blur-2xl';

/** 云端助手 · 白底胶囊按钮（次级动作）——v2.5.4 蓝色主题（蓝调描边 + 蓝影） */
export const CLOUD_BTN_CLS =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white/70 text-[15px] font-medium text-zinc-800 shadow-[0_6px_20px_rgba(30,111,255,0.08)] ring-1 ring-[#2E7CF6]/12 backdrop-blur-2xl transition-all active:scale-[0.98] active:bg-white/85 disabled:opacity-50';

/** 云端助手 · 主行动胶囊按钮（关键动作）——v2.5.4 蓝色主题：蓝底白字 */
export const CLOUD_BTN_BLUE_CLS =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1B6DEF] text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(27,109,239,0.30)] transition-all active:scale-[0.98] active:bg-[#1560D6] disabled:opacity-50';

/** 云端助手 · 表单分组卡（v25 圆角统一 16px，玻璃配方不变） */
export const CLOUD_CARD_CLS =
  'flex flex-col gap-4 rounded-[16px] bg-white/[0.66] p-4 shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl';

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
    <Collapsible defaultOpen={defaultOpen} className="rounded-[16px] bg-white/70 ring-1 ring-black/[0.05] backdrop-blur-xl">
      <CollapsibleTrigger
        data-testid={testid}
        className="group flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors active:bg-black/[0.03]"
      >
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-800">{title}</span>
        {hint ? <span className="shrink-0 truncate text-[11.5px] text-zinc-500/80">{hint}</span> : null}
        <ChevronDown
          className="h-[16px] w-[16px] shrink-0 text-zinc-500/70 transition-transform duration-200 group-data-[state=open]:rotate-180"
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
 * ClawBot 页（v2.5.6 · 机主令「毛玻璃胶囊 + 弹窗，不要收缩风格，怎么美观怎么来」）：
 *
 * - 四张毛玻璃胶囊卡一页直出（无折叠交互）：内置网关（本地模式：QQ 官方 WS + 微信 iLink）/
 *   微信（weixin-mcp）/ QQ（qqbot-mcp）/ 企业微信（im-wecom 自建应用）；
 * - 状态/统计/操作全部常驻可见；凭证与后台配置收进毛玻璃弹窗（QQ 凭证 / 企微 5 项凭证 +
 *   回调 URL + 可信 IP 三步）；
 * - 扫码接入（微信/QQ）仍走全屏浮层内嵌接入页（自带返回行）。
 *
 * 回复条数：真机各通道跟随网站对应会话选择的「回复条数」（v2.5.5 起推送 MCP 三通道；
 * v2.5.6 起内置网关通道也推送——四通道全覆盖；AI 主动发消息同样按档位拆条转发到真机）。
 * 回复人设：四通道共用同一份（各服务端 _shared/reply-engine 读
 * im-gateway/local-config.json），换人设一处生效。模型：聊天用「API 设置」的模型，
 * 识图优先「识图模型」（没配/不支持时主模型代看——v2.5.3）。
 */
export function ClawBoxPage({ onBack, onOpenDoc }: { onBack: () => void; onOpenDoc: () => void }) {
  /** 扫码接入浮层：null=关；'wx'/'qq'=全屏内嵌对应接入页（自带返回行） */
  const [scan, setScan] = useState<null | 'wx' | 'qq'>(null);
  /** 接入页角色候选（浮层打开才拉取） */
  const subContacts = useConnectContacts(scan ?? 'wx', scan !== null);

  const [toastMsg, showToast] = useLocalToast();

  // —— 内置网关（本地模式）：状态靠轮询 /api/im-gateway（服务端是真源）；开关切换中防重入 ——
  const [gatewayStatus, setGatewayStatus] = useState<ImGatewayStatus | null>(null);
  const [gatewayBusy, setGatewayBusy] = useState(false);

  // —— MCP 三通道状态（10s 轮询） ——
  const [chStatus, setChStatus] = useState<Record<ImChannelKind, ImChannelStatus | null>>({
    weixin: null,
    qq: null,
    wecom: null,
  });
  const [chBusy, setChBusy] = useState<ImChannelKind | null>(null);
  /** 结果弹窗（通道操作失败：标题 + 正文 + 「知道了」） */
  const [resultDialog, setResultDialog] = useState<{ title: string; body: string } | null>(null);
  /** v2.5.6 配置弹窗：null=关；'qq'/'wecom'=对应通道的凭证配置（毛玻璃弹窗） */
  const [cfgOpen, setCfgOpen] = useState<null | 'qq' | 'wecom'>(null);

  // —— QQ / 企微凭证草稿（输入框；qq 通道服务端 local-qq.json / 企微 local-wecom.json 持久化） ——
  const [qqAppId, setQqAppId] = useState('');
  const [qqSecret, setQqSecret] = useState('');
  const [qqShowSecret, setQqShowSecret] = useState(false);
  // v2.5.5 企微改「自建应用」接入（机主令）：5 项凭证（企业ID/AgentId/Secret/Token/EncodingAESKey）
  const [wecomCorpId, setWecomCorpId] = useState('');
  const [wecomAgentId, setWecomAgentId] = useState('');
  const [wecomSecret, setWecomSecret] = useState('');
  const [wecomToken, setWecomToken] = useState('');
  const [wecomAesKey, setWecomAesKey] = useState('');
  const [wecomShowSecret, setWecomShowSecret] = useState(false);
  /** 服务器出口 IP（填企微后台「企业可信IP」用；服务在跑时自动拉一次） */
  const [wecomEgressIp, setWecomEgressIp] = useState<string | null>(null);
  const wecomEgressTried = useRef(false);
  // 凭证回填标记（状态拉到已有凭证时回填一次，方便用户改）
  const credBackfilled = useRef(false);
  // —— 测试发送草稿（每通道一个） ——
  const [testDraft, setTestDraft] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  // v2.5.5 企微回调 URL（用户浏览器正在访问的公网地址 + 网关端口参数，企微后台「接收消息→
  // 设置API接收」的 URL 就填它——企微服务器公网可达，保存时会来敲我们的门验 echostr）
  const wecomCallbackUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/im-wecom?XTransformPort=3140` : '';

  // 拉三通道状态 + 回填已存凭证（页面打开即拉；凭证回填一次）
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
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (all.wecom?.corpId) setWecomCorpId(all.wecom.corpId);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (all.wecom?.agentId) setWecomAgentId(all.wecom.agentId);
      }
    };
    void pull();
    const timer = window.setInterval(pull, 10_000);
    return () => {
      dead = true;
      window.clearInterval(timer);
    };
  }, []);

  // v2.5.5 企微自建应用：服务器出口 IP 自动拉一次（填企微后台「企业可信IP」用；
  // 通道服务在跑就拉一次，失败不再重试——手动点「重新获取」可再拉）
  useEffect(() => {
    if (wecomEgressTried.current) return;
    if (!chStatus.wecom) return; // 服务没起：拉不到
    wecomEgressTried.current = true;
    void fetchWecomEgressIp().then((ip) => {
      if (ip) setWecomEgressIp(ip);
    });
  }, [chStatus.wecom]);

  // —— 内置网关：状态轮询 + 掉线自愈（v2.5.0 无条件轮询——本地模式不依赖部署状态） ——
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
      setGatewayStatus(s);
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

  /** 内置网关开关（v2.5.0 本地模式：无云端凭证也能开——网关读 local-config.json） */
  const setGateway = async (on: boolean) => {
    if (gatewayBusy) return;
    setGatewayBusy(true);
    try {
      const r = on ? await startImGateway('') : await stopImGateway();
      if (!r.ok) {
        setResultDialog({ title: on ? '开启内置网关失败' : '停止内置网关失败', body: r.msg });
      } else {
        showToast(on ? '内置网关已开启（本地模式 · 免费）' : '内置网关已停止');
      }
      setGatewayStatus(await fetchImGatewayStatus());
    } catch (e) {
      setResultDialog({ title: '网关操作失败', body: e instanceof Error ? e.message : String(e) });
    } finally {
      setGatewayBusy(false);
    }
  };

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

  /** 通道状态徽标（在线/未接入/服务未启动 + 最近错误） */
  const channelBadge = (kind: ImChannelKind): { tone: 'ok' | 'off' | 'err'; text: string } => {
    const st = chStatus[kind];
    if (!st) return { tone: 'off', text: '服务未启动' };
    // v2.5.2 凭证有误优先于一切（认证失败已停自动重试——重新填凭证才能恢复）
    if (st.authFailed) return { tone: 'err', text: '凭证有误' };
    const online = kind === 'wecom' ? st.authed : kind === 'qq' ? Boolean(st.running && st.gatewayReady) : Boolean(st.running);
    // v2.5.5 企微自建应用：凭证验真通过但企微后台回调 URL 还没配通 → 「待配回调」
    if (kind === 'wecom' && online && !st.callbackOk) return { tone: 'err', text: '待配回调' };
    if (online && st.lastError) return { tone: 'err', text: '在线（有异常）' };
    if (online) return { tone: 'ok', text: '在线' };
    if (st.lastError) return { tone: 'err', text: '异常' };
    return { tone: 'off', text: kind === 'weixin' && !st.hasAccount ? '未接入' : '未连接' };
  };

  const qqCh = gatewayStatus?.qq;
  const weixinCh = gatewayStatus?.wx;
  const gwRc = gatewayStatus?.replyCount;

  return (
    <DetailShell title="ClawBot" onBack={onBack} tone={TONE_GRAY}>
      <div className="space-y-3.5">
        {/* v2.5.6 蓝色毛玻璃 hero：一句说明 + 文档入口 */}
        <div className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#5EA2FF] via-[#2E7CF6] to-[#174FD0] px-4 py-4 text-white shadow-[0_14px_38px_rgba(37,109,235,0.35)] ring-1 ring-white/25">
          <div className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-white/[0.16] blur-2xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-20 -left-12 h-36 w-36 rounded-full bg-white/[0.09] blur-2xl" aria-hidden="true" />
          <div className="pointer-events-none absolute inset-x-8 top-0 h-14 rounded-b-[40px] bg-white/[0.12] blur-md" aria-hidden="true" />
          <div className="relative flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[18px] bg-white/[0.18] ring-1 ring-white/30 backdrop-blur-md">
              <Bot className="h-[24px] w-[24px]" strokeWidth={2} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[16.5px] font-semibold leading-snug">把 TA 接进你的聊天 App</p>
              <p className="mt-1 text-[12px] leading-[1.5] text-white/85">真机上聊的自动同步到网站；网站上聊的不会发到真机</p>
            </div>
            <button
              type="button"
              data-testid="clawbot-doc-entry"
              onClick={onOpenDoc}
              aria-label="打开使用文档"
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white/[0.2] px-3.5 text-[13px] font-medium text-white ring-1 ring-white/35 backdrop-blur-md transition-all active:scale-[0.96] active:bg-white/[0.28]"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              文档
            </button>
          </div>
        </div>

        {/* ============ 内置网关（本地模式，毛玻璃胶囊卡·直出无折叠） ============ */}
        <GlassChannelCard
          testid="im-gw-fold"
          icon={<Bot className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />}
          title="内置网关"
          hint="免费 · 免配置 · 本站在线时 TA 秒回"
          rightSlot={
            <Switch checked={Boolean(gatewayStatus?.running)} disabled={gatewayBusy} onCheckedChange={(v) => void setGateway(v)} />
          }
        >
          {/* 状态胶囊条 */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full bg-[#1B6DEF]/[0.06] px-3.5 py-2 text-[11.5px] leading-relaxed text-zinc-600 ring-1 ring-[#1B6DEF]/[0.08]">
            <span className="flex shrink-0 items-center gap-1">
              {gatewayStatus?.running ? (
                <span className="relative flex h-[7px] w-[7px]" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-[7px] w-[7px] rounded-full bg-emerald-500" />
                </span>
              ) : (
                <span className="inline-block h-[7px] w-[7px] rounded-full bg-zinc-300" aria-hidden="true" />
              )}
              <span className="font-medium">{gatewayStatus?.running ? `运行中${gatewayStatus.mode === 'local' ? ' · 本地配置' : ''}` : '未运行'}</span>
            </span>
            <span className="text-zinc-300" aria-hidden="true">·</span>
            <span>QQ：{qqCh?.state === 'ready' ? `已连接${qqCh.botName ? `（${qqCh.botName}）` : ''}` : qqCh?.state === 'connecting' ? '连接中…' : qqCh?.state === 'error' ? '连接失败' : '未接入'}</span>
            <span className="text-zinc-300" aria-hidden="true">·</span>
            <span>微信：已回 {weixinCh?.replied ?? 0} 条</span>
            {gwRc?.weixin ? (
              <>
                <span className="text-zinc-300" aria-hidden="true">·</span>
                <span className="text-[#1B6DEF]/80">连发 {gwRc.weixin} 条/次（跟随聊天页设置）</span>
              </>
            ) : null}
          </div>
        </GlassChannelCard>

        {/* ============ 微信（weixin-mcp，毛玻璃胶囊卡·直出无折叠） ============ */}
        <GlassChannelCard
          testid="im-weixin-fold"
          icon={<MessageCircle className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />}
          title="微信"
          hint="扫码登录小号，TA 就在微信里跟你聊"
          badge={channelBadge('weixin')}
        >
          <ChannelActions
            kind="weixin"
            status={chStatus.weixin}
            busy={chBusy === 'weixin'}
            onOp={runChannelOp}
            onTestText={setTestDraft}
            testDrafts={testDraft}
            sending={sending}
            setSending={setSending}
            onResult={setResultDialog}
          />
          {!chStatus.weixin?.hasAccount && (
            <button
              type="button"
              data-testid="im-weixin-goto-device"
              onClick={() => setScan('wx')}
              className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1B6DEF] py-2.5 text-[13.5px] font-medium text-white shadow-[0_6px_18px_rgba(27,109,239,0.28)] transition-all active:scale-[0.98] active:bg-[#1560D6]"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              去扫码接入微信
            </button>
          )}
        </GlassChannelCard>

        {/* ============ QQ（qqbot-mcp，毛玻璃胶囊卡·直出无折叠；凭证进弹窗） ============ */}
        <GlassChannelCard
          testid="im-qq-fold"
          icon={<Bot className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />}
          title="QQ"
          hint="q.qq.com 机器人 AppID / AppSecret"
          badge={channelBadge('qq')}
          onConfigure={() => setCfgOpen('qq')}
          configureDisabled={chBusy === 'qq'}
        >
          <ChannelActions
            kind="qq"
            status={chStatus.qq}
            busy={chBusy === 'qq'}
            onOp={runChannelOp}
            startExtra={{ appId: qqAppId, appSecret: qqSecret }}
            startDisabled={!qqAppId.trim() || !qqSecret.trim()}
            startHint="先填 AppID 和 AppSecret 再启动"
            onTestText={setTestDraft}
            testDrafts={testDraft}
            sending={sending}
            setSending={setSending}
            onResult={setResultDialog}
          />
          <button
            type="button"
            data-testid="im-qq-goto-device"
            onClick={() => setScan('qq')}
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#1B6DEF]/[0.08] py-2.5 text-[13px] font-medium text-[#1B6DEF] ring-1 ring-[#1B6DEF]/15 transition-all active:scale-[0.98] active:bg-[#1B6DEF]/[0.12]"
          >
            <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
            扫码接入（内置网关 QQ 通道）
          </button>
        </GlassChannelCard>

        {/* ============ 企业微信（v2.5.5 自建应用；毛玻璃胶囊卡·直出无折叠；凭证进弹窗） ============ */}
        <GlassChannelCard
          testid="im-wecom-fold"
          icon={<Cloud className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden="true" />}
          title="企业微信"
          hint="企微后台建自建应用（大号微信也能聊）"
          badge={channelBadge('wecom')}
          onConfigure={() => setCfgOpen('wecom')}
          configureDisabled={chBusy === 'wecom'}
        >
          <ChannelActions
            kind="wecom"
            status={chStatus.wecom}
            busy={chBusy === 'wecom'}
            onOp={runChannelOp}
            startExtra={{ corpId: wecomCorpId, agentId: wecomAgentId, secret: wecomSecret, token: wecomToken, aesKey: wecomAesKey }}
            startDisabled={!wecomCorpId.trim() || !wecomAgentId.trim() || !wecomSecret.trim() || !wecomToken.trim() || !wecomAesKey.trim()}
            startHint="5 项凭证都要填（企业ID / AgentId / Secret / Token / EncodingAESKey）"
            onTestText={setTestDraft}
            testDrafts={testDraft}
            sending={sending}
            setSending={setSending}
            onResult={setResultDialog}
          />
        </GlassChannelCard>
      </div>

      {/* v2.5.4 扫码接入浮层：微信/QQ 接入页全屏内嵌（自带返回行——不再用页签切换） */}
      {scan && (
        <div className="fixed inset-0 z-[202] flex animate-in slide-in-from-right flex-col bg-[#EEF4FF] duration-300 ease-out">
          <div className="shrink-0 pt-[54px]">
            <div className="relative flex h-11 items-center justify-center px-14">
              <button
                type="button"
                aria-label="返回 ClawBot"
                data-testid={`im-scan-back-${scan}`}
                onClick={() => setScan(null)}
                className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[#1B6DEF] transition active:bg-[#1B6DEF]/10"
              >
                <ChevronLeft className="h-6 w-6" strokeWidth={2.4} />
              </button>
              <span className="max-w-full truncate text-[17px] font-semibold text-zinc-900">{scan === 'wx' ? '接入微信' : '接入 QQ'}</span>
            </div>
          </div>
          <div className="relative min-h-0 flex-1">
            {scan === 'wx' ? (
              <WeixinConnectPage contacts={subContacts} onBack={() => setScan(null)} embedded />
            ) : (
              <QqConnectPage contacts={subContacts} onBack={() => setScan(null)} embedded />
            )}
          </div>
        </div>
      )}

      {/* v2.5.6 QQ 凭证弹窗（毛玻璃）：AppID / AppSecret + 启动 */}
      <Dialog open={cfgOpen === 'qq'} onOpenChange={(o) => { if (!o) setCfgOpen(null); }}>
        <DialogContent className="w-[320px] gap-0 overflow-hidden rounded-[26px] border-white/70 bg-white/[0.88] p-0 shadow-[0_20px_60px_rgba(30,111,255,0.22)] backdrop-blur-2xl sm:w-[320px] sm:max-w-[320px]">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-14 rounded-b-[36px] bg-gradient-to-b from-[#2E7CF6]/[0.10] to-transparent" aria-hidden="true" />
          <DialogHeader className="relative gap-1 px-5 pb-3 pt-5">
            <DialogTitle className="text-[16.5px] font-semibold text-zinc-900">QQ 机器人凭证</DialogTitle>
            <DialogDescription className="text-left text-[12px] leading-relaxed text-zinc-500">
              q.qq.com 创建机器人拿 AppID / AppSecret，填好保存后回到卡片点「启动」。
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
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#1B6DEF] px-5 text-[14px] font-medium text-white shadow-[0_5px_16px_rgba(27,109,239,0.28)] transition-all active:scale-[0.97] active:bg-[#1560D6] disabled:opacity-40"
            >
              {chBusy === 'qq' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              保存并启动
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v2.5.6 企微凭证弹窗（毛玻璃）：5 项凭证 + 启动 + 三步配置 */}
      <Dialog open={cfgOpen === 'wecom'} onOpenChange={(o) => { if (!o) setCfgOpen(null); }}>
        <DialogContent className="max-h-[86vh] w-[320px] gap-0 overflow-hidden rounded-[26px] border-white/70 bg-white/[0.88] p-0 shadow-[0_20px_60px_rgba(30,111,255,0.22)] backdrop-blur-2xl sm:w-[320px] sm:max-w-[320px]">
          <div className="pointer-events-none absolute inset-x-8 top-0 h-14 rounded-b-[36px] bg-gradient-to-b from-[#2E7CF6]/[0.10] to-transparent" aria-hidden="true" />
          <DialogHeader className="relative gap-1 px-5 pb-3 pt-5">
            <DialogTitle className="text-[16.5px] font-semibold text-zinc-900">企业微信 · 自建应用</DialogTitle>
            <DialogDescription className="text-left text-[12px] leading-relaxed text-zinc-500">
              企微后台建自建应用，填 5 项凭证（企业ID / AgentId / Secret / Token / EncodingAESKey）。
            </DialogDescription>
          </DialogHeader>
          <div className="relative max-h-[52vh] space-y-3 overflow-y-auto px-5 pb-1">
            <div>
              <FieldLabel>企业 ID（CorpID）</FieldLabel>
              <Input
                value={wecomCorpId}
                onChange={(e) => setWecomCorpId(e.target.value)}
                placeholder="企微后台「我的企业」页最底下"
                className={CLOUD_INPUT_CLS}
                data-testid="im-wecom-corpid"
              />
            </div>
            <div>
              <FieldLabel>AgentId</FieldLabel>
              <Input
                value={wecomAgentId}
                onChange={(e) => setWecomAgentId(e.target.value)}
                placeholder="应用详情页"
                className={CLOUD_INPUT_CLS}
                data-testid="im-wecom-agentid"
              />
            </div>
            <div>
              <FieldLabel>Secret</FieldLabel>
              <div className="relative">
                <Input
                  type={wecomShowSecret ? 'text' : 'password'}
                  value={wecomSecret}
                  onChange={(e) => setWecomSecret(e.target.value)}
                  placeholder="应用详情页点「查看」获取"
                  className={CLOUD_INPUT_CLS + ' pr-10'}
                  data-testid="im-wecom-secret"
                />
                <button onClick={() => setWecomShowSecret((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-label="切换密钥可见性">
                  {wecomShowSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div>
              <FieldLabel>Token</FieldLabel>
              <Input
                value={wecomToken}
                onChange={(e) => setWecomToken(e.target.value)}
                placeholder="应用详情页 → 接收消息 → 设置API接收 → 随机获取"
                className={CLOUD_INPUT_CLS}
                data-testid="im-wecom-token"
              />
            </div>
            <div>
              <FieldLabel>EncodingAESKey</FieldLabel>
              <Input
                value={wecomAesKey}
                onChange={(e) => setWecomAesKey(e.target.value)}
                placeholder="同一页点「随机获取」（43 位）"
                className={CLOUD_INPUT_CLS}
                data-testid="im-wecom-aeskey"
              />
            </div>

            {/* 启动后的三步配置（回调 URL / 可信 IP / 微信插件扫码） */}
            {(chStatus.wecom?.running || chStatus.wecom?.authed) && (
              <div className="space-y-2.5 rounded-[18px] bg-[#1B6DEF]/[0.05] px-3.5 py-3 text-[12px] leading-relaxed text-zinc-600 ring-1 ring-[#1B6DEF]/[0.08]">
                <div>
                  <span className="text-zinc-500">① 企微后台「接收消息 → 设置 API 接收」URL 填：</span>
                  <button
                    type="button"
                    data-testid="im-wecom-callback-copy"
                    onClick={() => {
                      void navigator.clipboard.writeText(wecomCallbackUrl).then(
                        () => showToast('回调 URL 已复制'),
                        () => showToast('复制失败，长按手动复制'),
                      );
                    }}
                    className="mt-1 flex w-full items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-left text-[11.5px] text-[#1B6DEF] ring-1 ring-[#2E7CF6]/15 transition active:scale-[0.99]"
                  >
                    <span className="min-w-0 flex-1 truncate">{wecomCallbackUrl}</span>
                    <ClipboardList className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </button>
                  <span className="text-zinc-400">Token / EncodingAESKey 与上面填的一致，填完点保存（保存成功 = 回调配通）</span>
                </div>
                <div>
                  <span className="text-zinc-500">② 企微后台「企业可信 IP」填：</span>
                  <button
                    type="button"
                    data-testid="im-wecom-ip-copy"
                    onClick={() => {
                      void navigator.clipboard.writeText(wecomEgressIp || '').then(
                        () => showToast('IP 已复制'),
                        () => showToast('复制失败，长按手动复制'),
                      );
                    }}
                    disabled={!wecomEgressIp}
                    className="ml-1 inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#1B6DEF] ring-1 ring-[#2E7CF6]/15 transition active:scale-[0.97] disabled:opacity-40"
                  >
                    {wecomEgressIp ?? '获取中…'}
                    <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  {!wecomEgressIp && (
                    <button
                      type="button"
                      onClick={() => {
                        wecomEgressTried.current = true;
                        void fetchWecomEgressIp().then((ip) => setWecomEgressIp(ip));
                      }}
                      className="ml-1 text-[11.5px] font-medium text-[#1B6DEF] underline underline-offset-2"
                    >
                      重新获取
                    </button>
                  )}
                </div>
                <div className="text-zinc-400">③ 大号微信收消息：企微后台「我的企业 → 微信插件」用大号微信扫「邀请关注」二维码</div>
              </div>
            )}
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
              data-testid="im-wecom-cfg-save"
              disabled={chBusy === 'wecom' || !wecomCorpId.trim() || !wecomAgentId.trim() || !wecomSecret.trim() || !wecomToken.trim() || !wecomAesKey.trim()}
              onClick={() => {
                void runChannelOp('wecom', '启动通道失败', () => imChannelOp('wecom', 'start', { corpId: wecomCorpId, agentId: wecomAgentId, secret: wecomSecret, token: wecomToken, aesKey: wecomAesKey }))
                  .then(() => { setCfgOpen(null); });
              }}
              className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#1B6DEF] px-5 text-[14px] font-medium text-white shadow-[0_5px_16px_rgba(27,109,239,0.28)] transition-all active:scale-[0.97] active:bg-[#1560D6] disabled:opacity-40"
            >
              {chBusy === 'wecom' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              保存并启动
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 结果弹窗（通道操作失败：标题 + 问题 + 知道了；v2.5.6 毛玻璃重绘） */}
      <AlertDialog open={!!resultDialog} onOpenChange={(o) => { if (!o) setResultDialog(null); }}>
        <AlertDialogContent className="w-[290px] gap-0 overflow-hidden rounded-[26px] border-white/70 bg-white/[0.92] p-0 text-zinc-900 shadow-[0_20px_56px_rgba(30,111,255,0.20)] backdrop-blur-2xl sm:w-[290px] sm:max-w-[290px]">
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
              className="h-12 w-full flex-1 rounded-none border-0 bg-transparent text-[16px] font-medium text-[#1B6DEF] shadow-none hover:bg-transparent focus-visible:ring-0 active:bg-black/[0.05] sm:mt-0"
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

/** 状态徽标（在线=绿 / 未接入=灰 / 异常=橙；胶囊形 + 状态点） */
function Badge({ tone, children }: { tone: 'ok' | 'off' | 'err'; children: React.ReactNode }) {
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
  return (
    <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ${cls}`}>
      <span className={`inline-block h-[5px] w-[5px] rounded-full ${dot}`} aria-hidden="true" />
      {children}
    </span>
  );
}

/**
 * v2.5.6 毛玻璃胶囊卡（机主令「不要收缩风格，毛玻璃胶囊，怎么美观怎么来」）：
 * 蓝调白玻璃卡（rounded-[26px] + backdrop-blur-2xl + 内高光 + 蓝调弥散影 + 顶部光泽带），
 * 内容常驻直出（不再折叠）：标题行 = 渐变图标芯片 + 名称/一行副提示 + 状态徽标 + 右侧槽
 * （内置网关的开关）+ 可选「配置」胶囊按钮（QQ/企微凭证弹窗入口）。
 */
function GlassChannelCard({
  icon,
  title,
  hint,
  badge,
  rightSlot,
  onConfigure,
  configureDisabled = false,
  testid,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  badge?: { tone: 'ok' | 'off' | 'err'; text: string };
  rightSlot?: ReactNode;
  /** 「配置」胶囊按钮（打开凭证弹窗）；不传 = 该通道无凭证配置 */
  onConfigure?: () => void;
  configureDisabled?: boolean;
  testid?: string;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testid}
      className="relative overflow-hidden rounded-[26px] bg-white/[0.62] p-3.5 ring-1 ring-white/60 shadow-[0_2px_10px_rgba(30,111,255,0.05),0_14px_40px_rgba(30,111,255,0.10),inset_0_1px_0_rgba(255,255,255,0.65)] backdrop-blur-2xl"
    >
      <div className="pointer-events-none absolute inset-x-8 top-0 h-14 rounded-b-[36px] bg-gradient-to-b from-white/50 to-transparent" aria-hidden="true" />
      <div className="relative flex flex-col gap-2.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-[#5EA2FF] to-[#1B6DEF] text-white shadow-[0_5px_14px_rgba(27,109,239,0.30),inset_0_1px_0_rgba(255,255,255,0.35)]">
            {icon}
          </span>
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-zinc-900">{title}</span>
            {hint ? <span className="mt-0.5 block truncate text-[11.5px] leading-tight text-zinc-500">{hint}</span> : null}
          </div>
          {onConfigure ? (
            <button
              type="button"
              onClick={onConfigure}
              disabled={configureDisabled}
              aria-label={`配置${title}凭证`}
              className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#1B6DEF]/[0.08] px-3 text-[12px] font-medium text-[#1B6DEF] ring-1 ring-[#1B6DEF]/15 transition-all active:scale-[0.96] active:bg-[#1B6DEF]/[0.13] disabled:opacity-40"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              配置
            </button>
          ) : null}
          {badge ? <Badge tone={badge.tone}>{badge.text}</Badge> : null}
          {rightSlot}
        </div>
        {children}
      </div>
    </section>
  );
}

/** 通道操作区（v2.5.6 毛玻璃重绘）：启动/停止 + 自动回复开关 + 统计胶囊条 + 测试发送 */
function ChannelActions({
  kind,
  status,
  busy,
  onOp,
  startExtra = {},
  startDisabled = false,
  startHint = '',
  onTestText,
  testDrafts,
  sending,
  setSending,
  onResult,
}: {
  kind: ImChannelKind;
  status: ImChannelStatus | null;
  busy: boolean;
  onOp: (kind: ImChannelKind, title: string, fn: () => Promise<{ ok: boolean; msg: string }>) => Promise<void>;
  startExtra?: Record<string, unknown>;
  startDisabled?: boolean;
  startHint?: string;
  onTestText: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  testDrafts: Record<string, string>;
  sending: boolean;
  setSending: (v: boolean) => void;
  onResult: (d: { title: string; body: string } | null) => void;
}) {
  const online = kind === 'wecom' ? status?.authed : kind === 'qq' ? Boolean(status?.running && status?.gatewayReady) : Boolean(status?.running);
  const running = Boolean(status?.running);
  const draft = testDrafts[kind] ?? '';
  const sendTest = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const r = await imChannelSend(kind, text);
      if (!r.ok) onResult({ title: '测试发送失败', body: r.msg });
      else onTestText((prev) => ({ ...prev, [kind]: '' }));
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="space-y-2.5">
      {/* 启停 + 自动回复 */}
      <div className="flex items-center gap-2">
        <button
          data-testid={`im-${kind}-${running ? 'stop' : 'start'}`}
          disabled={busy || startDisabled}
          onClick={() =>
            void onOp(
              kind,
              running ? '停止通道失败' : '启动通道失败',
              () => (running ? imChannelOp(kind, 'stop') : imChannelOp(kind, 'start', startExtra)),
            )
          }
          className={`h-9 min-w-[86px] flex-1 rounded-full text-[13px] font-medium transition-all active:scale-[0.98] disabled:opacity-40 ${
            running
              ? 'bg-black/[0.05] text-zinc-600 ring-1 ring-black/[0.04]'
              : 'bg-[#1B6DEF] text-white shadow-[0_5px_16px_rgba(27,109,239,0.25)] active:bg-[#1560D6]'
          }`}
        >
          {busy ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : running ? '停止' : '启动'}
        </button>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-zinc-400">自动回复</span>
          <Switch
            checked={status?.autoReply ?? true}
            onCheckedChange={(v) => void onOp(kind, '切换自动回复失败', () => imChannelOp(kind, 'auto', { on: v }))}
          />
        </div>
      </div>
      {startDisabled && !running && <p className="text-[11px] text-amber-600">{startHint}</p>}
      {/* 统计胶囊条（模型 = API 设置里配的模型；识图 = 识图模型；连发条数跟随聊天页设置） */}
      {status && (
        <div className="rounded-full bg-[#1B6DEF]/[0.05] px-3.5 py-2 text-[11px] leading-relaxed text-zinc-500 ring-1 ring-[#1B6DEF]/[0.07]">
          <span>已回 {status.replied} 条 · 收到 {status.msgCount} 条</span>
          {status.engine && (
            <span className="text-zinc-400">
              {' '}· 模型：{status.engine.llmReady ? status.engine.llmModel : '未配置（到 API 设置里配）'}
              {status.engine.llmReady && status.engine.visionModel ? ` · 识图：${status.engine.visionModel}` : ''}
            </span>
          )}
          {(status.replyCount ?? status.engine?.replyCount) && (
            <span className="text-[#1B6DEF]/80"> · 连发：{status.replyCount ?? status.engine?.replyCount} 条/次（跟随聊天页设置）</span>
          )}
          {kind === 'wecom' && status.callbackOk && (
            <span className="text-emerald-600"> · 回调已配通</span>
          )}
          {status.contacts && status.contacts.length > 0 && (
            <span className="text-zinc-400"> · 联系人 {status.contacts.length} 个</span>
          )}
          {status.lastError && <p className="mt-0.5 text-amber-600">⚠ {status.lastError.slice(0, 110)}</p>}
        </div>
      )}
      {/* 测试发送（在线才展示） */}
      {online && (
        <div className="flex items-center gap-2">
          <Input
            value={draft}
            onChange={(e) => onTestText((prev) => ({ ...prev, [kind]: e.target.value }))}
            onKeyDown={(e) => { if (e.key === 'Enter') void sendTest(); }}
            placeholder={`用${IM_CHANNELS[kind].label}通道发一句测试…`}
            className="h-10 rounded-full text-[13px] border-[#2E7CF6]/15 bg-white shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] backdrop-blur-2xl"
            data-testid={`im-${kind}-test-input`}
          />
          <button
            data-testid={`im-${kind}-test-send`}
            disabled={!draft.trim() || sending}
            onClick={() => void sendTest()}
            aria-label="发送测试消息"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1B6DEF] text-white shadow-[0_5px_14px_rgba(27,109,239,0.25)] transition-all active:scale-[0.95] active:bg-[#1560D6] disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  );
}
