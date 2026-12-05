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
"[project]/src/app/api/notify/stream/route.ts [app-route] (ecmascript)", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.s([
    "GET",
    ()=>GET,
    "dynamic",
    ()=>dynamic
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$server$2f$notify$2d$bus$2e$ts__$5b$app$2d$route$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/src/lib/server/notify-bus.ts [app-route] (ecmascript)");
;
const dynamic = 'force-dynamic';
const HEARTBEAT_MS = 25_000;
async function GET() {
    const enc = new TextEncoder();
    let ctrl = null;
    let heartbeat = null;
    const writer = {
        write: (chunk)=>{
            if (!ctrl) return false;
            try {
                ctrl.enqueue(enc.encode(chunk));
                return true;
            } catch  {
                return false;
            }
        }
    };
    const cleanup = ()=>{
        (0, __TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$server$2f$notify$2d$bus$2e$ts__$5b$app$2d$route$5d$__$28$ecmascript$29$__["removeSseClient"])(writer);
        if (heartbeat !== null) {
            clearInterval(heartbeat);
            heartbeat = null;
        }
    };
    const stream = new ReadableStream({
        start (c) {
            ctrl = c;
            (0, __TURBOPACK__imported__module__$5b$project$5d2f$src$2f$lib$2f$server$2f$notify$2d$bus$2e$ts__$5b$app$2d$route$5d$__$28$ecmascript$29$__["addSseClient"])(writer);
            writer.write(': connect\n\n');
            heartbeat = setInterval(()=>{
                if (!writer.write(': ping\n\n')) cleanup();
            }, HEARTBEAT_MS);
        },
        cancel () {
            cleanup();
        }
    });
    return new Response(stream, {
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no'
        }
    });
}
}),
"[project]/src/lib/server/notify-bus.ts [app-route] (ecmascript)", ((__turbopack_context__) => {
"use strict";

/**
 * 通知 SSE 总线（v57 通知系统——服务端广播通道）：
 *
 * - `/api/notify/stream`（GET，SSE 长连接）把每个连接的写入器注册到这里；
 * - `/api/notify/push`（POST）把通知载荷广播给所有在线连接；
 * - 客户端收到事件后经 Service Worker registration.showNotification() 弹系统通知，
 *   通知内容动态携带角色头像（复合图标 dataURL）、角色名字（title）、App 图标（badge）。
 *
 * 状态挂 globalThis（HMR/路由模块热替换后同一实例存活，连接不丢）；
 * 写失败的连接惰性剔除（下个心跳/广播时自然清掉）。
 */ __turbopack_context__.s([
    "addSseClient",
    ()=>addSseClient,
    "broadcastSseEvent",
    ()=>broadcastSseEvent,
    "removeSseClient",
    ()=>removeSseClient,
    "sseClientCount",
    ()=>sseClientCount
]);
const g = globalThis;
const clients = g.__notifySseClients ??= new Set();
function addSseClient(w) {
    clients.add(w);
}
function removeSseClient(w) {
    clients.delete(w);
}
function sseClientCount() {
    return clients.size;
}
function broadcastSseEvent(payload) {
    const data = `data: ${JSON.stringify(payload)}\n\n`;
    let delivered = 0;
    for (const w of [
        ...clients
    ]){
        if (w.write(data)) delivered += 1;
        else clients.delete(w);
    }
    return delivered;
}
}),
];

//# sourceMappingURL=%5Broot-of-the-server%5D__1-e22xm2q2wby._.js.map