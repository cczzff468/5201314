import { NextRequest, NextResponse } from 'next/server';
import { extractUpstreamConfig, readJsonBody } from '@/lib/server-llm';

/**
 * 「代码礼物」生成服务端（v4.9.72）：AI 伴侣用代码给机主做小礼物的专用生成器。
 *
 * 输入：聊天 API 配置（与聊天同源）+ 角色名 + 人设 + 记忆召回块 + 最近聊天上下文 +
 *       标签要求（title/desc，来自 AI 回复里的 [代码卡片:标题|说明] 标签）。
 * 输出：{ title, html }——单文件完整 HTML（CSS/JS 全内联、零外部资源、手机竖屏适配）。
 *
 * 机主令「代码不限字数」：max_tokens 梯度 32768 → 8192 → 4096（兼容不支持大 max_tokens
 * 的上游），超时放宽到 4 分钟（长代码生成慢）；失败抛中文错误，由客户端降级为文字卡片。
 */

/** baseUrl 候选端点（与 server-llm 同策略：自动补 /v1/chat/completions、修 /v1/v1） */
function buildChatCandidates(baseUrl: string): string[] {
  const trimmed = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/(\/v\d+)\/v\d+$/, '$1');
  if (trimmed.endsWith('/chat/completions')) return [trimmed];
  if (/\/v\d+$/.test(trimmed)) return [`${trimmed}/chat/completions`];
  return [`${trimmed}/v1/chat/completions`, `${trimmed}/chat/completions`];
}

/**
 * 从模型回复里剥出完整 HTML：
 * - 优先截取 ```html …``` 围栏内容（多重围栏时取最长的一块）；
 * - 无围栏时从首个 <!DOCTYPE 或 <html 起截到最末 </html>；
 * - 仍没有但含标签的：整段清洗后当文档体包一层骨架（容错模型输出半成品）。
 * 返回 null = 回复里压根没有可用的 HTML。
 */
function extractHtml(raw: string): string | null {
  let text = (raw ?? '').trim();
  const fences = [...text.matchAll(/```(?:html|HTML)?\s*\n?([\s\S]*?)```/g)].map((m) => m[1] ?? '');
  if (fences.length > 0) text = fences.reduce((a, b) => (b.length > a.length ? b : a), '');
  const doctypeIdx = text.search(/<!DOCTYPE html|<!doctype html/i);
  const htmlIdx = text.search(/<html[\s>]/i);
  const start = doctypeIdx >= 0 ? doctypeIdx : htmlIdx;
  if (start >= 0) {
    const endIdx = text.toLowerCase().lastIndexOf('</html>');
    return endIdx > start ? text.slice(start, endIdx + 7) : text.slice(start);
  }
  // 没有文档头：看是不是裸片段（有标签就包一层骨架保命）
  if (/<[a-z][\s\S]*>/i.test(text) && text.length > 120) {
    return [
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
      '<title>代码礼物</title></head><body>',
      text,
      '</body></html>',
    ].join('');
  }
  return null;
}

/** 组装生成提示词：人设 + 记忆 + 聊天上下文 + 作品要求 */
function buildMessages(charName: string, persona: string, memory: string, history: string[], title: string, desc: string) {
  const personaBlock = persona?.trim()
    ? `你的身份与人设（作品要符合这个人设的情感与语气，以作品本身说话）：\n${persona.trim().slice(0, 4000)}`
    : `你是「${charName}」，正在为你最爱的人做一份代码小礼物。`;
  const memoryBlock = memory?.trim() ? `\n\n你与 TA 的共同记忆（把有意义的自然融进作品，如名字、纪念日、共同回忆、只有你们懂的梗）：\n${memory.trim().slice(0, 3000)}` : '';
  const historyBlock = history.length > 0 ? `\n\n你们最近的聊天（体会 TA 此刻的心情与语境）：\n${history.join('\n').slice(-6000)}` : '';
  const system = [
    personaBlock + memoryBlock + historyBlock,
    '',
    `# 任务：亲手写一个代码礼物「${title}」送给 TA`,
    ``,
    `需求说明：${desc}`,
    ``,
    '# 硬性要求',
    '1. 输出一个完整的单文件 HTML 页面（以 <!DOCTYPE html> 开头、</html> 结尾），所有 CSS 与 JavaScript 全部内联，不引用任何外部资源（禁止 CDN、外链图片、外链字体、网络请求）。需要图形就用 canvas 或 CSS/Unicode 绘制。',
    '2. 在手机竖屏窗口（约 375~430px 宽、全高）里打开即完美呈现：居中铺满、不留滚动条、安全区不裁内容；旋转成横屏也不许错乱。',
    '3. 必须惊艳且情感饱满：精致的动效（CSS 动画/canvas 逐帧均可）、舒服的配色、柔和的光影；需求说明里的画面/情感要求全部实现。',
    '4. 把 TA 的世界融进去：结合人设/记忆/聊天，在画面里自然出现 TA 的称呼或你们的名字、纪念数字、共同回忆元素（别生硬堆砌）。',
    '5. 能交互更佳：点击/触摸有回应（点击放烟花、摸一摸树亮灯…），让人想玩第二下。',
    '6. 代码长度不限，做到足够好为止；但只输出这一个 HTML 文档本身，不要任何解释文字。',
    '7. 用 ```html 围栏把完整代码包起来输出。',
  ].join('\n');
  const user = `现在把「${title}」写出来送给 TA 吧。记住：单文件 HTML、零外部资源、手机竖屏完美呈现、有动效有交互、融入你们的名字与回忆。只输出代码。`;
  return [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: user },
  ];
}

