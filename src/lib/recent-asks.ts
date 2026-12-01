/**
 * 「最近问过的话」防重复唠叨块（AI 失忆修复 · 第11轮用户反馈）：
 *
 * 根因：记忆提取 prompt 明确「寒暄客套、不产生长期价值的内容不要」——「吃饭了吗/吃了」
 * 这类日常问答永远不会进记忆库；聊天历史又只有 30 条窗口（极简模式 10 条），问答一旦
 * 滚出窗口 AI 就彻底忘了问过，隔一会儿又问一遍（机主实测：一天之内被连问三次
 * 「吃饭了吗」，每次都答了）。主动消息引擎同理（最近聊天只带 12 条）。
 *
 * 本块扫描最近 20 小时的完整消息数组（不受历史窗口裁剪），把「AI 问过的日常问题 +
 * 机主当时的回答 + 时间」注入 system，并按语义归类去重（吃饭了吗≈吃了没≈你吃饭了嘛
 * 算同一个问题）——问过的别再问，答过的内容当已知信息直接用。
 *
 * 注入点：微信/QQ/信息 三端聊天回复 system + 主动消息引擎（proactive-msg）system。
 */

/** 归一化后的消息（三端 WxMsg/QQMsg/SmsMsg 与 proactive NormMsg 的公共子集） */
export interface AskTurn {
  role: 'me' | 'peer';
  text: string;
  time: number;
}

/** 日常关心类问题语义类目（同类视作同一个问题，问过同类就别再问） */
const ASK_CATS: { key: string; re: RegExp }[] = [
  { key: '吃饭', re: /吃(了|饭|过)|吃什么|吃了(没|吗|嘛)|饭(吃了|吃了没)/ },
  { key: '在干嘛', re: /在(干嘛|干啥|做什么|忙什么|忙不忙|忙吗|做什么呢)/ },
  { key: '睡觉', re: /睡(了|觉|了没|了吗|醒)|起床|睡了(没|吗)/ },
  { key: '上下班', re: /(上|下)班(了|没|吗)|下班(了没)?|下课|放学(没|了吗)?/ },
  { key: '喝水', re: /喝(水|了|了吗|了没)/ },
  { key: '洗澡', re: /洗(澡|了吗|了没)/ },
  { key: '在吗', re: /在(吗|么|不在)/ },
  { key: '天气', re: /(天气|冷不冷|热不热|下雨)/ },
];

/** 问题的语义类目；命不中返回空串（按原文前缀归组） */
function askCategory(q: string): string {
  for (const c of ASK_CATS) if (c.re.test(q)) return c.key;
  return '';
}

/** 是否算「问句」（AI 的日常提问基本都是短句 + 吗/呢/没/？；「吃了没」「在不」这类没问号的也算） */
function isQuestion(s: string): boolean {
  const t = s.trim();
  if (!t || t.length > 60) return false;
  return /[?？]\s*$/.test(t) || /[吗嘛么呢没]\s*[?？]?\s*$/.test(t);
}

function fmtTime(ts: number, now: number): string {
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = (a: number, b: number): boolean => {
    const x = new Date(a);
    const y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  };
  if (sameDay(ts, now)) return `今天 ${hm}`;
  const yest = now - 86_400_000;
  if (sameDay(ts, yest)) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
}

/** 从两端消息数组归一化（跳过撤回/错误/卡片类，只留有文本的：正文或语音转写） */
export function askTurnsFrom(
  msgs: {
    role?: unknown;
    content?: unknown;
    time?: unknown;
    kind?: unknown;
    voice?: { transcript?: unknown } | null;
    recalled?: unknown;
    error?: unknown;
  }[],
): AskTurn[] {
  const out: AskTurn[] = [];
  for (const m of msgs) {
    if (!m || typeof m !== 'object') continue;
    if (m.recalled === true || m.error === true) continue;
    const role = m.role === 'me' || m.role === 'user' ? 'me' : m.role === 'peer' || m.role === 'assistant' ? 'peer' : null;
    if (!role || typeof m.time !== 'number') continue;
    const kind = typeof m.kind === 'string' ? m.kind : '';
    let text = '';
    if (!kind || kind === 'text') {
      text = typeof m.content === 'string' ? m.content : '';
    } else if (kind === 'voice') {
      const t = m.voice?.transcript;
      text = typeof t === 'string' ? t : '';
    }
    text = text.trim();
    if (!text) continue;
    out.push({ role, text, time: m.time });
  }
  return out;
}

