'use client';

/**
 * 账号门禁屏（PhoneShell 第一层门禁，覆盖在壁纸与状态栏之上）：
 *
 * - AuthScreen：登录/注册/忘记密码（机主第 44 轮表单规格）
 *   · 灰白极简重设计（机主令：界面改灰白、加账号名+头像且头像从手机相册上传；
 *     参考截图仅取方向不抄布局——实线细横线、placeholder 代标签、深墨圆角主按钮、
 *     文字 tab 底部指示线，与参考的虚线分隔/上置标签/灰胶囊明显区分）
 *   · v4.9.20 布局合理化（机主令「位置调整一下，让他合理」）：头像+账号名区从
 *     卡外悬浮行收进表单卡内顶部居中列；顶部留白 16%→7%；主 segment 与次级 tab
 *     双层级样式（大字粗线 vs 小字细线）；卡内行距收紧不再被屏幕下边截断
 *   · v4.9.21 机主令「名字和账号是两个，位置调整整理」：卡顶区改「左头像 + 右两行」——
 *     名字（昵称）与账号（登录凭据）两条独立信息分行展示，账号行实时跟随输入
 *     刷新（登录=账号框/邮箱框、注册=邮箱/邀请码名）；表单字段同步区分——账号框
 *     明确标「账号」，注册的「用户名」改叫「名字」，邮箱即账号的对应关系一目了然
 *   · v4.9.22 机主令「再美化+位置调整」：品牌区图标柔光晕环+双层细环、标题细腻渐变字、
 *     副标题拉开字距；卡片改极淡渐变底+hairline 边框+双层柔影（深色顶部 1px 高光边
 *     营造玻璃感）；主 segment 胶囊化（framer-motion layout 滑动，旧粗指示线退役）；
 *     卡片首挂 fade+上移 12px 一次性入场；品牌+卡片整组 my-auto 弹性垂直居中（超高
 *     内容自动回自然流可滚动）；表单逻辑/校验/接口零改动
 *   · 登录·账号密码：账号 → 密码（眼睛显隐）→ 登录；「忘记密码？」入口
 *   · 登录·邮箱验证码：QQ邮箱 → 验证码（旁挂获取按钮）→ 登录
 *     ——与密码登录同为永久会话，忘记密码时可直接凭验证码进账号
 *   · 注册·邮箱验证码：用户名 → QQ邮箱 → 验证码（旁挂获取按钮）→ 密码 → 重复密码
 *   · 注册·邀请码：邀请码 → 用户名 → 密码 → 重复密码
 *   · 忘记密码：QQ邮箱 → 验证码（旁挂获取按钮）→ 新密码 → 确认新密码
 *     ——重置成功后旧密码立即报废，下次用新密码登录
 *   · 所有密码框带眼睛图标切换明文/密文
 *   · SMTP 未配置（授权码未填）时验证码开发回显：直接显示在表单里方便调试，
 *     管理员在 审核 App › 邮箱发信 填入发件账号+授权码后自动切换为真实邮件发送
 *     （v4.9.29 安全加固：仅注册保留回显；验证码登录/重置密码未配置时直接拒绝——
 *     回显 = 任何人可凭邮箱接管任意既有账号/改任意密码）
 *   · v4.9.29 机主令「把名字变成账号」：登录/忘记密码视图卡顶只留一行账号实时预览
 *     （空态灰字「账号」占位；「输入账号（邮箱或用户名）」「登录后显示名字」两段文案删除）；
 *     注册视图保持名字主行 + 账号辅助行
 * - PendingReviewScreen：待审核强制拦截页——仅展示「管理员正在审核，请稍后」，
 *   无任何聊天/设置/功能入口；每 30 秒静默轮询会话，审核通过后自动解锁。
 *
 * 成功登录/注册后 useAuth.setUser 更新 phase，PhoneShell 自动切走本屏——无需路由跳转。
 */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Camera,
  ChevronLeft,
  Copy,
  Eye,
  EyeOff,
  FlaskConical,
  Hourglass,
  KeyRound,
  Loader2,
  LogIn,
  Mail,
  MessageCircleHeart,
  PenLine,
  Ticket,
  User,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { motion } from 'framer-motion';
import { useAuth, type AuthUser } from '@/lib/auth/store';
import { useSettings, type Profile } from '@/lib/ios/store';
// 机主令：注册头像从手机相册上传，复用 256×256 JPEG dataURL 管线（与微信/QQ 换头像同源）
import { fileToAvatarDataUrl } from '@/lib/ios/avatar-upload';

// ---------------- 小组件 ----------------

/** 分段控制器（v4.9.22 机主令「再美化」：主 segment 改现代胶囊式——选中项浅色胶囊底
 *  + 文字加粗、未选灰，旧底部粗指示线退役，胶囊经 framer-motion layout 在两项间滑动；
 *  次级 tab 仍保留小字细线，维持主/次双层级不至于「两行选项卡长得一样」） */
