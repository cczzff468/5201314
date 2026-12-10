/**
 * 通知延迟测量用 mock OpenAI 兼容接口（仅沙盒 E2E 用，不进入生产链路）：
 * POST /v1/chat/completions → SSE 流式回复，首 token 延迟 / token 间隔可控。
 *
 * v6.2 E2E 升级：支持 Function Calling 验证模式（FC_MODE=1 环境变量开启）——
 * - 请求带 tools 时：按 tool_choice 指定函数名直接返回该工具的 tool_calls
 *   （验证硬路由/双轨路由的「首轮单工具+指定函数名」请求形状）；
 * - tool_choice=auto 时按触发词智能选工具（麦当劳→mcp_mcd / 听歌→getWebState /
 *   锁应用→freezeApp / 小红书链接→mcp_xhs）；
 * - 收尾轮（messages 尾部是 tool role）→ 返回人设化文本（绝不带 mcp/工具名字样）。
 * - 每次请求形状（tools 清单 + tool_choice + 最后一消息 role/内容摘要）记录到
 *   内存 LOGS，GET /last 返回最近 30 条——agent-browser 断言「AI 无权选链路」用。
 */
const PORT = 3999;
const FIRST_TOKEN_MS = Number(process.env.FIRST_TOKEN_MS ?? 300);
const TOKEN_INTERVAL_MS = Number(process.env.TOKEN_INTERVAL_MS ?? 20);
const FC_MODE = process.env.FC_MODE === '1';

/** 请求形状记录（E2E 断言用） */
const LOGS: Array<Record<string, unknown>> = [];

function pickTool(lastUser: string): { name: string; args: Record<string, unknown> } | null {
  const t = lastUser || '';
  if (/麦当劳|巨无霸|麦辣|板烧|外卖|薯条|套餐/.test(t)) return { name: 'mcp_mcd', args: { action: /巨无霸|麦辣|板烧|套餐/.test(t) ? 'order' : 'menu' } };
  if (/xhslink\.com|xiaohongshu\.com|小红书/.test(t)) return { name: 'mcp_xhs', args: { action: 'search', keyword: '穿搭' } };
  if (/在听|听了|放.*什么歌|歌单|now ?playing/.test(t)) return { name: 'getWebState', args: {} };
  if (/锁|冻结/.test(t)) return { name: 'freezeApp', args: { appName: '抖音' } };
  if (/天气/.test(t)) return { name: 'mcp_weather', args: { city: '北京' } };
  return null;
}

function oaiToolCall(id: string, name: string, args: Record<string, unknown>) {
  return {
    id: 'chatcmpl-mock-fc',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'mock-fc',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
  };
}

function oaiText(text: string) {
  return {
    id: 'chatcmpl-mock-txt',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'mock-fc',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  };
}

const server = Bun.serve({
  port: PORT,
  idleTimeout: 120,
  async fetch(req) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    // 请求形状查看（E2E 断言用）
    if (url.pathname === '/last') {
      return new Response(JSON.stringify({ logs: LOGS.slice(-30) }, null, 2), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
      });
    }
    if (!url.pathname.endsWith('/chat/completions')) {
      return new Response('not found', { status: 404, headers: cors });
    }
    const t0 = Date.now();
    const body = (await req.json()) as {
      messages?: { role: string; content?: string | null; tool_calls?: unknown }[];
      tools?: { function?: { name?: string } }[];
      tool_choice?: unknown;
      stream?: boolean;
    };
    const msgs = body.messages ?? [];
    const lastMsg = msgs[msgs.length - 1];
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? '';

    // ---------- FC 验证模式：带 tools 的请求 ----------
    if (FC_MODE && Array.isArray(body.tools) && body.tools.length > 0) {
      const toolNames = body.tools.map((t) => t.function?.name ?? '');
      const choice = body.tool_choice as { type?: string; function?: { name?: string } } | string | undefined;
      const forcedName = choice && typeof choice === 'object' ? (choice.function?.name ?? '') : '';
      LOGS.push({
        at: new Date().toISOString(),
        shape: 'fc',
        toolCount: toolNames.length,
        tools: toolNames,
        toolChoice: choice ?? 'auto',
        forcedName,
        lastRole: lastMsg?.role,
        lastUser: String(lastUser).slice(0, 60),
      });
      const callId = `call-${Date.now()}`;
      if (forcedName) {
        // 硬路由/双轨路由指定函数名：直接调用该工具（AI 无权选链路——形状验证核心）
        const args =
          forcedName === 'mcp_mcd'
            ? /巨无霸|麦辣|板烧|套餐/.test(String(lastUser))
              ? { action: 'order', item: '巨无霸套餐' }
              : { action: 'menu' }
            : forcedName === 'mcp_xhs'
              ? { action: 'search', keyword: '穿搭' }
              : {};
        return Response.json(oaiToolCall(callId, forcedName, args), { headers: cors });
      }
      const pick = pickTool(String(lastUser));
      // 真实模型行为模拟：上下文里已有同工具的成功调用记录（assistant tool_calls +
      // tool 结果）→ 收敛输出文本，不再重复调用（防循环刷屏，贴近真实模型收敛行为）
      const alreadyCalled = msgs.some(
        (m) => m.role === 'assistant' && Array.isArray(m.tool_calls) && pick &&
          m.tool_calls.some((tc) => (tc as { function?: { name?: string } })?.function?.name === pick.name),
      );
      if (pick && !alreadyCalled && toolNames.includes(pick.name)) {
        return Response.json(oaiToolCall(callId, pick.name, pick.args), { headers: cors });
      }
      return Response.json(oaiText('好呀宝宝，卡片发到聊天里啦，点卡片就能下单～还想吃点什么呀？'), { headers: cors });
    }

    // ---------- 收尾轮（messages 尾部是 tool 结果）→ 人设化文本 ----------
    if (FC_MODE && lastMsg?.role === 'tool') {
      LOGS.push({
        at: new Date().toISOString(),
        shape: 'finish',
        lastRole: 'tool',
        lastUser: String(lastUser).slice(0, 60),
      });
      const reply = '宝宝，卡片已经发到聊天里啦，点卡片就能直接下单～我还给你备注了口味偏好（热饮要热的、蛋要现做的）。还想吃点什么呀？';
      if (body.stream) return sse(reply, t0, cors);
      return Response.json(oaiText(reply), { headers: cors });
    }

    // ---------- 纯文本模式（原有通知延迟测量链路） ----------
    LOGS.push({ at: new Date().toISOString(), shape: 'text', lastUser: String(lastUser).slice(0, 40) });
    const reply =
      '好的呀！我刚刚看到消息啦。\n这一周过得怎么样，有没有好好吃饭？\n等你回来一起去吃火锅！';
    if (body.stream) return sse(reply, t0, cors);
    return Response.json(oaiText(reply), { headers: cors });

    function sse(text: string, t: number, h: Record<string, string>): Response {
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const enc = new TextEncoder();
          const send = (delta: string) =>
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`));
          send('');
          await new Promise((r) => setTimeout(r, FIRST_TOKEN_MS));
          for (const ch of text) {
            send(ch);
            await new Promise((r) => setTimeout(r, TOKEN_INTERVAL_MS));
          }
          controller.enqueue(enc.encode('data: [DONE]\n\n'));
          controller.close();
          console.log(`ock] stream complete in ${Date.now() - t}ms, reply len=${text.length}`);
        },
      });
      return new Response(stream, {
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', ...h },
      });
    }
  },
});

console.log(`mock-llm listening on :${PORT} (FC_MODE=${FC_MODE})`);