/** proactive NormMsg（role user/assistant）→ AskTurn */
export function askTurnsFromNorm(msgs: { role: 'user' | 'assistant'; text: string; time: number }[]): AskTurn[] {
  return msgs.map((m) => ({ role: m.role === 'user' ? ('me' as const) : ('peer' as const), text: m.text, time: m.time }));
}

/**
 * 构建「最近问过的话」防重复块：
 * - 只统计最近 hours 小时（默认 20）内 AI（peer 侧）发出的问句；
 * - 机主的回答 = 问句之后 45 分钟内的第一条机主消息（出现在 AI 下一条消息之前），没有则记「没回」；
 * - 按语义类目去重（同类问题保留最新一次 + 累计次数）；
 * - 没有可注入内容时返回空串（零成本）。
 */
export function buildRecentAsksBlock(turns: AskTurn[], opts?: { hours?: number; maxRows?: number }): string {
  const hours = opts?.hours ?? 20;
  const maxRows = opts?.maxRows ?? 6;
  const now = Date.now();
  const since = now - hours * 3_600_000;
  const win = turns.filter((t) => t.time >= since);
  if (win.length === 0) return '';

  interface Asked {
    q: string;
    at: number;
    a: string;
    n: number;
  }
  const asked = new Map<string, Asked>();
  for (let i = 0; i < win.length; i++) {
    const t = win[i];
    if (t.role !== 'peer' || !isQuestion(t.text)) continue;
    // 找回答：其后 45 分钟内、AI 再开口前的第一条机主消息
    let ans = '';
    for (let j = i + 1; j < win.length; j++) {
      const nx = win[j];
      if (nx.time - t.time > 45 * 60_000) break;
      if (nx.role === 'peer') break;
      if (nx.role === 'me') {
        ans = nx.text.replace(/\s+/g, ' ').trim().slice(0, 40);
        break;
      }
    }
    const cat = askCategory(t.text) || `q:${t.text.replace(/[?？\s!！。.,，]/g, '').slice(0, 10)}`;
    const prev = asked.get(cat);
    if (prev) {
      prev.n += 1;
      prev.q = t.text.replace(/\s+/g, ' ').trim().slice(0, 40);
      prev.at = t.time;
      prev.a = ans;
    } else {
      asked.set(cat, { q: t.text.replace(/\s+/g, ' ').trim().slice(0, 40), at: t.time, a: ans, n: 1 });
    }
  }
  if (asked.size === 0) return '';
  const rows = [...asked.values()].sort((a, b) => b.at - a.at).slice(0, maxRows);
  const lines = rows.map((r) => `· ${fmtTime(r.at, now)}你问「${r.q}」→ TA${r.a ? `答「${r.a}」` : '没回'}${r.n > 1 ? `（同类问题已问${r.n}次）` : ''}`);
  return (
    `【你最近问过TA的话（都是你已经问过的，别再重复问第二遍）】\n${lines.join('\n')}\n` +
    `TA答过的内容直接当你已知的信息来用（比如TA说过吃了，就别再问吃没吃、也别当成不知道）；` +
    `要开新话题就换新鲜的内容：聊你自己的近况、你们共同记忆里的事、或对TA说过的内容做后续追问；` +
    `同类日常问题（吃了吗/在干嘛/睡了没这类）一天问一次就够了，问多了像复读机。`
  );
}
