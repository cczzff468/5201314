/**
 * QQ 邮箱 SMTP 验证码发信（需求第六节；v4.9.29 机主令「配置上邮箱发信，不然所有人都能修改别人的密码」升级；
 * v4.9.30 多服务商：QQ/163/126/Foxmail/Brevo/SMTP2GO/Outlook/Gmail/自定义 SMTP，全部免费、无需自建）：
 * - 服务器地址与凭据双来源：①审核 App › 邮箱发信（超管在应用内配置，存 AppConfig 表，无需改文件）
 *   ②环境变量（SMTP_HOST/SMTP_USER/SMTP_PASS 通用三键；旧 QQ_SMTP_USER/QQ_SMTP_AUTH_CODE 保留兼容）；
 * - 未配置时的安全策略（v4.9.29）：
 *   · register（注册新账号）：保留开发回显（新账号不受影响，方便联调）；
 *   · login / reset（既有账号的验证码登录/重置密码）：**绝不回显**——回显 = 任何人都能
 *     凭对方邮箱拿验证码接管/改掉对方密码（机主令点名的漏洞），直接拒绝并给出路；
 * - 邮件话术「复杂化、不使用直白明文验证话术」：验证码以「星尘序列」形式分组呈现
 *   （数字间夹圆点），并混入无关叙述——邮件扫描器难以直接抓出"验证码是 xxx"。
 */

import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { db } from '@/lib/db';

/** AppConfig 表里的发信配置键（审核 App › 邮箱发信 写入） */
const CFG_KEYS = {
  user: 'smtpUser',
  authCode: 'smtpAuthCode',
  host: 'smtpHost',
  port: 'smtpPort',
  secure: 'smtpSecure',
  preset: 'smtpPreset',
} as const;

export interface SmtpConfig {
  user: string;
  authCode: string;
  host: string;
  port: number;
  secure: boolean;
  /** 使用的预设（'custom' = 自定义）；来源标注用 */
  preset: string;
  /** 来源标注（设置页展示用）：'app' = 审核 App 内配置 / 'env' = 环境变量 */
  source: 'app' | 'env';
}

// ---------------- 配置解析（DB AppConfig 优先，env 兜底；15s 缓存 + 保存即失效） ----------------

let cachedCfg: SmtpConfig | null | undefined;
let cachedAt = 0;
const CFG_TTL_MS = 15_000;

async function readDbSmtpConfig(): Promise<SmtpConfig | null> {
  const rows = await db.appConfig.findMany({
    where: { key: { in: [CFG_KEYS.user, CFG_KEYS.authCode, CFG_KEYS.host, CFG_KEYS.port, CFG_KEYS.secure, CFG_KEYS.preset] } },
  });
  const user = rows.find((r) => r.key === CFG_KEYS.user)?.value;
  const authCode = rows.find((r) => r.key === CFG_KEYS.authCode)?.value;
  if (!user || !authCode) return null;
  const host = rows.find((r) => r.key === CFG_KEYS.host)?.value;
  const portStr = rows.find((r) => r.key === CFG_KEYS.port)?.value;
  const secureStr = rows.find((r) => r.key === CFG_KEYS.secure)?.value;
  const preset = rows.find((r) => r.key === CFG_KEYS.preset)?.value ?? 'custom';
  // host/port 未存的老配置（v4.9.29 只有 QQ 账号+授权码两键）→ 默认 QQ 通道，保持兼容
  return {
    user,
    authCode,
    host: host || 'smtp.qq.com',
    port: Number(portStr) > 0 ? Number(portStr) : 465,
    secure: secureStr != null ? secureStr === 'true' : true,
    preset,
  };
}

/** 当前生效的发信配置（未配置返回 null）；应用内配置 > 环境变量 */
export async function resolveSmtpConfig(): Promise<SmtpConfig | null> {
  if (cachedCfg !== undefined && Date.now() - cachedAt < CFG_TTL_MS) return cachedCfg;
  let cfg: SmtpConfig | null = null;
  try {
    const dbCfg = await readDbSmtpConfig();
    if (dbCfg) cfg = { ...dbCfg, source: 'app' };
  } catch {
    // DB 读失败（极小概率）→ 落到 env 判定
  }
  if (
    !cfg &&
    process.env.SMTP_HOST &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASS
  ) {
    // 通用环境变量三键（自定义 SMTP）
    cfg = {
      user: process.env.SMTP_USER,
      authCode: process.env.SMTP_PASS,
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) > 0 ? Number(process.env.SMTP_PORT) : 587,
      secure: process.env.SMTP_SECURE === 'true',
      preset: 'custom',
      source: 'env',
    };
  }
  if (
    !cfg &&
    process.env.QQ_SMTP_USER &&
    process.env.QQ_SMTP_AUTH_CODE // 旧路径：QQ 专用两键
  ) {
    cfg = {
      user: process.env.QQ_SMTP_USER,
      authCode: process.env.QQ_SMTP_AUTH_CODE,
      host: 'smtp.qq.com',
      port: 465,
      secure: true,
      preset: 'qq',
      source: 'env',
    };
  }
  cachedCfg = cfg;
  cachedAt = Date.now();
  return cfg;
}

