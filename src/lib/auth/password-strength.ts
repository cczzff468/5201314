/**
 * 密码强度校验（v4.9.34 注册/重置安全加固·机主令「弱密码也能注册」）：
 * - 长度 6~72（既有口径不变，不抬高门槛折腾手机用户）；
 * - 必须包含至少两类字符：字母 / 数字 / 符号（纯数字「123456」、纯字母「abcdef」拦截）；
 * - 屏蔽常见弱密码（top 弱密表 + 键盘序列）——命中直接拒绝。
 * 返回 null = 通过；返回字符串 = 拒绝理由（可直接作为 API error 文案）。
 */

const WEAK_LIST = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890',
  '111111', '000000', '666666', '888888', '88888888',
  '123123', '121212', '112233', '654321', '567890',
  'abcdef', 'abc123', 'aabbcc', 'qwe123', 'qwerty', 'qwertz',
  'password', 'p@ssword', 'passw0rd', 'iloveyou', 'sunshine',
  'letmein', 'welcome', 'monkey', 'dragon', 'master',
  'admin123', 'root123', 'admin888', 'test123', 'qq123456',
  'a123456', '123abc', 'wo123456', '520520', '1314520',
  '5201314', '520131400', '147258369', '987654321',
]);

export function checkPasswordStrength(pw: string): string | null {
  if (pw.length < 6) return '密码长度需为 6~72 位';
  if (pw.length > 72) return '密码长度需为 6~72 位';
  const hasLetter = /[a-zA-Z]/.test(pw);
  const hasDigit = /[0-9]/.test(pw);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pw);
  const classes = [hasLetter, hasDigit, hasSymbol].filter(Boolean).length;
  if (classes < 2) {
    return '密码强度不足：需同时包含字母和数字（或符号）——纯数字/纯字母容易被猜到';
  }
  if (WEAK_LIST.has(pw.toLowerCase())) {
    return '这是常见弱密码，请换一个（混入大小写字母、数字或符号）';
  }
  // 全字符同一个字符（aaaaaa）也拦
  if (/^(.)\1+$/.test(pw)) return '密码强度不足：不能是同一个字符的重复';
  return null;
}
