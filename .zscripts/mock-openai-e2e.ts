/**
 * Mock OpenAI 兼容上游（E2E 验证用）：
 * - POST /v1/chat/completions：记录每次请求的 tools 清单与 tool_choice；
 *   首个带 mcp_mcd 的工具轮 → 返回 mcp_mcd {action:'menu'} 工具调用；
 *   其它 → 返回一句友好文本。
 * - GET /__log：查看已记录的请求日志（JSON）。
 */
import { createServer } from 'node:http';

const LOG: Array<Record<string, unknown>> = [];

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const bodyStr = Buffer.concat(chunks).toString('utf8');
    // CORS（浏览器直连兜底时需要）
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/__log')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(LOG, null, 2));
      return;
    }
    if (req.method === 'GET' && req.url?.startsWith('/__reset')) {
      LOG.length = 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(bodyStr) as Record<string, unknown>;
    } catch {
      /* ignore */
    }
    const tools = Array.isArray(body.tools) ? (body.tools as Array<{ function?: { name?: string } }>).map((t) => t.function?.name ?? '?') : [];
    const entry: Record<string, unknown> = {
      at: new Date().toISOString(),
      tool_choice: body.tool_choice ?? null,
      tools,
      msgs: Array.isArray(body.messages) ? (body.messages as Array<{ role: string }>).map((m) => m.role) : [],
      lastUserText: (() => {
        const ms = Array.isArray(body.messages) ? (body.messages as Array<{ role: string; content?: unknown }>) : [];
        const last = [...ms].reverse().find((m) => m.role === 'user');
        return typeof last?.content === 'string' ? last.content.slice(0, 80) : '';
      })(),
    };
    LOG.push(entry);
    console.log('[mock]', JSON.stringify(entry));
    res.setHeader('content-type', 'application/json');

    // 带工具的请求：第一轮回 mcp_mcd 菜单/下单查询（模拟模型遵从硬路由）
    if (tools.length > 0) {
      const lastIsToolRole = Array.isArray(body.messages) &&
        (body.messages as Array<{ role: string }>).some((m) => m.role === 'tool');
      if (!lastIsToolRole && tools.includes('mcp_mcd')) {
        // 按用户意图选 action：含品名 → order+item；否则 menu
        const wantOrder = /(巨无霸|麦辣|板烧|麦乐鸡|薯条|套餐|汉堡|炸鸡)/.test(String(entry.lastUserText));
        const fnArgs = wantOrder
          ? '{"action":"order","item":"巨无霸套餐"}'
          : '{"action":"menu"}';
        res.writeHead(200);
        res.end(
          JSON.stringify({
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    { id: 'call-1', type: 'function', function: { name: 'mcp_mcd', arguments: fnArgs } },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
        );
        return;
      }
    }
    // 无工具轮（收尾汇报）：回一句自然话
    res.writeHead(200);
    res.end(
      JSON.stringify({
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '好嘞，菜单卡片已经发给你啦，宝宝看看想吃什么～' },
            finish_reason: 'stop',
          },
        ],
      }),
    );
  });
});

server.listen(3999, '0.0.0.0', () => console.log('[mock] OpenAI 兼容上游已启动 :3999'));
