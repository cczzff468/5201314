'use client';

/**
 * 真机微信接入页 —— 微信官方 iLink Bot 通道（ilinkai.weixin.qq.com）UI · v22 云端助手内嵌版。
 *
 * v25（用户定调「极简毛玻璃 Liquid Glass、去土味」）：全面中性化重绘——微信绿/正红
 *  全退场（灰=未接入、黑=已接入、暗红 #B94A4A 只留错误圆点），圆角统一 16px/胶囊，角色
 *  信息与操作按钮合并为一张玻璃大卡，用户可见文案去「真机」二字。仅样式与文案，逻辑零改动。
 *
 * v22（用户定调「移进云端助手、换名、简约」）：本页从微信「我」页迁到 设置 → 云端助手 →
 *  真机接入（embedded=true 时不再渲染自带顶栏/状态栏占位，宿主 CloudPage 提供导航与
 *  页面容器；根容器仍是 absolute inset-0，只需宿主给一个 relative 的内容区）。
 * v21 精简（用户定调「删无用功能」）：已连接视图只留 测试连接 / 更换角色 / 断开接入 ——
 *  秒回加速、本机实时回复、拉取云端聊天记录、真机微信动态均已下线（真机收发由云端
 *  Supabase 定时任务 7×24 承担；聊天记录由 cloud-history-sync 常驻自动同步；网关加速
 *  由 设置 → 云端助手 统一管理）。
 * 通道调用、扫码轮询、长轮询收发与持久化全在 useWxConnect（weixin-connect.ts）；
 * 云端助手部署状态在 useWxCloud（wx-cloud/store）；本文件只做展示与动作接线。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Cloud,
  Info,
  Loader2,
  PlugZap,
  RefreshCw,
  Repeat,
  X,
} from 'lucide-react';
import { useWxConnect, type WxQrStatus } from '@/lib/ios/weixin-connect';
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
import { LocalToast, useLocalToast } from '../page-toast';

import { WxAvatar } from './widgets';
// v2.6 二维码主视觉（白框码牌 + 蓝调柔光 + 码心头像 + 呼吸光环）：微信/QQ 接入页共用
import { QrHero } from '../settings/qr-hero';

/** 扫码状态文案（v3：补 PIN / 换域 / 已绑别处三个新态；官方协议状态机见 weixin-connect.ts；
 *  v2.6 主状态改主视觉口径：等待接入/已接入，操作引导下沉为次要小字） */
const QR_STATUS_TEXT: Record<WxQrStatus, string> = {
  wait: '等待TA住进你的微信…',
  scaned: '已扫码，请在微信上点确认',
  confirmed: '已接入·开始聊天吧',
  expired: '二维码已过期，点重新获取',
  need_verifycode: '微信要求校验：看看手机微信上显示的数字，在下方输入',
  verify_code_blocked: '数字错太多次，正在自动换一张码…',
  // v4.7.0（机主令「能不能让他能自动断开，接入新的」）：binded_redirect 不再是死胡同——
  // 状态机会自动接管服务端登记簿里的原有绑定（复用原 token，微信侧绑定本来就是同一条）
  binded_redirect: '这个微信号已连到本环境，正在自动接管…',
};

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

/** v2.5.14（机主规格「配色与质感统一」）接入页统一卡片样式：纯白底 + 20px 圆角 +
 *  轻阴影（0 2px 12px rgba(0,0,0,0.04)）——浮在页面浅蓝灰底上，无描边无毛玻璃；卡间 12px */
const CARD_CLS =
  'rounded-[20px] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:bg-[#1C1E23] dark:shadow-[0_2px_12px_rgba(0,0,0,0.25)]';

/** v2.5.14（机主令「连接时间换算成人话」）：陪伴时长文案——分钟/小时/天/月递进 */
/** v31 回复延迟档位（真机微信：0 = 立即回；窗口内消息合并一次回） */
const DELAY_OPTS: Array<{ v: number; label: string }> = [
  { v: 0, label: '立即' },
  { v: 15, label: '15秒' },
  { v: 30, label: '30秒' },
  { v: 60, label: '1分钟' },
  { v: 180, label: '3分钟' },
  { v: 300, label: '5分钟' },
];

