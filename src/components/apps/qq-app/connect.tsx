'use client';

/**
 * 「真机 QQ 接入」页 —— QQ 官方机器人平台（q.qq.com）接入 UI · v22 云端助手内嵌版。
 *
 * v25（用户定调「极简毛玻璃 Liquid Glass、去土味」）：全面中性化重绘——QQ 蓝/绿/正红
 *  全退场（灰=未接入、黑=已接入、暗红 #B94A4A 只留错误圆点），圆角统一 16px/胶囊，角色
 *  信息与操作按钮合并为一张玻璃大卡，用户可见文案去「真机」二字。仅样式与文案，逻辑零改动。
 *
 * v22（用户定调「移进云端助手、换名、简约」）：本页从 QQ「动态」页迁到 设置 → 云端助手
 *  → 真机接入（embedded=true 时不再渲染自带顶部导航与状态栏占位，宿主 CloudPage 提供
 *  导航与页面容器；根容器仍占满宿主内容区）。
 * v21 精简（用户定调「删无用功能」）：QQ 秒回加速、真机 QQ 能力（斗图模式）、拉取云端
 * 聊天记录均已下线——真机收发由云端 Supabase 定时任务 7×24 承担（QQ 官方 WebSocket
 * 长连接）；聊天记录由 cloud-history-sync 常驻自动同步；网关加速由 设置 → 云端助手 统一管理。
 * v8（用户定调「先选角色 AI，再填写 AppID/AppSecret/扫码接入」）：步骤一选角色（弹窗选人）
 *   → 步骤二扫码连接 / 填写凭证（扫完/测完自动绑定步骤一选好的角色）。
 * v7（用户定调「提示词少一点、简约、要弹窗的弹窗、要收缩选择」）：长说明收进收缩区，
 *   云端警告横幅一行 + 详情弹窗；已接入的管理动作合并为一张 iOS 分组列表卡。
 * v6（官方扫码连接）：「扫码连接」走 q.qq.com 官方扫码绑定；「填写凭证」保留手动方式。
 * 接入前置：云端助手必须已部署（配置中心在用户自己的 Supabase）。
 *
 * 底层库 src/lib/ios/qq-connect.ts（zustand store + kv 加密持久化）；本文件只做页面展示与动作接线。
 *
 * v32（机主令「接入真机QQ功能再添加上」）：自 git 历史回迁并适配新形态——①QQ App 已下线，
 *  QqAvatar 组件内联（不再依赖 qq-app/widgets）；②新增「最近对话」折叠卡：真机 QQ 收发
 *  记录同步进 qq-connect 迷你存档后就地展示（只读），QQ 聊天在网站上有地方看。
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  RefreshCw,
  Repeat,
  UserRound,
  X,
} from 'lucide-react';
import { useQqConnect, loadQqMsgs, type QqThreadMsg } from '@/lib/ios/qq-connect';
import { getImReplyDelay, saveImReplyDelay } from '@/lib/ios/im-channel-sync';
import { useWxCloud } from '@/lib/ios/wx-cloud/store';
// v18 全局错误中心：同步失败态极简指示器（v25 改卡顶小字行，点击仍进详情弹窗）
import { useErrorCenter } from '@/lib/error-center';
import { getContact } from '@/lib/ios/contacts-store';
import { avatarFor, displayNameOf } from '@/lib/contacts';
import type { ContactRecord } from '@/lib/contacts';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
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
// v32 内联版 QqAvatar（原 qq-app/widgets 同款：默认圆形，无图蓝底「Q」字兜底；QQ App 下线后不再依赖 widgets）
const QqAvatar = memo(function QqAvatar({
  src,
  alt,
  size = 44,
  shape,
}: {
  src: string | null;
  alt: string;
  size?: number;
  shape?: 'rounded' | 'circle';
}) {
  const radius = shape === 'rounded' ? Math.max(4, Math.round(size * 0.11)) : size / 2;
  const style: React.CSSProperties = { width: size, height: size, borderRadius: radius };
  if (src) {
    return <img src={src} alt={alt} draggable={false} className="shrink-0 bg-muted object-cover" style={style} />;
  }
  return (
    <div
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center bg-[#B9D9F3] font-semibold text-white"
      style={{ ...style, fontSize: Math.round(size * 0.42) }}
    >
      Q
    </div>
  );
});
// v2.6 二维码主视觉（白框码牌 + 蓝调柔光 + 码心头像 + 呼吸光环）：微信/QQ 接入页共用
import { QrHero } from '../settings/qr-hero';

/** 接入时间格式化（YYYY-MM-DD HH:mm） */
function fmtConnected(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** v2.5.15（机主令「QQ 接入页照微信版重绘，风格统一」）已连接态卡片样式：毛玻璃——
 *  半透白 + 2xl 背景模糊 + 细白描边（机主指令：不要微信版的绿色渐变底，改毛玻璃）；
 *  暗色半透黑玻璃同规格 */
/** v31 回复延迟档位（真机 QQ：0 = 立即回；窗口内消息合并一次回） */
const DELAY_OPTS: Array<{ v: number; label: string }> = [
  { v: 0, label: '立即' },
  { v: 15, label: '15秒' },
  { v: 30, label: '30秒' },
  { v: 60, label: '1分钟' },
  { v: 180, label: '3分钟' },
  { v: 300, label: '5分钟' },
];

const FROST_CLS =
  'rounded-[20px] bg-white/[0.72] shadow-[0_2px_12px_rgba(0,0,0,0.04)] ring-1 ring-white/[0.55] backdrop-blur-2xl dark:bg-white/[0.08] dark:shadow-[0_2px_12px_rgba(0,0,0,0.28)] dark:ring-white/[0.10]';

/** v2.5.15（与微信版同口径）：陪伴时长文案——分钟/小时/天/月递进（换成 QQ 措辞） */
function dwellText(connectedAt: number): string {
  const mins = Math.floor((Date.now() - connectedAt) / 60_000);
  if (mins < 1) return 'TA 刚住进你的 QQ，快去打个招呼吧';
  if (mins < 60) return `TA 已住进你的 QQ ${mins} 分钟啦`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `TA 已住进你的 QQ ${hours} 小时啦`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `TA 已住进你的 QQ ${days} 天啦`;
  return `TA 已住进你的 QQ ${Math.floor(days / 30)} 个月啦`;
}

/** 云端同步失败 · 卡顶一行极小灰字（v2.4.43 机主规格：极小灰色文字放卡片最上方，
 *  暗红小圆点仅作点缀）；上报与打开详情口径与旧 InlineErrorChip 完全一致（点击进全局错误中心弹窗） */
function SyncFailLine({ msg, scope }: { msg: string; scope: string }) {
  const openError = useErrorCenter((s) => s.openError);
  const openList = useErrorCenter((s) => s.openList);
  const errIdRef = useRef<string | null>(null);
  useEffect(() => {
    errIdRef.current = useErrorCenter.getState().report('云端同步失败', msg, scope);
  }, [msg, scope]);
  return (
    <button
      type="button"
      aria-label="云端同步失败，点击查看错误详情"
      onClick={() => {
        const id = errIdRef.current;
        if (id) openError(id);
        else openList();
      }}
      className="flex w-full items-center gap-1.5 px-4 pt-3 text-left active:opacity-60"
    >
      <span className="inline-block h-[5px] w-[5px] shrink-0 rounded-full bg-[#B94A4A]" aria-hidden="true" />
      <span className="min-w-0 shrink text-[10.5px] leading-[1.4] text-zinc-400 dark:text-zinc-500">云端同步失败 · 点击查看</span>
    </button>
  );
}

/** v2.4.43（机主令「悬浮卡片设计」）接入页统一卡片样式：纯白底 + 16px 圆角 +
 *  极微弱阴影（0 2px 10px rgba(0,0,0,0.03)）——浮在页面白底上；v2.6 加 1px 极细描边
 *  （页面底色改 #F5F8FC 后白卡在白底宿主卡上仍有清晰边界） */
const CARD_CLS =
  'rounded-[16px] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.04] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]';
/** 角色选择列表（弹窗/底部弹层用）：头像左 + 名字右横排，选中行中性高亮（v25 去 QQ 蓝）——
 *  用户定调「不要头像名字上下，要头像名字左右的」 */
function RoleRowList({
  chars,
  selectedId,
  onPick,
  testidBase,
}: {
  chars: ContactRecord[];
  selectedId: string | null;
  onPick: (c: ContactRecord) => void;
  testidBase: string;
}) {
  if (chars.length === 0) {
    return <p className="py-4 text-center text-[13px] text-black/40 dark:text-white/40">还没有 AI 角色：先到「联系人」App 创建一个</p>;
  }
  return (
    <div className="mt-2 divide-y divide-black/[0.05] dark:divide-white/[0.06]">
      {chars.map((c) => {
        const name = displayNameOf(c) || c.name;
        const sel = selectedId === c.id;
        return (
          <button
            key={c.id}
            type="button"
            data-testid={`${testidBase}-${c.id}`}
            aria-label={`选择 ${name}`}
            onClick={() => onPick(c)}
            className={`flex w-full items-center gap-3 py-2.5 text-left transition-colors active:bg-black/[0.03] dark:active:bg-white/[0.06] ${sel ? 'bg-black/[0.04] dark:bg-white/[0.06]' : ''}`}
          >
            <QqAvatar src={avatarFor(c, 'qq')} alt={name} size={44} />
            <span className={`min-w-0 flex-1 truncate text-[15px] ${sel ? 'font-medium text-zinc-900 dark:text-white' : ''}`}>{name}</span>
            {sel ? <Check className="h-[18px] w-[18px] shrink-0 text-zinc-900 dark:text-white" strokeWidth={2.5} aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}

export function QqConnectPage({
  contacts,
  onBack,
  embedded = false,
}: {
  contacts: ContactRecord[];
  onBack: () => void;
  /** 云端助手内嵌模式：不渲染自带顶部导航（宿主提供），页面铺满宿主内容区 */
  embedded?: boolean;
}) {
  // store：boot 读本地凭证；test 成功（或网络不通兜底）即保存；bindContact 绑定角色；disconnect 清除；
  // qr/startQrBind/stopQrBind：官方扫码绑定会话（页面生成二维码 → 手机 QQ 扫码确认即接入）
  const { ready, login, testing, lastTest, boot, test, bindContact, disconnect, pullHistory, qr, startQrBind, stopQrBind } = useQqConnect();
  // 本地 UI 状态：凭证草稿 / Secret 明文开关
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  // 段一视图 tab：扫码连接（官方扫码绑定）/ 填写凭证——只切视图，凭证草稿在父组件不丢
  const [addTab, setAddTab] = useState<'scan' | 'manual'>('scan');
  // 官方扫码绑定：二维码渲染成图（qrcode 库 dataURL；库体积大走动态 import）
  const [qrImg, setQrImg] = useState<string | null>(null);
  // 段二角色选择弹窗（接入成功但未绑定：弹窗里选人 + 确认绑定）/ 换绑弹层 / 绑定轻提示 / 拉取结果行
  const [picked, setPicked] = useState<ContactRecord | null>(null);
  const [roleSheetOpen, setRoleSheetOpen] = useState(false);
  const [rebindOpen, setRebindOpen] = useState(false);
  const [offDialog, setOffDialog] = useState(false);
  const [bindNote, setBindNote] = useState('');
  // v2.5.15（照微信版重绘）：使用说明行内折叠开关（操作列表卡「设置」组内）
  const [helpOpen, setHelpOpen] = useState(false);

  // 接入/换绑/断开后的后台自动同步结果（只看 QQ 渠道；微信渠道的同步结果只在微信接入页展示）
  const lastAutoSync = useWxCloud((s) => s.lastAutoSync);

  // —— QQ 自动在线（v9）：内置网关的 QQ WebSocket 长连接——接入后自动开启（幂等）；
  // 手动兑底开关已下线（v21）——加速由 设置 → 云端助手 统一管理，自动拉起由
  // cloud-history-sync 常驻模块承担，本页不再重复接线。

  // 挂载时读一次本地凭证（已接入过则直接进已连接态）+ 云端助手状态（幂等）
  useEffect(() => {
    void boot();
  }, [boot]);
  useEffect(() => {
    void useWxCloud.getState().boot();
  }, []);

  // 绑定轻提示 4 秒后自动消失（绑完/换绑完的绿色反馈行）
  useEffect(() => {
    if (!bindNote) return;
    const t = window.setTimeout(() => setBindNote(''), 4000);
    return () => window.clearTimeout(t);
  }, [bindNote]);

  // 步骤二 · 选择角色弹窗：存量「已接入但没绑角色」（v8 之前的老流程接入的）自动弹一次补选；
  // v8 新流程在步骤一就选好了（picked），接入成功即自动绑定，不再弹这个窗
  const roleSheetShown = useRef(false);
  useEffect(() => {
    if (login && !login.boundContactId && !picked && !roleSheetShown.current) {
      roleSheetShown.current = true;
      setRoleSheetOpen(true);
    }
  }, [login, picked]);

  // v8 流程闭环：接入成功（login 出现）且步骤一已选好角色且还没绑过 → 自动绑定（用户扫完码
  // /测完凭证什么都不用再点，直接进已连接态）。bindContact 是 zustand 动作（稳定引用）
  const autoBound = useRef(false);
  useEffect(() => {
    if (!login || !picked || login.boundContactId || autoBound.current) return;
    autoBound.current = true;
    const name = displayNameOf(picked) || picked.name;
    void (async () => {
      await bindContact(picked.id, name);
      setBindNote(`已绑定「${name}」——打开 QQ 直接和 TA 聊`);
    })();
  }, [login, picked, bindContact]);

  // 官方扫码绑定会话生命周期：未接入 + 停在扫码 tab + 已选好角色 → 启动轮询；
  // 切走 tab / 接入成功 / 组件卸载 → 停止（stopQrBind 会话令牌自增，旧循环自动退出）。
  // v2.5.2 本地通道时代：不再要求部署云端（旧 cloudDeployed 拦截已删）
  const qrActive = !login && addTab === 'scan' && !!picked;
  useEffect(() => {
    if (!qrActive) return;
    void startQrBind();
    return () => {
      stopQrBind();
    };
  }, [qrActive, startQrBind, stopQrBind]);

  // 二维码内容变化 → qrcode 库渲染成图（动态 import 避开主包体积）。
  // 不在 effect 体内同步 setState（react-hooks/set-state-in-effect）：无码/换码的清空由
  // 渲染层的 qrImg && qr.qrUrl 守门（旧图不渲染，新图异步渲染完成后才上屏）
  useEffect(() => {
    let dead = false;
    const url = qr.qrUrl;
    if (!url) return;
    void import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(url, { width: 360, margin: 2 }))
      .then((dataUrl) => {
        if (!dead && useQqConnect.getState().qr.qrUrl === url) setQrImg(dataUrl);
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [qr.qrUrl]);

  /** 段二候选：AI 角色联系人（kind === 'char'；头像/名字按 QQ 槽位解析） */
  const chars = useMemo(() => contacts.filter((c) => c.kind === 'char'), [contacts]);

  // v31 延迟回复档位（机主令「等时间到了才回复，让用户可以设置时长」）：
  // 真机 QQ 消息先进合并队列，窗口到期把期间所有消息一次回掉——像真人忙完才拿起手机
  const [replyDelay, setReplyDelay] = useState(0);
  useEffect(() => {
    setReplyDelay(getImReplyDelay('qq'));
  }, []);
  const onDelayPick = useCallback((sec: number) => {
    saveImReplyDelay('qq', sec);
    setReplyDelay(sec);
  }, []);

  // 绑定角色详情：异步取联系人（被删时为 null；UI 用登录快照里的 boundContactName 兜底）
  const boundId = login?.boundContactId ?? null;
  const [bound, setBound] = useState<ContactRecord | null>(null);
  // v32 最近对话（真机 QQ 收发记录——qq-connect 迷你存档只读展示）：绑定角色后每 15s 静默
  // 拉一轮云端/网关历史（pullHistory 幂等单飞），同步事件（chat-stream-sysline）触达时立即刷新；
  // 只读列表，最近的在底部，滚动容器 max-h 限高。
  const [hist, setHist] = useState<QqThreadMsg[]>([]);
  const [histOpen, setHistOpen] = useState(false);
  const refreshHist = useCallback(() => {
    const cid = useQqConnect.getState().login?.boundContactId;
    if (!cid) return;
    setHist(loadQqMsgs(cid).slice(-40));
  }, []);
  useEffect(() => {
    if (!login?.boundContactId) return;
    refreshHist();
    void pullHistory().then(refreshHist).catch(() => undefined);
    const onSysline = (ev: Event) => {
      const key = (ev as CustomEvent<{ sessionKey?: string }>).detail?.sessionKey || '';
      if (key === `qq:${login.boundContactId}`) refreshHist();
    };
    window.addEventListener('chat-stream-sysline', onSysline as EventListener);
    const t = setInterval(() => {
      void useQqConnect.getState().pullHistory().then(refreshHist).catch(() => undefined);
    }, 15_000);
    return () => {
      window.removeEventListener('chat-stream-sysline', onSysline as EventListener);
      clearInterval(t);
    };
  }, [login?.boundContactId, pullHistory, refreshHist]);

  useEffect(() => {
    if (!boundId) return;
    let dead = false;
    void getContact(boundId)
      .then((c) => {
        if (!dead) setBound(c);
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [boundId]);
  const boundRec = bound && bound.id === boundId ? bound : null;
  const boundName = boundRec ? displayNameOf(boundRec) || boundRec.name : login?.boundContactName ?? '';
  const boundAvatar = boundRec ? avatarFor(boundRec, 'qq') : null;

  /** 测试并接入 / 测试连接（store 内先做格式校验，再双路换 token；成功即保存凭证） */
  const runTest = (id: string, secret: string) => {
    void test(id, secret);
  };

  /** 段二确认绑定：写入 store——从这一刻起，机器人在真机 QQ 里就是这个角色 */
  const doBind = async (c: ContactRecord) => {
    const name = displayNameOf(c) || c.name;
    await bindContact(c.id, name);
    setPicked(null);
    setRoleSheetOpen(false);
    setBindNote(`已绑定「${name}」——打开 QQ 直接和 TA 聊`);
  };

  /** 更换角色（弹层里点选即生效）：换绑后云端运行包自动重推（cloudAutoSync），新人设即刻生效 */
  const doRebind = async (c: ContactRecord) => {
    setRebindOpen(false);
    const name = displayNameOf(c) || c.name;
    await bindContact(c.id, name);
    setBindNote(`已切换为「${name}」，云端人设已自动同步`);
  };

  return (
    <div
      data-testid="qq-bot-page"
      className={`relative flex h-full flex-col ${embedded ? 'bg-transparent dark:bg-transparent' : 'bg-[#F5F8FC] dark:bg-[#111113]'}${embedded ? '' : ' pt-[54px]'}`}
    >
      {/* 顶部导航（v23 毛玻璃统一底色；云端助手内嵌时省略——宿主导航已在） */}
      {!embedded && (
        <div className="relative flex h-12 shrink-0 items-center bg-[#F5F8FC] px-3 dark:bg-[#111113]">
          <button type="button" aria-label="返回" onClick={onBack} className="-ml-1 rounded-full p-1.5 active:bg-black/5 dark:active:bg-white/10">
            <ChevronLeft className="h-6 w-6" strokeWidth={2.2} />
          </button>
          <span className="absolute left-1/2 -translate-x-1/2 text-[17px] font-medium">接入QQ</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 pb-[44px] pt-2">
        {!login ? (
          <>
            {/* ===== 段一 · 接入介绍卡（v2.6 机主令：压缩为一行 + 折叠入口——首屏文字只留一句，
                 完整指引点开才展开；原「展开接入指引」小触发头并入整行卡） ===== */}
            <div className="rounded-[16px] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.04] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]">
              <Collapsible defaultOpen={false}>
                <CollapsibleTrigger
                  data-testid="qq-bot-help-fold"
                  className="group flex w-full items-center gap-3 text-left active:opacity-70"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                    <Bot className="h-[19px] w-[19px]" strokeWidth={2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold leading-tight">把 TA 带到你的 QQ 上</span>
                    <span className="mt-0.5 block truncate text-[11.5px] text-black/40 dark:text-white/40">先去 q.qq.com 免费建一个机器人，回来扫码即接</span>
                  </span>
                  <ChevronDown
                    className="h-[16px] w-[16px] shrink-0 text-black/30 transition-transform duration-200 group-data-[state=open]:rotate-180 dark:text-white/30"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="mt-2.5 space-y-1.5 border-t border-black/[0.05] pt-2.5 text-[12px] leading-[1.5] text-black/50 dark:border-white/[0.06] dark:text-white/50">
                    <p>先在 q.qq.com 创建你自己的 AI（一分钟搞定，创建完 TA 就在你的 QQ 里，不用再添加），然后回来扫码连接。</p>
                    <p>能发文字、表情包、语音条；接入后 TA 在 QQ 上 24 小时自动收发（本地网关，免费）。</p>
                    <button
                      type="button"
                      className="mt-0.5 text-[12.5px] font-medium text-[#4A9EF5] underline underline-offset-2 active:opacity-60"
                      onClick={() => window.open('https://q.qq.com', '_blank', 'noopener')}
                    >
                      q.qq.com · 免费创建你的机器人
                    </button>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>

            {/* ===== v8 步骤一 · 选择角色（v2.6 机主令：横排紧凑卡——头像/名字同一行 +
                 「点此更换」直开换角色弹层；未选时整行横排入口卡，竖排大块已删） ===== */}
            {!picked ? (
              <button
                type="button"
                data-testid="qq-bot-role-entry"
                onClick={() => setRoleSheetOpen(true)}
                className="mt-4 flex w-full items-center gap-3 rounded-[16px] bg-white px-4 py-3 text-left shadow-[0_2px_10px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.04] transition-colors active:bg-black/[0.02] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06] dark:active:bg-white/[0.04]"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                  <Bot className="h-[20px] w-[20px]" strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14.5px] font-semibold leading-tight">步骤一 · 选择角色</span>
                  <span className="mt-0.5 block truncate text-[11.5px] text-black/40 dark:text-white/40">先选一个 AI 角色，稍后 TA 就在 QQ 里</span>
                </span>
                <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
              </button>
            ) : (
              /* 已选角色行（步骤二期间常驻展示，横排卡 + 点此更换直开弹层） */
              <div className="mt-4 flex items-center gap-3 rounded-[16px] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.04] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]">
                <QqAvatar src={avatarFor(picked, 'qq')} alt={displayNameOf(picked) || picked.name} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold leading-tight">{displayNameOf(picked) || picked.name}</p>
                  <p className="mt-0.5 text-[11.5px] text-black/40 dark:text-white/40">已选角色 · 连接成功后自动绑定</p>
                </div>
                <button
                  type="button"
                  onClick={() => setRoleSheetOpen(true)}
                  className="shrink-0 text-[12.5px] font-medium text-[#4A9EF5] active:opacity-60"
                >
                  点此更换
                </button>
              </div>
            )}

            {/* 步骤二 · 连接机器人（扫码连接 / 填写凭证；先选好角色才展示） */}
            {picked ? (
            <>
            {/* 接入方式分段控制器（v25 液体玻璃同款）：选中纯白高光底，未选透明，图标/文字中性 */}
            <p className="mt-4 px-1 text-[12.5px] font-medium text-black/40 dark:text-white/40">步骤二 · 连接机器人</p>
            <div
              role="tablist"
              aria-label="接入方式"
              className="mt-2 flex w-full rounded-full bg-white/50 p-[3px] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_4px_16px_rgba(17,24,39,0.05)] ring-1 ring-black/[0.05] backdrop-blur-2xl dark:bg-white/[0.07] dark:ring-white/[0.08]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={addTab === 'scan'}
                data-testid="qq-bot-tab-scan"
                onClick={() => setAddTab('scan')}
                className={`flex h-9 flex-1 items-center justify-center rounded-full text-[13.5px] font-medium transition-all active:scale-[0.98] ${
                  addTab === 'scan'
                    ? 'bg-white text-zinc-900 shadow-[0_2px_10px_rgba(17,24,39,0.1)] ring-1 ring-black/[0.04] dark:bg-white/[0.15] dark:text-white dark:ring-white/[0.1]'
                    : 'text-zinc-500 active:bg-black/[0.03] dark:text-zinc-400 dark:active:bg-white/[0.05]'
                }`}
              >
                扫码连接
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={addTab === 'manual'}
                data-testid="qq-bot-tab-cred"
                onClick={() => setAddTab('manual')}
                className={`flex h-9 flex-1 items-center justify-center rounded-full text-[13.5px] font-medium transition-all active:scale-[0.98] ${
                  addTab === 'manual'
                    ? 'bg-white text-zinc-900 shadow-[0_2px_10px_rgba(17,24,39,0.1)] ring-1 ring-black/[0.04] dark:bg-white/[0.15] dark:text-white dark:ring-white/[0.1]'
                    : 'text-zinc-500 active:bg-black/[0.03] dark:text-zinc-400 dark:active:bg-white/[0.05]'
                }`}
              >
                填写凭证
              </button>
            </div>

            {addTab === 'scan' ? (
              /* 扫码连接 tab（v6 官方协议；v2.6 二维码卡升级为主视觉：浅蓝渐变卡 + 白框码牌
                 + 蓝调柔光 + 码心嵌入已选角色头像 + 缓慢呼吸光环） */
              <div
                className="mt-2.5 overflow-hidden rounded-[24px] bg-gradient-to-b from-[#EAF2FF] to-[#F7FBFF] px-4 py-4 shadow-[0_2px_10px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07)] ring-1 ring-black/[0.04] dark:from-[#1B2637] dark:to-[#151A23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]"
                data-testid="qq-bot-qr-card"
              >
                <p className="text-center text-[15px] font-semibold text-zinc-900 dark:text-white">QQ 扫码连接</p>
                {/* 二维码主视觉（白框 + 柔光 + 码心头像 + 呼吸光环；saving 盖蒙层转圈） */}
                <QrHero
                  testId="qq-bot-qr-box"
                  src={qrImg && qr.qrUrl ? qrImg : null}
                  alt="QQ 扫码连接二维码"
                  dim={Boolean(qrImg && qr.qrUrl && qr.phase !== 'waiting')}
                  overlay={
                    qr.phase === 'saving' ? (
                      <span className="absolute inset-0 grid place-items-center bg-white/75 dark:bg-[#1B1C1F]/75">
                        <Loader2 className="h-8 w-8 animate-spin text-[#4A9EF5]" strokeWidth={2.2} aria-hidden="true" />
                      </span>
                    ) : null
                  }
                  avatar={<QqAvatar src={avatarFor(picked, 'qq')} alt={displayNameOf(picked) || picked.name} size={30} />}
                />
                {/* 状态行（v2.6：等待接入/已接入主状态 + 操作引导小字） */}
                {qr.phase === 'starting' && (
                  <p className="mt-3.5 text-center text-[13px] text-black/45 dark:text-white/45" data-testid="qq-bot-qr-starting">
                    正在生成二维码…
                  </p>
                )}
                {qr.phase === 'waiting' && (
                  <div className="mt-3.5">
                    <p className="flex items-center justify-center gap-1.5 text-center text-[14.5px] font-medium text-zinc-800 dark:text-zinc-100" data-testid="qq-bot-qr-waiting">
                      <span className="inline-block h-[7px] w-[7px] rounded-full bg-[#4A9EF5]" aria-hidden="true" />
                      等待TA住进你的QQ…
                    </p>
                    <p className="mt-1 text-center text-[12px] leading-relaxed text-black/45 dark:text-white/45">手机 QQ 扫上面的码 → 选你创建的机器人 → 确认绑定</p>
                  </div>
                )}
                {qr.phase === 'saving' && (
                  <p className="mt-3.5 flex items-center justify-center gap-1.5 text-center text-[14.5px] font-medium text-[#34C759]" data-testid="qq-bot-qr-saving">
                    <CheckCircle2 className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden="true" />
                    已接入·开始聊天吧
                  </p>
                )}
                {qr.phase === 'failed' && (
                  <div className="mt-3.5 text-center">
                    <p className="text-[13px] leading-relaxed text-[#B94A4A]" data-testid="qq-bot-qr-failed">
                      {qr.reason}
                    </p>
                    <button
                      type="button"
                      onClick={() => void startQrBind()}
                      className="mx-auto mt-2.5 flex h-[40px] items-center justify-center gap-1.5 rounded-full bg-[#4A9EF5] px-6 text-[13.5px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.30)] transition-all active:scale-[0.98] active:bg-[#3B8BE8]"
                    >
                      <RefreshCw className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      重新生成二维码
                    </button>
                  </div>
                )}
                {/* waiting 常驻刷新（扫不出来 / 想换一个二维码；v2.6 升级蓝色主按钮） */}
                {qr.phase === 'waiting' && (
                  <button
                    type="button"
                    data-testid="qq-bot-qr-refresh"
                    onClick={() => void startQrBind()}
                    className="mx-auto mt-3 flex h-[40px] items-center justify-center gap-1.5 rounded-full bg-[#4A9EF5] px-6 text-[13.5px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.30)] transition-all active:scale-[0.98] active:bg-[#3B8BE8]"
                  >
                    <RefreshCw className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    更新二维码
                  </button>
                )}
              </div>
            ) : (
              /* 填写凭证 tab：一行去哪找 + AppID/AppSecret 输入 + 测试并接入（扫码 tab 下不显示凭证输入） */
              <div className="mt-2.5 rounded-[16px] bg-white px-4 py-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.04] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]">
                <p className="text-[12px] leading-relaxed text-black/40 dark:text-white/40">
                  q.qq.com 控制台「开发设置」可查看 AppID 与 AppSecret（Secret 忘了可随时重置）
                </p>

                {/* 凭证输入（手动填写；官方扫码绑定不经此输入） */}
                <div className="mt-3 overflow-hidden rounded-[16px] bg-white/45 ring-1 ring-white/50 backdrop-blur-xl dark:bg-white/[0.06] dark:ring-white/[0.07]">
                  <div className="flex h-[56px] items-center gap-3 px-4">
                    <span className="w-[72px] shrink-0 text-[14px] text-black/45 dark:text-white/45">AppID</span>
                    <input
                      data-testid="qq-bot-appid"
                      value={appId}
                      onChange={(e) => setAppId(e.target.value)}
                      placeholder="机器人 AppID"
                      autoCapitalize="off"
                      autoCorrect="off"
                      autoComplete="off"
                      spellCheck={false}
                      className="h-full w-full bg-transparent text-[16px] outline-none placeholder:text-black/25 dark:placeholder:text-white/30"
                    />
                  </div>
                  <div className="flex h-[56px] items-center gap-3 border-t border-black/[0.04] px-4 dark:border-white/[0.05]">
                    <span className="w-[72px] shrink-0 text-[14px] text-black/45 dark:text-white/45">AppSecret</span>
                    <input
                      data-testid="qq-bot-secret"
                      type={showSecret ? 'text' : 'password'}
                      value={appSecret}
                      onChange={(e) => setAppSecret(e.target.value)}
                      placeholder="机器人 AppSecret"
                      autoCapitalize="off"
                      autoCorrect="off"
                      autoComplete="off"
                      spellCheck={false}
                      className="h-full w-full bg-transparent text-[16px] outline-none placeholder:text-black/25 dark:placeholder:text-white/30"
                    />
                    {/* 明文/密文切换 */}
                    <button
                      type="button"
                      aria-label={showSecret ? '隐藏 AppSecret' : '显示 AppSecret'}
                      onClick={() => setShowSecret((v) => !v)}
                      className="-mr-1 shrink-0 rounded-full p-1.5 text-black/35 active:bg-black/5 dark:text-white/35 dark:active:bg-white/10"
                    >
                      {showSecret ? <EyeOff className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" /> : <Eye className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                {/* 测试并接入（store 先本地校验格式，再双路换 token；转圈时禁用；v2.6 蓝色主按钮） */}
                <button
                  type="button"
                  data-testid="qq-bot-test"
                  disabled={testing}
                  onClick={() => runTest(appId, appSecret)}
                  className="mt-4 flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[#4A9EF5] text-[16px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.32)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-60"
                >
                  {testing && <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2.4} aria-hidden="true" />}
                  {testing ? '正在测试连接…' : '测试并接入'}
                </button>
              </div>
            )}
            </>
            ) : null}
          </>
        ) : (
          <>
            {/* 云端自动同步成功行（失败态收进下方一体卡卡顶小字）：接入/换绑/断开后后台重推
                运行包的结果（只看 QQ 渠道，微信渠道的同步提示只在微信接入页展示） */}
            {lastAutoSync?.channel === 'qq' && lastAutoSync.ok ? (
              <p
                data-testid="qq-bot-autosync"
                className="mt-2 rounded-[16px] bg-white px-3.5 py-2 text-[12px] leading-[1.5] text-zinc-500 shadow-[0_2px_10px_rgba(0,0,0,0.03)] dark:bg-[#1C1E23] dark:text-zinc-400 dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)]"
              >
                {lastAutoSync.msg}（{new Date(lastAutoSync.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}）
              </p>
            ) : null}

            {/* ===== v2.5.15（机主令「QQ 接入页照微信版重绘：Hero 区 + 分组 + 红字断开 +
                  输入区，风格统一」）：已连接态照微信 v2.5.14 规格重绘——但按机主指令
                  头像【不带】呼吸绿光环、Hero【不带】绿色渐变底，改毛玻璃卡 ===== */}

            {/* Hero 卡（连接主视觉 · 毛玻璃）：72px 头像（无光环）+ 名字 + 已接入·QQ在线
                （绿点呼吸）+ 陪伴时长人话 + 技术细节降级灰色小字 */}
            <div className={FROST_CLS}>
              {lastAutoSync?.channel === 'qq' && !lastAutoSync.ok ? <SyncFailLine msg={lastAutoSync.msg} scope="sync-qq" /> : null}
              <div className="relative flex flex-col items-center px-5 pb-5 pt-6">
                {/* v2.5.15 机主令：QQ 不复制微信的呼吸绿光环（头像裸排）与绿色渐变底
                    （Hero 整卡毛玻璃）——只保留状态行的呼吸绿点 */}
                {login.boundContactId ? (
                  <QqAvatar src={boundAvatar} alt={boundName || '已绑定的角色'} size={72} />
                ) : (
                  <span className="grid h-[72px] w-[72px] shrink-0 place-items-center rounded-full bg-black/[0.05] text-zinc-500 dark:bg-white/[0.08] dark:text-zinc-300" aria-hidden="true">
                    <Bot className="h-9 w-9" strokeWidth={2} />
                  </span>
                )}
                <p className="mt-3 text-[19px] font-semibold leading-tight">
                  {login.boundContactId ? boundName || '已删除的角色' : '已接入 · 还没绑定角色'}
                </p>
                {/* 已接入 · QQ 在线（绿点呼吸，与微信版同款） */}
                <p className="mt-1.5 flex items-center gap-[7px] text-[13px] font-medium text-[#1FA860] dark:text-[#3FD68C]">
                  <span className="relative flex h-[8px] w-[8px] shrink-0 items-center justify-center">
                    <span aria-hidden="true" className="qq-online-breath absolute inline-flex h-full w-full rounded-full bg-[#34C77B]/60" />
                    <span aria-hidden="true" className="relative inline-flex h-[7px] w-[7px] rounded-full bg-[#34C77B]" />
                  </span>
                  已接入 · QQ 在线
                </p>
                {/* 陪伴时长（连接时间换算成人话，与微信版同口径） */}
                <p className="mt-2 text-[13px] font-medium text-[#1FA860]/85 dark:text-[#3FD68C]/80">
                  {dwellText(login.connectedAt)}
                </p>
                {/* 技术细节降级为小字灰色（连接时间 / 机器人名） */}
                <p className="mt-1 text-center text-[10.5px] leading-[1.5] text-black/35 dark:text-white/35">
                  连接于 {fmtConnected(login.connectedAt)} · 机器人「{login.botName || login.appId}」
                </p>
              </div>
            </div>

            {/* 操作列表卡（重新分组：诊断 / 设置；图标统一线性 20px + 浅蓝底圆角小方块承托） */}
            <div className={`mt-4 ${FROST_CLS} overflow-hidden`}>
              {/* —— 诊断 —— */}
              <p className="bg-black/[0.015] px-5 pb-1.5 pt-2 text-[11px] font-semibold tracking-[0.06em] text-black/30 dark:bg-white/[0.03] dark:text-white/30">诊断</p>
              <div className="flex items-center justify-between gap-3 px-4 pb-3.5 pt-1.5">
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                    <PlugZap className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <span className="truncate text-[15px] font-medium">测试连接</span>
                </span>
                <button
                  type="button"
                  data-testid="qq-bot-test"
                  disabled={testing}
                  onClick={() => runTest(login.appId, login.appSecret)}
                  className="flex h-[32px] shrink-0 items-center gap-1.5 rounded-full bg-[#4A9EF5] px-4 text-[13px] font-medium text-white shadow-[0_4px_12px_rgba(74,158,245,0.24)] transition-all active:scale-[0.97] active:bg-[#3B8BE8] disabled:opacity-60"
                >
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.4} /> : null}
                  {testing ? '测试中…' : '测试'}
                  {!testing ? <ArrowRight className="h-[13px] w-[13px]" strokeWidth={2.4} aria-hidden="true" /> : null}
                </button>
              </div>
              {lastTest && (
                <p className={`px-4 pb-3 text-[12.5px] leading-[1.45] ${lastTest.ok ? 'text-zinc-600 dark:text-zinc-300' : 'text-[#E5484D]'}`}>{lastTest.msg}</p>
              )}

              {/* —— 设置 —— */}
              <p className="border-t border-black/[0.05] bg-black/[0.015] px-5 pb-1.5 pt-2 text-[11px] font-semibold tracking-[0.06em] text-black/30 dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-white/30">设置</p>
              {!login.boundContactId ? (
                /* 补选角色（存量未绑定时展示；v8 新流程接入时已自动绑定不会走到这） */
                <button
                  type="button"
                  data-testid="qq-bot-role-entry"
                  onClick={() => setRoleSheetOpen(true)}
                  className="flex w-full items-center justify-between gap-3 px-4 pb-3.5 pt-1.5 text-left transition-colors active:bg-black/[0.03] dark:active:bg-white/[0.05]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                      <UserRound className="h-5 w-5" strokeWidth={2} />
                    </span>
                    <span className="truncate text-[15px] font-medium">选择角色</span>
                  </span>
                  <span className="flex min-w-0 shrink-0 items-center gap-1">
                    <span className="max-w-[130px] truncate text-[13px] text-black/40 dark:text-white/40">未设置</span>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
                  </span>
                </button>
              ) : (
                /* 更换角色：行入口 → 底部弹层选人（选中即 bindContact 生效） */
                <button
                  type="button"
                  onClick={() => setRebindOpen(true)}
                  className="flex w-full items-center justify-between gap-3 px-4 pb-3 pt-1.5 text-left transition-colors active:bg-black/[0.03] dark:active:bg-white/[0.05]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                      <Repeat className="h-5 w-5" strokeWidth={2} />
                    </span>
                    <span className="truncate text-[15px] font-medium">更换角色</span>
                  </span>
                  <span className="flex min-w-0 shrink-0 items-center gap-1">
                    <span className="max-w-[130px] truncate text-[13px] text-black/40 dark:text-white/40">{boundName || '未设置'}</span>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
                  </span>
                </button>
              )}
              {/* v31 回复延迟（机主令：可设时长——真机消息等窗口到期一次回，窗口内消息合并） */}
              <div className="border-t border-black/[0.05] px-4 pb-3.5 pt-2.5 dark:border-white/[0.07]" data-testid="qq-bot-delay-card">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                    <Clock className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium">回复延迟</span>
                    <span className="mt-0.5 block text-[11px] leading-[1.4] text-black/40 dark:text-white/40">
                      TA 收到你的消息后等一会再回（期间的消息合并成一次回复，像真人忙完才拿起手机）
                    </span>
                  </span>
                </div>
                <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="回复延迟时长">
                  {DELAY_OPTS.map((o) => (
                    <button
                      key={o.v}
                      type="button"
                      data-testid={`qq-bot-delay-${o.v}`}
                      aria-pressed={replyDelay === o.v}
                      onClick={() => onDelayPick(o.v)}
                      className={`h-[30px] shrink-0 rounded-full px-3 text-[12.5px] font-medium transition-all active:scale-[0.96] ${
                        replyDelay === o.v
                          ? 'bg-[#4A9EF5] text-white shadow-[0_3px_10px_rgba(74,158,245,0.28)]'
                          : 'bg-black/[0.05] text-black/55 dark:bg-white/[0.09] dark:text-white/55'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              {/* 使用说明：行内折叠（与微信版同款入口） */}
              <button
                type="button"
                data-testid="qq-bot-help-fold"
                onClick={() => setHelpOpen((v) => !v)}
                aria-expanded={helpOpen}
                className="flex w-full items-center justify-between gap-3 border-t border-black/[0.05] px-4 py-3 text-left transition-colors active:bg-black/[0.03] dark:border-white/[0.07] dark:active:bg-white/[0.05]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                    <BookOpen className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <span className="truncate text-[15px] font-medium">使用说明</span>
                </span>
                <ChevronDown
                  className={`h-[18px] w-[18px] shrink-0 text-black/25 transition-transform duration-200 dark:text-white/25 ${helpOpen ? 'rotate-180' : ''}`}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </button>
              {helpOpen ? (
                <div className="space-y-1.5 border-t border-black/[0.05] px-4 py-3 text-[12px] leading-[1.5] text-black/50 dark:border-white/[0.07] dark:text-white/50">
                  <p>接入后云端 24 小时自动收发（QQ 官方 WebSocket 长连接，免费免配置）；聊天记录自动同步进手机 QQ 聊天界面。</p>
                  <p>真机收不到回复时：点上方「测试」验真凭证，或到 q.qq.com 控制台核对 AppID/AppSecret。</p>
                  <p>断开后凭证从本机删除，重新扫一次码即可再接入。</p>
                </div>
              ) : null}
            </div>

            {/* v32 最近对话（真机 QQ 收发记录只读卡）：QQ App 已下线——真机上聊的内容在这里看；
                折叠默认收起，展开后只读滚动（机主发的靠右灰底、TA 的靠左蓝底白字，贴纸/图片显示缩略） */}
            <div className={`mt-4 ${FROST_CLS} overflow-hidden`} data-testid="qq-bot-history-card">
              <button
                type="button"
                data-testid="qq-bot-history-fold"
                onClick={() => setHistOpen((v) => !v)}
                aria-expanded={histOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors active:bg-black/[0.03] dark:active:bg-white/[0.05]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-[#4A9EF5]/[0.10] text-[#4A9EF5]" aria-hidden="true">
                    <BookOpen className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <span className="truncate text-[15px] font-medium">最近对话（真机 QQ）</span>
                </span>
                <span className="flex min-w-0 shrink-0 items-center gap-1.5">
                  <span className="text-[12px] text-black/40 dark:text-white/40">{hist.length ? `${hist.length} 条` : '暂无记录'}</span>
                  <ChevronDown
                    className={`h-[18px] w-[18px] shrink-0 text-black/25 transition-transform duration-200 dark:text-white/25 ${histOpen ? 'rotate-180' : ''}`}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </span>
              </button>
              {histOpen ? (
                <div className="max-h-[340px] space-y-2 overflow-y-auto border-t border-black/[0.05] px-4 py-3 dark:border-white/[0.07]">
                  {hist.length === 0 ? (
                    <p className="py-2 text-[12.5px] leading-[1.5] text-black/40 dark:text-white/40">
                      还没有真机 QQ 聊天记录——在手机 QQ 上给机器人发条消息，几秒后这里就会出现。
                    </p>
                  ) : (
                    hist.map((m) => (
                      <div key={m.id} className={`flex ${m.role === 'me' ? 'justify-end' : 'justify-start'}`}>
                        {m.stk?.url ? (
                          <img
                            src={m.stk.url}
                            alt={m.stk.meaning || '表情包'}
                            data-testid="qq-bot-history-sticker"
                            className="h-[64px] w-[64px] rounded-[8px] object-cover"
                            loading="lazy"
                          />
                        ) : m.img?.src ? (
                          <img
                            src={m.img.src}
                            alt="图片"
                            className="max-h-[140px] rounded-[10px] object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <p
                            className={`max-w-[78%] rounded-[14px] px-3 py-1.5 text-[13px] leading-[1.5] ${
                              m.role === 'me'
                                ? 'bg-black/[0.06] text-zinc-700 dark:bg-white/[0.10] dark:text-zinc-200'
                                : 'bg-[#4A9EF5] text-white'
                            }`}
                          >
                            {m.content}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </div>

            {/* 断开接入（v2.5.15 与微信版统一规格）：页面最底部、红字 #E5484D（只用于断开语义）；
                点击弹二次确认弹窗（下方 AlertDialog：「断开后 TA 将离开你的 QQ」） */}
            <button
              type="button"
              data-testid="qq-bot-disconnect"
              disabled={testing}
              onClick={() => setOffDialog(true)}
              className="mx-auto mt-4 block px-6 py-1.5 text-[13.5px] font-medium text-[#E5484D] transition-opacity active:opacity-55 disabled:opacity-50"
            >
              断开接入
            </button>

            {/* 绑定/换绑轻提示（4 秒自动消失） */}
            {bindNote && <p className="mt-2 px-1 text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400">{bindNote}</p>}
          </>
        )}

        {/* 结果行：成功深灰 / 失败暗红。网络不通时凭证仍会保存（已切到已连接态），msg 会说明原因 */}
        {lastTest && (
          <p className={`mt-3 px-1 text-[13px] leading-relaxed ${lastTest.ok ? 'text-zinc-600 dark:text-zinc-300' : 'text-[#B94A4A]'}`} data-testid="qq-bot-result">
            {lastTest.msg}
          </p>
        )}

        {/* boot 未完成时给一行占位说明（通常一闪而过） */}
        {!ready && <p className="mt-3 px-1 text-center text-[12px] text-black/25 dark:text-white/25">正在读取本机接入状态…</p>}
      </div>

      {/* 角色选择弹窗（v4.7.0 修复：fixed inset-0 全屏定位——内嵌 ClawBot 页时旧版 absolute 只覆盖
          内容区，弹窗悬在屏幕中间；底部半屏：头像+名字左右横排；v8 未接入时是步骤一选角色、
          选中即关窗，已接入未绑定时是补选角色、确认后绑定） */}
      {roleSheetOpen && (!login || !login.boundContactId) && (
        <div
          role="dialog"
          aria-label={!login ? '选择 AI 角色' : '选择角色'}
          className="fixed inset-0 z-[210] flex flex-col justify-end bg-black/40"
          onClick={() => setRoleSheetOpen(false)}
        >
          <div className="max-h-[72%] overflow-y-auto rounded-t-[16px] bg-[#F2F2F7]/95 px-4 pb-8 pt-4 backdrop-blur-2xl dark:bg-[#1C1C1E]/95" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-[16px] font-medium">{!login ? '步骤一 · 选择 AI 角色' : '选择角色'}</span>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setRoleSheetOpen(false)}
                className="rounded-full p-1 text-black/40 active:bg-black/5 dark:text-white/40 dark:active:bg-white/10"
              >
                <X className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>
            <p className="mt-1 text-[12px] text-black/40 dark:text-white/40">{!login ? '选好后再扫码/填凭证，连接成功自动绑定为 TA' : '选一个角色，机器人在 QQ 里就是 TA'}</p>
            <RoleRowList chars={chars} selectedId={picked?.id ?? login?.boundContactId ?? null} onPick={setPicked} testidBase="qq-bot-contact" />
            {!login ? (
              <button
                type="button"
                data-testid="qq-bot-pick-role"
                disabled={!picked}
                onClick={() => picked && setRoleSheetOpen(false)}
                className="mt-4 flex h-[46px] w-full items-center justify-center rounded-full bg-[#4A9EF5] text-[15px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.32)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-50"
              >
                {picked ? `就用「${displayNameOf(picked) || picked.name}」` : '先选一个角色'}
              </button>
            ) : (
              <button
                type="button"
                data-testid="qq-bot-bind"
                disabled={!picked}
                onClick={() => picked && void doBind(picked)}
                className="mt-4 flex h-[46px] w-full items-center justify-center rounded-full bg-[#4A9EF5] text-[15px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.32)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-50"
              >
                {picked ? `确认绑定「${displayNameOf(picked) || picked.name}」` : '先选一个角色'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 更换角色弹层（v4.7.0 同款 fixed 全屏定位）：底部半屏，点选即 bindContact 生效 */}
      {rebindOpen && login && (
        <div
          role="dialog"
          aria-label="更换角色"
          className="fixed inset-0 z-[210] flex flex-col justify-end bg-black/40"
          onClick={() => setRebindOpen(false)}
        >
          <div className="max-h-[72%] overflow-y-auto rounded-t-[16px] bg-[#F2F2F7]/95 px-4 pb-8 pt-4 backdrop-blur-2xl dark:bg-[#1C1C1E]/95" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-[16px] font-medium">更换角色</span>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setRebindOpen(false)}
                className="rounded-full p-1 text-black/40 active:bg-black/5 dark:text-white/40 dark:active:bg-white/10"
              >
                <X className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>
            <p className="mt-1 text-[12px] text-black/40 dark:text-white/40">选中即生效；云端会自动同步运行包用新人设代答</p>
            <RoleRowList chars={chars} selectedId={login.boundContactId ?? null} onPick={(c) => void doRebind(c)} testidBase="qq-bot-contact" />
          </div>
        </div>
      )}

      {/* 断开确认弹窗（v2.5.15 与微信版统一文案规格：「断开后 TA 将离开你的 QQ」） */}
      <AlertDialog open={offDialog} onOpenChange={setOffDialog}>
        <AlertDialogContent className="max-w-[300px] rounded-[16px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[16px]">断开 QQ 接入？</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] leading-[1.6]">
              断开后 TA 将离开你的 QQ；重新接入再扫一次码即可。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row gap-2.5">
            <AlertDialogCancel className="mt-0 h-11 flex-1 rounded-full bg-black/[0.05] text-[15px] dark:bg-white/[0.08]">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="qq-bot-disconnect-confirm"
              disabled={testing}
              onClick={(e) => {
                e.preventDefault();
                setOffDialog(false);
                void disconnect();
              }}
              className="h-11 flex-1 rounded-full bg-[#B94A4A] text-[15px] font-medium text-white hover:bg-[#A94442] disabled:opacity-50"
            >
              确认断开
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
