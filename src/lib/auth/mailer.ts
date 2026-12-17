/**
 * QQ 邮箱 SMTP 验证码发信（v4.9.31 机主令收口）：
 * - 只用 QQ 信箱：发件账号与 SMTP 授权码内置在代码里（机主 QQ：3024996594@qq.com），
 *   服务器 smtp.qq.com:587 STARTTLS（实测 465 SSL 直连在部分云环境出口会被掐断），无需任何应用内配置/环境变量；
 * - 审核 App 里的「邮箱发信」配置页已删除（不再有 AppConfig 读取、多服务商预设）；
 * - 注册 / 验证码登录 / 忘记密码三条链路全部真实发信——不再有「开发回显」模拟模式
 *   （回显 = 任何人可凭邮箱接管任意账号，v4.9.29 起封死的漏洞）；
 * - 邮件话术「复杂化、不使用直白明文验证话术」：验证码以「星尘序列」形式分组呈现
 *   （数字间夹圆点），并混入无关叙述——邮件扫描器难以直接抓出"验证码是 xxx"。
 */

import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

/** 内置发信配置（QQ 邮箱专用通道；587 = STARTTLS——实测 465 SSL 直连在部分
 *  云环境出口会被掐断，587 更稳，QQ 官方同样支持且自动升级加密） */
const QQ_SMTP = {
  /** 发件账号（机主 QQ 邮箱） */
  user: '3024996594@qq.com',
  /** SMTP 授权码（非 QQ 登录密码） */
  authCode: 'yjimkkdaeoasdeah',
  host: 'smtp.qq.com',
  port: 587,
  secure: false,
} as const;

export interface SmtpConfig {
  user: string;
  authCode: string;
  host: string;
  port: number;
  secure: boolean;
  // v4.9.75 tsc 收口：admin/smtp 路由按 `cfg?.source ?? null` / `cfg?.preset ?? null` 回显
  // 配置来源/预设（内置 QQ 通道永远不带，自定义通道预留）——历史上接口没这两个可选键
  source?: string;
  preset?: string;
}

/** 当前生效的发信配置（内置 QQ 通道，永远就绪） */
export function resolveSmtpConfig(): SmtpConfig {
  return { ...QQ_SMTP };
}

let cached: Transporter | null = null;
let cachedFor = '';

function getTransporter(cfg: SmtpConfig): Transporter {
  const sig = `${cfg.host}:${cfg.port}:${cfg.user}:${cfg.authCode.length}`;
  if (cached && cachedFor === sig) return cached;
  cached = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure, // false = STARTTLS 自动协商升级（QQ 587 端口）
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
  const conf = cfg ?? resolveSmtpConfig();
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
 * 发验证码（v4.9.31 起永远真实发信）：内置 QQ 通道随时可用，
 * 不存在「未配置」分支，也不再有开发回显——注册/登录/重置一视同仁。
 */
export async function sendCodeOrDev(
  email: string,
  code: string,
  purpose: 'register' | 'login' | 'reset',
): Promise<{ dev: boolean }> {
  await sendVerifyCodeEmail(email, code, purpose);
  return { dev: false };
}

// ---------------- v4.9.57 构建修复：admin/smtp 路由引用的导出补齐 ----------------
// 该路由（超管 › 邮箱发信）按「多服务商配置版」mailer 编写，而 v4.9.31 起 mailer 收口为
// 内置 QQ 通道（配置页已删）。补齐缺失导出让构建通过并保留「测试发信」能力；
// invalidateSmtpConfigCache 在内置通道下只需清掉 transporter 缓存。

/** 清掉 transporter 缓存（配置变更后调用；内置通道下无应用内配置可失效） */
export function invalidateSmtpConfigCache(): void {
  cached = null;
  cachedFor = '';
}

/** 发一封测试信（超管 › 邮箱发信 › 测试按钮） */
export async function sendTestEmail(cfg: SmtpConfig, to: string): Promise<void> {
  const transporter = getTransporter(cfg);
  await transporter.sendMail({
    from: `"Cove 星港" <${cfg.user}>`,
    to,
    subject: '【Cove 星际通讯】发信测试',
    text: ['你好，星际旅行者：', '', '这是一封测试邮件——你配置的邮箱发信通道工作正常。', '', '—— Cove 星港自动信使'].join('\n'),
  });
}
