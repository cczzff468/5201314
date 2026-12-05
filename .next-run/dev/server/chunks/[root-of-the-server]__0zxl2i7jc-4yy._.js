module.exports = [
"[externals]/child_process [external] (child_process, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("child_process", () => require("child_process"));

module.exports = mod;
}),
"[externals]/node:dns [external] (node:dns, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("node:dns", () => require("node:dns"));

module.exports = mod;
}),
"[externals]/node:net [external] (node:net, cjs)", ((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("node:net", () => require("node:net"));

module.exports = mod;
}),
"[project]/src/instrumentation-node.ts [instrumentation] (ecmascript)", ((__turbopack_context__) => {
"use strict";

__turbopack_context__.s([
    "register",
    ()=>register
]);
/**
 * Node.js runtime 专属 instrumentation 逻辑。
 *
 * 仅在 NEXT_RUNTIME === 'nodejs' 时由 src/instrumentation.ts 动态加载，
 * Turbopack 会按运行时常量裁剪，不会进入 Edge 产物，因此可以放心
 * 静态 import child_process / node:net / node:dns（不触发 Edge Runtime 警告）。
 *
 * 作用一（外连网络修复）：解决「拉取模型能成功、测试连接/聊天却连不上」的服务端抖动——
 *   沙箱没有 IPv6 路由（ENETUNREACH），而 Cloudflare 等双栈域名同时返回 A/AAAA 记录；
 *   Node 20+ 默认开启 Happy Eyeballs（autoSelectFamily）以 250ms 窗口竞速各地址，
 *   沙箱到 Cloudflare 的 IPv4 握手约 270-320ms > 250ms 窗口，竞速逻辑在
 *   「首个地址慢但可通 + IPv6 立即不可达」的组合下直接抛 AggregateError[ETIMEDOUT]，
 *   表现为 fetch failed（~500ms 快速失败、随机 ~30% 成功率）。
 *   修复：ipv4first 解析顺序 + 关闭竞速改顺序连接（IPv4 ~300ms 稳定可通），
 *   另加一层 fetch 网络级自动重试（仅公网 http(s) 请求、仅瞬态错误、最多 2 次重试）。
 *
 * 作用二（守护链路）：从「容器启动树」成员（本 Next server 进程）内部拉起 ncm-keeper
 *   守护脚本，让 netease-api（网易云 API，端口 3010）常驻不被回收：
 *
 *       Next server(启动树) → instrumentation.register()
 *         → ncm-keeper.sh（守护 3010，PID 单实例）
 *           → node index.js（netease-api）
 *             → next-keeper.sh（守护 3000，PID 单实例，index.js 内置拉起）
 *
 * 背景：Bash 工具调用产生的后台进程会在调用结束后被沙箱回收；
 *       只有启动树（tini → start.sh → bun run dev → Next）内的进程能常驻。
 *
 * 幂等性：ncm-keeper / next-keeper 各自带 PID 文件单实例守卫；fetch 包装带符号标记，
 *         dev 模式下 register() 多次执行也不会叠加包装。
 */ var __TURBOPACK__imported__module__$5b$externals$5d2f$child_process__$5b$external$5d$__$28$child_process$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/child_process [external] (child_process, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$node$3a$dns__$5b$external$5d$__$28$node$3a$dns$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/node:dns [external] (node:dns, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$node$3a$net__$5b$external$5d$__$28$node$3a$net$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/node:net [external] (node:net, cjs)");
;
;
;
/* ================= 外连网络修复 ================= */ const RETRY_WRAP = Symbol.for('aiphone.robust-fetch');
/** 是否公网 http(s) 地址（相对路径 / localhost / 内网不重试，保持原语义与低延迟） */ function isExternalHttpUrl(input) {
    try {
        const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url ?? '';
        if (!/^https?:\/\//i.test(href)) return false;
        const host = new URL(href).hostname.toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) return false;
        if (/^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
        return true;
    } catch  {
        return false;
    }
}
/** 瞬态网络错误（连接重置/超时/DNS 抖动）：重发同一请求大概率成功 */ function isTransientNetworkError(err) {
    if (!(err instanceof Error)) return false;
    // 主动取消 / 整体超时由调用方信号控制，不在此重试（信号已 aborted 时外层也会跳过）
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return false;
    const cause = err.cause;
    const msg = `${err.message} ${cause instanceof Error ? cause.message : String(cause ?? '')}`;
    // ENOTFOUND（域名写错）不重试：多为永久错误，快速把错误交还用户
    return /fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|AggregateError/i.test(msg);
}
/** body 可安全重发（流式 body 无法重复消费，直接放行不重试） */ function hasRetryableBody(init) {
    if (!init || init.body == null) return true;
    const b = init.body;
    return typeof b === 'string' || b instanceof URLSearchParams || b instanceof ArrayBuffer || typeof Blob !== 'undefined' && b instanceof Blob;
}
/** 安装幂等的健壮 fetch（ipv4first + 顺序连接 + 瞬态错误自动重试） */ function installRobustFetch() {
    const current = globalThis.fetch;
    if (current?.[RETRY_WRAP]) return;
    const raw = current;
    const robust = async (input, init)=>{
        if (!isExternalHttpUrl(input) || !hasRetryableBody(init)) {
            return raw(input, init);
        }
        const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
        let lastErr;
        for(let attempt = 0; attempt < 3; attempt++){
            try {
                return await raw(input, init);
            } catch (err) {
                lastErr = err;
                if (signal?.aborted) throw err; // 调用方主动取消：立即上抛
                if (!isTransientNetworkError(err)) throw err; // 非瞬态网络错误：原样上抛
                if (attempt === 2) break;
                await new Promise((r)=>setTimeout(r, 400 * (attempt + 1)));
            }
        }
        throw lastErr;
    };
    robust[RETRY_WRAP] = true;
    globalThis.fetch = robust;
    console.log('[instrumentation] robust fetch installed (ipv4first, no happy-eyeballs race, retry x2)');
}
/* ================= 守护链路 + 预览提速：首页自预热 ================= */ /**
 * dev server 就绪后自我请求首页，预热 Turbopack 编译。
 *
 * 背景：平台会在整点附近重启 dev server（全进程链更换），重启后首位访客要付
 * 全量冷编译等待（1~3s 白屏）。这里在 instrumentation（启动树内、随 dev server
 * 每次重启都会重跑）里轮询首页直至 200 —— 编译发生在无人访问的窗口，用户
 * 到达时直接命中 Turbopack FS 缓存内的编译产物。
 *
 * fire-and-forget：不 await，不阻塞 register() / server 启动；请求走 127.0.0.1
 * 不经过外网网关，robust-fetch 包装对 localhost 不生效（保持直连低延迟）。
 */ async function warmHomePage() {
    const port = process.env.PORT || '3000';
    const url = `http://127.0.0.1:${port}/`;
    for(let i = 0; i < 45; i++){
        try {
            const res = await fetch(url, {
                cache: 'no-store'
            });
            if (res.ok) {
                console.log(`[instrumentation] home warmed (try ${i + 1})`);
                return;
            }
        } catch  {
        /* server 尚未监听，继续等 */ }
        await new Promise((r)=>setTimeout(r, 2000));
    }
    console.warn('[instrumentation] home warm-up failed after 45 tries');
}
async function register() {
    try {
        // 1) 外连网络修复：IPv4 优先解析 + 关闭 250ms 竞速（顺序连接）
        __TURBOPACK__imported__module__$5b$externals$5d2f$node$3a$dns__$5b$external$5d$__$28$node$3a$dns$2c$__cjs$29$__["default"].setDefaultResultOrder('ipv4first');
        __TURBOPACK__imported__module__$5b$externals$5d2f$node$3a$net__$5b$external$5d$__$28$node$3a$net$2c$__cjs$29$__["default"].setDefaultAutoSelectFamily(false);
        installRobustFetch();
    } catch (e) {
        console.error('[instrumentation] network fix failed:', e);
    }
    try {
        // 2) 拉起 mini-service 守护链——音乐 API（netease 3010 / qqmusic 3011 / kugou 3012）
        //    + v2.5.2 IM 全链（内置网关 3100 / weixin 3120 / qqbot 3130 / llm-proxy 3030；v2.5.8 删企微 3140）。
        //    平台整点附近会重启 dev server（全进程链更换）——instrumentation 随每次重启重跑，
        //    keeper 各带 PID 单实例守卫（幂等），IM 服务掉线后由 keeper 秒级拉回，浏览器侧
        //    不再出现「网关启动失败(502)」（3100 无进程时 Caddy 转发落空的 502）。
        //    Railway 等容器部署跳过：entrypoint 已直接起 netease-api 进程，
        //    且本脚本硬编码沙箱路径 /home/z/my-project（RAILWAY_SERVICE_ID 由平台自动注入）
        const keeperJobs = [
            [
                'netease-api',
                'ncm-keeper.sh'
            ],
            [
                'qqmusic-api',
                'qq-keeper.sh'
            ],
            [
                'kugou-api',
                'kg-keeper.sh'
            ],
            [
                'im-gateway',
                'im-keeper.sh'
            ],
            [
                'llm-proxy',
                'llm-keeper.sh'
            ],
            [
                '.',
                'im-channels-keeper.sh'
            ]
        ];
        if (!process.env.RAILWAY_SERVICE_ID) {
            for (const [dir, script] of keeperJobs){
                try {
                    const fs = await __turbopack_context__.A("[externals]/node:fs [external] (node:fs, cjs, async loader)");
                    const svc = `/home/z/my-project/mini-services/${dir}`;
                    if (!fs.existsSync(`${svc}/${script}`)) continue;
                    const child = (0, __TURBOPACK__imported__module__$5b$externals$5d2f$child_process__$5b$external$5d$__$28$child_process$2c$__cjs$29$__["spawn"])('bash', [
                        `${svc}/${script}`
                    ], {
                        cwd: svc,
                        detached: true,
                        stdio: 'ignore'
                    });
                    child.unref();
                    console.log(`[instrumentation] ${script} spawned pid=${child.pid}`);
                } catch (e) {
                    console.error(`[instrumentation] spawn ${script} failed:`, e);
                }
            }
        } else {
            console.log('[instrumentation] container runtime detected, music keepers skipped');
        }
    } catch (e) {
        console.error('[instrumentation] spawn music keepers failed:', e);
    }
    // 3) 首页自预热（v80 预览提速；不阻塞启动）
    void warmHomePage();
}
}),
];

//# sourceMappingURL=%5Broot-of-the-server%5D__0zxl2i7jc-4yy._.js.map