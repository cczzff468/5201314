module.exports = [
"[externals]/crypto [external] (crypto, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("crypto", () => require("crypto"));

module.exports = mod;
}),
"[externals]/next/dist/compiled/@opentelemetry/api [external] (next/dist/compiled/@opentelemetry/api, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/compiled/@opentelemetry/api", () => require("next/dist/compiled/@opentelemetry/api"));

module.exports = mod;
}),
"[externals]/next/dist/compiled/next-server/app-page-turbo.runtime.dev.js [external] (next/dist/compiled/next-server/app-page-turbo.runtime.dev.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/compiled/next-server/app-page-turbo.runtime.dev.js", () => require("next/dist/compiled/next-server/app-page-turbo.runtime.dev.js"));

module.exports = mod;
}),
"[externals]/next/dist/compiled/next-server/app-route-turbo.runtime.dev.js [external] (next/dist/compiled/next-server/app-route-turbo.runtime.dev.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/compiled/next-server/app-route-turbo.runtime.dev.js", () => require("next/dist/compiled/next-server/app-route-turbo.runtime.dev.js"));

module.exports = mod;
}),
"[externals]/next/dist/server/app-render/work-async-storage.external.js [external] (next/dist/server/app-render/work-async-storage.external.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/server/app-render/work-async-storage.external.js", () => require("next/dist/server/app-render/work-async-storage.external.js"));

module.exports = mod;
}),
"[externals]/next/dist/server/app-render/work-unit-async-storage.external.js [external] (next/dist/server/app-render/work-unit-async-storage.external.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/server/app-render/work-unit-async-storage.external.js", () => require("next/dist/server/app-render/work-unit-async-storage.external.js"));

module.exports = mod;
}),
"[externals]/next/dist/server/runtime-reacts.external.js [external] (next/dist/server/runtime-reacts.external.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/server/runtime-reacts.external.js", () => require("next/dist/server/runtime-reacts.external.js"));

module.exports = mod;
}),
"[externals]/next/dist/shared/lib/no-fallback-error.external.js [external] (next/dist/shared/lib/no-fallback-error.external.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/shared/lib/no-fallback-error.external.js", () => require("next/dist/shared/lib/no-fallback-error.external.js"));

module.exports = mod;
}),
"[externals]/node:stream [external] (node:stream, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("node:stream", () => require("node:stream"));

module.exports = mod;
}),
"[externals]/path [external] (path, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("path", () => require("path"));

module.exports = mod;
}),
"[project]/src/app/api/events/route.ts [app-route] (ecmascript)", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.s([
    "GET",
    ()=>GET,
    "dynamic",
    ()=>dynamic,
    "reportClients",
    ()=>reportClients,
    "runtime",
    ()=>runtime
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$server$2f$event$2d$bus$2e$ts__$5b$app$2d$route$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/src/lib/server/event-bus.ts [app-route] (ecmascript)");
;
const runtime = 'nodejs';
const dynamic = 'force-dynamic';
async function GET(req) {
    const encoder = new TextEncoder();
    let heartbeat = null;
    let removeClient = null;
    let streamClosed = false;
    const cleanup = ()=>{
        streamClosed = true;
        if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
        }
        removeClient?.();
        removeClient = null;
    };
    const stream = new ReadableStream({
        start: (controller)=>{
            const write = (chunk)=>{
                if (streamClosed) return false;
                try {
                    controller.enqueue(encoder.encode(chunk));
                    return true;
                } catch  {
                    return false;
                }
            };
            // 连接建立：立即发 retry + hello（客户端据此确认通道就绪）
            write('retry: 3000\n\n');
            write(`event: hello\ndata: {"t":${Date.now()}}\n\n`);
            removeClient = (0, __TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$server$2f$event$2d$bus$2e$ts__$5b$app$2d$route$5d$__$28$ecmascript$29$__["addSseClient"])((event, data)=>write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
            heartbeat = setInterval(()=>{
                // 写失败 = 连接已断：统一清理（写失败时顺带尝试关流，失败静默）
                if (!write(': ping\n\n')) {
                    cleanup();
                    try {
                        controller.close();
                    } catch  {
                    // 已关闭
                    }
                }
            }, 25_000);
            // 客户端断开时部分运行时不触发 cancel → abort 信号兜底同一清理
            req.signal.addEventListener('abort', cleanup, {
                once: true
            });
        },
        cancel: ()=>{
            cleanup();
        }
    });
    return new Response(stream, {
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            // 关闭 Nginx 等反向代理的响应缓冲，保证事件即时到达
            'X-Accel-Buffering': 'no'
        }
    });
}
function reportClients() {
    return (0, __TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$server$2f$event$2d$bus$2e$ts__$5b$app$2d$route$5d$__$28$ecmascript$29$__["sseClientCount"])();
}
}),
"[project]/src/lib/server/event-bus.ts [app-route] (ecmascript)", ((__turbopack_context__) => {
"use strict";

/**
 * 服务端 SSE 事件总线（进程内 pub/sub，globalThis 挂载防 dev HMR 重复实例）：
 *
 * 用途：废除「接力回复就绪后客户端 2.5s 轮询 /api/chat/bg」的旧机制，
 * 改为 /api/chat/bg enqueue 时向所有 SSE 长连接客户端广播 bg-pending 事件，
 * 客户端（bg-turn.ts）收到事件后立即拉取对应会话的待达消息 —— 消息一到就推，
 * 无轮询空转、无最长 2.5s 延迟。
 *
 * 单进程内存实现：本地沙箱 / 自托管单实例部署下精确可靠；Netlify 等多实例函数环境
 * beacon POST 与 SSE GET 可能落在不同实例，广播到不了——客户端保留「连上/回前台时
 * 首拉一次 + 页面关闭场景 Web Push」两条兜底路径，SSE 只是加速与省电的增强通道。
 */ __turbopack_context__.s([
    "addSseClient",
    ()=>addSseClient,
    "broadcastEvent",
    ()=>broadcastEvent,
    "sseClientCount",
    ()=>sseClientCount
]);
const g = globalThis;
function bus() {
    if (!g.__notifySseBus) {
        g.__notifySseBus = {
            seq: 0,
            clients: new Map()
        };
    }
    return g.__notifySseBus;
}
function addSseClient(send) {
    const b = bus();
    const id = ++b.seq;
    b.clients.set(id, {
        id,
        send
    });
    return ()=>{
        b.clients.delete(id);
    };
}
function broadcastEvent(event, data) {
    const b = bus();
    for (const [id, client] of b.clients){
        let alive = false;
        try {
            alive = client.send(event, data);
        } catch  {
            alive = false;
        }
        if (!alive) b.clients.delete(id);
    }
}
function sseClientCount() {
    return bus().clients.size;
}
}),
];

//# sourceMappingURL=%5Broot-of-the-server%5D__08qhpb0n70brj._.js.map