function dwellText(connectedAt: number): string {
  const mins = Math.floor((Date.now() - connectedAt) / 60_000);
  if (mins < 1) return 'TA 刚住进你的微信，快去打个招呼吧';
  if (mins < 60) return `TA 已住进你的微信 ${mins} 分钟啦`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `TA 已住进你的微信 ${hours} 小时啦`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `TA 已住进你的微信 ${days} 天啦`;
  return `TA 已住进你的微信 ${Math.floor(days / 30)} 个月啦`;
}

/** 角色选择列表（弹窗/底部弹层用）：头像左 + 名字右横排，选中行中性高亮（v25 去微信绿）——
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
    return <p className="py-4 text-center text-[13px] text-black/40 dark:text-white/40">还没有 AI 角色：先在「联系人」App 创建一个</p>;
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
            <WxAvatar src={avatarFor(c, 'wx')} alt={name} size={44} />
            <span className={`min-w-0 flex-1 truncate text-[15px] ${sel ? 'font-medium text-zinc-900 dark:text-white' : ''}`}>{name}</span>
            {sel ? <Check className="h-[18px] w-[18px] shrink-0 text-zinc-900 dark:text-white" strokeWidth={2.5} aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}

export function WeixinConnectPage({
  contacts,
  onBack,
  embedded = false,
}: {
  contacts: ContactRecord[];
  onBack: () => void;
  /** 云端助手内嵌模式：不渲染自带顶栏（宿主提供导航），页面铺满宿主内容区 */
  embedded?: boolean;
}) {
  // ---- store 逐项订阅（面板粒度刷新）----
  const ready = useWxConnect((s) => s.ready);
  const login = useWxConnect((s) => s.login);
  const qr = useWxConnect((s) => s.qr);
  const qrLoading = useWxConnect((s) => s.qrLoading);
  const testing = useWxConnect((s) => s.testing);
  const lastTest = useWxConnect((s) => s.lastTest);
  const boot = useWxConnect((s) => s.boot);
  const startQr = useWxConnect((s) => s.startQr);
  const submitPin = useWxConnect((s) => s.submitPin);
  const cancelQr = useWxConnect((s) => s.cancelQr);
  const rebindContact = useWxConnect((s) => s.rebindContact);
  const disconnect = useWxConnect((s) => s.disconnect);
  const test = useWxConnect((s) => s.test);

  // 接入/换绑/断开后的后台自动同步结果（非空 = 已部署过云端且刚自动重推过运行包）
  const lastAutoSync = useWxCloud((s) => s.lastAutoSync);

  // 页内 toast（本页在 App 根提前 return 的分支里，根部 toast 不渲染 → 自带）
  const [toast, showToast] = useLocalToast();

  /** 角色候选（CHAR 联系人；头像/名字按微信槽位解析） */
  const chars = useMemo(() => contacts.filter((c) => c.kind === 'char'), [contacts]);
  /** 步骤一选中的角色（本地态；扫码确认后才写进 store） */
  const [picked, setPicked] = useState<ContactRecord | null>(null);
  /** 步骤一角色选择弹窗（点开底部弹层选人，弹窗里头像名字左右横排） */
  const [roleSheetOpen, setRoleSheetOpen] = useState(false);
  /** 获取二维码失败的错误文案（startQr 抛错时展示） */
  const [qrErr, setQrErr] = useState('');
  /** 换绑角色弹层 */
  const [rebindOpen, setRebindOpen] = useState(false);
  /** v31 回复延迟档位（真机微信：窗口到期一次回，窗口内消息合并） */
  const [replyDelay, setReplyDelay] = useState(0);
  useEffect(() => {
    setReplyDelay(getImReplyDelay('wx'));
  }, []);
  const onDelayPick = useCallback((sec: number) => {
    saveImReplyDelay('wx', sec);
    setReplyDelay(sec);
  }, []);
  /** 使用说明行内折叠（v2.5.14 机主规格：说明收进操作列表，不再单独一张说明卡） */
  const [helpOpen, setHelpOpen] = useState(false);
  /** 断开确认弹窗（v4：AlertDialog 弹窗替代原内联二次确认卡） */
  const [offDialog, setOffDialog] = useState(false);
  const [offBusy, setOffBusy] = useState(false);
  /** PIN 输入框（need_verifycode 时显示；提交后清空） */
  const [pinInput, setPinInput] = useState('');

  // 打开页面即 boot：读密文凭证 / 消息日志 / 实时回复开关（已在别处 boot 过则幂等）；
  // 云端助手状态一并读取（横幅判断是否已部署，boot 幂等）
  useEffect(() => {
    void boot();
    void useWxCloud.getState().boot();
  }, [boot]);

  // v21 本机实时回复已下线：清掉历史遗留的开关位（避免本机轮询与云端通道双收双回）
  useEffect(() => {
    if (!ready || !login) return;
    if (useWxConnect.getState().autoReply) useWxConnect.getState().setAutoReply(false);
  }, [ready, login]);

  // binded_redirect（已绑其它环境）自动更新状态：解绑回来后页面自动换新码重试
  //（用户定调「让他可以自动更新状态」）；页面开着期间每 15 秒重取一次，手动「更新状态」按钮兑底
  useEffect(() => {
    if (qr?.status !== 'binded_redirect' || qrLoading || !picked) return;
    const t = window.setTimeout(() => {
      void startQr(picked.id, displayNameOf(picked) || picked.name);
    }, 15_000);
    return () => window.clearTimeout(t);
  }, [qr?.status, qr?.img, qrLoading, picked, startQr]);

  // 绑定角色详情：异步取联系人（联系人被删时为 null；换绑/断开的过渡期派生值兜底为 null）
  const boundId = login?.boundContactId ?? null;
  const [bound, setBound] = useState<ContactRecord | null>(null);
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
  /** 当前绑定角色（异步取回前 / 已被删除时为 null，UI 用登录快照名兜底） */
  const boundRec = bound && bound.id === boundId ? bound : null;
  const boundName = boundRec ? displayNameOf(boundRec) || boundRec.name : login?.boundContactName ?? '';
  const boundAvatar = boundRec ? avatarFor(boundRec, 'wx') : null;

  /** 获取 / 重新获取二维码（startQr 内部自动轮询扫码状态，confirmed 后切换到已连接视图） */
  const fetchQr = async () => {
    if (!picked || qrLoading) return;
    setQrErr('');
    try {
      await startQr(picked.id, displayNameOf(picked) || picked.name);
    } catch (e) {
      setQrErr(e instanceof Error ? e.message : String(e));
    }
  };

  /** 换绑：选中即生效（不重新扫码，那个微信号即刻「变成」新角色），关弹层并 toast 反馈 */
  const onRebind = async (c: ContactRecord) => {
    setRebindOpen(false);
    const name = displayNameOf(c) || c.name;
    await rebindContact(c.id, name);
    showToast(`已切换为 ${name}`);
  };

  const doDisconnect = async () => {
    setOffBusy(true);
    try {
      await disconnect();
    } finally {
      setOffBusy(false);
      setOffDialog(false);
      setPicked(null);
      setQrErr('');
      showToast('已断开微信接入');
    }
  };

  return (
    <div
      data-testid="wx-ilink-page"
      /* v2.5.11 根修「微信 tab 内嵌接入页整块空白」：根节点原为 absolute inset-0（全屏页形态），
         内嵌在 ClawBot 微信 tab 时脱离文档流 → 容器塌陷为 0 高、整页不可见——embedded 时改为
         relative 文档流布局（高度随内容自然撑开），全屏形态维持 absolute 不变 */
      className={`${
        embedded ? 'relative flex h-auto w-full flex-col' : 'absolute inset-0 z-20 flex h-full w-full flex-col'
      } text-black dark:text-white ${
        embedded ? 'bg-transparent dark:bg-transparent' : 'bg-[#F2F2F7] dark:bg-[#111113]'
      }`}
    >
      {/* 顶栏（v23 毛玻璃统一底色；云端助手内嵌时省略——宿主导航已在） */}
      {!embedded && (
        <div className="shrink-0 bg-[#F2F2F7] pt-[54px] dark:bg-[#111113]">
          <div className="flex h-11 items-center px-2">
            <button type="button" aria-label="返回" data-testid="wx-ilink-back" onClick={onBack} className="flex items-center px-1 active:opacity-50">
              <ChevronLeft className="h-7 w-7" strokeWidth={2} />
            </button>
            <div className="flex flex-1 items-center justify-center pr-9">
              <span className="text-[17px] font-medium">接入微信</span>
            </div>
          </div>
        </div>
      )}

      {!ready ? (
        /* boot 读取中（短暂）：居中转圈，避免已接入用户先看到未接入表单闪一下 */
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-black/35 dark:text-white/35">
          <Loader2 className="h-6 w-6 animate-spin" strokeWidth={2} />
          <p className="text-[13px]">正在读取接入状态…</p>
        </div>
      ) : login ? (
        /* ==================== 已连接（v2.5.14 机主规格重绘：Hero 连接主视觉 + 分组操作列表
            + 底部红字断开） ==================== */
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 pb-10">
          {/* 云端自动同步状态行：接入/换绑/断开后后台重推运行包的结果——只看微信渠道
              （QQ 渠道的同步提示只在 QQ 接入页展示，不再串页）。
              v18：失败态不铺长文（机主定调「界面不铺错误长文」）——极简指示器，详情进错误中心弹窗 */}
          {lastAutoSync?.channel === 'wx' && lastAutoSync.ok ? (
            <p
              data-testid="wx-ilink-autosync"
              className="flex items-start gap-1.5 rounded-[20px] bg-white px-3.5 py-2 text-[12px] leading-[1.5] text-zinc-500 shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:bg-[#1C1E23] dark:text-zinc-400 dark:shadow-[0_2px_12px_rgba(0,0,0,0.25)]"
            >
              <Cloud className="mt-[3px] h-[13px] w-[13px] shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={2} aria-hidden="true" />
              <span className="min-w-0 break-words">
                {lastAutoSync.msg}（{new Date(lastAutoSync.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}）
              </span>
            </p>
          ) : null}

          {/* ===== Hero 卡（连接状态主视觉）：72px 头像 + 在线徽标 + 陪伴时长人话；
              Bot ID/连接时间等技术细节降级为小字灰色放头像下方 =====
              v2.5.16 机主令「把头像后面的呼吸绿光环删除，还有后面的背景图删除」：
              底部向上淡绿渐变背景 + 头像外圈呼吸绿光环均已整段删除——头像裸排
              （与 QQ 接入页 Hero 同款）；状态行的「已接入 · 微信在线」呼吸绿点保留 */}
          <div className={CARD_CLS}>
            {lastAutoSync?.channel === 'wx' && !lastAutoSync.ok ? <SyncFailLine msg={lastAutoSync.msg} scope="sync-wx" /> : null}
            <div className="relative flex flex-col items-center px-5 pb-5 pt-6">
              <WxAvatar src={boundAvatar} alt={boundName} size={72} />
              <p className="mt-3 text-[19px] font-semibold leading-tight">{boundName || '未知角色'}</p>
              {/* 已接入 · 微信在线（绿点呼吸） */}
              <p className="mt-1.5 flex items-center gap-[7px] text-[13px] font-medium text-[#1FA860] dark:text-[#3FD68C]">
                <span className="relative flex h-[8px] w-[8px] shrink-0 items-center justify-center">
                  <span aria-hidden="true" className="wx-online-breath absolute inline-flex h-full w-full rounded-full bg-[#34C77B]/60" />
                  <span aria-hidden="true" className="relative inline-flex h-[7px] w-[7px] rounded-full bg-[#34C77B]" />
                </span>
                已接入 · 微信在线
              </p>
              {/* 陪伴时长（连接时间换算成人话） */}
              <p className="mt-2 text-[13px] font-medium text-[#1FA860]/85 dark:text-[#3FD68C]/80">{dwellText(login.connectedAt)}</p>
              {/* 技术细节降级为小字灰色（连接时间 / Bot ID） */}
              <p className="mt-1 text-[10.5px] leading-[1.5] text-black/35 dark:text-white/35">
                连接于 {new Date(login.connectedAt).toLocaleString()} · Bot {login.botId.slice(0, 8)}
                {login.botId.length > 8 ? '…' : ''}
              </p>
            </div>
          </div>

          {/* ===== 操作列表（重新分组：诊断 / 设置；图标统一线性 20px + 浅蓝底圆角小方块承托） ===== */}
          <div className={`${CARD_CLS} overflow-hidden`}>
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
                data-testid="wx-ilink-test"
                disabled={testing}
                onClick={() => void test()}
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
            {/* 更换角色：行入口 → 底部弹层选人（选中即 rebind，无需重新扫码） */}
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
                <span className="max-w-[130px] truncate text-[13px] text-black/40 dark:text-white/40">{boundName}</span>
                <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
              </span>
            </button>
            {/* v31 回复延迟（机主令：可设时长——真机微信消息等窗口到期一次回，窗口内消息合并） */}
            <div className="border-t border-black/[0.05] px-4 pb-3.5 pt-2.5 dark:border-white/[0.07]" data-testid="wx-ilink-delay-card">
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
                    data-testid={`wx-ilink-delay-${o.v}`}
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
            {/* 使用说明：行内折叠（v2.5.14 机主规格：入口收进操作列表，不再单独一张说明卡） */}
            <button
              type="button"
              data-testid="wx-ilink-help-fold"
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
                <p>TA 的微信聊天会同步到手机里的微信聊天界面；官方 iLink 通道，合法、零封号风险。</p>
                <p>断开后 Token 即废弃，重新接入再扫一次码即可。</p>
              </div>
            ) : null}
          </div>

          {/* 断开接入（v2.5.14 机主规格）：页面最底部、红字 #E5484D（只用于断开语义）；
              点击弹二次确认弹窗（下方 AlertDialog：「断开后 TA 将离开你的微信」） */}
          <button
            type="button"
            data-testid="wx-ilink-disconnect"
            onClick={() => setOffDialog(true)}
            className="mx-auto block px-6 py-1.5 text-[13.5px] font-medium text-[#E5484D] transition-opacity active:opacity-55"
          >
            断开接入
          </button>
        </div>
      ) : (
        /* ==================== 未连接 ==================== */
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 pb-10">
          {/* 说明卡（v4 简约版：一句话 + 收缩展开完整接入说明；v25 中性玻璃卡） */}
          <div className="rounded-[16px] bg-white px-4 py-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.03)] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)]">
            <div className="flex items-center gap-2">
              <Bot className="h-[18px] w-[18px] text-zinc-500 dark:text-zinc-400" strokeWidth={2} />
              <span className="text-[15px] font-semibold">把 TA 带到你的微信上</span>
            </div>
            <p className="mt-1.5 text-[13px] leading-[1.5] text-black/55 dark:text-white/55">
              用一个微信号扫下方二维码，TA 就「住进」那个号里——再用你常用的微信加 TA 为好友直接聊。
            </p>
            <div className="mt-2">
              <Collapsible defaultOpen={false}>
                <CollapsibleTrigger
                  data-testid="wx-ilink-help-fold"
                  className="group flex items-center gap-1 text-[12.5px] font-medium text-zinc-500 active:opacity-60 dark:text-zinc-400"
                >
                  <Info className="h-[14px] w-[14px]" strokeWidth={2} aria-hidden="true" />
                  展开接入说明
                  <ChevronDown className="h-[14px] w-[14px] transition-transform duration-200 group-data-[state=open]:rotate-180" strokeWidth={2} aria-hidden="true" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="mt-2 space-y-1.5 text-[12px] leading-[1.5] text-black/45 dark:text-white/45">
                    <p>拿一个微信号（建议小号）扫二维码，这个微信号就会变成你选的角色；用你常用的微信加 TA 为好友直接聊。</p>
                    <p>官方 iLink 通道，合法、零封号风险；Token 过期后回本页重新扫码。</p>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>

          {/* v2.5.2：本地通道时代——扫码接入不再依赖任何云端部署（旧「先部署云端助手」阻断已删）。
              步骤一：选择角色（点开底部弹层选人；弹窗里头像名字左右横排，扫码后那个微信号就「变成」TA） */}
              <button
                type="button"
                data-testid="wx-ilink-role-entry"
                onClick={() => setRoleSheetOpen(true)}
                className="flex w-full items-center justify-between gap-3 rounded-[16px] bg-white px-4 py-3.5 text-left shadow-[0_2px_10px_rgba(0,0,0,0.03)] transition-colors active:bg-black/[0.02] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:active:bg-white/[0.04]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15.5px] font-medium">步骤一 · 选择角色</span>
                  <span className="mt-0.5 block text-[12px] text-black/40 dark:text-white/40">
                    {picked ? `已选：${displayNameOf(picked) || picked.name}` : '选一个角色，扫码后那个微信号就「变成」TA'}
                  </span>
                </span>
                <ChevronRight className="h-[18px] w-[18px] shrink-0 text-black/25 dark:text-white/25" strokeWidth={2} aria-hidden="true" />
              </button>

              {/* 步骤二：用微信号扫码接入（v2.6 二维码卡升级为主视觉：浅蓝渐变卡 + 白框码牌
                  + 蓝调柔光 + 码心嵌入已选角色头像 + 缓慢呼吸光环；未取码前仍为普通白卡） */}
              <div
                className={
                  qr
                    ? 'rounded-[24px] bg-gradient-to-b from-[#EAF2FF] to-[#F7FBFF] px-4 py-4 shadow-[0_2px_10px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07)] ring-1 ring-black/[0.04] dark:from-[#1B2637] dark:to-[#151A23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)] dark:ring-white/[0.06]'
                    : 'rounded-[16px] bg-white px-4 py-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.03)] dark:bg-[#1C1E23] dark:shadow-[0_2px_10px_rgba(0,0,0,0.25)]'
                }
              >
                <p className="text-[12.5px] font-semibold text-black/40 dark:text-white/40">步骤二 · 用微信号扫码</p>
                {!picked ? (
                  <p className="mt-2 text-[13px] text-black/40 dark:text-white/40">先选一个角色，再获取二维码</p>
                ) : !qr ? (
                  <div className="mt-3">
                    <button
                      type="button"
                      data-testid="wx-ilink-qr-btn"
                      disabled={qrLoading}
                      onClick={() => void fetchQr()}
                      className="flex h-[42px] w-full items-center justify-center gap-2 rounded-full bg-[#4A9EF5] text-[15px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.32)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-60"
                    >
                      {qrLoading ? <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2} /> : null}
                      {qrLoading ? '正在获取二维码…' : `获取二维码（${displayNameOf(picked) || picked.name}）`}
                    </button>
                    {qrErr && <p className="mt-2 text-[12.5px] leading-[1.45] text-[#B94A4A]">{qrErr}</p>}
                  </div>
                ) : (
                  <div className="mt-3 flex flex-col items-center">
                    {/* 二维码主视觉（白框 + 蓝调柔光 + 码心已选角色头像 + 呼吸光环；过期/已绑别处压暗） */}
                    <QrHero
                      imgTestId="wx-ilink-qr-img"
                      src={qr.img}
                      alt="接入二维码"
                      dim={qr.status === 'expired' || qr.status === 'binded_redirect'}
                      avatar={<WxAvatar src={avatarFor(picked, 'wx')} alt={displayNameOf(picked) || picked.name} size={30} />}
                    />
                    <p
                      data-testid="wx-ilink-qr-status"
                      className={`mt-3.5 flex items-center justify-center gap-1.5 text-center text-[14px] font-medium ${
                        qr.status === 'expired' || qr.status === 'binded_redirect'
                          ? 'text-[#B94A4A]'
                          : qr.status === 'confirmed'
                            ? 'text-[#34C759]'
                            : 'text-zinc-700 dark:text-zinc-200'
                      }`}
                    >
                      {qr.status === 'confirmed' ? (
                        <CheckCircle2 className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden="true" />
                      ) : qr.status === 'wait' ? (
                        <span className="inline-block h-[7px] w-[7px] rounded-full bg-[#4A9EF5]" aria-hidden="true" />
                      ) : null}
                      {QR_STATUS_TEXT[qr.status]}
                    </p>
                    {/* wait 的操作引导小字（原主状态文案下沉为次要行） */}
                    {qr.status === 'wait' ? (
                      <p className="mt-1 text-center text-[12px] leading-relaxed text-black/45 dark:text-white/45">打开那个微信号 → 扫一扫</p>
                    ) : null}
                    {/* 已绑别处等终态的引导（qr.hint 由协议状态机带回） */}
                    {qr.hint ? (
                      <p className="mt-1.5 max-w-[300px] text-center text-[12px] leading-[1.5] text-black/45 dark:text-white/45">
                        {qr.hint}
                      </p>
                    ) : null}
                    {/* 微信 PIN 校验：手机上显示数字 → 本页输入 → 下一轮轮询带 verify_code */}
                    {qr.status === 'need_verifycode' ? (
                      <div className="mt-2.5 flex w-full items-center gap-2" data-testid="wx-ilink-pin">
                        <input
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={8}
                          value={pinInput}
                          onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))}
                          placeholder="输入微信上显示的数字"
                          aria-label="微信校验数字"
                          className="h-[40px] min-w-0 flex-1 rounded-[16px] bg-white/60 px-3 text-center text-[16px] tracking-[0.2em] text-zinc-900 outline-none ring-1 ring-black/[0.06] focus:bg-white dark:bg-white/[0.08] dark:text-white dark:ring-white/[0.08] dark:focus:bg-white/[0.12]"
                        />
                        <button
                          type="button"
                          disabled={!pinInput.trim()}
                          onClick={() => {
                            submitPin(pinInput.trim());
                            setPinInput('');
                          }}
                          className="h-[40px] shrink-0 rounded-full bg-[#4A9EF5] px-4 text-[13.5px] font-medium text-white transition-all active:scale-[0.97] active:bg-[#3B8BE8] disabled:opacity-50"
                        >
                          继续
                        </button>
                      </div>
                    ) : null}
                    {/* PIN 输错提示（输错码时协议状态机带回 pinErr） */}
                    {qr.pinErr ? (
                      <p className="mt-1.5 text-[12px] text-[#B94A4A]" role="alert">
                        {qr.pinErr}
                      </p>
                    ) : null}
                    {/* 已绑本环境：自动接管中原态（v4.7.0 机主令「自动断开旧的接入新的」）——
                        状态机会拿服务端登记簿里的原 token 校验接管；失败自动 15s 重试，
                        「立即重试」按钮兑底（重试会合并最新 token 再取码/接管） */}
                    {qr.status === 'binded_redirect' && (
                      <div className="mt-3 flex w-full flex-col items-center" data-testid="wx-ilink-bind-redirect">
                        <p className="text-[12px] leading-relaxed text-black/45 dark:text-white/45">
                          {qr.hint?.includes('没能自动接管') ? '正在自动重试接管，也可以点下方按钮立即重试' : '正在自动接管原有接入，无需重新扫码'}
                        </p>
                        <button
                          type="button"
                          data-testid="wx-ilink-status-refresh"
                          disabled={qrLoading}
                          onClick={() => void fetchQr()}
                          className="mt-2 flex h-[40px] items-center justify-center gap-1.5 rounded-full bg-[#4A9EF5] px-6 text-[13.5px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.30)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-60"
                        >
                          {qrLoading ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" /> : <RefreshCw className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
                          立即重试接管
                        </button>
                      </div>
                    )}
                    {/* 更新二维码：蓝色主按钮（扫不出来 / 想换一张新码时用） */}
                    {(qr.status === 'wait' || qr.status === 'scaned' || qr.status === 'need_verifycode') && (
                      <button
                        type="button"
                        data-testid="wx-ilink-qr-refresh"
                        disabled={qrLoading}
                        onClick={() => void fetchQr()}
                        className="mt-3 flex h-[40px] items-center justify-center gap-1.5 rounded-full bg-[#4A9EF5] px-6 text-[13.5px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.30)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-60"
                      >
                        <RefreshCw className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                        更新二维码
                      </button>
                    )}
                    {qr.status === 'expired' && (
                      <button
                        type="button"
                        disabled={qrLoading}
                        onClick={() => void fetchQr()}
                        className="mt-3 flex h-[40px] items-center gap-1.5 rounded-full bg-[#4A9EF5] px-6 text-[13.5px] font-medium text-white shadow-[0_6px_18px_rgba(74,158,245,0.30)] transition-all active:scale-[0.98] active:bg-[#3B8BE8] disabled:opacity-60"
                      >
                        <RefreshCw className="h-4 w-4" strokeWidth={2} />
                        重新获取
                      </button>
                    )}
                    {/* 取消接入：灰色文字链接（无边框无底色），与主按钮拉开间距不并肩 */}
                    {(qr.status === 'wait' || qr.status === 'scaned' || qr.status === 'need_verifycode') && (
                      <button type="button" onClick={cancelQr} className="mt-3.5 text-[12.5px] text-black/40 active:opacity-60 dark:text-white/40">
                        取消接入
                      </button>
                    )}
                  </div>
                )}
              </div>
        </div>
      )}

      {/* 步骤一 · 选择角色弹窗（v4.7.0 修复：fixed inset-0 全屏定位——内嵌在 ClawBot 页时旧版
          absolute inset-0 只覆盖接入页内容区（内容矮时弹窗悬在屏幕中间、下方大片空白，
          机主截图实测）；PhoneShell 的 transform 使 fixed 相对手机屏锚定，z-[210] 压过
          DetailShell（z-[201]）。底部半屏：头像+名字左右横排；点选即返回步骤二） */}
      {roleSheetOpen && !login && (
        <div
          role="dialog"
          aria-label="步骤一 · 选择角色"
          className="fixed inset-0 z-[210] flex flex-col justify-end bg-black/40"
          onClick={() => setRoleSheetOpen(false)}
        >
          <div className="max-h-[72%] overflow-y-auto rounded-t-[16px] bg-[#F2F2F7]/95 px-4 pb-8 pt-4 backdrop-blur-2xl dark:bg-[#1C1C1E]/95" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-[16px] font-medium">步骤一 · 选择角色</span>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setRoleSheetOpen(false)}
                className="rounded-full p-1 text-black/40 active:bg-black/5 dark:text-white/40 dark:active:bg-white/10"
              >
                <X className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>
            <p className="mt-1 text-[12px] text-black/40 dark:text-white/40">选一个角色，扫码后那个微信号就「变成」TA</p>
            <RoleRowList
              chars={chars}
              selectedId={picked?.id ?? null}
              onPick={(c) => {
                setPicked(c);
                setRoleSheetOpen(false);
              }}
              testidBase="wx-ilink-contact"
            />
          </div>
        </div>
      )}

      {/* 换绑角色弹层（v4.7.0 同款 fixed 全屏定位）：底部半屏，选中即生效 */}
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
                className="text-black/40 active:opacity-60 dark:text-white/40"
              >
                <X className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>
            <p className="mt-1 text-[12px] text-black/40 dark:text-white/40">选中即生效，无需重新扫码</p>
            <RoleRowList chars={chars} selectedId={login.boundContactId} onPick={(c) => void onRebind(c)} testidBase="wx-ilink-contact" />
          </div>
        </div>
      )}

      {/* 断开确认弹窗（v4：AlertDialog 弹窗替代内联二次确认卡） */}
      <AlertDialog open={offDialog} onOpenChange={setOffDialog}>
        <AlertDialogContent className="max-w-[300px] rounded-[16px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[16px]">断开微信接入？</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] leading-[1.6]">
              断开后 TA 将离开你的微信；重新接入再扫一次码即可。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row gap-2.5">
            <AlertDialogCancel className="mt-0 h-11 flex-1 rounded-full bg-black/[0.05] text-[15px] dark:bg-white/[0.08]">
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="wx-ilink-disconnect-confirm"
              disabled={offBusy}
              onClick={(e) => {
                e.preventDefault();
                void doDisconnect();
              }}
              className="h-11 flex-1 rounded-full bg-[#B94A4A] text-[15px] font-medium text-white hover:bg-[#A94442] disabled:opacity-60"
            >
              {offBusy ? '断开中…' : '确认断开'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 页内 toast（换绑/断开等操作反馈） */}
      <LocalToast msg={toast} />
    </div>
  );
}