function Segment<T extends string>({
  value,
  onChange,
  options,
  size = 'lg',
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  size?: 'lg' | 'sm';
}) {
  const lg = size === 'lg';
  // 胶囊 layoutId 按实例隔离（useId），主 segment 与多个次级 tab 互不串扰
  const layoutId = useId();
  return (
    <div className="flex w-full">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`relative flex-1 transition-colors duration-200 ${
            lg ? 'py-[9px] text-[14.5px]' : 'pb-1.5 pt-0.5 text-[12.5px] font-medium'
          } ${
            value === o.value
              ? lg
                ? 'font-bold text-black dark:text-white'
                : 'text-black dark:text-white'
              : lg
                ? 'font-medium text-black/40 dark:text-white/40'
                : 'text-black/40 dark:text-white/40'
          }`}
        >
          {/* 主 segment：选中项浅色胶囊底（layoutId 滑动过渡；文字 span 在胶囊之上） */}
          {lg && value === o.value && (
            <motion.span
              layoutId={`auth-seg-${layoutId}`}
              transition={{ type: 'spring', stiffness: 480, damping: 38 }}
              className="absolute inset-x-[5px] inset-y-[2px] rounded-full bg-black/[0.06] dark:bg-white/[0.10]"
            />
          )}
          {lg ? <span className="relative">{o.label}</span> : o.label}
          {/* 次级 tab：保留小字灰色细线（与主胶囊拉开层级） */}
          {!lg && value === o.value && (
            <span className="absolute bottom-0 rounded-full bg-black/55 dark:bg-white/55 inset-x-[26%] h-[1.5px]" />
          )}
        </button>
      ))}
    </div>
  );
}

/** 横线式输入框：图标+输入同行、行底 1px 实线（机主令：横线输入用实线细线非虚线；
 *  标签不单独占行，用 placeholder 表达——与参考截图的虚线分隔+上置标签布局刻意区分；
 *  v4.9.22 再美化：底线 focus 150ms 过渡、图标随 focus 提亮、字号 15→15.5 更易读、
 *  placeholder 透明度调优 /35→/45） */
function Field({
  icon,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { icon: ReactNode }) {
  return (
    <label className="group flex items-center gap-3 border-b border-black/[0.12] pb-2 pt-1.5 transition-colors duration-150 focus-within:border-black/70 dark:border-white/[0.14] dark:focus-within:border-white/80">
      <span className="pointer-events-none shrink-0 text-black/40 transition-colors duration-150 group-focus-within:text-black/70 dark:text-white/40 dark:group-focus-within:text-white/70">{icon}</span>
      <input
        {...props}
        className={`h-8 w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[15.5px] text-black outline-none placeholder:text-black/45 focus:outline-none dark:text-white dark:placeholder:text-white/45 ${props.className ?? ''}`}
      />
    </label>
  );
}

/** 密码框：右侧眼睛图标，点击切换明文/密文（机主规格：「点击可以看见密码」） */
function PasswordField({
  placeholder,
  value,
  onChange,
  autoComplete,
}: {
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Field
        icon={<KeyRound className="h-[18px] w-[18px]" />}
        placeholder={placeholder}
        type={show ? 'text' : 'password'}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className="pr-9"
      />
      <button
        type="button"
        aria-label={show ? '隐藏密码' : '显示密码'}
        onClick={() => setShow((v) => !v)}
        className="absolute right-0 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-black/40 transition-colors active:bg-black/10 dark:text-white/45 dark:active:bg-white/10"
      >
        {show ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
      </button>
    </div>
  );
}

/** 深墨圆角主按钮（机主令：非灰胶囊——深墨实心圆角、按下缩 0.97；深色模式反白呼应灰白卡；
 *  v4.9.22 再美化：轻微上下渐变+近距柔影增体积感，高度 44→46 更舒适） */
function PrimaryButton({
  busy,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; children: ReactNode }) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className="flex h-[46px] w-full items-center justify-center gap-2 rounded-[15px] bg-gradient-to-b from-[#1D1D1F] to-[#2C2C2E] text-[15px] font-semibold text-white shadow-[0_3px_12px_rgba(0,0,0,0.16)] transition-all duration-150 active:scale-[0.97] active:shadow-[0_1px_5px_rgba(0,0,0,0.12)] disabled:opacity-35 dark:from-[#FAFAFC] dark:to-[#E4E4EA] dark:text-black dark:shadow-[0_3px_12px_rgba(0,0,0,0.30)]"
    >
      {busy && <Loader2 className="h-[18px] w-[18px] animate-spin" />}
      {children}
    </button>
  );
}

/** 发送验证码按钮（验证码行内浮层轻胶囊 + 60 秒倒计时，视觉更轻不压横线风） */
function SendCodeButton({ countdown, onClick, busy }: { countdown: number; onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={countdown > 0 || busy}
      className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/[0.06] px-3 py-1.5 text-[11px] font-semibold text-black/60 transition-colors duration-150 active:bg-black/15 disabled:opacity-45 dark:bg-white/15 dark:text-white/80 dark:active:bg-white/25"
    >
      {countdown > 0 ? `${countdown}s 后重发` : '获取验证码'}
    </button>
  );
}

