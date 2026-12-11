/**
 * v4.9.30 邮箱发信服务商预设表（机主令「免费、不用自己部署、手机上就能配」）
 *
 * 【调研结论】（GitHub / 官网 2025-2026 检索）：
 *  · SendGrid 永久免费层已于 2025-05-27 终止 → 不推荐；
 *  · Resend 免费层 100 封/天，但无自有域名时只能发给注册邮箱本人 → 不适合验证码场景；
 *  · Brevo（原 Sendinblue）免费 300 封/天、永久、无需信用卡，可发给任意收件人 → 推荐；
 *  · SMTP2GO 免费 1000 封/月，可发给任意收件人 → 推荐；
 *  · QQ/163/126 邮箱 SMTP 授权码：完全免费，手机 App 上即可开通 → 中文用户最顺手；
 *  · Outlook / Gmail：账号密码 / 应用专用密码，手机可开。
 *
 * 本表为纯数据（server / client 通用，无 nodemailer 依赖）：
 *  · 后端：admin/smtp 路由按 preset 校验 + mailer 连接 preset 里的 host/port；
 *  · 前端：审核 App › 邮箱发信 用它渲染下拉选择 + 每家服务商的「手机上怎么拿授权码」提示。
 */

export interface SmtpPreset {
  /** 预设 id（存 AppConfig: smtpPreset） */
  id: string;
  /** 展示名 */
  label: string;
  host: string;
  port: number;
  /** 465 = SSL 直连；587 = STARTTLS（nodemailer secure:false 自动协商升级） */
  secure: boolean;
  /** 发件账号输入框 placeholder */
  userPlaceholder: string;
  /** 凭据名称（授权码 / SMTP 密钥 / 密码 / 应用专用密码） */
  authLabel: string;
  authPlaceholder: string;
  /** 手机上获取凭据的路径说明 */
  hint: string;
  /** 免费额度说明（列表展示） */
  freeNote: string;
}

export const SMTP_PRESETS: SmtpPreset[] = [
  {
    id: 'qq',
    label: 'QQ 邮箱',
    host: 'smtp.qq.com',
    port: 465,
    secure: true,
    userPlaceholder: 'QQ 号@qq.com',
    authLabel: 'SMTP 授权码',
    authPlaceholder: '16 位字母授权码',
    hint: '手机 QQ 邮箱 App（或 mail.qq.com 网页版）→ 设置 → 账号与安全 → POP3/IMAP/SMTP 服务 → 开启服务 → 生成授权码（16 位字母，不是 QQ 密码）',
    freeNote: '免费 · 无需注册新账号',
  },
  {
    id: 'foxmail',
    label: 'Foxmail（QQ 通道）',
    host: 'smtp.qq.com',
    port: 465,
    secure: true,
    userPlaceholder: '账号@foxmail.com',
    authLabel: 'SMTP 授权码',
    authPlaceholder: '16 位字母授权码',
    hint: 'Foxmail 邮箱的 SMTP 与 QQ 邮箱同通道：网页版 mail.qq.com 登录 Foxmail 账号 → 设置 → 账号与安全 → 开启 SMTP 服务 → 生成授权码',
    freeNote: '免费 · 与 QQ 邮箱同通道',
  },
  {
    id: '163',
    label: '163 邮箱',
    host: 'smtp.163.com',
    port: 465,
    secure: true,
    userPlaceholder: '账号@163.com',
    authLabel: 'SMTP 授权码',
    authPlaceholder: '16 位授权码',
    hint: '手机「网易邮箱大师」App 添加 163 邮箱 → 设置 → POP3/SMTP/IMAP → 开启 SMTP 服务 → 生成授权码',
    freeNote: '免费 · 无需注册新账号',
  },
  {
    id: '126',
    label: '126 邮箱',
    host: 'smtp.126.com',
    port: 465,
    secure: true,
    userPlaceholder: '账号@126.com',
    authLabel: 'SMTP 授权码',
    authPlaceholder: '16 位授权码',
    hint: '手机「网易邮箱大师」App 添加 126 邮箱 → 设置 → POP3/SMTP/IMAP → 开启 SMTP 服务 → 生成授权码',
    freeNote: '免费 · 无需注册新账号',
  },
  {
    id: 'brevo',
    label: 'Brevo（免费 300 封/天）',
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    userPlaceholder: 'smtp_xxxxxxxx',
    authPlaceholder: 'xkeysib-xxxxxxxx',
    authLabel: 'SMTP 密钥',
    hint: '手机浏览器打开 brevo.com 注册免费账号（永久免费 300 封/天，无需信用卡）→ 右上角头像 → SMTP & API → Generate a new SMTP key（xkeysib- 开头）。发件账号填 SMTP 用户名（smtp_ 开头）',
    freeNote: '免费 300 封/天 · 永久 · 可发任意收件人',
  },
  {
    id: 'smtp2go',
    label: 'SMTP2GO（免费 1000 封/月）',
    host: 'mail.smtp2go.com',
    port: 587,
    secure: false,
    userPlaceholder: '你设置的 SMTP 用户名',
    authLabel: 'SMTP 密码',
    authPlaceholder: '你设置的 SMTP 密码',
    hint: '手机浏览器打开 smtp2go.com 注册免费账号（1000 封/月）→ Settings → Users → Add New User 创建一组 SMTP 用户名和密码。发件账号填该用户名（通常是邮箱）',
    freeNote: '免费 1000 封/月 · 可发任意收件人',
  },
  {
    id: 'outlook',
    label: 'Outlook / Hotmail',
    host: 'smtp.office365.com',
    port: 587,
    secure: false,
    userPlaceholder: '账号@outlook.com',
    authLabel: '账号密码',
    authPlaceholder: '微软账号密码',
    hint: '用你已有的 Outlook / Hotmail / Live 账号密码即可；若开启了两步验证需使用应用密码（account.live.com → 安全 → 应用密码）',
    freeNote: '免费 · 微软账号直发',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    userPlaceholder: '账号@gmail.com',
    authLabel: '应用专用密码',
    authPlaceholder: '16 位应用专用密码',
    hint: 'Google 账号 → 安全性 → 先开启两步验证 → 「应用专用密码」生成 16 位密码（不是 Google 登录密码）',
    freeNote: '免费 · 需两步验证',
  },
];

export const CUSTOM_PRESET_ID = 'custom';

export function getPreset(id: string): SmtpPreset | null {
  return SMTP_PRESETS.find((p) => p.id === id) ?? null;
}
