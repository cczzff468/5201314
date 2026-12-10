/**
 * /api/admin/smtp —— 邮箱发信配置（仅超级管理员；v4.9.29 机主令「配置上邮箱发信」；
 * v4.9.30 多服务商：QQ/163/126/Foxmail/Brevo/SMTP2GO/Outlook/Gmail/自定义，全免费无需自建）
 *
 * - GET  → { configured, user, source, host, port, secure, preset }：当前生效配置（凭据绝不回传）
 * - POST → 三个动作：
 *   · { preset, user, authCode, host?, port?, secure? }：保存配置（preset='custom' 时须带 host/port/secure）
 *   · { clear: true }：清除应用内配置（回到未配置/仅环境变量状态）
 *   · { action: 'test', testTo? }：发一封测试信（默认发给自己；Brevo 等 SMTP 用户名非邮箱时必填 testTo）
 *
 * 配置存 AppConfig（key: smtpPreset/smtpUser/smtpAuthCode/smtpHost/smtpPort/smtpSecure）——
 * 超管在审核 App › 邮箱发信 里填写，无需改环境变量/重启进程；mailer.resolveSmtpConfig 应用内配置优先。
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSuperAdminUser } from '@/lib/auth/server';
import { invalidateSmtpConfigCache, resolveSmtpConfig, sendTestEmail } from '@/lib/auth/mailer';
import { CUSTOM_PRESET_ID, getPreset } from '@/lib/auth/smtp-presets';

export const runtime = 'nodejs';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function upsert(key: string, value: string): Promise<void> {
  await db.appConfig.upsert({ where: { key }, update: { value }, create: { key, value } });
}

export async function GET(req: NextRequest) {
  const superAdmin = await getSuperAdminUser(req);
  if (!superAdmin) {
    return NextResponse.json({ error: '仅超级管理员可管理邮箱发信配置' }, { status: 403 });
  }
  const cfg = await resolveSmtpConfig();
  return NextResponse.json({
    configured: Boolean(cfg),
    user: cfg?.user ?? null,
    source: cfg?.source ?? null,
    host: cfg?.host ?? null,
    port: cfg?.port ?? null,
    secure: cfg?.secure ?? null,
    preset: cfg?.preset ?? null,
  });
}

export async function POST(req: NextRequest) {
  const superAdmin = await getSuperAdminUser(req);
  if (!superAdmin) {
    return NextResponse.json({ error: '仅超级管理员可管理邮箱发信配置' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体必须是合法的 JSON' }, { status: 400 });
  }
  const { preset, user, authCode, host, port, secure, clear, action, testTo } = body as {
    preset?: unknown;
    user?: unknown;
    authCode?: unknown;
    host?: unknown;
    port?: unknown;
    secure?: unknown;
    clear?: unknown;
    action?: unknown;
    testTo?: unknown;
  };

  // 清除应用内配置（环境变量若存在仍继续生效）
  if (clear === true) {
    await db.appConfig.deleteMany({
      where: { key: { in: ['smtpUser', 'smtpAuthCode', 'smtpHost', 'smtpPort', 'smtpSecure', 'smtpPreset'] } },
    });
    invalidateSmtpConfigCache();
    return NextResponse.json({ ok: true, message: '已清除应用内邮箱发信配置' });
  }

  // 测试发信：向自己（或指定邮箱）发一封测试信
  if (action === 'test') {
    const cfg = await resolveSmtpConfig();
    if (!cfg) {
      return NextResponse.json({ error: '尚未配置邮箱发信，请先保存发件账号与凭据' }, { status: 400 });
    }
    // Brevo/SMTP2GO 等 SMTP 用户名不是邮箱 → 测试收件人取 testTo；否则默认发给自己
    let to = cfg.user;
    if (!EMAIL_RE.test(cfg.user)) {
      if (typeof testTo !== 'string' || !EMAIL_RE.test(testTo.trim())) {
        return NextResponse.json(
          { error: '该服务商的发件账号不是邮箱地址，请先在测试收件邮箱框填入你的收件邮箱再测试' },
          { status: 400 },
        );
      }
      to = testTo.trim().toLowerCase();
    }
    try {
      await sendTestEmail(cfg, to);
      return NextResponse.json({ ok: true, message: `测试邮件已发送至 ${to}，请查收` });
    } catch (e) {
      const detail = e instanceof Error ? e.message : '未知错误';
      return NextResponse.json(
        { error: `测试发信失败：${detail}（请核对凭据是否正确、服务商里是否已开启 SMTP 发信）` },
        { status: 502 },
      );
    }
  }

  // ---------------- 保存配置 ----------------
  if (typeof preset !== 'string') {
    return NextResponse.json({ error: '请选择邮箱服务商（preset）' }, { status: 400 });
  }
  if (typeof user !== 'string' || !user.trim()) {
    return NextResponse.json({ error: '请填写发件账号' }, { status: 400 });
  }
  if (typeof authCode !== 'string' || !/^[^\s]{6,80}$/.test(authCode.trim())) {
    return NextResponse.json({ error: '凭据格式不正确（授权码 / SMTP 密钥 / 密码，6-80 位）' }, { status: 400 });
  }
  const normalizedUser = user.trim();
  const normalizedAuth = authCode.trim();

  let smtpHost: string;
  let smtpPort: number;
  let smtpSecure: boolean;

  if (preset === CUSTOM_PRESET_ID) {
    if (typeof host !== 'string' || !/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(host.trim())) {
      return NextResponse.json({ error: '自定义 SMTP 服务器地址格式不正确（如 smtp.example.com）' }, { status: 400 });
    }
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
      return NextResponse.json({ error: 'SMTP 端口必须是 1-65535 的数字（常用 465 或 587）' }, { status: 400 });
    }
    smtpHost = host.trim().toLowerCase();
    smtpPort = port;
    smtpSecure = secure === true;
  } else {
    const p = getPreset(preset);
    if (!p) {
      return NextResponse.json({ error: '未知的服务商预设' }, { status: 400 });
    }
    // 邮箱类服务商：发件账号须为邮箱格式；Brevo 等中转服务商不限
    const emailLikePreset = ['qq', 'foxmail', '163', '126', 'outlook', 'gmail'].includes(p.id);
    if (emailLikePreset && !EMAIL_RE.test(normalizedUser)) {
      return NextResponse.json({ error: `发件账号需为邮箱地址（${p.userPlaceholder}）` }, { status: 400 });
    }
    smtpHost = p.host;
    smtpPort = p.port;
    smtpSecure = p.secure;
  }

  await upsert('smtpPreset', preset);
  await upsert('smtpUser', normalizedUser);
  await upsert('smtpAuthCode', normalizedAuth);
  await upsert('smtpHost', smtpHost);
  await upsert('smtpPort', String(smtpPort));
  await upsert('smtpSecure', smtpSecure ? 'true' : 'false');
  invalidateSmtpConfigCache();
  return NextResponse.json({ ok: true, message: '邮箱发信配置已保存，验证码将改为邮件发送' });
}