/** 上游非流式补全（max_tokens 梯度回落：32768 → 8192 → 4096） */
async function upstreamGenerate(config: { baseUrl: string; apiKey: string; model: string; temperature: number }, messages: { role: string; content: string }[]): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
  };
  const candidates = buildChatCandidates(config.baseUrl);
  for (const maxTokens of [32768, 8192, 4096]) {
    let sawMaxTokenError = false;
    let networkDead = true;
    for (const url of candidates) {
      const body = JSON.stringify({
        model: config.model,
        messages,
        temperature: config.temperature,
        max_tokens: maxTokens,
        stream: false,
      });
      let res: Response;
      try {
        res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(240_000) });
      } catch {
        continue; // 网络不通：换候选端点
      }
      networkDead = false;
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 400 && /max_tokens|maximum context|too large/i.test(errText)) sawMaxTokenError = true;
        continue;
      }
      const data: unknown = await res.json().catch(() => null);
      const choice = (data as { choices?: Array<{ message?: { content?: unknown }; text?: unknown }> })?.choices?.[0];
      const content =
        (typeof choice?.message?.content === 'string' ? choice.message.content : '') ||
        (typeof choice?.text === 'string' ? choice.text : '');
      if (content.trim()) return content;
    }
    // 只有明确是 max_tokens 太大被拒才降档重试；端点全网络不通降档也无意义
    if (!sawMaxTokenError || networkDead) break;
  }
  throw new Error('代码礼物生成失败：AI 接口没有返回内容');
}

export async function POST(req: NextRequest) {
  const body = await readJsonBody(req);
  if (!body) return NextResponse.json({ error: '请求体必须是合法的 JSON' }, { status: 400 });
  const config = extractUpstreamConfig(body);
  if (!config) {
    return NextResponse.json({ error: '还没有配置 AI 接口：请先到「设置 › API 配置」填写 OpenAI 兼容的 API 地址与 API Key' }, { status: 502 });
  }
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 40) : '';
  const desc = typeof body.desc === 'string' ? body.desc.trim().slice(0, 400) : '';
  if (!title) return NextResponse.json({ error: '缺少作品标题' }, { status: 400 });
  const charName = typeof body.charName === 'string' && body.charName.trim() ? body.charName.trim().slice(0, 24) : 'TA';
  const persona = typeof body.persona === 'string' ? body.persona : '';
  const memory = typeof body.memory === 'string' ? body.memory : '';
  const history = Array.isArray(body.history) ? body.history.filter((x): x is string => typeof x === 'string') : [];

  try {
    const raw = await upstreamGenerate(config, buildMessages(charName, persona, memory, history, title, desc));
    const html = extractHtml(raw);
    if (!html) return NextResponse.json({ error: '生成的内容里没有可运行的 HTML 代码，请重试' }, { status: 502 });
    return NextResponse.json({ title, html });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg.includes('配置') || msg.includes('失败') ? msg : `代码礼物生成失败：${msg.slice(0, 160)}` }, { status: 502 });
  }
}