/** SMTP 未配置时的开发回显卡片（v4.9.20 改版：机主问「这是怎么回事」——
 *  从琥珀色警示条改为灰白说明卡：一句说清「服务器未配置邮箱发信，验证码直接显示」，
 *  验证码大字 + 一键填入 / 复制两个实用按钮；配置授权码后此卡自动消失。
 *  v4.9.29：仅注册流程回显（验证码登录/重置密码未配置时直接拒绝不回显——回显 = 任何人
 *  可凭邮箱接管任意账号）；配置入口改指 审核 App › 邮箱发信；复制加 execCommand 兼容兜底） */
function DevCodeHint({ code, onFill }: { code: string; onFill: () => void }) {
  const [copied, setCopied] = useState(false);
  const markCopied = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  const copy = () => {
    void navigator.clipboard
      .writeText(code)
      .then(markCopied)
      .catch(() => {
        // 沙箱预览 iframe 里 clipboard API 可能被拒——退回 execCommand 兜底
        try {
          const ta = document.createElement('textarea');
          ta.value = code;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          markCopied();
        } catch {
          // 忽略
        }
      });
  };
  return (
    <div className="rounded-[14px] border border-black/[0.08] bg-black/[0.03] px-3.5 py-2.5 dark:border-white/10 dark:bg-white/[0.05]">
      <p className="flex items-center gap-1 text-[11px] font-medium text-black/55 dark:text-white/55">
        <FlaskConical className="h-3.5 w-3.5" />
        开发模式 · 服务器未配置邮箱发信，验证码直接显示
      </p>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="font-mono text-[17px] font-bold leading-none tracking-[0.26em] text-black dark:text-white">
          {code}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onFill}
            className="flex items-center gap-1 rounded-full bg-black/[0.07] px-2.5 py-1 text-[11px] font-semibold text-black/70 transition-colors active:bg-black/15 dark:bg-white/12 dark:text-white/80 dark:active:bg-white/22"
          >
            <PenLine className="h-3 w-3" />
            填入
          </button>
          <button
            type="button"
            onClick={copy}
            className="flex items-center gap-1 rounded-full bg-black/[0.07] px-2.5 py-1 text-[11px] font-semibold text-black/70 transition-colors active:bg-black/15 dark:bg-white/12 dark:text-white/80 dark:active:bg-white/22"
          >
            {copied ? <Eye className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? '已复制' : '复制'}
          </button>
        </span>
      </div>
      <p className="mt-1 text-[10.5px] leading-relaxed text-black/40 dark:text-white/40">
        管理员可在 审核 App › 邮箱发信 里配置 QQ 邮箱与授权码，验证码将改为邮件发送（10 分钟内有效）
      </p>
    </div>
  );
}

// ---------------- 登录/注册/忘记密码页 ----------------

type Mode = 'login' | 'register' | 'forgot';
type LoginTab = 'password' | 'code';
type RegTab = 'email' | 'invite';

