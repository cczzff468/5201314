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
"[externals]/next/dist/server/app-render/action-async-storage.external.js [external] (next/dist/server/app-render/action-async-storage.external.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/server/app-render/action-async-storage.external.js", () => require("next/dist/server/app-render/action-async-storage.external.js"));

module.exports = mod;
}),
"[externals]/next/dist/server/app-render/after-task-async-storage.external.js [external] (next/dist/server/app-render/after-task-async-storage.external.js, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/server/app-render/after-task-async-storage.external.js", () => require("next/dist/server/app-render/after-task-async-storage.external.js"));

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
"[project]/src/app/api/chat/route.ts [app-route] (ecmascript)", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.s([
    "POST",
    ()=>POST,
    "runtime",
    ()=>runtime
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/next/server.js [app-route] (ecmascript)");
;
const runtime = 'nodejs';
// ---------------- 校验与收窄工具（禁止 any：全部 unknown + 收窄） ----------------
function isValidMessages(value) {
    if (!Array.isArray(value) || value.length === 0) return false;
    return value.every((item)=>{
        if (typeof item !== 'object' || item === null) return false;
        const rec = item;
        if (rec.role !== 'user' && rec.role !== 'assistant' && rec.role !== 'system') return false;
        return typeof rec.content === 'string';
    });
}
/** v1.9.23 工具轮消息校验：允许 role:'tool' + tool_call_id；assistant 可带 tool_calls 且 content 可为空串 */ function isValidToolRoundMessages(value) {
    if (!Array.isArray(value) || value.length === 0) return false;
    return value.every((item)=>{
        if (typeof item !== 'object' || item === null) return false;
        const rec = item;
        if (rec.role !== 'user' && rec.role !== 'assistant' && rec.role !== 'system' && rec.role !== 'tool') return false;
        if (rec.role === 'tool') {
            return typeof rec.content === 'string' && typeof rec.tool_call_id === 'string';
        }
        if (rec.role === 'assistant' && rec.tool_calls !== undefined) {
            return rec.content === null || typeof rec.content === 'string';
        }
        return typeof rec.content === 'string';
    });
}
/** v1.9.23 工具定义收窄：只放行 type:function 且函数名/描述/参数形状合法的项
 *  （v2.4.2 上限 64→72：真机模式 22 网页 + 30 真机 + 8 系统级 + 10 矩阵扩展 = 62，留余量；
 *   v2.7 上限 76→92：+ MCP 扩展服务工具族 18 件（mcp-amap/luckin/didi…按开关动态注册）；
 *   v2.9 上限 92→128：+ v2.8 MCP 全家 21 件后网页模式 67 / 真机模式 88——92 已贴脸，
 *   再加 MCP 会静默截断（机主令「删除所有截断逻辑」）。128 为防御性上限（防恶意
 *   巨型 payload），正常路径（≤88+未来扩展）永不触顶；上游真报「工具过多」由客户端
 *   tool-routing 降级通道处理，服务端绝不截断。） */ function sanitizeTools(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    for (const item of value){
        if (out.length >= 128) break;
        if (typeof item !== 'object' || item === null) continue;
        const rec = item;
        const fn = rec.function;
        if (typeof fn !== 'object' || fn === null) continue;
        const name = fn.name;
        if (typeof name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)) continue;
        out.push({
            type: 'function',
            function: {
                name,
                description: typeof fn.description === 'string' ? fn.description : '',
                parameters: fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {
                    type: 'object',
                    properties: {}
                }
            }
        });
    }
    return out;
}
function extractConfig(value) {
    if (typeof value !== 'object' || value === null) return null;
    const raw = value;
    const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '';
    // 反代/中转接口可能无需 Key：只要求 baseUrl，apiKey 允许为空
    if (!baseUrl) return null;
    const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
    return {
        baseUrl,
        apiKey,
        model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : 'gpt-4o-mini',
        temperature: typeof raw.temperature === 'number' && raw.temperature >= 0 && raw.temperature <= 2 ? raw.temperature : 0.7,
        maxTokens: typeof raw.maxTokens === 'number' && Number.isFinite(raw.maxTokens) && raw.maxTokens > 0 ? Math.floor(raw.maxTokens) : 2048
    };
}
function pickContent(part) {
    if (typeof part !== 'object' || part === null) return '';
    const content = part.content;
    if (typeof content === 'string') return content;
    // 兼容多模态分段格式：content: [{ type: 'text', text: '...' }, ...]
    if (Array.isArray(content)) {
        return content.map((p)=>{
            if (p && typeof p === 'object') {
                const t = p.text;
                if (typeof t === 'string') return t;
            }
            return '';
        }).join('');
    }
    return '';
}
/** 从非流式 JSON 响应中提取回复文本（兼容多种网关返回结构） */ function extractNonStreamText(payload) {
    if (typeof payload === 'string') return payload;
    if (!payload || typeof payload !== 'object') return '';
    const obj = payload;
    const choices = Array.isArray(obj.choices) ? obj.choices : [];
    const first = choices[0];
    if (first && typeof first === 'object') {
        const rec = first;
        const fromMessage = pickContent(rec.message) || pickContent(rec.delta);
        if (fromMessage) return fromMessage;
        if (typeof rec.text === 'string') return rec.text;
    }
    // 部分简化网关：{ content: "..." } / ollama 风格 { response: "..." }
    if (typeof obj.content === 'string') return obj.content;
    if (typeof obj.response === 'string') return obj.response;
    return '';
}
/** 解析可能被错误标注 content-type 的 SSE 文本，返回拼接内容（无内容返回空串） */ function parseSseText(raw) {
    let acc = '';
    for (const line of raw.split('\n')){
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
            acc += extractDelta(JSON.parse(payload));
        } catch  {
        // 忽略无法解析的行
        }
    }
    return acc;
}
function extractDelta(chunk) {
    if (typeof chunk !== 'object' || chunk === null) return '';
    let choices = chunk.choices;
    // 兼容直接传入单个 choice 对象的调用方式
    if (!Array.isArray(choices)) {
        choices = [
            chunk
        ];
    }
    if (!Array.isArray(choices) || choices.length === 0) return '';
    const first = choices[0];
    if (typeof first !== 'object' || first === null) return '';
    const rec = first;
    return pickContent(rec.delta) || pickContent(rec.message);
}
/** baseUrl 归一化候选列表：兼容完整端点 / /v1 结尾 / 裸域名三种写法；自动修复 /v1/v1 重复版本段；裸域名额外提供无版本号备选 */ function buildChatCandidates(baseUrl) {
    const trimmed = baseUrl.trim().replace(/\/+$/, '').replace(/(\/v\d+)\/v\d+$/, '$1').replace(/(\/v\d+)\/v\d+(?=\/chat\/completions)/, '$1');
    if (trimmed.endsWith('/chat/completions')) return [
        trimmed
    ];
    if (/\/v\d+$/.test(trimmed)) return [
        `${trimmed}/chat/completions`
    ];
    return [
        `${trimmed}/v1/chat/completions`,
        `${trimmed}/chat/completions`
    ];
}
/** 私有/本机地址（云端服务器不可达，客户端应改用浏览器直连） */ function isPrivateHost(hostname) {
    const h = hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return true;
    if (/^10\./.test(h)) return true;
    if (/^192\.168\./.test(h)) return true;
    return /^172\.(1[6-9]|2\d|3[01])\./.test(h);
}
// ---------------- 上游代理（用户自己的 OpenAI 兼容接口） ----------------
function sseToTextStream(upstreamBody) {
    const encoder = new TextEncoder();
    return new ReadableStream({
        async start (controller) {
            const reader = upstreamBody.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            const pushText = (text)=>{
                if (!text) return;
                try {
                    controller.enqueue(encoder.encode(text));
                } catch  {
                // 客户端已断开：静默
                }
            };
            /** 处理一行 SSE，返回 true 表示收到 [DONE] */ const processLine = (line)=>{
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) return false;
                const payload = trimmed.slice(5).trim();
                if (!payload) return false;
                if (payload === '[DONE]') return true;
                try {
                    const chunk = JSON.parse(payload);
                    const choice = chunk.choices?.[0];
                    pushText(extractDelta(choice));
                } catch  {
                // 忽略无法解析的行
                }
                return false;
            };
            try {
                let doneFlag = false;
                for(;;){
                    const { done, value } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, {
                        stream: true
                    });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() ?? '';
                    for (const line of lines){
                        if (processLine(line)) {
                            doneFlag = true;
                            break;
                        }
                    }
                    if (doneFlag) break;
                }
                if (!doneFlag && buffer.trim()) processLine(buffer);
                try {
                    controller.close();
                } catch  {
                // 已关闭
                }
            } catch (err) {
                // 上游异常：把错误传播到下游 reader.read()，让客户端 streamOnce 外层 catch 捕获并展示错误；
                // 不再静默 close()，否则客户端会把「截断回复」当成完整回复落地
                try {
                    controller.error(err);
                } catch  {
                    // 已关闭/已取消：尽力传播
                    try {
                        controller.close();
                    } catch  {
                    // 已关闭
                    }
                }
            }
        },
        cancel () {
            void upstreamBody.cancel().catch(()=>undefined);
        }
    });
}
/** 从任意形态的错误体提取 message（{error:{message}} / {error:"..."} / {message}） */ function extractErrorMessage(payload) {
    if (!payload || typeof payload !== 'object') return '';
    const obj = payload;
    if (typeof obj.error === 'string') return obj.error;
    if (obj.error && typeof obj.error === 'object') {
        const msg = obj.error.message;
        if (typeof msg === 'string') return msg;
    }
    if (typeof obj.message === 'string') return obj.message;
    return '';
}
/** 从 400 错误响应提取 message（消费了响应体后重建响应供后续流程使用） */ async function read400Message(res) {
    const raw = await res.text().catch(()=>'');
    let msg = '';
    if (raw) {
        try {
            msg = extractErrorMessage(JSON.parse(raw));
        } catch  {
            msg = raw.slice(0, 160);
        }
    }
    // 响应体已被消费：重建一个等价响应供调用方继续读取
    const replay = new Response(raw, {
        status: 400,
        statusText: res.statusText,
        headers: {
            'Content-Type': res.headers.get('content-type') ?? 'application/json'
        }
    });
    return {
        msg,
        replay
    };
}
async function proxyToUpstream(config, messages) {
    const candidates = buildChatCandidates(config.baseUrl);
    const headers = {
        'Content-Type': 'application/json',
        ...config.apiKey ? {
            Authorization: `Bearer ${config.apiKey}`
        } : {}
    };
    // 参数兼容（拉模型成功但聊天失败的最常见原因）：
    // 新版 OpenAI 系模型（o1/o3/gpt-5 等）拒绝 max_tokens（要求 max_completion_tokens）、
    // 只支持默认温度。按上游 400 报错逐项调整后自动重试。
    let useMaxCompletion = false;
    let curTemperature = config.temperature;
    const makeBody = ()=>JSON.stringify({
            model: config.model,
            messages: messages.map((m)=>({
                    role: m.role,
                    content: m.content
                })),
            ...curTemperature === undefined ? {} : {
                temperature: curTemperature
            },
            ...useMaxCompletion ? {
                max_completion_tokens: config.maxTokens
            } : {
                max_tokens: config.maxTokens
            },
            stream: true
        });
    /** 对全部候选端点发一次请求；404 换下一个候选 */ const tryCandidates = async ()=>{
        let lastErr = null;
        for (const endpoint of candidates){
            try {
                const res = await fetch(endpoint, {
                    method: 'POST',
                    headers,
                    body: makeBody(),
                    signal: AbortSignal.timeout(60_000)
                });
                if (res.status === 404 && endpoint !== candidates[candidates.length - 1]) {
                    continue; // 路径不存在：尝试下一个候选端点
                }
                return {
                    res,
                    endpoint
                };
            } catch (err) {
                lastErr = err;
            }
        }
        return {
            endpoint: candidates[candidates.length - 1],
            err: lastErr
        };
    };
    /** 带参数兼容重试的首次请求：400 提示换参时重发（最多 2 次调整） */ const fetchWithCompat = async ()=>{
        for(let attempt = 0; attempt < 3; attempt++){
            const out = await tryCandidates();
            if (!out.res) return out;
            if (out.res.status === 400) {
                const { msg, replay } = await read400Message(out.res);
                if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg)) {
                    useMaxCompletion = true;
                    continue;
                }
                if (curTemperature !== undefined && /temperature/i.test(msg)) {
                    curTemperature = undefined;
                    continue;
                }
                // 无法再调整：返回重建的 400 响应，走下方统一错误处理
                return {
                    res: replay,
                    endpoint: out.endpoint
                };
            }
            return out;
        }
        // 理论不可达（attempt 上限内必返回）
        return {
            endpoint: candidates[candidates.length - 1]
        };
    };
    const first = await fetchWithCompat();
    if (!first.res) {
        const detail = first.err instanceof Error ? first.err.message : String(first.err ?? '');
        return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
            error: `无法连接到上游接口：${detail}（实际请求端点：${first.endpoint}）`,
            directOnly: true
        }, {
            status: 502
        });
    }
    const upstream = first.res;
    const contentType = upstream.headers.get('content-type') ?? '';
    // 标准流式响应：SSE 逐行解析
    if (upstream.ok && upstream.body && /text\/event-stream/i.test(contentType)) {
        return new Response(sseToTextStream(upstream.body), {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform'
            }
        });
    }
    if (!upstream.ok || !upstream.body) {
        let detail = '';
        try {
            detail = (await upstream.text()).slice(0, 300);
        } catch  {
        // 忽略读取失败
        }
        // 尽力从上游 JSON 错误体中提取 message
        let upstreamMsg = '';
        if (detail.startsWith('{')) {
            try {
                const parsed = JSON.parse(detail);
                if (parsed && typeof parsed === 'object') {
                    const errField = parsed.error;
                    if (typeof errField === 'string') upstreamMsg = errField;
                    else if (errField && typeof errField === 'object') {
                        const msg = errField.message;
                        if (typeof msg === 'string') upstreamMsg = msg;
                    }
                }
            } catch  {
            // 非 JSON，保留原文
            }
        }
        const REGION_BLOCKED = /country|region|territory|unsupported|blocked/i.test(upstreamMsg) || /unsupported_country/i.test(detail);
        let friendly;
        let directOnly = false;
        if (upstream.status === 401) {
            friendly = 'API Key 无效或未授权（401）';
        } else if (upstream.status === 403) {
            if (REGION_BLOCKED) {
                directOnly = true;
                friendly = `服务拒绝访问（403）：${upstreamMsg || '地区限制'} —— 该服务商对服务器所在地区限制，可尝试浏览器直连或换用国内 API（DeepSeek / Kimi / 智谱 等）`;
            } else {
                friendly = `服务拒绝访问（403）${upstreamMsg ? `：${upstreamMsg}` : ''}`;
            }
        } else if (upstream.status === 404) {
            friendly = '接口路径或模型不存在（404），请检查 API 地址与模型名';
        } else if (upstream.status === 429) {
            directOnly = true;
            friendly = '请求频率超限（429），请稍后再试';
        } else {
            friendly = upstreamMsg || detail || `上游接口返回 ${upstream.status}`;
        }
        return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
            error: friendly,
            ...directOnly ? {
                directOnly: true
            } : {}
        }, {
            status: 502
        });
    }
    // 非流式分支：很多反代/中转不支持 stream 参数，会直接返回完整 JSON 或纯文本
    const raw = await upstream.text();
    const trimmed = raw.trim();
    if (!trimmed) {
        return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
            error: '上游接口返回了空响应，请检查模型名是否正确或稍后重试'
        }, {
            status: 502
        });
    }
    // 个别网关把 SSE 标成 application/json：正文仍是 data: 行，按 SSE 解析
    if (trimmed.startsWith('data:')) {
        const text = parseSseText(trimmed);
        if (text) {
            return new Response(text, {
                headers: {
                    'Content-Type': 'text/plain; charset=utf-8',
                    'Cache-Control': 'no-cache, no-transform'
                }
            });
        }
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
            const payload = JSON.parse(trimmed);
            const text = extractNonStreamText(payload);
            if (text) {
                return new Response(text, {
                    headers: {
                        'Content-Type': 'text/plain; charset=utf-8',
                        'Cache-Control': 'no-cache, no-transform'
                    }
                });
            }
            // 200 却没有内容字段：尽力透出错误信息（部分网关用 200 包裹错误体）
            const errMsg = extractErrorMessage(payload);
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: errMsg || '上游返回了无法识别的 JSON 结构，请确认该接口为 OpenAI 兼容接口'
            }, {
                status: 502
            });
        } catch  {
        // JSON 解析失败：按纯文本透传
        }
    }
    return new Response(raw, {
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform'
        }
    });
}
// ---------------- v1.9.23 工具轮（Function Calling 非流式转发） ----------------
/**
 * 工具轮代理：非流式转发（stream:false + tools + tool_choice:auto），上游返回的
 * choices[0].message（含 tool_calls）以 { message } JSON 原样回给客户端。
 * - 消息映射：tool_calls / tool_call_id / name 透传上游（content 为 null 时传空串——
 *   部分兼容端点不接受 null content）；
 * - 参数兼容：与 proxyToUpstream 同款（max_completion_tokens / 温度按 400 报错换参重试）；
 * - 上游 400 且报错含 tools 相关字样 → 返回 { error, toolsUnsupported:true }（客户端
 *   记住该模型不支持，后续轮次直接走原流式，标记协议兜底）。
 */ async function proxyToolRound(config, messages, tools, toolChoice = 'auto') {
    const candidates = buildChatCandidates(config.baseUrl);
    const headers = {
        'Content-Type': 'application/json',
        ...config.apiKey ? {
            Authorization: `Bearer ${config.apiKey}`
        } : {}
    };
    const mapped = messages.map((m)=>({
            role: m.role,
            content: m.content ?? '',
            ...m.tool_calls !== undefined ? {
                tool_calls: m.tool_calls
            } : {},
            ...m.tool_call_id ? {
                tool_call_id: m.tool_call_id
            } : {},
            ...m.name ? {
                name: m.name
            } : {}
        }));
    let useMaxCompletion = false;
    let curTemperature = config.temperature;
    // v6.0 代码级意图硬路由：toolChoice 可为指定函数名（OpenAI 口径
    // {type:'function',function:{name}}）——硬路由首轮锁定链路；上游不支持时
    // 退回 required（首轮单工具数组下 required 同样锁定），再退回 auto。
    let curChoice = toolChoice;
    const makeBody = (withTools)=>JSON.stringify({
            model: config.model,
            messages: mapped,
            ...withTools && tools.length > 0 ? {
                tools,
                tool_choice: curChoice
            } : {},
            ...curTemperature === undefined ? {} : {
                temperature: curTemperature
            },
            ...useMaxCompletion ? {
                max_completion_tokens: config.maxTokens
            } : {
                max_tokens: config.maxTokens
            },
            stream: false
        });
    const read400 = async (res)=>{
        try {
            return (await res.text()).slice(0, 500);
        } catch  {
            return '';
        }
    };
    for(let attempt = 0; attempt < 3; attempt++){
        let res = null;
        let endpoint = candidates[0];
        let lastErr = null;
        for (const ep of candidates){
            endpoint = ep;
            try {
                const r = await fetch(ep, {
                    method: 'POST',
                    headers,
                    body: makeBody(true),
                    signal: AbortSignal.timeout(110_000)
                });
                if (r.status === 404 && ep !== candidates[candidates.length - 1]) continue;
                res = r;
                break;
            } catch (err) {
                lastErr = err;
            }
        }
        if (!res) {
            const detail = lastErr instanceof Error ? lastErr.message : String(lastErr ?? '');
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: `无法连接到上游接口：${detail}（实际请求端点：${endpoint}）`,
                directOnly: true
            }, {
                status: 502
            });
        }
        if (res.status === 400) {
            const msg = await read400(res);
            if (!useMaxCompletion && /max_completion_tokens|unsupported parameter.{0,40}max_tokens/i.test(msg)) {
                useMaxCompletion = true;
                continue;
            }
            if (curTemperature !== undefined && /temperature/i.test(msg)) {
                curTemperature = undefined;
                continue;
            }
            // v1.9.31：上游不支持 tool_choice:'required' → 退回 auto 重试（不影响支持的标准端点）；
            // v6.0：指定函数名（硬路由）不被支持 → 先退 required（单工具数组下同样锁定链路），
            // required 再不被支持 → 退 auto
            if (typeof curChoice === 'object' && /tool_choice/i.test(msg)) {
                curChoice = 'required';
                continue;
            }
            if (curChoice === 'required' && /tool_choice/i.test(msg)) {
                curChoice = 'auto';
                continue;
            }
            if (/tool|function.?call/i.test(msg)) {
                // 上游不支持 tools 参数：告知客户端降级（本轮起 30 分钟内不再尝试）
                return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                    error: `该接口不支持工具调用（tools）：${msg.slice(0, 160)}`,
                    toolsUnsupported: true
                }, {
                    status: 400
                });
            }
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: `上游拒绝请求（400）：${msg.slice(0, 200)}`
            }, {
                status: 400
            });
        }
        if (!res.ok) {
            const msg = await read400(res);
            // 内网地址代理必然失败的场景由上游主路径处理；这里统一回传错误详情
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: `上游返回 ${res.status}：${msg.slice(0, 200)}`
            }, {
                status: res.status
            });
        }
        // 成功：解析上游 JSON，抽出 choices[0].message 回传
        try {
            const data = await res.json();
            const message = data && typeof data === 'object' ? data.choices?.[0]?.message ?? null : null;
            if (!message) {
                return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                    error: '上游返回里没有 choices[0].message'
                }, {
                    status: 502
                });
            }
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                message,
                endpoint
            });
        } catch  {
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: '上游返回不是合法 JSON'
            }, {
                status: 502
            });
        }
    }
    return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
        error: '工具轮参数兼容重试用尽'
    }, {
        status: 502
    });
}
// ---------------- 配置引导错误（v82：内置模型已移除，未配置时统一提示） ----------------
const NOT_CONFIGURED_MSG = '还没有配置 AI 接口：请先到「设置 › API 配置」填写 OpenAI 兼容的 API 地址与 API Key（配置后即可正常聊天）';
function notConfiguredResponse() {
    return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
        error: NOT_CONFIGURED_MSG
    }, {
        status: 502
    });
}
// ---------------- v6.0 上下文裁剪（字符预算制·机主令「聊天记录不要有上限」） ----------------
/**
 * 历史消息按「条数安全网 + 字符预算」裁剪：
 * - 条数 ≤ maxCount 且总字符 ≤ budget：全量透传（等效无上限——正常会话永远不会触发裁剪）；
 * - 超预算：保首条 system（人设+世界书+记忆，丢了 AI 就失忆）+ 从最新往回收，
 *   收满预算为止，更旧的丢弃（旧版 40 条硬裁会把长会话记忆拦腰砍断的根修）；
 * - 首条非 system：纯按尾部预算裁剪。
 */ function msgSizeOf(m) {
    let n = typeof m.content === 'string' ? m.content.length : 0;
    if (Array.isArray(m.tool_calls)) {
        for (const c of m.tool_calls){
            try {
                n += (JSON.stringify(c) ?? '').length;
            } catch  {
            /* ignore */ }
        }
    }
    return n;
}
function trimHistoryWithBudget(msgs, maxCount, budget) {
    if (msgs.length <= maxCount && msgs.reduce((acc, m)=>acc + msgSizeOf(m), 0) <= budget) return msgs;
    const hasHeadSystem = msgs[0]?.role === 'system';
    const head = hasHeadSystem ? [
        msgs[0]
    ] : [];
    const rest = hasHeadSystem ? msgs.slice(1) : msgs;
    const kept = [];
    let used = head.reduce((acc, m)=>acc + msgSizeOf(m), 0);
    for(let i = rest.length - 1; i >= 0; i--){
        const sz = msgSizeOf(rest[i]);
        if (kept.length >= maxCount || used + sz > budget) break;
        kept.unshift(rest[i]);
        used += sz;
    }
    return [
        ...head,
        ...kept
    ];
}
async function POST(req) {
    let body;
    try {
        body = await req.json();
    } catch  {
        return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
            error: '请求体必须是合法的 JSON'
        }, {
            status: 400
        });
    }
    const root = typeof body === 'object' && body !== null ? body : {};
    // v1.9.31 致命 bug 修复：工具轮消息含 role:'tool'/tool_calls（合法形态），但下方通用
    // 校验只认 user/assistant/system —— 第二轮起的 FC 请求（带工具结果）全部被 400 秒拒，
    // 回退流式后模型只能嘴上收尾（机主实测症状：「只打开了 QQ，没有后续操作」的元凶）。
    // toolMode 请求改走工具轮专用校验（允许 role:'tool' + tool_call_id），流式路径照旧。
    if (root.toolMode === true) {
        if (!isValidToolRoundMessages(root.messages)) {
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: 'toolMode 下 messages 不合法（role:"tool" 需要 tool_call_id；assistant.tool_calls 消息 content 可为空）'
            }, {
                status: 400
            });
        }
    } else if (!isValidMessages(root.messages)) {
        return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
            error: 'messages 不能为空，且每条消息必须包含合法的 role 与 content'
        }, {
            status: 400
        });
    }
    // 上下文裁剪（v6.0 机主令「聊天记录不要有上限」：40 条硬裁 → 字符预算制 200 条安全网）：
    // 保留首条 system（人设 + 世界书 + 记忆块）+ 尽量多的尾部消息——条数安全网 200 条内
    // 全量透传（等效无上限），超出后按字符预算（约 10 万字符 ≈ 常见模型 25k~40k token）
    // 从最旧的一条开始丢弃，直到装得下；首条非 system 时仍只走尾部裁剪。
    // 避免旧版 App 传入 >40 条时直接 slice(-40) 裁掉首条 system 导致 AI 失忆的问题保留。
    const allMsgs = root.messages;
    const messages = trimHistoryWithBudget(allMsgs, 200, 100_000);
    // v82：root.temperature（原 SDK 兜底透传用）已随内置模型移除；上游温度走 config.temperature
    // forceSdk：前端在代理 + 浏览器直连都失败后的最终兜底请求（v82：内置模型已移除，
    // 语义变为直接返回配置引导，前端会把它作为最终错误展示）
    if (root.forceSdk === true) {
        return notConfiguredResponse();
    }
    const config = extractConfig(root.config);
    if (!config) {
        // v82：未配置直接返回引导（不再内置模型免配置聊天）
        return notConfiguredResponse();
    }
    // v1.9.23 Function Calling 工具轮：非流式转发（tools + tool_calls 透传）。
    // 校验失败回 400（客户端按普通失败回退流式，不打断聊天）。
    if (root.toolMode === true) {
        if (!isValidToolRoundMessages(root.messages)) {
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: 'toolMode 下 messages 不合法（role:"tool" 需要 tool_call_id；assistant.tool_calls 消息 content 可为空）'
            }, {
                status: 400
            });
        }
        const tools = sanitizeTools(root.tools);
        // v2.9 常驻日志（与客户端 fcRequest 同格式）：服务端透传上游前的最终工具清单——
        // 客户端注入 88 个而这里只剩 3 个 = 中途被截断（永不发生：无截断逻辑，仅防御上限 128）
        if (tools.length > 0) {
            console.log(`[tools] 服务端透传 数量: ${tools.length} 字符数: ${JSON.stringify(tools).length} 清单: ${tools.map((t)=>t.function?.name ?? '').join(',')}`);
        }
        // v1.9.31：空 tools 的 toolMode 请求 = 工具轮的「最终汇报轮」（客户端 runPhoneToolRound
        // 收尾用 fcRequest(convo, [], config) 请求纯文字总结）——此前被 400 秒拒，导致
        // 「TA 没说话，只是安静地摆弄了一会儿你的手机」兜底文案常年顶包。放行：不带 tools
        // 直接向上游要一轮非流式纯文字回复（proxyToolRound 的 makeBody 对空 tools 自然省略
        // tools/tool_choice 字段）。
        if (tools.length === 0 && !Array.isArray(root.messages)) {
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: 'toolMode 下 messages 不合法'
            }, {
                status: 400
            });
        }
        // 上下文裁剪（与流式同款：v6.0 字符预算制——工具轮预算略宽，工具定义/结果本身占 token）
        // + 工具轮特例：截断后不得以孤儿 role:"tool" 开头——
        // 逐个丢弃开头失去配对的 tool 消息，直到首条不再是 tool（上游 400 会拒绝孤儿）
        const toolAll = root.messages;
        let toolMsgs = trimHistoryWithBudget(toolAll, 200, 120_000);
        while(toolMsgs.length > 0 && toolMsgs[0].role === 'tool')toolMsgs = toolMsgs.slice(1);
        // v1.9.31 Agentic 强制器：客户端可传 toolChoice='required'（模型必调一个工具）——
        // 弱 FC 模型在 auto 下只会嘴上计划不动手，required 轮逼它真的调。非法值回落 auto。
        // v6.0 代码级意图硬路由：toolChoice 也可为 {type:'function',function:{name}}（指定
        // 函数名——硬路由首轮锁定链路，AI 无权选其他工具）。
        const rawChoice = root.toolChoice;
        let toolChoice = 'auto';
        if (rawChoice === 'required' || rawChoice === 'auto') toolChoice = rawChoice;
        else if (rawChoice && typeof rawChoice === 'object' && rawChoice.type === 'function' && typeof rawChoice.function?.name === 'string' && rawChoice.function.name) {
            toolChoice = {
                type: 'function',
                function: {
                    name: rawChoice.function.name
                }
            };
        }
        return proxyToolRound(config, toolMsgs, tools, toolChoice);
    }
    // 内网地址：云端服务器必然不可达，返回 directOnly 标记让客户端改用浏览器直连
    try {
        if (isPrivateHost(new URL(config.baseUrl).hostname)) {
            return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
                error: '该地址位于局域网/本机，云端服务器无法访问，已改用浏览器直连',
                directOnly: true
            }, {
                status: 502
            });
        }
    } catch  {
    // URL 解析失败走正常流程
    }
    try {
        const res = await proxyToUpstream(config, messages);
        // 上游成功：原样透传
        if (res.status < 400) return res;
        // directOnly（内网地址 / 403 地区限制 / 429）：交给前端先试浏览器直连，
        // 直连失败后前端会再发 forceSdk 请求兜底 —— 这里保持原响应语义
        let directOnly = false;
        try {
            const data = await res.clone().json();
            if (data && typeof data === 'object') {
                directOnly = data.directOnly === true;
            }
        } catch  {
        // 非 JSON 错误体按非 directOnly 处理
        }
        if (directOnly) return res;
        // 其余上游失败（连接失败 / 401 / 404 / 空响应 / 5xx）：直接透传真实错误
        // （v82：内置模型兜底已移除，保留原响应让前端看到真实原因）
        return res;
    } catch (err) {
        const detail = err instanceof Error && err.message ? err.message : '未知错误';
        return __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$next$2f$server$2e$js__$5b$app$2d$route$5d$__$28$ecmascript$29$__["NextResponse"].json({
            error: `AI 服务暂时不可用：${detail}`
        }, {
            status: 500
        });
    }
}
}),
];

//# sourceMappingURL=%5Broot-of-the-server%5D__0ha-tdq8ciior._.js.map