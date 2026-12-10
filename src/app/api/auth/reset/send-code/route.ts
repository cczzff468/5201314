/**
 * POST /api/auth/reset/send-code —— 忘记密码·第一步：向已注册邮箱发重置验证码
 * body: { email }：必须是已注册的 QQ 邮箱（注册时预留的邮箱才能重置）。
 * v4.9.29 安全加固：SMTP 未配置时不再开发回显验证码（回显 = 任何人可凭邮箱改掉任意
 * 账号的密码——机主令点名的漏洞），直接拒绝并提示联系管理员在 审核 App 配置邮箱发信。
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { createCode } from '@/lib/auth/code';
import { sendCodeOrDev } from '@/lib/auth/mailer';
import { ensureSuperAdmin } from '@/lib/auth/server';

export const runtime = 'nodejs';

const QQ_EMAIL_RE = /^[\w.+-]+@(qq|foxmail)\.com$/i;

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体必须是合法的 JSON' }, { status: 400 });
  }
  const email = (body as { email?: unknown })?.email;
  if (typeof email !== 'string' || !QQ_EMAIL_RE.test(email.trim())) {
    return NextResponse.json({ error: '请输入注册的 QQ 邮箱（@qq.com）' }, { status: 400 });
  }
  const normalized = email.trim().toLowerCase();

  await ensureSuperAdmin();

  const user = await db.authUser.findUnique({ where: { email: normalized } });
  if (!user) {
    return NextResponse.json({ error: '该邮箱尚未注册' }, { status: 400 });
  }

  const code = await createCode(normalized, 'reset');
  if (!code) {
    return NextResponse.json({ error: '发送太频繁，请 60 秒后再试' }, { status: 429 });
  }

  try {
    // reset 用途：SMTP 未配置时 mailer 直接抛错（不回显验证码）——见 sendCodeOrDev v4.9.29 策略
    await sendCodeOrDev(normalized, code, 'reset');
  } catch (e) {
    const message = e instanceof Error ? e.message : '验证码邮件发送失败，请稍后重试';
    return NextResponse.json({ error: message }, { status: 503 });
  }
  return NextResponse.json({ ok: true, message: '验证码已发送，请查收邮件（10 分钟内有效）' });
}
