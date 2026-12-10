/**
 * POST /api/auth/register/invite —— 邀请码注册（免审核，直接 approved）
 * body: { inviteCode, name, password }
 * 邀请码单次使用（注册成功即作废并记录使用者）；用户名全局唯一（不能与他人邮箱/用户名撞车）。
 * v4.9.29 机主令「生成的邀请码显示可用但用不了」排查加固：
 * - 输入归一化：全角字母/数字→半角、各式连字符→'-'、剔空白与零宽字符（手机输入法常吐全角字符）；
 * - 错误拆分：码不存在 vs 已被使用分开提示（不再合并成「无效或已被使用」难排查）；
 * - 库内查重改为大小写不敏感（生成端防大小写撞码——旧查重是大小写敏感的，理论上能生成出
 *   仅大小写不同的两个码，而注册查找是 lower() 大小写不敏感，会命中错的那一条）。
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashPassword, issueToken, SESSION_COOKIE, toSessionUser } from '@/lib/auth/server';
import { checkPasswordStrength } from '@/lib/auth/password-strength';

export const runtime = 'nodejs';

/** 邀请码输入归一化（v4.9.29）：全角→半角 + 连字符统一 + 剔空白/零宽字符 */
export function normalizeInviteCodeInput(raw: string): string {
  return raw
    // 全角可见字符（U+FF01~U+FF5E）→ 对应半角 ASCII（Ａ→A、０→0、－→-）
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    // 全角空格外的各式破折号/连接号 → '-'（长破折号 U+2014/U+2013/U+2212）
    .replace(/[—–−]/g, '-')
    // 剔除所有空白与零宽字符（含普通空格/不换行空格/全角空格/ZWSP/ZWNJ/ZWJ/BOM）
    .replace(/[\s\u00A0\u3000\u200B\u200C\u200D\uFEFF]/g, '');
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体必须是合法的 JSON' }, { status: 400 });
  }
  const { inviteCode, name, password } = body as { inviteCode?: unknown; name?: unknown; password?: unknown };

  if (typeof inviteCode !== 'string' || !/^COVE-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/i.test(normalizeInviteCodeInput(inviteCode))) {
    return NextResponse.json({ error: '邀请码格式不正确（COVE-xxxx-xxxx）' }, { status: 400 });
  }
  const displayName = typeof name === 'string' ? name.trim() : '';
  if (displayName.length < 2 || displayName.length > 20) {
    return NextResponse.json({ error: '请输入 2~20 位的用户名' }, { status: 400 });
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 72) {
    return NextResponse.json({ error: '密码长度需为 6~72 位' }, { status: 400 });
  }
  // v4.9.34 密码强度校验：纯数字/纯字母/弱密表直接拦截（与邮箱注册同口径）
  const weak = checkPasswordStrength(password);
  if (weak) {
    return NextResponse.json({ error: weak }, { status: 400 });
  }

  // 大小写不敏感查找（生成时随机大小写，用户输入随意大小写均可；SQLite lower() 对 ASCII 安全）
  const codeInput = normalizeInviteCodeInput(inviteCode);
  const hit = await db.$queryRaw<Array<{ id: string; used: number }>>`
    SELECT id, used FROM InviteCode WHERE lower(code) = lower(${codeInput}) LIMIT 1
  `;
  const invite = hit[0]
    ? await db.inviteCode.findUnique({ where: { id: hit[0].id } })
    : null;
  // v4.9.29 错误拆分：不存在 vs 已被使用分开说清楚（旧合并文案难排查）
  if (!invite) {
    return NextResponse.json({ error: '邀请码不存在：请核对输入，或让管理员在审核 App 确认该码是否生成过' }, { status: 400 });
  }
  if (invite.used) {
    return NextResponse.json({ error: '该邀请码已被使用（单次有效），请向管理员申请新邀请码' }, { status: 400 });
  }

  // 用户名唯一性：不能与任何已有用户名/邮箱相同（登录时二者都可作为账号输入）
  const lower = displayName.toLowerCase();
  const clash = await db.authUser.findFirst({
    where: { OR: [{ name: displayName }, { email: lower }] },
  });
  if (clash) {
    return NextResponse.json({ error: '该用户名已被使用，请换一个' }, { status: 400 });
  }

  // 邀请码注册一律 user+approved（管理员只能由超管在用户管理里设置）
  const user = await db.$transaction(async (tx) => {
    await tx.inviteCode.update({
      where: { id: invite.id },
      data: { used: true, usedBy: displayName, usedAt: new Date() },
    });
    return tx.authUser.create({
      data: {
        email: null,
        name: displayName,
        password: hashPassword(password),
        role: 'user',
        status: 'approved',
      },
    });
  });

  const { token, maxAge } = issueToken(user.id, 'password');
  const res = NextResponse.json({ user: toSessionUser(user, 'password') });
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge });
  return res;
}