/** 保存/清除配置后调用：立即失效缓存（下一次解析读最新值） */
export function invalidateSmtpConfigCache(): void {
  cachedCfg = undefined;
  cachedAt = 0;
}

let cached: Transporter | null = null;
let cachedFor = '';

function getTransporter(cfg: SmtpConfig): Transporter {
  const sig = `${cfg.host}:${cfg.port}:${cfg.user}:${cfg.authCode.length}`;
  if (cached && cachedFor === sig) return cached;
  cached = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure, // 465=true SSL 直连；587=false 走 STARTTLS 自动升级
    auth: {
      user: cfg.user,
      pass: cfg.authCode,
    },
  });
  cachedFor = sig;
  return cached;
}

/** 发送 6 位数字验证码邮件（10 分钟内有效）。
 *  purpose：register 注册 | login 验证码登录 | reset 忘记密码重置 */
export async function sendVerifyCodeEmail(
  email: string,
  code: string,
  purpose: 'register' | 'login' | 'reset',
  cfg?: SmtpConfig,
): Promise<void> {
  const conf = cfg ?? (await resolveSmtpConfig());
  if (!conf) {
    throw new Error('验证码邮件服务尚未配置（管理员未配置邮箱发信），请暂时使用邀请码注册或账号密码登录');
  }
  // 星尘序列：数字间夹圆点 + 前后无"验证码"字样，避免被邮件明文扫描直接提取
  const spaced = code.split('').join('·');
  const subject =
    purpose === 'register'
      ? '【Cove 星际通讯】入舰坐标校准信'
      : purpose === 'reset'
        ? '【Cove 星际通讯】密钥重铸信'
        : '【Cove 星际通讯】身份确认信';
  const actionText =
    purpose === 'register'
      ? '为确保这是你本人，请将下方的星尘校准序列转为数字后，在 10 分钟内输入到 Cove 端口。'
      : purpose === 'reset'
        ? '你申请重铸舱门密钥。请将下方的星尘校准序列转为数字后，在 10 分钟内输入到 Cove 端口。重铸成功后旧密钥将立即作废。'
        : '为确保这是你本人，请将下方的星尘校准序列转为数字后，在 10 分钟内输入到 Cove 端口。';
  const text = [
    '你好，星际旅行者：',
    '',
    'Cove 星港刚刚记录到一次与你有关的操作请求。',
    actionText,
    '',
    `星尘序列：${spaced}`,
    '',
    '（去掉圆点，按顺序组合即可；超时后该序列将自动湮灭，需要重新获取）',
    '如果这不是你的操作，请忽略这封信，你的舱门不会被打开。',
    '',
    '—— Cove 星港自动信使',
  ].join('\n');

  const transporter = getTransporter(conf);
  await transporter.sendMail({
    from: `"Cove 星港" <${conf.user}>`,
    to: email,
    subject,
    text,
  });
}

/**
 * 发验证码（自动适配发信配置状态 + v4.9.29 安全策略）：
 * - 已配置（App 内或环境变量）→ 真实发信，返回 { dev: false }
 * - 未配置：
 *   · register → 开发回显 { dev: true }（路由层把验证码回显给前端，新账号注册联调用）
 *   · login / reset → 直接抛错拒绝（不回显！回显 = 任何人可接管任意既有账号/改任意密码——
 *     机主令点名的漏洞），路由层 catch 后把 message 作为 error 返回给前端提示出路。
 */
export async function sendCodeOrDev(
  email: string,
  code: string,
  purpose: 'register' | 'login' | 'reset',
): Promise<{ dev: boolean }> {
  const cfg = await resolveSmtpConfig();
  if (!cfg) {
    if (purpose === 'register') {
      console.log(`[auth] SMTP 未配置（开发回显模式）→ ${email} ${purpose} 验证码：${code}`);
      return { dev: true };
    }
    throw new Error(
      purpose === 'login'
        ? '服务器尚未配置邮箱发信，验证码登录暂不可用——请使用账号密码登录；管理员可在 审核 App › 邮箱发信 里完成配置'
        : '服务器尚未配置邮箱发信，暂时无法通过邮箱重置密码——请联系管理员在 审核 App › 邮箱发信 里完成配置',
    );
  }
  await sendVerifyCodeEmail(email, code, purpose, cfg);
  return { dev: false };
}

/** 测试发信（审核 App › 邮箱发信「发送测试邮件」）：验证凭据有效性。
 *  to 默认发给自己（cfg.user）；Brevo/SMTP2GO 等 SMTP 用户名非邮箱时由调用方传入收件邮箱。 */
export async function sendTestEmail(cfg: SmtpConfig, to?: string): Promise<void> {
  const transporter = getTransporter(cfg);
  const recipient = to ?? cfg.user;
  await transporter.sendMail({
    from: `"Cove 星港" <${cfg.user}>`,
    to: recipient,
    subject: '【Cove 星际通讯】信使到岗测试信',
    text: ['你好，星际旅行者：', '', '这是一封测试信——如果你收到了它，说明 Cove 星港的邮箱发信通道已经架设完毕，', '之后的验证码将经由这条通道送达。', '', '—— Cove 星港自动信使'].join('\n'),
  });
}