export default function AuthScreen() {
  const setUser = useAuth((s) => s.setUser);
  /** 第四十五轮：品牌区图标跟随机主所选 App 图标（此前写死通用心形图标，机主反馈
   *  「上面的图标变成默认图标（情书字标）」——改成当前选中图标原图，与桌面/开屏同源） */
  const appIconId = useSettings((s) => s.appIcon);
  const [brandIconOk, setBrandIconOk] = useState(true);
  const [mode, setMode] = useState<Mode>('login');
  const [loginTab, setLoginTab] = useState<LoginTab>('password');
  const [regTab, setRegTab] = useState<RegTab>('email');

  // 登录
  const [account, setAccount] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginCode, setLoginCode] = useState('');
  // 注册（邮箱验证码）：用户名 → QQ邮箱 → 验证码 → 密码 → 重复密码
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regCode, setRegCode] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPassword2, setRegPassword2] = useState('');
  // 注册（邀请码）：邀请码 → 用户名 → 密码 → 重复密码
  const [inviteCode, setInviteCode] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [invitePassword2, setInvitePassword2] = useState('');
  // 忘记密码：QQ邮箱 → 验证码 → 新密码 → 确认新密码
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  /** SMTP 未配置时开发回显的验证码（填授权码后不再出现） */
  const [devCode, setDevCode] = useState('');

  // 机主令：账号登录界面加账号名+头像，头像从手机相册上传（注册可传，登录只读展示）
  const profile = useSettings((s) => s.profile);
  /** 注册头像 dataURL（256×256 JPEG，注册成功后写入 settings.profile） */
  const [regAvatar, setRegAvatar] = useState('');
  const avatarInputRef = useRef<HTMLInputElement>(null);
  /** 相册选图 → dataURL；失败 toast 提示（管线与微信/QQ 换头像同源） */
  const onPickAvatar = async (file?: File) => {
    if (!file) return;
    try {
      setRegAvatar(await fileToAvatarDataUrl(file));
    } catch {
      toast.error('图片处理失败');
    }
  };
  /** 注册成功后把头像/用户名落进 settings.profile（setProfile 为 patch 合并，只带上要改的字段） */
  const commitRegistrationProfile = () => {
    const name = regName.trim() || inviteName.trim();
    if (!regAvatar && !name) return;
    const patch: Partial<Profile> = {};
    if (regAvatar) patch.avatar = regAvatar;
    if (name) patch.name = name;
    useSettings.getState().setProfile(patch);
  };

  // 60 秒发送倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  /** 切视图：清错误 + 清开发回显（倒计时保留防刷） */
  const switchTo = (next: Mode, loginTabNext?: LoginTab, regTabNext?: RegTab) => {
    setMode(next);
    setError('');
    setDevCode('');
    if (loginTabNext) setLoginTab(loginTabNext);
    if (regTabNext) setRegTab(regTabNext);
  };

  const applySession = (user: AuthUser) => {
    setUser(user);
    if (user.status === 'pending') {
      toast.success('注册成功，请等待管理员审核');
    } else {
      toast.success(user.name ? `欢迎回来，${user.name}` : '欢迎回来');
    }
  };

  const call = async (url: string, body: Record<string, unknown>): Promise<{ ok: boolean; user?: AuthUser; message?: string }> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { user?: AuthUser; error?: string };
    return { ok: res.ok, user: data.user, message: data.error || '操作失败，请稍后重试' };
  };

  // 发送验证码（注册/登录/重置密码共用；SMTP 未配置时开发回显直接显示验证码）
  const sendCode = async (purpose: 'register' | 'login' | 'reset') => {
    const email = purpose === 'register' ? regEmail : purpose === 'login' ? loginEmail : forgotEmail;
    if (!email.trim()) {
      setError('请先输入邮箱');
      return;
    }
    setError('');
    setDevCode('');
    setSending(true);
    try {
      const url =
        purpose === 'register'
          ? '/api/auth/register/send-code'
          : purpose === 'login'
            ? '/api/auth/login/send-code'
            : '/api/auth/reset/send-code';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; devCode?: string };
      if (res.ok) {
        setCountdown(60);
        if (data.devCode) {
          setDevCode(data.devCode);
          // 开发回显卡自带「填入/复制」+ 原因说明——不再额外弹 toast（曾与卡顶部 tab 视觉重叠）
        } else {
          setDevCode('');
          toast.success(data.message || '验证码已发送，请查收邮件');
        }
      } else {
        setError(data.error || '验证码发送失败');
      }
    } catch {
      setError('网络异常，请稍后重试');
    } finally {
      setSending(false);
    }
  };

  // 登录·账号密码（永久有效）
  const submitLoginPassword = async () => {
    if (!account.trim() || !loginPassword) {
      setError('请输入账号和密码');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const r = await call('/api/auth/login/password', { account: account.trim(), password: loginPassword });
      if (r.ok && r.user) applySession(r.user);
      else setError(r.message || '账号或密码不正确');
    } finally {
      setBusy(false);
    }
  };

  // 登录·邮箱验证码（同为永久会话：忘记密码时可直接凭验证码进账号）
  const submitLoginCode = async () => {
    if (!loginEmail.trim() || !/^\d{6}$/.test(loginCode.trim())) {
      setError('请输入邮箱和 6 位验证码');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const r = await call('/api/auth/login/verify', { email: loginEmail.trim(), code: loginCode.trim() });
      if (r.ok && r.user) applySession(r.user);
      else setError(r.message || '验证码错误或已过期');
    } finally {
      setBusy(false);
    }
  };

  // 注册·邮箱验证码（人工审核流程）
  const submitRegisterEmail = async () => {
    if (!regName.trim() || regName.trim().length < 2) {
      setError('请输入 2~20 位的名字');
      return;
    }
    if (!regEmail.trim() || !/^\d{6}$/.test(regCode.trim())) {
      setError('请输入 QQ 邮箱和 6 位验证码');
      return;
    }
    if (regPassword.length < 6) {
      setError('密码长度需至少 6 位');
      return;
    }
    if (regPassword !== regPassword2) {
      setError('两次输入的密码不一致');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const r = await call('/api/auth/register/verify', {
        email: regEmail.trim(),
        code: regCode.trim(),
        password: regPassword,
        name: regName.trim(),
      });
      // 机主令：注册成功带上头像/用户名落个人资料（先落库再切屏，用户无感）
      if (r.ok && r.user) {
        commitRegistrationProfile();
        applySession(r.user);
      }
      else setError(r.message || '验证码错误或已过期');
    } finally {
      setBusy(false);
    }
  };

  // 注册·邀请码（免审核直接通过）
  const submitRegisterInvite = async () => {
    if (!inviteCode.trim() || !inviteName.trim() || inviteName.trim().length < 2) {
      setError('请填写邀请码和 2~20 位名字');
      return;
    }
    if (invitePassword.length < 6) {
      setError('密码长度需至少 6 位');
      return;
    }
    if (invitePassword !== invitePassword2) {
      setError('两次输入的密码不一致');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const r = await call('/api/auth/register/invite', {
        inviteCode: inviteCode.trim(),
        name: inviteName.trim(),
        password: invitePassword,
      });
      // 机主令：邀请码注册同样落头像/用户名进个人资料
      if (r.ok && r.user) {
        commitRegistrationProfile();
        applySession(r.user);
      }
      else setError(r.message || '邀请码无效或已被使用');
    } finally {
      setBusy(false);
    }
  };

  // 忘记密码：邮箱 + 验证码设置新密码（旧密码立即报废）
  const submitForgot = async () => {
    if (!forgotEmail.trim() || !/^\d{6}$/.test(forgotCode.trim())) {
      setError('请输入 QQ 邮箱和 6 位验证码');
      return;
    }
    if (newPassword.length < 6) {
      setError('新密码长度需至少 6 位');
      return;
    }
    if (newPassword !== newPassword2) {
      setError('两次输入的新密码不一致');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/reset/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail.trim(), code: forgotCode.trim(), newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        toast.success(data.message || '密码已重置，请使用新密码登录');
        // 回登录页（账号密码 tab），预填邮箱方便直接登录
        setAccount(forgotEmail.trim());
        setLoginPassword('');
        setForgotEmail('');
        setForgotCode('');
        setNewPassword('');
        setNewPassword2('');
        switchTo('login', 'password');
      } else {
        setError(data.error || '验证码错误或已过期');
      }
    } catch {
      setError('网络异常，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  // v4.9.29 机主令「把名字变成账号」：登录/重置视图卡顶只留一行「账号」实时预览
  //（空态灰字「账号」占位；「输入账号（邮箱或用户名）」「登录后显示名字」两段文案删除）；
  // 注册视图保持名字主行 + 账号小字（创建期名字优先）
  const loginAccountText =
    mode === 'forgot'
      ? forgotEmail.trim()
      : loginTab === 'password'
        ? account.trim()
        : loginEmail.trim();
  const displayName =
    mode === 'register'
      ? regName.trim() || inviteName.trim() || '新账号'
      : loginAccountText;
  const displayAccount =
    mode === 'register'
      ? regTab === 'email'
        ? regEmail.trim() || '未设置（QQ 邮箱即账号）'
        : inviteName.trim()
          ? `将用「${inviteName.trim()}」登录`
          : '注册后以名字登录'
      : '';

  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto overscroll-none">
      {/* 灰白柔罩（机主令：登录界面改灰白极简）——浅色白雾压壁纸保可读；深色保留旧三段压暗渐变 */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/78 via-white/86 to-white/94 dark:from-black/35 dark:via-black/45 dark:to-black/55" />

      {/* 弹性居中列（v4.9.22 位置调整）：my-auto 让品牌+卡片+切换链整组在屏内垂直更居中；
          内容超高时 auto 边距自动归零转回自然流，溢出可滚动不裁顶 */}
      <div className="relative mx-auto flex w-full max-w-[336px] flex-col px-5 pb-6 pt-[7%] my-auto">
        {/* 品牌（v139 机主令「界面简约一点」：去晕环/双细环/渐变字，一颗干净小图标+
            素色标题；首挂轻微入场一次性不闪屏） */}
        <motion.div
          className="flex flex-col items-center"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="h-[52px] w-[52px] overflow-hidden rounded-[15px] bg-white/90 shadow-[0_4px_12px_rgba(0,0,0,0.10)] ring-[0.5px] ring-black/10 dark:bg-[#2c2c2e]/90 dark:ring-white/25">
            {brandIconOk ? (
              <img
                src={`/icons/app/icon-${appIconId}-192.png?v=41`}
                alt="Cove"
                draggable={false}
                className="h-full w-full object-cover"
                onError={() => setBrandIconOk(false)}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-white/85 backdrop-blur-xl dark:bg-[#2c2c2e]/90">
                <MessageCircleHeart className="h-8 w-8 text-black dark:text-white" strokeWidth={1.8} />
              </div>
            )}
          </div>
          <div className="mt-2.5 text-[20px] font-semibold tracking-tight text-zinc-800 dark:text-white">
            Cove
          </div>
          <div className="mt-1 text-[11.5px] font-medium text-black/40 dark:text-white/45">
            {mode === 'login' ? '欢迎回来，请登录' : mode === 'register' ? '创建你的专属账号' : '重置你的密码'}
          </div>
        </motion.div>

        {/* 表单卡片（v139 机主令「界面简约一点」：纯白半透明底+磨砂+hairline+单层柔影，
            去渐变底/双层影/顶部高光边；首挂 fade+上移 12px 柔和入场，容器不随
            tab/mode 条件子树重建——切 tab 不重复闪） */}
        <motion.div
          className="relative rounded-[22px] border border-black/[0.06] bg-white/85 p-5 shadow-[0_10px_32px_rgba(0,0,0,0.08)] backdrop-blur-xl dark:border-white/10 dark:bg-[#232326]/85 dark:shadow-[0_10px_32px_rgba(0,0,0,0.35)]"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        >
          {/* 账号头像（v139 机主令「头像位置再调整」：改卡顶居中一列——头像居中、名字
              居中在其下、账号小字收尾；去掉旧「左头像+右两行小标签」的忙碌排版。
              注册=可点头像传（角标相机），登录/忘记密码=只读；隐藏相册选图入口也收进此处） */}
          <div className="flex flex-col items-center">
            {/* 隐藏相册选图入口：file → dataURL → 注册成功落 settings.profile */}
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // 清空 value 允许连续重选同一张图
                void onPickAvatar(file);
              }}
            />
            {mode === 'register' ? (
              <button
                type="button"
                aria-label="上传账号头像"
                onClick={() => avatarInputRef.current?.click()}
                className="relative flex h-[58px] w-[58px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.06] ring-[0.5px] ring-black/10 transition-transform duration-150 active:scale-95 dark:bg-white/10 dark:ring-white/15"
              >
                {regAvatar ? (
                  <img src={regAvatar} alt="账号头像" className="h-full w-full object-cover" />
                ) : (
                  <User className="h-5 w-5 text-black/30 dark:text-white/35" strokeWidth={1.8} />
                )}
                <span className="absolute inset-0 flex items-end justify-center bg-gradient-to-t from-black/35 to-transparent pb-0.5">
                  <Camera className="h-3.5 w-3.5 text-white" />
                </span>
              </button>
            ) : (
              <div className="relative flex h-[58px] w-[58px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.06] ring-[0.5px] ring-black/10 dark:bg-white/10 dark:ring-white/15">
                {profile.avatar ? (
                  <img src={profile.avatar} alt="账号头像" className="h-full w-full object-cover" />
                ) : (
                  <User className="h-5 w-5 text-black/30 dark:text-white/35" strokeWidth={1.8} />
                )}
              </div>
            )}
            {/* v4.9.29 机主令「把名字变成账号」：登录/忘记密码视图只留一行账号实时预览
                （空态灰字「账号」占位；「输入账号（邮箱或用户名）」「登录后显示名字」已删）；
                注册视图保持名字主行 + 账号辅助行（创建期名字优先） */}
            <div className="mt-2 w-full text-center">
              {mode === 'register' ? (
                <>
                  <div className="truncate text-[15px] font-semibold leading-tight text-zinc-900 dark:text-white">
                    {displayName}
                  </div>
                  <div className="mt-[3px] truncate text-[11px] leading-tight text-black/40 dark:text-white/40" data-testid="auth-account-preview">
                    {displayAccount}
                  </div>
                </>
              ) : displayName ? (
                <div className="truncate text-[15px] font-semibold leading-tight text-zinc-900 dark:text-white" data-testid="auth-account-preview">
                  {displayName}
                </div>
              ) : (
                <div className="truncate text-[13px] font-medium leading-tight tracking-[0.3em] text-black/30 dark:text-white/30" data-testid="auth-account-preview">
                  账号
                </div>
              )}
            </div>
          </div>
          {/* 名字/账号区与表单区的细分隔线（hairline 渐变，两端淡出更轻盈） */}
          <div aria-hidden className="mt-4 h-px bg-gradient-to-r from-transparent via-black/[0.10] to-transparent dark:via-white/[0.10]" />
          {/* ---------- 忘记密码（独立视图） ---------- */}
          {mode === 'forgot' && (
            <div className="flex flex-col gap-4">
              <button
                type="button"
                onClick={() => switchTo('login', 'password')}
                className="flex items-center gap-0.5 self-start text-[13px] font-medium text-black/60 transition-colors active:text-black dark:text-white/60 dark:active:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
                返回登录
              </button>
              <p className="text-[15px] font-semibold">忘记密码</p>
              <p className="-mt-1 text-[11px] leading-relaxed text-black/45 dark:text-white/45">
                用注册的 QQ 邮箱收验证码设置新密码；重置后旧密码立即失效
              </p>
              <Field
                icon={<Mail className="h-[18px] w-[18px]" />}
                placeholder="账号 · 注册的 QQ 邮箱（@qq.com）"
                value={forgotEmail}
                inputMode="email"
                autoComplete="email"
                onChange={(e) => setForgotEmail(e.target.value)}
              />
              <div className="relative">
                <Field
                  icon={<KeyRound className="h-[18px] w-[18px]" />}
                  placeholder="6 位验证码"
                  value={forgotCode}
                  inputMode="numeric"
                  maxLength={6}
                  className="pr-[118px]"
                  onChange={(e) => setForgotCode(e.target.value.replace(/\D/g, ''))}
                />
                <SendCodeButton countdown={countdown} busy={sending} onClick={() => sendCode('reset')} />
              </div>
              {devCode && mode === 'forgot' && <DevCodeHint code={devCode} onFill={() => setForgotCode(devCode)} />}
              <PasswordField
                placeholder="新密码（至少 6 位）"
                value={newPassword}
                onChange={setNewPassword}
                autoComplete="new-password"
              />
              <PasswordField
                placeholder="确认新密码"
                value={newPassword2}
                onChange={setNewPassword2}
                autoComplete="new-password"
              />
              <PrimaryButton busy={busy} onClick={submitForgot}>重置密码</PrimaryButton>
            </div>
          )}

          {/* ---------- 登录 / 注册 ---------- */}
          {mode !== 'forgot' && (
            <>
              <Segment
                value={mode}
                onChange={(v) => switchTo(v)}
                options={[
                  { value: 'login', label: '登录' },
                  { value: 'register', label: '注册' },
                ]}
              />
              {/* 登录 */}
              {mode === 'login' && (
                <div className="mt-4 flex flex-col gap-4">
                  <Segment
                    size="sm"
                    value={loginTab}
                    onChange={(v) => switchTo('login', v)}
                    options={[
                      { value: 'password', label: '账号密码' },
                      { value: 'code', label: '邮箱验证码' },
                    ]}
                  />
                  {loginTab === 'password' ? (
                    <>
                      <Field
                        icon={<UserPlus className="h-[18px] w-[18px]" />}
                        placeholder="账号（邮箱或用户名）"
                        value={account}
                        autoComplete="username"
                        onChange={(e) => setAccount(e.target.value)}
                      />
                      <PasswordField
                        placeholder="密码"
                        value={loginPassword}
                        onChange={setLoginPassword}
                        autoComplete="current-password"
                      />
                      <button
                        type="button"
                        onClick={() => switchTo('forgot')}
                        className="self-end text-[12px] font-medium text-black/50 transition-colors active:text-black dark:text-white/50 dark:active:text-white"
                      >
                        忘记密码？
                      </button>
                      <PrimaryButton busy={busy} onClick={submitLoginPassword}>
                        <LogIn className="h-[18px] w-[18px]" />
                        登录
                      </PrimaryButton>
                      <p className="text-center text-[11px] text-black/40 dark:text-white/40">
                        账号密码永久有效 · 清除浏览器数据后可随时重新登录
                      </p>
                    </>
                  ) : (
                    <>
                      <Field
                        icon={<Mail className="h-[18px] w-[18px]" />}
                        placeholder="账号 · 注册的 QQ 邮箱"
                        value={loginEmail}
                        inputMode="email"
                        autoComplete="email"
                        onChange={(e) => setLoginEmail(e.target.value)}
                      />
                      <div className="relative">
                        <Field
                          icon={<KeyRound className="h-[18px] w-[18px]" />}
                          placeholder="6 位验证码"
                          value={loginCode}
                          inputMode="numeric"
                          maxLength={6}
                          className="pr-[118px]"
                          onChange={(e) => setLoginCode(e.target.value.replace(/\D/g, ''))}
                        />
                        <SendCodeButton countdown={countdown} busy={sending} onClick={() => sendCode('login')} />
                      </div>
                      {devCode && mode === 'login' && <DevCodeHint code={devCode} onFill={() => setLoginCode(devCode)} />}
                      <PrimaryButton busy={busy} onClick={submitLoginCode}>
                        <LogIn className="h-[18px] w-[18px]" />
                        登录
                      </PrimaryButton>
                      <p className="text-center text-[11px] leading-relaxed text-black/40 dark:text-white/40">
                        验证码登录同样永久有效 · 忘记密码可
                        <button
                          type="button"
                          onClick={() => switchTo('forgot')}
                          className="font-semibold underline underline-offset-2"
                        >
                          重置密码
                        </button>
                      </p>
                    </>
                  )}
                </div>
              )}

              {/* 注册 */}
              {mode === 'register' && (
                <div className="mt-4 flex flex-col gap-4">
                  <Segment
                    size="sm"
                    value={regTab}
                    onChange={(v) => switchTo('register', undefined, v)}
                    options={[
                      { value: 'email', label: '邮箱验证码' },
                      { value: 'invite', label: '邀请码' },
                    ]}
                  />
                  {regTab === 'email' ? (
                    <>
                      {/* 机主规格顺序：用户名 → QQ邮箱 → 验证码（旁挂按钮）→ 密码 → 重复密码 */}
                      <Field
                        icon={<UserPlus className="h-[18px] w-[18px]" />}
                        placeholder="名字（2~20 位）"
                        value={regName}
                        maxLength={20}
                        autoComplete="username"
                        onChange={(e) => setRegName(e.target.value)}
                      />
                      <Field
                        icon={<Mail className="h-[18px] w-[18px]" />}
                        placeholder="账号 · QQ 邮箱（@qq.com）"
                        value={regEmail}
                        inputMode="email"
                        autoComplete="email"
                        onChange={(e) => setRegEmail(e.target.value)}
                      />
                      <div className="relative">
                        <Field
                          icon={<KeyRound className="h-[18px] w-[18px]" />}
                          placeholder="6 位验证码"
                          value={regCode}
                          inputMode="numeric"
                          maxLength={6}
                          className="pr-[118px]"
                          onChange={(e) => setRegCode(e.target.value.replace(/\D/g, ''))}
                        />
                        <SendCodeButton countdown={countdown} busy={sending} onClick={() => sendCode('register')} />
                      </div>
                      {devCode && mode === 'register' && regTab === 'email' && <DevCodeHint code={devCode} onFill={() => setRegCode(devCode)} />}
                      <PasswordField
                        placeholder="设置密码（至少 6 位）"
                        value={regPassword}
                        onChange={setRegPassword}
                        autoComplete="new-password"
                      />
                      <PasswordField
                        placeholder="重复密码"
                        value={regPassword2}
                        onChange={setRegPassword2}
                        autoComplete="new-password"
                      />
                      <PrimaryButton busy={busy} onClick={submitRegisterEmail}>
                        <UserPlus className="h-[18px] w-[18px]" />
                        注册
                      </PrimaryButton>
                      <p className="text-center text-[11px] text-black/40 dark:text-white/40">
                        邮箱注册需管理员审核通过后解锁全部功能
                      </p>
                    </>
                  ) : (
                    <>
                      <Field
                        icon={<Ticket className="h-[18px] w-[18px]" />}
                        placeholder="邀请码（COVE-xxxx-xxxx，不区分大小写）"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value.trim())}
                      />
                      <Field
                        icon={<UserPlus className="h-[18px] w-[18px]" />}
                        placeholder="名字（2~20 位，登录时用它）"
                        value={inviteName}
                        maxLength={20}
                        autoComplete="username"
                        onChange={(e) => setInviteName(e.target.value)}
                      />
                      <PasswordField
                        placeholder="设置密码（至少 6 位）"
                        value={invitePassword}
                        onChange={setInvitePassword}
                        autoComplete="new-password"
                      />
                      <PasswordField
                        placeholder="重复密码"
                        value={invitePassword2}
                        onChange={setInvitePassword2}
                        autoComplete="new-password"
                      />
                      <PrimaryButton busy={busy} onClick={submitRegisterInvite}>
                        <UserPlus className="h-[18px] w-[18px]" />
                        注册并进入
                      </PrimaryButton>
                      <p className="text-center text-[11px] text-black/40 dark:text-white/40">
                        邀请码注册免审核 · 完成即解锁全部功能
                      </p>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {/* 错误提示（内联红字；v4.9.22 轻微圆角+内边距美化，配 hairline 红边） */}
          {error && (
            <p className="mt-3 rounded-[14px] border border-red-500/15 bg-red-500/10 px-3.5 py-2.5 text-center text-[12px] font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </motion.div>

        {/* 登录/注册切换提示（v4.9.22 位置调整：跟随卡片下方 16px 成组、不再钉屏幕底，
            随卡片组错峰入场） */}
        {mode !== 'forgot' && (
          <motion.button
            type="button"
            onClick={() => switchTo(mode === 'login' ? 'register' : 'login')}
            className="mt-4 w-full text-center text-[13px] font-medium text-zinc-600 transition-opacity duration-150 active:opacity-60 dark:text-white/85 dark:[text-shadow:0_1px_4px_rgba(0,0,0,0.4)]"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {mode === 'login' ? '还没有账号？免费注册一个' : '已有账号？直接登录'}
          </motion.button>
        )}
      </div>
    </div>
  );
}

// ---------------- 待审核强制拦截页 ----------------

/** 待审核账号登录后：仅展示审核等待提示，无任何功能入口；30 秒静默轮询，通过后自动解锁
 *  （v4.9.22 顺带同风格轻量美化：渐变底+柔光晕环，轮询/退出逻辑零改动） */
export function PendingReviewScreen() {
  const refresh = useAuth((s) => s.refresh);
  const logout = useAuth((s) => s.logout);
  const user = useAuth((s) => s.user);

  // 审核通过后刷新页面即可解锁 → 这里更进一步：30 秒轮询自动解锁（用户无感）
  useEffect(() => {
    const timer = setInterval(() => {
      void refresh();
    }, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-white to-[#F7F7F9] px-8 text-center dark:from-black dark:to-[#17171A]">
      <div className="relative flex h-[86px] w-[86px] items-center justify-center rounded-full bg-black/[0.05] dark:bg-white/10">
        {/* 同风格柔光晕环 */}
        <div aria-hidden className="pointer-events-none absolute -inset-3 rounded-full bg-black/[0.05] blur-lg dark:bg-white/[0.08]" />
        <Hourglass className="relative h-11 w-11 animate-pulse text-black/70 dark:text-white/70" strokeWidth={1.6} />
      </div>
      <p className="mt-7 text-[19px] font-semibold tracking-tight text-black dark:text-white">管理员正在审核，请稍后</p>
      <p className="mt-2 text-[13px] leading-relaxed text-black/45 dark:text-white/45">
        {user?.email || user?.name ? (
          <>
            账号：{user.email ?? user.name}
            <br />
          </>
        ) : null}
        审核通过后将自动解锁全部功能，无需重复登录
      </p>
      <button
        type="button"
        onClick={() => void logout()}
        className="mt-12 rounded-full px-3 py-1.5 text-[12px] font-medium text-black/35 transition-colors duration-150 active:text-black/60 dark:text-white/35 dark:active:text-white/60"
      >
        退出登录
      </button>
    </div>
  );
}
