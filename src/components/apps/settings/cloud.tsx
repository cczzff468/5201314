'use client';

// 消息通道页（v2.5.0 机主令：删 Supabase 接入，改 MCP 三通道——weixin-mcp / qqbot-mcp / 企微 aibot + 内置网关本地模式 + 真机接入 nextDynamic tab）。

import {
  useEffect,
  useRef,
  useState,
} from 'react';

import type { ReactNode } from 'react';

import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Cloud,
  CloudOff,
  CloudUpload,
  Database,
  Eye,
  EyeOff,
  ExternalLink,
  Loader2,
  MessageCircle,
  RefreshCw,
  Smartphone,
  Trash2,
  Wrench,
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

/** 真机接入登录态（主视图两行的副文案）：null=未接入，''=已接入未绑角色，其余=绑定角色名。
 *  store 动态 import + boot（幂等，接入页挂载会再 boot 无碍）；订阅在卸载时统一退订。 */
export function useRealDeviceLogin(): { wx: string | null; qq: string | null } {
  const [wx, setWx] = useState<string | null>(null);
  const [qq, setQq] = useState<string | null>(null);
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    let dead = false;
    void import('@/lib/ios/weixin-connect').then((m) => {
      if (dead) return;
      void m.useWxConnect.getState().boot();
      unsubs.push(m.useWxConnect.subscribe((s) => setWx(s.login ? s.login.boundContactName || '' : null)));
    });
    void import('@/lib/ios/qq-connect').then((m) => {
      if (dead) return;
      void m.useQqConnect.getState().boot();
      unsubs.push(m.useQqConnect.subscribe((s) => setQq(s.login ? s.login.boundContactName || '' : null)));
    });
    return () => {
      dead = true;
      while (unsubs.length) unsubs.pop()?.();
    };
  }, []);
  return { wx, qq };
}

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

/** 云端助手 · 输入框样式（毛玻璃胶囊统一配方 v23：圆角胶囊化 + 内高光） */
export const CLOUD_INPUT_CLS =
  'h-11 rounded-[16px] border-black/[0.06] bg-white text-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_3px_10px_rgba(17,24,39,0.05)] backdrop-blur-2xl';

/** 云端助手 · 白底胶囊按钮（次级动作：读取列表 / 重新同步 / 测试 / 停用定时）——v23 毛玻璃胶囊化
 *  （与真机接入子页按钮同一套配方：圆角胶囊 + 半透明 + 内高光 + 按下微缩） */
export const CLOUD_BTN_CLS =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white/60 text-[15px] font-medium text-zinc-900 shadow-[0_6px_20px_rgba(17,24,39,0.08)] ring-1 ring-black/[0.05] backdrop-blur-2xl transition-all active:scale-[0.98] active:bg-white/85 disabled:opacity-50';

/** 云端助手 · 主行动胶囊按钮（关键动作：一键部署）——v25 中性化：深灰黑底白字 */
export const CLOUD_BTN_BLUE_CLS =
  'flex h-11 w-full items-center justify-center gap-2 rounded-full bg-zinc-900 text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(17,24,39,0.18)] transition-all active:scale-[0.98] active:bg-zinc-800 disabled:opacity-50';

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
 * 云端助手 · 收缩区块（v5 用户定调「要收缩选择」）：一行触发头（标题 + 可选右侧提示字），
 * 点击展开内容——长说明/兜底步骤全部收进来，页面主体只留操作。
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
 * 消息通道页（v2.5.0 · 机主令「删 Supabase 接入，用现成 MCP Server 接微信/企微/QQ」）：
 *
 * 通道四选一（可并存）：
 * - 内置网关（本地模式）：免费·免配置——QQ 官方 WebSocket 长连接 + 微信 iLink 长轮询，
 *   配置来自本机 local-config.json（不再要求 Supabase 凭证）；
 * - 微信（weixin-mcp，:3120）：官方 ClawBot API；扫码登录在「真机接入」页签完成，
 *   登录成功自动接入本通道；
 * - QQ（qqbot-mcp，:3130）：QQ 官方机器人 OpenAPI（q.qq.com 创建机器人拿 AppID/Secret）；
 * - 企业微信（im-wecom，:3140）：官方智能机器人 SDK WebSocket 长连接（企微后台创建
 *   智能机器人拿 Bot ID/Secret；免公网回调、免企业认证）。
 *
 * 回复人设：四通道共用同一份谢予安（各服务端 _shared/reply-engine 读
 * im-gateway/local-config.json），换人设一处生效。
 * v24 沿革：真机接入仍是本页第二个页签（微信/QQ 胶囊切换 + 接入页内嵌）。
 */
