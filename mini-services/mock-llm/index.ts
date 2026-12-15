/**
 * mock-llm —— 本地 OpenAI 兼容 mock 服务（端口 3050），仅供沙箱 E2E 实测「代码礼物」全链路：
 * - POST /v1/chat/completions（stream:true）→ SSE 增量吐一条带 [代码卡片:爱心|…] 标签的回复
 *   （模拟 AI 听懂「用代码做个爱心」后按教学规则输出标签）；
 * - 同一端点 stream:false 且 system 含「亲手写一个代码礼物」→ 返回完整 HTML（```html 围栏），
 *   模拟 /api/codegen 的上游长代码输出；
 * - GET /v1/models → 模型列表（设置页「测试连接」探针用）。
 */
const PORT = 3050;
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'Content-Type,Authorization',
};

const HTML_GIFT = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>为你跳动的爱心</title>
<style>
  html,body{margin:0;height:100%;background:radial-gradient(120px 80px at 70% 20%,#2b1a3d,#0d0714 70%);overflow:hidden;display:flex;align-items:center;justify-content:center;font-family:sans-serif}
  .heart{position:relative;width:180px;height:180px;cursor:pointer}
  .heart span{position:absolute;inset:0;background:#ff4d6d;filter:drop-shadow(0 0 24px rgba(255,77,109,.8));animation:beat 1.2s ease-in-out infinite;clip-path:path('M90 160 C20 110 10 60 35 35 C55 15 85 25 90 50 C95 25 125 15 145 35 C170 60 160 110 90 160 Z')}
  @keyframes beat{0%,100%{transform:scale(1)}30%{transform:scale(1.14)}60%{transform:scale(.96)}}
  p{position:absolute;bottom:14%;width:100%;text-align:center;color:#ffd9e0;letter-spacing:.2em;font-size:14px;opacity:.9}
  .star{position:absolute;color:#ffe08a;animation:fly 1.1s ease-out forwards;pointer-events:none}
  @keyframes fly{to{transform:translateY(-90px) scale(.2);opacity:0}}
</style>
</head>
<body>
  <div class="heart" id="h"><span></span></div>
  <p>送给唯一的你 · 2025.12</p>
  <script>
    document.getElementById('h').addEventListener('click',function(e){
      for(var i=0;i<6;i++){
        var s=document.createElement('div');s.className='star';s.textContent='✦';
        s.style.left=(e.clientX-8+Math.random()*40-20)+'px';s.style.top=(e.clientY-8)+'px';
        document.body.appendChild(s);setTimeout(function(){s.remove()},1200);
      }
    });
  </script>
</body>
</html>`;

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (req.method === 'GET' && url.pathname.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'mock-1' }] }), { headers: { 'content-type': 'application/json', ...CORS } });
    }
    if (req.method === 'POST' && url.pathname.endsWith('/chat/completions')) {
      const body = (await req.json().catch(() => ({}))) as { messages?: Array<{ role: string; content: string }>; stream?: boolean };
      const msgs = body.messages ?? [];
      const sys = msgs.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const lastUser = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? '';
      // 代码生成请求（/api/codegen 走 stream:false，system 带「亲手写一个代码礼物」）
      if (!body.stream && sys.includes('亲手写一个代码礼物')) {
        console.log('[mock-llm] codegen request, returning full HTML gift');
        return new Response(JSON.stringify({ choices: [{ message: { content: '```html\n' + HTML_GIFT + '\n```' } }] }), { headers: { 'content-type': 'application/json', ...CORS } });
      }
      // 聊天请求：用户提到做东西 → 按教学规则带标签；否则普通短回
      const reply = /代码|圣诞|爱心|烟花|星星|做一|做个|做个/.test(lastUser)
        ? '好呀，我亲手给你写一个～ [代码卡片:爱心|一颗会发光、为你跳动的爱心，点一下还会冒小星星]'
        : '嗯嗯，我在听你说。';
      console.log('[mock-llm] chat reply:', reply);
      if (body.stream) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            // 按 6 字一段增量吐（真流式，喂分段器/标签 carry 逻辑）
            for (let i = 0; i < reply.length; i += 6) {
              const piece = reply.slice(i, i + 6);
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`));
            }
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...CORS } });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), { headers: { 'content-type': 'application/json', ...CORS } });
    }
    return new Response('mock-llm: not found', { status: 404 });
  },
});

console.log(`[mock-llm] listening on :${PORT}`);