export function ClawBoxPage({ onBack }: { onBack: () => void }) {
  // —— v25 页签：'channels' 通道总览（默认）；'device' 真机接入（微信/QQ 内嵌）——
  const [tab, setTab] = useState<'channels' | 'device'>('channels');
  /** 真机接入页签内的平台胶囊：'wx' / 'qq'（切换即内嵌对应接入页） */
  const [device, setDevice] = useState<'wx' | 'qq'>('wx');
  /** 页签两行副文案用的登录态（null=未接入，''=已接入未绑角色，其余=角色名） */
  const deviceLogin = useRealDeviceLogin();
  /** 接入页角色候选（真机接入页签打开才拉取） */
  const subContacts = useConnectContacts(device, tab === 'device');

  const [toastMsg, showToast] = useLocalToast();

  // —— 内置网关（本地模式）：状态靠轮询 /api/im-gateway（服务端是真源）；开关切换中防重入 ——
  const [gatewayStatus, setGatewayStatus] = useState<ImGatewayStatus | null>(null);
  const [gatewayBusy, setGatewayBusy] = useState(false);

  // —— MCP 三通道状态（10s 轮询，channels 页签打开时才拉） ——
  const [chStatus, setChStatus] = useState<Record<ImChannelKind, ImChannelStatus | null>>({
    weixin: null,
    qq: null,
    wecom: null,
  });
  const [chBusy, setChBusy] = useState<ImChannelKind | null>(null);
  /** 结果弹窗（通道操作失败：标题 + 正文 + 「知道了」） */
  const [resultDialog, setResultDialog] = useState<{ title: string; body: string } | null>(null);

  // —— QQ / 企微凭证草稿（输入框；qq 通道服务端 local-qq.json / 企微 local-wecom.json 持久化） ——
  const [qqAppId, setQqAppId] = useState('');
  const [qqSecret, setQqSecret] = useState('');
  const [qqShowSecret, setQqShowSecret] = useState(false);
  const [wecomBotId, setWecomBotId] = useState('');
  const [wecomSecret, setWecomSecret] = useState('');
  const [wecomShowSecret, setWecomShowSecret] = useState(false);
  // 凭证回填标记（状态拉到已有凭证时回填一次，方便用户改）
  const credBackfilled = useRef(false);
  // —— 测试发送草稿（每通道一个） ——
  const [testDraft, setTestDraft] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  // 拉三通道状态 + 回填已存凭证（channels 页签激活时；tab 切回来也刷新）
  useEffect(() => {
    if (tab !== 'channels') return;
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
        if (all.wecom?.botId) setWecomBotId(all.wecom.botId);
      }
    };
    void pull();
    const timer = window.setInterval(pull, 10_000);
    return () => {
      dead = true;
      window.clearInterval(timer);
    };
  }, [tab]);

  // —— 内置网关：状态轮询 + 掉线自愈（v2.5.0 无条件轮询——本地模式不依赖部署状态） ——
  const gwLastEnsureRef = useRef(0);
  useEffect(() => {
    let dead = false;
    let timer = 0;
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
    if (online && st.lastError) return { tone: 'err', text: '在线（有异常）' };
    if (online) return { tone: 'ok', text: '在线' };
    if (st.lastError) return { tone: 'err', text: '异常' };
    return { tone: 'off', text: kind === 'weixin' && !st.hasAccount ? '未接入' : '未连接' };
  };

  const qqCh = gatewayStatus?.qq;
  const weixinCh = gatewayStatus?.wx;

  return (
    <DetailShell title="消息通道" onBack={onBack} tone={TONE_GRAY}>
      {/* v25 页签胶囊（毛玻璃）：通道总览 / 真机接入 */}
      <div className="sticky top-0 z-10 -mx-4 px-4 pb-2 pt-1" style={{ backdropFilter: 'blur(16px)' }}>
        <div className="grid grid-cols-2 gap-1 rounded-full bg-black/[0.04] p-1">
          {(['channels', 'device'] as const).map((t) => (
            <button
              key={t}
              data-testid={`im-tab-${t}`}
              onClick={() => setTab(t)}
              className={`h-9 rounded-full text-[14px] font-medium transition-all active:scale-[0.97] ${
                tab === t ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'
              }`}
            >
              {t === 'channels' ? '通道总览' : '真机接入'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'channels' ? (
        <div className="space-y-4 pt-2">
          {/* 说明卡：四通道一次讲清 */}
          <section className={CLOUD_CARD_CLS}>
            <div className="flex items-start gap-2.5">
              <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
              <div className="min-w-0 space-y-1.5">
                <p className="text-[13px] leading-relaxed text-zinc-500">
                  给 TA 接入真实聊天 App：选一个或多个通道接入，TA 就在那个 App 里跟你聊。四个通道共用同一份人设与记忆（在「真机接入」里扫码绑定角色）。
                    <span className="text-zinc-400"> Supabase 云端接入已于 v2.5.0 下线，全部改为本地免费通道。</span>
                </p>
                <p className="text-[12px] leading-relaxed text-zinc-500">
                  <span className="font-medium text-zinc-700">聊天记录单向同步：</span>
                  真机微信 / 企业微信上聊的 → 自动出现在网站的「微信」聊天界面；真机 QQ 上聊的 → 自动出现在网站的「QQ」聊天界面（约 15 秒内）。
                  <span className="text-zinc-400">在网站上聊的只留在网站，不会发到真机微信/QQ 上。</span>
                </p>
              </div>
            </div>
          </section>

          {/* ============ 内置网关（本地模式） ============ */}
          <section className={CLOUD_CARD_CLS}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-zinc-400" />
                <span className="text-[15px] font-semibold text-zinc-900">内置网关</span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] text-zinc-500">免费 · 免配置</span>
              </div>
              <Switch checked={Boolean(gatewayStatus?.running)} disabled={gatewayBusy} onCheckedChange={(v) => void setGateway(v)} />
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">
              本站在线时 TA 秒回：QQ 官方 WebSocket 长连接 + 微信 iLink 长轮询（本地配置模式，不依赖任何云服务）。
            </p>
            {gatewayStatus && (
              <div className="mt-2.5 space-y-1 rounded-xl bg-black/[0.03] p-3 text-[12px] text-zinc-500">
                <div className="flex items-center gap-1.5">
                  {gatewayStatus.running ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <CloudOff className="h-3.5 w-3.5 text-zinc-400" />
                  )}
                  <span>{gatewayStatus.running ? `运行中${gatewayStatus.mode === 'local' ? '（本地配置模式）' : ''}` : '未运行'}</span>
                </div>
                <div>QQ 通道：{qqCh?.state === 'ready' ? `已连接${qqCh.botName ? `（${qqCh.botName}）` : ''}` : qqCh?.state === 'connecting' ? '连接中…' : qqCh?.state === 'error' ? '连接失败' : '未接入'}</div>
                <div>微信循环：{gatewayStatus.running ? `已回 ${weixinCh?.replied ?? 0} 条` : '未跑'}</div>
              </div>
            )}
          </section>

          {/* ============ 微信（weixin-mcp） ============ */}
          <section className={CLOUD_CARD_CLS}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4 text-emerald-500" />
                <span className="text-[15px] font-semibold text-zinc-900">微信</span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] text-zinc-500">weixin-mcp · 官方 ClawBot</span>
              </div>
              <Badge tone={channelBadge('weixin').tone}>{channelBadge('weixin').text}</Badge>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">
              用另一个微信号扫「真机接入」页签的二维码登录，登录成功后这个微信号就变成 TA——你用常用微信加 TA 好友直接聊。支持发文本/表情，收到图片视频会提示看不到。
              <span className="text-zinc-400">真机上聊的会自动同步到网站的微信聊天界面。</span>
            </p>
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
            {chStatus.weixin && !chStatus.weixin.hasAccount && (
              <button
                data-testid="im-weixin-goto-device"
                onClick={() => setTab('device')}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500/[0.08] py-2.5 text-[13px] font-medium text-emerald-600 active:scale-[0.98]"
              >
                去扫码接入微信
                <ChevronDown className="h-3.5 w-3.5 -rotate-90" />
              </button>
            )}
          </section>

          {/* ============ QQ（qqbot-mcp） ============ */}
          <section className={CLOUD_CARD_CLS}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-sky-500" />
                <span className="text-[15px] font-semibold text-zinc-900">QQ</span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] text-zinc-500">qqbot-mcp · 官方机器人</span>
              </div>
              <Badge tone={channelBadge('qq').tone}>{channelBadge('qq').text}</Badge>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">
              到 <span className="text-zinc-700">q.qq.com</span> 开放平台创建机器人（个人主体即可），拿到 AppID 和 AppSecret 填在下面。QQ 里搜到机器人直接私聊或在群里 @TA。
            </p>
            <div className="mt-2.5 space-y-2">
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
          </section>

          {/* ============ 企业微信 ============ */}
          <section className={CLOUD_CARD_CLS}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud className="h-4 w-4 text-blue-500" />
                <span className="text-[15px] font-semibold text-zinc-900">企业微信</span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] text-zinc-500">智能机器人 · 长连接</span>
              </div>
              <Badge tone={channelBadge('wecom').tone}>{channelBadge('wecom').text}</Badge>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">
              企微管理后台 → 应用管理 → 创建「智能机器人」（API 模式），拿到 Bot ID 和 Secret 填在下面。免公网服务器、免企业认证，企业微信里直接跟 TA 单聊。
              <span className="text-zinc-400">企微上聊的会自动同步到网站的微信聊天界面。</span>
            </p>
            <div className="mt-2.5 space-y-2">
              <div>
                <FieldLabel>Bot ID</FieldLabel>
                <Input
                  value={wecomBotId}
                  onChange={(e) => setWecomBotId(e.target.value)}
                  placeholder="企微后台 → 智能机器人"
                  className={CLOUD_INPUT_CLS}
                  data-testid="im-wecom-botid"
                />
              </div>
              <div>
                <FieldLabel>Secret</FieldLabel>
                <div className="relative">
                  <Input
                    type={wecomShowSecret ? 'text' : 'password'}
                    value={wecomSecret}
                    onChange={(e) => setWecomSecret(e.target.value)}
                    placeholder="机器人密钥"
                    className={CLOUD_INPUT_CLS + ' pr-10'}
                    data-testid="im-wecom-secret"
                  />
                  <button onClick={() => setWecomShowSecret((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-label="切换密钥可见性">
                    {wecomShowSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
            <ChannelActions
              kind="wecom"
              status={chStatus.wecom}
              busy={chBusy === 'wecom'}
              onOp={runChannelOp}
              startExtra={{ botId: wecomBotId, secret: wecomSecret }}
              startDisabled={!wecomBotId.trim() || !wecomSecret.trim()}
              startHint="先填 Bot ID 和 Secret 再连接"
              onTestText={setTestDraft}
              testDrafts={testDraft}
              sending={sending}
              setSending={setSending}
              onResult={setResultDialog}
            />
          </section>
        </div>
      ) : (
        /* ============ 真机接入页签（v24 原样保留：微信/QQ 胶囊 + 接入页内嵌） ============ */
        <div className="pt-2">
          <div className="grid grid-cols-2 gap-1 rounded-full bg-black/[0.04] p-1">
            {(['wx', 'qq'] as const).map((d) => (
              <button
                key={d}
                data-testid={`im-device-${d}`}
                onClick={() => setDevice(d)}
                className={`h-9 rounded-full text-[14px] font-medium transition-all active:scale-[0.97] ${
                  device === d ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'
                }`}
              >
                {d === 'wx' ? '微信' : 'QQ'}
              </button>
            ))}
          </div>
          <div className="mt-3">
            {device === 'wx' ? (
              <WeixinConnectPage contacts={subContacts} onBack={onBack} embedded />
            ) : (
              <QqConnectPage contacts={subContacts} onBack={onBack} embedded />
            )}
          </div>
          {subContacts.length > 0 && (
            <section className={`${CLOUD_CARD_CLS} mt-4`}>
              {/* v2.5.2 根修：SectionLabel 的 icon/tone 是必填——漏传时 <Icon/> 渲染 undefined，
                  真机接入页签一点开就整页崩（React「Element type is invalid」）。补上图标与色板 */}
              <SectionLabel icon={Bot} tone={TONE_GRAY}>可绑定的角色（{subContacts.length}）</SectionLabel>
              <p className="mt-1 text-[12px] leading-relaxed text-zinc-500">
                扫码登录后，接入页会列出这些角色供绑定；绑定谁，那个微信号/QQ 里的 TA 就是谁。
              </p>
            </section>
          )}
        </div>
      )}

      {/* 结果弹窗（通道操作失败：标题 + 问题 + 知道了） */}
      <AlertDialog open={!!resultDialog} onOpenChange={(o) => { if (!o) setResultDialog(null); }}>
        <AlertDialogContent className="w-[290px] gap-0 rounded-[16px] border-black/[0.06] bg-white! p-0 text-zinc-900! sm:w-[290px] sm:max-w-[290px]">
          <AlertDialogHeader className="gap-2 px-5 pb-4 pt-5">
            <AlertDialogTitle className="text-center text-[17px] font-semibold leading-snug text-zinc-900">
              {resultDialog?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap break-words text-left text-[13px] leading-relaxed text-zinc-500!">
              {resultDialog?.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row gap-0 border-t border-black/[0.06] sm:flex-row">
            <AlertDialogAction
              data-testid="cloud-result-dialog-ok"
              className="h-12 w-full flex-1 rounded-none border-0 bg-transparent text-[16px] font-medium text-zinc-900 shadow-none hover:bg-transparent focus-visible:ring-0 active:bg-black/[0.06] sm:mt-0"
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

/* ---------------- 通道卡片通用件 ---------------- */

/** 状态徽标（在线=绿 / 未接入=灰 / 异常=橙）。v2.5.2 修文本渲染：调用方用 children 传文案
 *  （旧签名只收 text prop，三处徽标全被渲染成空壳——「凭证有误/在线」一直显示不出来） */
function Badge({ tone, children }: { tone: 'ok' | 'off' | 'err'; children: React.ReactNode }) {
  const cls =
    tone === 'ok'
      ? 'bg-emerald-500/[0.1] text-emerald-600'
      : tone === 'err'
        ? 'bg-amber-500/[0.12] text-amber-600'
        : 'bg-black/[0.05] text-zinc-400';
  return <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${cls}`}>{children}</span>;
}

/** 通道操作区：启动/停止 + 自动回复开关 + 统计行 + 测试发送 */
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
    <div className="mt-2.5 space-y-2.5">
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
          className={`h-9 flex-1 rounded-xl text-[13px] font-medium transition-all active:scale-[0.98] disabled:opacity-40 ${
            running ? 'bg-black/[0.05] text-zinc-600' : 'bg-zinc-900 text-white'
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
      {/* 统计行 */}
      {status && (
        <div className="rounded-xl bg-black/[0.03] px-3 py-2 text-[11px] leading-relaxed text-zinc-500">
          <span>已回 {status.replied} 条 · 收到 {status.msgCount} 条</span>
          {status.engine && (
            <span className="text-zinc-400">
              {' '}· 大脑：{status.engine.llmReady ? status.engine.llmModel : '未配置 LLM'}
            </span>
          )}
          {status.contacts && status.contacts.length > 0 && (
            <span className="text-zinc-400"> · 联系人 {status.contacts.length} 个</span>
          )}
          {status.lastError && <p className="mt-0.5 text-amber-600">⚠ {status.lastError.slice(0, 90)}</p>}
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
            className={CLOUD_INPUT_CLS}
            data-testid={`im-${kind}-test-input`}
          />
          <button
            data-testid={`im-${kind}-test-send`}
            disabled={!draft.trim() || sending}
            onClick={() => void sendTest()}
            className="h-9 shrink-0 rounded-xl bg-zinc-900 px-4 text-[13px] font-medium text-white active:scale-[0.98] disabled:opacity-40"
          >
            发送
          </button>
        </div>
      )}
    </div>
  );
}
