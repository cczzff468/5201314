/**
 * 内置 IM 网关（mini-service，端口 3100）—— QQ 官方 WebSocket 长连接 + 微信 iLink 7×24 自动回复。
 * （v32 QQ 通道恢复：机主令「接入真机QQ功能怎么没有了，再添加上」——QQ WS 传输层
 *  自 git 历史全量回迁，sources.ts 云端核心的 QQ 人设/表情包/语音条/引用/历史链路
 *  一直在，本层补回后真机 QQ 恢复 7×24 在线。）
 *
 * 为什么是它（v7 产品方向：免费 · 免部署 · 免配置）：
 * - QQ：q.qq.com 官方「事件订阅」两种模式之一是 WebSocket（不依赖公网服务器，出站长连接，
 *   连 api.bot.qq.com 网关）——彻底不需要在控制台配置任何回调地址（Webhook 模式才需要，
 *   且 Webhook 回调被 QQ 平台限制境内可达出口，Supabase 境外函数 URL 被拒是用户实测踩过的坑）。
 * - 微信：iLink Bot 通道是 getupdates 长轮询——网关 7×24 挂着循环，网页/浏览器关了 TA 也在线，
 *   聊天历史回写用户自己的 Supabase（手机 App「拉取云端聊天记录」原样可用）。
 * - 配置中心仍是用户自己的 Supabase 私有桶（wx-cloud/config.json 运行包）：手机 App 接入/
 *   换绑/改 API 设置后自动重推运行包，本网关 60 秒内跟上（loadConfig 缓存 60s）。
 *
 * 核心逻辑单一事实来源：src/lib/ios/wx-cloud/sources.ts 的 WX_CLOUD_CORE（与 Supabase Edge
 * Function / Node 容器共用同一份：LLM 人设回复、表情包/语音条、微信游标去重、QQ 历史回写；
 * v16：QQ 语音条标记强制发送 + 主动消息站内驱动（send-active）+ 生图下线）。
 * 启动时把 WX_CLOUD_CORE + 连接变量物化成 core.gen.N.mjs 动态 import（换连接 = 重新物化）。
 *
 * HTTP（经 Caddy 网关：浏览器 fetch /api/im-gateway?XTransformPort=3100）：
 * - POST {op:'start', supaUrl, supaKey, secret} → 启动（幂等：同 ref 已在跑则只刷新）
 * - POST {op:'stop'} → 停止（关 WS + 停微信循环）
 * - GET  → 状态 JSON（QQ WS 会话 / 微信循环 / 回复计数）
 *
 * v26 重复回复风暴根修（用户实测：真机一条消息被回五六遍）：bun --hot 热重载重新执行
 * 本模块（启动自恢复 → 新 wxLoop + 新 QQ WS），但旧代循环/旧 socket 因闭包引用旧模块的
 * rt（gen 还是 1）永远不退出——每改一次 sources.ts / index.ts 就泄漏一代，进程内同时
 * 活着 6~8 条 QQ WS 会话 + 多路微信 getupdates 轮询（实测 ss 可见 7 条同网关 IP 连接），
 * 每路都独立收同一条消息、各自调 LLM、各自发送 → 「一条消息回五六遍」。根治：模块加载
 * 时先拆上一代（全局槽位登记本代拆除函数：旧 rt.gen=-1 让旧 wxLoop 退出、旧帧处理/
 * 重连用 wantClose 停掉、旧 socket 全关）+ WebSocket 全局注册表兜底。
 */

import { writeFileSync, readdirSync, unlinkSync, readFileSync, appendFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { WX_CLOUD_CORE } from '../../src/lib/ios/wx-cloud/sources';
import { BUILTIN_PACK_STICKERS, stickerPackCdnUrl } from '../../src/lib/ios/sticker-packs';
// v2.5.8 入站图片落盘（真机发的图在网站聊天界面显示真图）：/im-img 端点用同一套落盘逻辑
import { saveInboundImage } from '../_shared/im-img';
// v31 引擎健康快照（statusJson 输出 engine 段——llmModel/llmReady 供客户端漂移自愈）
import { engineSnapshot } from '../_shared/reply-engine';

// ---------------- v30 网关日志落盘 ----------------

/** 云端核心（materializeCore 物化的 WX_CLOUD_CORE）与网关自身的运行日志统一追加到
 *  /tmp/im-gateway.log（im-keeper.sh 同路径）——排查「真机只发一条 / 后段被吞 / 接入不回」
 *  不再只能靠 local-wx-history.json 事后推断。文件超 2MB 截断重写（防无限膨胀）。 */
const GW_LOG_FILE = '/tmp/im-gateway.log';
function glog(msg: string): void {
  const line = `${new Date().toISOString()} ${msg}\n`;
  try {
    try {
      const st = statSync(GW_LOG_FILE);
      if (st.size > 2 * 1024 * 1024) {
        writeFileSync(GW_LOG_FILE, line);
        return;
      }
    } catch {
      /* 文件还不存在 */
    }
    appendFileSync(GW_LOG_FILE, line);
  } catch {
    /* 磁盘问题不影响主流程 */
  }
  // 注意：不再 console.log——keeper（bun run dev >> /tmp/im-gateway.log）已把 stdout 重定向
  // 到同一文件，重复打印会出现双行；文件是唯一事实源。
}
(globalThis as Record<string, unknown>).__GW_CORE_LOG = (m: unknown) => glog('[gw-core] ' + String(m));

// ---------------- v18 本地表情包全量注入（真机表情包根修） ----------------
// 用户 Supabase Storage 被 402 受限 / emoticons.json 停在旧版时，网关通道的表情解析
// 不再依赖云端文件：启动时把站内 public/stickers 四套大贴纸包读成 dataUrl 随物化注入
// （LOCAL_EMOTICONS_INJECT），核心 loadWxEmoticons / QQ emo 清单与它合并——本地优先。
// BUILTIN_PACK_STICKERS 是纯静态注册表（id + 意思 + 相对路径），与站内人设清单同源。

let localEmoticonsCache: Array<{ name: string; id: string; dataUrl: string; url: string }> | null = null;

function buildLocalEmoticons(): Array<{ name: string; id: string; dataUrl: string; url: string }> {
  if (localEmoticonsCache) return localEmoticonsCache;
  const out: Array<{ name: string; id: string; dataUrl: string; url: string }> = [];
  const publicRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');
  for (const s of BUILTIN_PACK_STICKERS) {
    try {
      const rel = String(s.url || '').replace(/^\/+/, '');
      if (!rel) continue;
      const buf = readFileSync(join(publicRoot, rel));
      const mime = /\.gif$/i.test(rel) ? 'image/gif' : /\.png$/i.test(rel) ? 'image/png' : 'image/webp';
      const name = (s.meaning || '').trim().split(/[，,。.、\s]/)[0].slice(0, 12) || s.id;
      // v19：附带公网 CDN URL（jsdelivr——QQ 官方 v2 files 接口 url 制，内置包直发零托管）
      out.push({ name, id: s.id, dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64'), url: stickerPackCdnUrl(s.url) });
    } catch {
      /* 单张读不到跳过（资产变动/清理中）：剩余的照常注入 */
    }
  }
  localEmoticonsCache = out;
  console.log('[im-gateway] 本地表情包注入：', out.length, '张（含 CDN URL，网关通道真机表情不依赖云端 Storage）');
  return out;
}

/** v19 内置大贴纸包 id → 公网 CDN URL 表（物化注入 LOCAL_STICKER_URLS：QQ 富媒体 url 制） */
function buildLocalStickerUrls(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of BUILTIN_PACK_STICKERS) {
    const u = stickerPackCdnUrl(String(s.url || ''));
    if (s.id && u) out[s.id] = u;
  }
  return out;
}

// ---------------- v13 本地 TTS（QQ 语音条零配置合成：z-ai SDK，wav） ----------------

/** z-ai 可用音色（不认识的音色名一律回 tongtong——运行包里存的是 OpenAI 音色名时也不报错） */
const ZAI_VOICES = ['tongtong', 'chuichui', 'xiaochen', 'jam', 'kazi', 'douji', 'luodo'];
let zaiInstance: any | null = null;
/** 本地合成语音（POST /tts，OpenAI 兼容形状 {input, voice, speed}）→ wav 二进制。
 *  z-ai-web-dev-sdk 仅后端使用（本 mini-service 是后端）；SDK 缺失/合成失败返回 5xx，
 *  云端核心拿到非 200 自动降级纯文字（不炸收发主流程）——QQ 语音条零配置可用。
 *  v16：真机 QQ 语音条的主力通道（[语音:内容] 标记强制发送 + 对方要语音时直接升级）。 */
async function handleLocalTts(req: Request): Promise<Response> {
  let body: Record<string, any> = {};
  try {
    body = (await req.json()) as Record<string, any>;
  } catch {
    return Response.json({ error: 'bad json' }, { status: 400 });
  }
  const text = String(body.input || body.text || '').trim().slice(0, 1000);
  if (!text) return Response.json({ error: 'empty text' }, { status: 400 });
  const voiceRaw = String(body.voice || '').trim();
  const voice = ZAI_VOICES.includes(voiceRaw) ? voiceRaw : 'tongtong';
  const speedRaw = Number(body.speed);
  const speed = Number.isFinite(speedRaw) ? Math.min(2, Math.max(0.5, speedRaw)) : 1;
  try {
    if (!zaiInstance) {
      const mod: any = await import('z-ai-web-dev-sdk');
      const ZAI = mod.default ?? mod;
      zaiInstance = await ZAI.create();
    }
    const res = await zaiInstance.audio.tts.create({
      input: text,
      voice,
      speed,
      response_format: 'wav',
      stream: false,
    });
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.length) return Response.json({ error: 'empty audio' }, { status: 502 });
    return new Response(buf, {
      headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(buf.length) },
    });
  } catch (e) {
    zaiInstance = null; // 失败重置单例（下汰重试）
    return Response.json({ error: 'tts failed: ' + String((e as Error)?.message || e).slice(0, 80) }, { status: 503 });
  }
}

// ---------------- v20 本地识图（QQ 入站图片 → VLM 描述：z-ai SDK createVision） ----------------

/** 本地识图端点（POST /vlm {url | b64, prompt} → {desc}）：真机上对方发图（QQ 入站 URL /
 *  微信入站 CDN 密文图解密后的 base64）→ 云端核心调它把图转成文字描述进 LLM 上下文——AI 会识图。
 *  v23：b64 参数新增（微信识图：core describeWxImage 把解密后的图片以 dataURL 传入）；
 *  url / b64 二选一。仅本机访问（不经 Caddy 对外）；SDK 缺失/识别失败返回 5xx，
 *  调用方（云端核心）拿到非 200 自动退占位文案——不炸收发主流程。 */
async function handleLocalVlm(req: Request): Promise<Response> {
  let body: Record<string, any> = {};
  try {
    body = (await req.json()) as Record<string, any>;
  } catch {
    return Response.json({ error: 'bad json' }, { status: 400 });
  }
  const url = String(body.url || '').trim();
  // v23 微信入站图：base64 dataURL（data:image/...;base64,...）或裸 base64（按 jpeg 兑底）
  let b64 = String(body.b64 || '').trim();
  if (b64 && !b64.startsWith('data:')) b64 = 'data:image/jpeg;base64,' + b64.replace(/^data:[^,]*,/, '');
  const prompt = String(body.prompt || '').trim().slice(0, 500) || '描述这张图片的内容';
  const src = url || b64;
  if (!src) return Response.json({ error: 'bad url' }, { status: 400 });
  if (!/^https?:\/\//i.test(src) && !/^data:image\//i.test(src)) return Response.json({ error: 'bad url' }, { status: 400 });
  // v2.5.3 机主令「识图模型用 API 设置里的」：local-config.json 带了 vision 段（设置 → 识图模型
  // 随运行包同步）→ 先用用户自己的识图模型（OpenAI 兼容多模态调用）；失败/没配置再退内置 z-ai VLM。
  const vcfg = readLocalConfig()?.vision as { baseUrl?: string; apiKey?: string; model?: string } | undefined;
  if (vcfg?.baseUrl && vcfg?.apiKey && vcfg?.model) {
    try {
      const r = await fetch(String(vcfg.baseUrl).replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + vcfg.apiKey },
        body: JSON.stringify({
          model: vcfg.model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: src } },
              ],
            },
          ],
          max_tokens: 400,
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (r.ok) {
        const j = (await r.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string } }> } | null;
        const desc = j?.choices?.[0]?.message?.content;
        if (desc && String(desc).trim()) {
          return Response.json({ desc: String(desc).trim().slice(0, 1000), via: 'vision-config' });
        }
      }
      // 用户识图模型这次失败 → 继续退内置 z-ai VLM（两条路都试完再放弃）
    } catch {
      /* 网络抖动/超时 → 退内置 z-ai VLM */
    }
  }
  try {
    if (!zaiInstance) {
      const mod: any = await import('z-ai-web-dev-sdk');
      const ZAI = mod.default ?? mod;
      zaiInstance = await ZAI.create();
    }
    const res = await zaiInstance.chat.completions.createVision({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: src } },
          ],
        },
      ],
      thinking: { type: 'disabled' },
    });
    const desc = res?.choices?.[0]?.message?.content;
    if (!desc || !String(desc).trim()) return Response.json({ error: 'empty desc' }, { status: 502 });
    return Response.json({ desc: String(desc).trim().slice(0, 1000) });
  } catch (e) {
    zaiInstance = null; // 失败重置单例（下汰重试）
    return Response.json({ error: 'vlm failed: ' + String((e as Error)?.message || e).slice(0, 80) }, { status: 503 });
  }
}

// ---------------- 常量 ----------------

const PORT = 3100;
// ---------------- v25 真机「正在输入」状态（站内同步指示器） ----------------

/** typing 状态条目：contactKey=真机会话对端标识（QQ：单聊 openid / 群 group_openid；微信：对端
 *  username——fetch 观察器从 /ilink/bot/getconfig 请求体里拿 from_user_id。真机历史（history.json /
 *  qq-history.json + 本地镜像）都是单线索扁平列表、不分联系人，站内按「当前会话 = 该通道绑定
 *  角色的会话」做通道级命中，contactKey 仅参考） */
interface TypingEntry {
  contactKey: string;
  since: number;
}

/** 内存态 typing：channel → { contactKey, since }。QQ 在 handleQqEvent 的 await 前置位；微信由
 *  fetch 观察器精确置位（见下方 installGwTypingFetchObserver——core.gen 生成文件不可编辑，
 *  index.ts 的调用边界即挂点），回复发送完成（或 catch）后清除。 */
const gwTyping: { wx?: TypingEntry; qq?: TypingEntry } = {};

/** typing 陈旧兜底：进程挂起/循环异常导致 finally 没跑到时，120 秒后 statusJson 不再输出（防悬挂） */
const TYPING_STALE_MS = 120_000;

/** 标记某通道开始生成回复（收到真机用户消息 → 调 core 生成） */
function gwTypingSet(channel: 'wx' | 'qq', contactKey: string): void {
  gwTyping[channel] = { contactKey: String(contactKey || '').slice(0, 64), since: Date.now() };
}

/** 回复发送完成 / 异常收尾：清除该通道 typing */
function gwTypingClear(channel: 'wx' | 'qq'): void {
  delete gwTyping[channel];
}

/** 读某通道 typing（过期视为没有——顺带清掉陈旧项，不污染长期内存） */
function gwTypingOf(channel: 'wx' | 'qq'): TypingEntry | null {
  const t = gwTyping[channel];
  if (!t) return null;
  if (Date.now() - t.since > TYPING_STALE_MS) {
    delete gwTyping[channel];
    return null;
  }
  return t;
}

// ---------------- v25b 微信 typing 精确化（fetch 观察器） ----------------

/** wxLoop 唯一的 await 边界是 core.tick()，而 tick 内部先跑 getupdates 长轮（空闲时服务端挂
 *  ~35s）再生成回复——直接在 tick 前置位会让「正在输入」在空闲长轮期间也亮着（约 8 成时间
 *  假亮，站内会话常驻「对方正在输入」）。core.gen 是生成文件不可编辑，但它对 iLink 的所有
 *  调用都走本进程全局 fetch，观察即可精确：handleWxMsg 处理一条真机消息必先调
 *  /ilink/bot/getconfig（取 typing ticket；空消息/自发消息在此之前已早退，空闲长轮也不经过它）
 *  → 收到即置位；/ilink/bot/sendtyping status=1（开始/每 5s 保活）续置位、status=2（回复
 *  收尾）清除。没拿到 typing ticket 的轮次收不到 sendtyping → 靠 wxLoop 的 finally 兑底
 *  清除 + 120s 陈旧兑底。包装器透传不改动任何请求（观察失败也不影响请求本身）。 */
type GwTypingNote = (contactKey: string, on: boolean) => void;
const GW_TYPING_NOTE_SLOT = '__gwTypingNote';
const GW_TYPING_FETCH_WRAPPED = '__gwTypingFetchWrapped';

/** 每次模块（热重）加载都刷新当前代处理函数槽位：bun --hot 重载后旧包装器仍在 globalThis.fetch
 *  上，闭包指向旧模块作用域——经全局槽位间接调到「本代」的 gwTyping，防重载后 typing 静默失效 */
(globalThis as Record<string, unknown>)[GW_TYPING_NOTE_SLOT] = ((contactKey: string, on: boolean) => {
  if (on) gwTypingSet('wx', contactKey);
  else gwTypingClear('wx');
}) as GwTypingNote;

/** 安装 fetch 观察器（进程内只装一次；透传调用原 fetch，只多看一眼 URL/请求体） */
function installGwTypingFetchObserver(): void {
  const g = globalThis as Record<string, unknown>;
  if (g[GW_TYPING_FETCH_WRAPPED]) return;
  g[GW_TYPING_FETCH_WRAPPED] = true;
  const orig = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.href : String((input as Request)?.url || '');
      const i = url.indexOf('/ilink/bot/');
      if (i >= 0 && init && typeof init.body === 'string') {
        const path = url.slice(i);
        let body: Record<string, any> | null = null;
        try {
          body = JSON.parse(init.body) as Record<string, any>;
        } catch {
          body = null; // 非法 JSON：不是 iLink 的常规请求体，不观察
        }
        const note = g[GW_TYPING_NOTE_SLOT] as GwTypingNote | undefined;
        if (note) {
          if (path === '/ilink/bot/getconfig' && body && body.ilink_user_id) {
            note(String(body.ilink_user_id), true); // 消息处理起点（真机对端 username）
          } else if (path === '/ilink/bot/sendtyping' && body) {
            if (Number(body.status) === 2) note('', false); // 回复收尾
            else if (body.ilink_user_id) note(String(body.ilink_user_id), true); // 开始输入/保活续期
          }
        }
      }
    } catch {
      /* 观察失败不影响请求本身 */
    }
    return orig(input, init);
  };
}

installGwTypingFetchObserver();

// ---------------- v22 Supabase 写侧断路器（402/502 免费层风控根治） ----------------

/** 语义：core.gen 里所有对云端的写（心跳/历史/认领/游标/锁/运行包上传/媒体托管）都走
 *  本进程全局 fetch——这里在 fetch 层拦 *.supabase.co 域的写请求：连续 N 次失败
 *  （402/429/401/403/5xx/网络错）→ 冷却 15 分钟：期间对云端的写直接短路成伪造 503
 *  （core 既有降级路径全吞错——本地文件/内存照写，真机收发零影响，402 报错风暴同步消
 *  失）；冷却到期半开放行一次探测（成功→闭合恢复云端镜像；失败→再冷却一轮）。状态跃
 *  迁各只打一次日志。读请求不拦（读侧另有本地回落：loadConfig 本地直推优先/历史保内存
 *  +本地文件兑底，见 sources.ts v22）。
 *  实现参考同文件 typing 观察器：状态存 globalThis 槽位（bun --hot 热重载后旧包装器
 *  继续生效、熔断状态不丢），包装器进程内只装一次。 */
interface GwSupaBreaker {
  state: 'ok' | 'cooling' | 'halfopen';
  fails: number;
  lastErr: string;
  until: number;
}
/** 熔断参数（v2.4.43 与站内 cloud-health.ts 同步调整）：连续 3 次失败 → 短冷却 2 分钟
 *  （旧版 15 分钟——Supabase 免费项目休眠型 502 恢复后被长冷却卡住数据不同步的根因） */
const GW_SUPA_FAIL_N = 3;
const GW_SUPA_COOLDOWN_MS = 2 * 60_000;
const GW_SUPA_BREAKER_SLOT = '__gwSupaBreaker';
const GW_SUPA_FETCH_WRAPPED = '__gwSupaFetchWrapped';

function gwSupaBreaker(): GwSupaBreaker {
  const g = globalThis as Record<string, unknown>;
  if (!g[GW_SUPA_BREAKER_SLOT]) {
    g[GW_SUPA_BREAKER_SLOT] = { state: 'ok', fails: 0, lastErr: '', until: 0 } as GwSupaBreaker;
  }
  return g[GW_SUPA_BREAKER_SLOT] as GwSupaBreaker;
}

/** 从 init.headers / Request.headers 取指定头（大小写不敏感；对象/数组/Headers 三形态兼容） */
function gwReqHeader(input: RequestInfo | URL, init: RequestInit | undefined, name: string): string {
  const lower = name.toLowerCase();
  const fromReq = input && typeof input === 'object' && 'headers' in (input as Request) ? (input as Request).headers : undefined;
  const src: unknown = fromReq ?? init?.headers;
  if (!src) return '';
  if (typeof Headers !== 'undefined' && src instanceof Headers) return src.get(name) || '';
  if (Array.isArray(src)) {
    for (const pair of src as Array<[string, string]>) {
      if (String(pair[0]).toLowerCase() === lower) return String(pair[1]);
    }
    return '';
  }
  if (typeof src === 'object') {
    const rec = src as Record<string, string>;
    const hit = Object.keys(rec).find((k) => k.toLowerCase() === lower);
    return hit ? String(rec[hit]) : '';
  }
  return '';
}

/** 判定一次请求是否「对 Supabase 的写」（*.supabase.co 域）：
 *  ① 中继写：函数 URL 带 X-Task-Action=upload-file 头（read-file/ping 是读/探测，不拦）；
 *  ② 直连 Storage 写：/storage/v1/object|bucket 路径 + 非 GET/HEAD（supaPutJson 的
 *    x-upsert POST、qqHostMediaCloud 的公桶 POST 都在内）。 */
function gwIsSupaWrite(url: string, method: string, input: RequestInfo | URL, init?: RequestInit): boolean {
  if (!/^https?:\/\/[a-z0-9.-]+\.supabase\.co(?::\d+)?(?:\/|$)/i.test(url)) return false;
  if (gwReqHeader(input, init, 'X-Task-Action').toLowerCase() === 'upload-file') return true;
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  if (/^\/storage\/v1\/(object|bucket)\b/.test(path) && method !== 'GET' && method !== 'HEAD') return true;
  return false;
}

/** 计入熔断的失败码：平台风控/鉴权/限流/不可达（404/400 是业务态，core 自吞不影响） */
function gwSupaFailStatus(status: number): boolean {
  return status === 401 || status === 402 || status === 403 || status === 429 || status >= 500;
}

/** 记一次云端写结果，驱动熔断状态机；跃迁只打一次日志 */
function gwSupaNoteWrite(ok: boolean, statusText: string): void {
  const b = gwSupaBreaker();
  if (ok) {
    if (b.state !== 'ok') {
      b.state = 'ok';
      b.until = 0;
      console.log('[im-gateway] Supabase 写熔断已恢复（探测成功，云端镜像续写）');
    }
    b.fails = 0;
    b.lastErr = '';
    return;
  }
  b.fails += 1;
  b.lastErr = statusText.slice(0, 120);
  if (b.state === 'ok' && b.fails >= GW_SUPA_FAIL_N) {
    b.state = 'cooling';
    b.until = Date.now() + GW_SUPA_COOLDOWN_MS;
    console.log('[im-gateway] Supabase 写熔断开启：连续 ' + b.fails + ' 次失败（' + b.lastErr + '）——15 分钟内云端写全走本地（历史/配置本地照落，收发不受影响）');
  } else if (b.state === 'halfopen') {
    b.state = 'cooling';
    b.until = Date.now() + GW_SUPA_COOLDOWN_MS;
    console.log('[im-gateway] Supabase 写熔断半开探测仍失败（' + b.lastErr + '）——再冷却 15 分钟');
  }
}

/** 安装 Supabase 写断路器 fetch 包装（进程内只装一次；热重载后旧包装器经全局槽位继续生效） */
function installGwSupaBreakerFetch(): void {
  const g = globalThis as Record<string, unknown>;
  if (g[GW_SUPA_FETCH_WRAPPED]) return;
  g[GW_SUPA_FETCH_WRAPPED] = true;
  const orig = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let url = ''
    let method = ''
    try {
      url = typeof input === 'string' ? input : input instanceof URL ? input.href : String((input as Request)?.url || '');
      method = String(init?.method || (input as Request)?.method || 'GET').toUpperCase();
    } catch {
      url = ''
    }
    if (url && gwIsSupaWrite(url, method, input, init)) {
      const b = gwSupaBreaker();
      if (b.state === 'cooling') {
        if (Date.now() < b.until) {
          // 冷却期短路：请求根本不出门，返回伪造 503（core 既有降级路径全吞错）
          return Promise.resolve(
            new Response(JSON.stringify({ error: 'supabase-write-breaker-open' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        b.state = 'halfopen'; // 冷却到期：半开放行这一条做探测
        console.log('[im-gateway] Supabase 写熔断半开探测：放行一次云端写实测');
      }
      return orig(input, init).then(
        (res) => {
          if (res.ok) gwSupaNoteWrite(true, '');
          else if (gwSupaFailStatus(res.status)) gwSupaNoteWrite(false, 'HTTP ' + res.status);
          return res;
        },
        (e) => {
          gwSupaNoteWrite(false, '网络错 ' + String((e as Error)?.message || e).slice(0, 80));
          throw e;
        },
      );
    }
    return orig(input, init);
  };
}

installGwSupaBreakerFetch();
// ---------------- 类型 ----------------

// ---------------- QQ 官方 WebSocket 常量（v32 回迁） ----------------

/** QQ 网关 WSS 地址获取端点（鉴权 QQBot <access_token>） */
const QQ_GATEWAY_API = 'https://api.sgroup.qq.com/gateway';
/** 订阅 intents：1 << 25 = C2C 与群聊 @ 消息（官方文档事件订阅位） */
const QQ_INTENTS = 1 << 25;
/** 事件去重表上限（QQ 平台对未确认事件可能重推） */
const QQ_SEEN_MAX = 400;

interface QqWsState {
  state: 'disabled' | 'connecting' | 'ready' | 'error';
  sessionId: string;
  botName: string;
  lastSeq: number;
  lastEventAt: number;
  events: number;
  reconnects: number;
  lastError: string;
  hbOk: boolean;
  /** v27 心跳新鲜度：最近一次心跳 ACK（op11）/ READY / RESUMED 的时刻。20s 看门狗用
   *  它判定「状态 ready 但心跳已死」的僵尸组合。 */
  hbAt: number;
}

interface WxLoopState {
  lastRunAt: number;
  lastError: string;
  replied: number;
}

interface Runtime {
  gen: number;
  ref: string;
  startedAt: number;
  /** v8：配置读写通道（relay=云端函数中继 / direct=直连 Storage）
   *  v2.5.0：local=纯本地模式（local-config.json 直推配置，无任何 Supabase 凭证——
   *  机主令「删 Supabase 接入」后网关的免费启动路径） */
  mode: 'relay' | 'direct' | 'local';
  /** v20：连接参数快照（push-config 热重物化用——网关运行中网站直推运行包后，用同一套
   *  连接参数重新物化核心，本地注入更新，QQ/微信循环不断线） */
  supaUrl: string;
  supaKey: string;
  relayUrl: string;
  relaySecret: string;
  core: any;
  wx: WxLoopState;
  /** v32 QQ WebSocket 会话状态（真机 QQ 通道） */
  qq: QqWsState;
}

let rt: Runtime | null = null;

// ---------------- 核心物化（sources.ts 单一事实来源） ----------------

// v28：物化已改内存化（new Function 求值，不再落盘 core.gen.N.mjs——详见 materializeCore
// 的 v28 注释）。CORE_PREFIX 仅留启动清场用：进程启动时把旧版本留下的物化 .mjs 清掉
//（它们不在本进程的模块监视图里，删除不会触发热重载）。
const CORE_PREFIX = 'core.gen.';

// v28 启动清场：上一进程/旧版本留下的物化文件全部清掉（v28 起新代码不再写这些文件，
// 这里只为清过渡期的残留）。
try {
  const bootDir = fileURLToPath(new URL('./', import.meta.url));
  for (const f of readdirSync(bootDir)) {
    if (f.startsWith(CORE_PREFIX) && f.endsWith('.mjs')) {
      try {
        unlinkSync(join(bootDir, f));
      } catch {
        /* 忽略 */
      }
    }
  }
} catch {
  /* 目录读取失败忽略 */
}

/** v20 本地直推文件：网站同步运行包时同源直推（op=push-config 落盘）——绕开 Supabase
 *  Storage 402/502 拒收，网关通道的人设/连发指令/表情包清单/语音配置永远新鲜（直推包
 *  落盘持久：网关重启照样读到，不依赖云端文件上传成败）。文件内容与云端 config.json /
 *  emoticons.json 完全同构（网站同一份构建产物）。 */
const LOCAL_CONFIG_FILE = 'local-config.json';
const LOCAL_EMOTICONS_FILE = 'local-emoticons.json';

function localFilePath(name: string): string {
  return fileURLToPath(new URL('./' + name, import.meta.url));
}

/** 读直推的运行包（null = 没直推过/读坏 → 核心退回云端 Storage 读） */
function readLocalConfig(): Record<string, any> | null {
  try {
    const j = JSON.parse(readFileSync(localFilePath(LOCAL_CONFIG_FILE), 'utf8')) as Record<string, any>;
    if (j && typeof j === 'object') return j;
  } catch {
    /* 没直推过/写坏 → null */
  }
  return null;
}

/** 读直推的微信表情包文件（emoticons.json 的 wechat 段；空表 = 没直推过） */
function readLocalEmoticonsFile(): Array<Record<string, any>> {
  try {
    const j = JSON.parse(readFileSync(localFilePath(LOCAL_EMOTICONS_FILE), 'utf8')) as { wechat?: Array<Record<string, any>> } | Array<Record<string, any>>;
    if (Array.isArray(j)) return j;
    if (j && Array.isArray(j.wechat)) return j.wechat;
  } catch {
    /* 没直推过 → 空表 */
  }
  return [];
}

/** 把 WX_CLOUD_CORE + 连接变量物化成核心对象（换连接重新物化——每次 new Function 全新闭包，
 *  语义与旧版「文件名递增做缓存失效」一致）。
 *  v8：注入中继参数（RELAY_URL/RELAY_SECRET）——无用户项目密钥时配置读写改经云端函数。
 *  v13：注入 TTS_LOCAL_URL——网关本进程的本地语音合成端点（z-ai SDK wav），云端核心的
 *  QQ 语音条优先用它（用户不配 OpenAI 兼容 TTS 也能发语音）。
 *  v15：注入 IMG_LOCAL_URL——网关本进程的本地生图端点（z-ai 生图 + sharp 压 JPEG），
 *  云端核心的 [照片:描述] 标记优先用它（AI 发照片能力；网关在线时真机微信/QQ 都能收图）。
 *  v20：注入 VLM_LOCAL_URL（本地识图端点——QQ 入站图片转描述进 LLM 上下文）+
 *  LOCAL_CONFIG / LOCAL_EMOTICONS_FILE（直推运行包——loadConfig 本地优先、直推表情包
 *  并入清单，Storage 402 期间网关配置不再陈旧）。
 *  v28 内存物化（new Function 求值，不再落盘 core.gen.N.mjs）：旧版「写 .mjs + 动态 import」
 *  把物化文件挂进 bun --hot 的模块监视图——物化文件自身的写入/删除又触发再重载 → 级联
 *  重载风暴（rt 归属代与拆除槽位持有代错位 → QQ 连接冻结在 connecting 永不重试；日志里
 *  294 条 listening / 「Cannot find module core.gen.1.mjs」全源于此）。WX_CLOUD_CORE 是
 *  纯脚本形态（无顶层 await / 无 import / 无 export——export 行在包装层），Function 体求值
 *  语义等价；零文件系统 = 零监听反馈环、零「写-导入」竞态。 */
function materializeCore(supaUrl: string, supaKey: string, relayUrl: string, relaySecret: string): any {
  const code = [
    'var CODE_SOURCE = "im-gateway";',
    `var SUPA_URL_INJECT = ${JSON.stringify(supaUrl)};`,
    `var SUPA_KEY_INJECT = ${JSON.stringify(supaKey)};`,
    `var RELAY_URL_INJECT = ${JSON.stringify(relayUrl)};`,
    `var RELAY_SECRET_INJECT = ${JSON.stringify(relaySecret)};`,
    `var TTS_LOCAL_URL_INJECT = ${JSON.stringify('http://127.0.0.1:' + PORT + '/tts')};`,
    // v20 本地识图端点：QQ 入站图片（markdown/attachments URL）→ VLM 描述进 LLM 上下文
    `var VLM_LOCAL_URL_INJECT = ${JSON.stringify('http://127.0.0.1:' + PORT + '/vlm')};`,
    // v21 本地历史端点：聊天历史双写（本机磁盘先落，Storage 上传收敛为轮末批量——写放大
    // 从每轮 N 次降为 1 次；网站拉取走网关本地通道，云端只是镜像）
    `var HIST_LOCAL_URL_INJECT = ${JSON.stringify('http://127.0.0.1:' + PORT)};`,
    // v2.5.8 入站图片落盘端点（真机微信/QQ 发的图 → public/im-img/：网站聊天界面渲染真图气泡）
    `var IMG_SAVE_URL_INJECT = ${JSON.stringify('http://127.0.0.1:' + PORT + '/im-img')};`,
    // v18：本地表情包全量注入（与站内人设清单同源；Storage 受限/旧包时真机照发真图）
    `var LOCAL_EMOTICONS_INJECT = ${JSON.stringify(buildLocalEmoticons())};`,
    // v19：QQ 富媒体 url 制——内置包 CDN URL 表（jsdelivr 直发零托管；语音/用户表情的动态字节
    // 由核心 qqHostMedia 托管到用户 Supabase 公桶——经云端函数 upload-file v19 代写）
    `var LOCAL_STICKER_URLS_INJECT = ${JSON.stringify(buildLocalStickerUrls())};`,
    // v20：直推运行包（local-config.json / local-emoticons.json）——loadConfig 本地优先，
    // 直推表情包并入微信清单（内置包优先、云端旧文件兖底）
    `var LOCAL_CONFIG_INJECT = ${JSON.stringify(readLocalConfig())};`,
    `var LOCAL_EMOTICONS_FILE_INJECT = ${JSON.stringify(readLocalEmoticonsFile())};`,
    WX_CLOUD_CORE,
    'return { loadConfig: loadConfig, tick: tick, tickFast: tickFast, handleQqEvent: handleQqEvent, qqToken: qqToken, qqTokenReset: qqTokenReset, writeHeartbeat: writeHeartbeat, supaGetJson: supaGetJson, supaPutJson: supaPutJson, loadQqHistory: loadQqHistory, appendQqHistory: appendQqHistory, refreshQqWsLock: refreshQqWsLock, cloudSendActive: cloudSendActive };',
  ].join('\n');
  return new Function(code)();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------- v21 本地聊天历史（Storage 402/502 双向免疫） ----------------

/** 网关本地历史文件：核心 appendQqHistory / saveWxHistory 镜像逐条 POST /hist 落到本机
 *  磁盘（与 Supabase Storage 无关）；网站拉取（op=qq-history / wx-history）优先读这里。
 *  云端 Storage 只是镜像——受限期间真机收发的每条记录都还在本机，网站 QQ/微信聊天
 *  界面照常显示（「真机 QQ 上发的消息网站里看不到」的根修）。 */
const LOCAL_WX_HIST_FILE = 'local-wx-history.json';
/** v32 QQ 历史本地镜像文件（核心 appendQqHistory 双写；网站 op=qq-history 优先读这里） */
const LOCAL_QQ_HIST_FILE = 'local-qq-history.json';
/** v26 本地微信轮询态文件（游标 buf + 已回清单 seen）：核心 saveWxCursor / markWxSeen
 *  双写本机（sources.ts 的 localWxStatePost）——Supabase 402 受限期间重启/热重载不再
 *  从陈旧云端游标重收整批（「一条消息被回五六遍」的放大源根修）。 */
const LOCAL_WX_STATE_FILE = 'local-wx-state.json';

function readLocalHist(file: string): Array<Record<string, any>> {
  try {
    const j = JSON.parse(readFileSync(localFilePath(file), 'utf8')) as { msgs?: Array<Record<string, any>> } | null;
    return (j && Array.isArray(j.msgs)) ? j.msgs : [];
  } catch {
    return []; // 还没写过/写坏 → 空表
  }
}

function writeLocalHist(file: string, msgs: Array<Record<string, any>>): void {
  try {
    writeFileSync(localFilePath(file), JSON.stringify({ msgs, updatedAt: Date.now() }));
  } catch {
    /* 磁盘写失败不影响收发主流程 */
  }
}

/** POST /hist {channel:'qq'|'wx', msgs:[items]} → 逐条并入本地文件（按 id 幂等；无 id
 *  条目按 role+ts+content 摘要去重），窗口与云端同口径（QQ 200 / WX 60）。
 *  仅本机访问（不经 Caddy 对外）。 */
async function handleLocalHist(req: Request): Promise<Response> {
  let body: Record<string, any> = {};
  try {
    body = (await req.json()) as Record<string, any>;
  } catch {
    return Response.json({ ok: false, error: 'bad json' }, { status: 400 });
  }
  const channel = String(body.channel || '');
  const msgs = Array.isArray(body.msgs) ? (body.msgs as Array<Record<string, any>>) : [];
  if (channel !== 'qq' && channel !== 'wx') {
    return Response.json({ ok: false, error: 'bad channel' }, { status: 400 });
  }
  const file = channel === 'qq' ? LOCAL_QQ_HIST_FILE : LOCAL_WX_HIST_FILE;
  // v2.5.6 历史窗口 60/200 → 双 400（与 _shared/reply-engine 的 400 口径对齐）；v32 QQ 同步 400 口径
  const cap = 400;
  const cur = readLocalHist(file);
  const keyOf = (m: Record<string, any>) =>
    m.id !== undefined ? String(m.id) : JSON.stringify([m.role, m.ts, m.content]);
  const seen = new Set(cur.map(keyOf));
  let added = 0;
  for (const m of msgs) {
    if (!m || typeof m.content !== 'string' || !m.content) continue;
    const key = keyOf(m);
    if (seen.has(key)) continue;
    seen.add(key);
    // v2.5.8 img=入站图片本地路径（public/im-img）透传——网站拉取时渲染成真图气泡
    const item: Record<string, any> = { id: m.id, role: m.role, content: String(m.content).slice(0, 500), ts: Number(m.ts) || Date.now() };
    if (typeof m.img === 'string' && m.img) item.img = m.img;
    cur.push(item);
    added++;
  }
  writeLocalHist(file, cur.slice(-cap));
  return Response.json({ ok: true, added });
}

// ---------------- v2.5.6 连发档位（网站 op:reply-count → local-channel-settings.json） ----------------

/** 连发档位文件（与 _shared/reply-engine 共用同一份）：网站 im-channel-sync 每轮把绑定
 *  角色会话的「回复条数」档位推过来（op:reply-count）——网关核心（WX iLink / QQ WS）
 *  通过 globalThis.__GW_REPLY_COUNT 槽位读它，真机回复条数跟随网页选择。 */
const LOCAL_CHANNEL_SETTINGS_FILE = 'local-channel-settings.json';

/** 档位读取（30s 缓存；文件没有该通道时回退 8——与网站默认档一致） */
let chSettingsCache: { at: number; map: Record<string, number> } | null = null;

function readChannelReplyCount(channel: string): number {
  const now = Date.now();
  if (!chSettingsCache || now - chSettingsCache.at > 30_000) {
    let map: Record<string, number> = {};
    try {
      const j = JSON.parse(readFileSync(localFilePath(LOCAL_CHANNEL_SETTINGS_FILE), 'utf8')) as
        { replyCount?: Record<string, unknown> } | null;
      if (j?.replyCount && typeof j.replyCount === 'object') {
        for (const [k, v] of Object.entries(j.replyCount)) {
          const n = Math.floor(Number(v));
          if (n >= 1 && n <= 30) map[k] = n;
        }
      }
    } catch {
      map = {};
    }
    chSettingsCache = { at: now, map };
  }
  const n = chSettingsCache.map[channel];
  return typeof n === 'number' ? n : 8;
}

/** 写入档位（网站 op:reply-count 调用；_shared/reply-engine 读同一份文件，网关核心与
 *  三通道服务同步跟随）——v32 QQ 档位回迁（真机 QQ 回复条数跟随网页选择）。
 *  v31b 值比对跳写：值没变绝不落盘（项目内文件被写会触发 dev watcher 重建 → 页面重载；
 *  上游超时重推的风暴也被拦住——之前每条 op 都重写同内容文件）。 */
function writeChannelReplyCounts(vals: { weixin?: number; qq?: number }): void {
  let j: { replyCount?: Record<string, number>; delayReply?: Record<string, number> } = {};
  try {
    j = JSON.parse(readFileSync(localFilePath(LOCAL_CHANNEL_SETTINGS_FILE), 'utf8')) as { replyCount?: Record<string, number> };
  } catch {
    j = {};
  }
  if (!j.replyCount || typeof j.replyCount !== 'object') j.replyCount = {};
  let changed = false;
  for (const [k, raw] of Object.entries(vals)) {
    const n = Math.floor(Number(raw));
    if (n >= 1 && n <= 30 && j.replyCount[k] !== n) {
      j.replyCount[k] = n;
      changed = true;
    }
  }
  if (!changed) return; // 值没变：不写（防重复落盘触发 dev watcher 重建）
  try {
    writeFileSync(localFilePath(LOCAL_CHANNEL_SETTINGS_FILE), JSON.stringify(j));
    chSettingsCache = null; // 立即失效重读
  } catch {
    /* 磁盘异常不拦 */
  }
}

// v2.5.6 核心档位槽位：sources.ts 的 gwReplyCountOf('weixin'|'qq') 经 globalThis 读到
// （同进程；new Function 物化的核心闭包里 globalThis 依然指向本进程——与 __GW_CORE_LOG 同构）
(globalThis as Record<string, unknown>).__GW_REPLY_COUNT = (ch: string) => readChannelReplyCount(ch);

// ---------------- v31 延迟回复档位（网站 op:reply-delay → local-channel-settings.json） ----------------

/** 档位文件同上（replyCount 隔壁的 delayReply 段）：网站 im-channel-sync 每轮把用户设置的
 *「回复延迟」秒数推过来（0 = 立即）。网关核心（sources.ts）经 globalThis.__GW_REPLY_DELAY
 * 槽位读它——delay>0 时真机消息进合并队列，窗口到期一次回掉（像真人忙完才拿起手机）。 */

/** 读取某通道延迟秒数（30s 缓存；文件没有该通道时回退 0 = 立即回复）。
 *  v31b 修缓存联动 bug：delay map 有自己的过期判定（不看 replyCount 的 chSettingsCache——
 *  旧版借它的过期判定，写入清了 delay 缓存但 replyCount 缓存仍新鲜 → 永远读回旧/空值）。 */
function readChannelDelaySec(channel: string): number {
  const g = globalThis as Record<string, unknown>;
  let cache = g.__GW_DELAY_MAP_CACHE as { at: number; map: Record<string, number> } | null | undefined;
  if (!cache || Date.now() - cache.at > 30_000) {
    let map: Record<string, number> = {};
    try {
      const j = JSON.parse(readFileSync(localFilePath(LOCAL_CHANNEL_SETTINGS_FILE), 'utf8')) as
        { delayReply?: Record<string, unknown> } | null;
      if (j?.delayReply && typeof j.delayReply === 'object') {
        for (const [k, v] of Object.entries(j.delayReply)) {
          const n = Math.floor(Number(v));
          if (n >= 0 && n <= 3600) map[k] = n;
        }
      }
    } catch {
      map = {};
    }
    cache = { at: Date.now(), map };
    g.__GW_DELAY_MAP_CACHE = cache;
  }
  const n = cache.map[channel];
  return typeof n === 'number' ? n : 0;
}

/** 写入延迟档位（网站 op:reply-delay 调用；_shared/reply-engine 与网关核心读同一份文件）。
 *  v31b 值比对跳写：上游重试风暴（超时重推）不会反复写本文件——项目内文件被写会触发
 *  Next dev watcher 重建（v4.6.0 同款坑：页面无限重载），值没变就绝不落盘。 */
function writeChannelReplyDelays(vals: { weixin?: number; qq?: number }): void {
  let j: { replyCount?: Record<string, number>; delayReply?: Record<string, number> } = {};
  try {
    j = JSON.parse(readFileSync(localFilePath(LOCAL_CHANNEL_SETTINGS_FILE), 'utf8')) as { delayReply?: Record<string, number> };
  } catch {
    j = {};
  }
  if (!j.delayReply || typeof j.delayReply !== 'object') j.delayReply = {};
  let changed = false;
  for (const [k, raw] of Object.entries(vals)) {
    const n = Math.floor(Number(raw));
    if (n >= 0 && n <= 3600 && j.delayReply[k] !== n) {
      j.delayReply[k] = n;
      changed = true;
    }
  }
  if (!changed) return; // 值没变：不写（防重试风暴反复触发 dev watcher）
  try {
    writeFileSync(localFilePath(LOCAL_CHANNEL_SETTINGS_FILE), JSON.stringify(j));
    chSettingsCache = null; // 立即失效重读（replyCount 与 delay 共用缓存节奏）
    (globalThis as Record<string, unknown>).__GW_DELAY_MAP_CACHE = null;
  } catch {
    /* 磁盘异常不拦 */
  }
}

// v31 核心延迟档位槽位：sources.ts 的 gwDelayMsOf('weixin'|'qq') 经 globalThis 读到
(globalThis as Record<string, unknown>).__GW_REPLY_DELAY = (ch: string) => readChannelDelaySec(ch);

// ---------------- v31 永久记忆文件（/mem 端点读写 local-memory-{wx|qq}.json） ----------------

const LOCAL_MEM_FILE = 'local-memory-';

function readLocalMem(channel: string): string {
  try {
    const j = JSON.parse(readFileSync(localFilePath(LOCAL_MEM_FILE + channel + '.json'), 'utf8')) as { digest?: string } | null;
    if (j && typeof j.digest === 'string') return j.digest;
  } catch {
    /* 还没写过/写坏 → 空 */
  }
  return '';
}

function writeLocalMem(channel: string, digest: string): void {
  try {
    writeFileSync(localFilePath(LOCAL_MEM_FILE + channel + '.json'), JSON.stringify({ digest: String(digest || ''), updatedAt: Date.now() }));
  } catch {
    /* 磁盘写失败不影响收发主流程 */
  }
}

// ---------------- v26 WebSocket 全局注册表（热重载泄漏兜底） ----------------

/** 进程级 socket 注册表（globalThis 槽位——热重载后新模块也能看到旧代留下的 socket）。
 *  连接泄漏是「真机一条消息被回五六遍」的直接推手：旧代 socket 各自收事件、各自回复。
 *  新代模块加载时把注册表里活着的 socket 全部关掉（正常只有本代一条）。 */
const GW_WS_REGISTRY_SLOT = '__gwWsRegistry';

function gwWsRegistry(): Set<WebSocket> {
  const g = globalThis as Record<string, unknown>;
  if (!(g[GW_WS_REGISTRY_SLOT] instanceof Set)) g[GW_WS_REGISTRY_SLOT] = new Set<WebSocket>();
  return g[GW_WS_REGISTRY_SLOT] as Set<WebSocket>;
}

/** 新建 QQ WS 一律入注册表（close 不自动出表——逐 socket 挂 addEventListener 在 Bun 下有干扰
 *  onclose 事件派发的嫌疑：v26 实测一次远端断开 onclose 竟未派发（连接僵死在 ready）；
 *  改为扫描时按 readyState 清理，零事件依赖） */
function gwWsTrack(s: WebSocket): WebSocket {
  gwWsRegistry().add(s);
  return s;
}

/** v27b 本代拆除函数引用（installGwLeakTeardown 登记时留存）：拆除槽位还归本代管 =
 *  本模块仍是最新一代。热重载竞态防泄漏的核心判定——startGateway / connectQq / wxLoop
 *  / handleWsFrame / scheduleReconnect / 各定时器在 async 边界后用它自检：已被新一代
 *  替代就立刻作废自己（旧版拆除函数只拆「上一代已存在的资源」，对本代「迟到创建」的
 *  资源（启动 async 窗口期间又重载）鞭长莫及——实测连发几次编辑后又叠出 5 条 QQ WS）。 */
let CUR_TEARDOWN: (() => void) | null = null;

function gwTeardownIsCurrent(): boolean {
  const g = globalThis as Record<string, unknown>;
  return !!(CUR_TEARDOWN && g[GW_TEARDOWN_SLOT] === CUR_TEARDOWN);
}

/** 关掉注册表里所有活着的 socket（readyState 0 CONNECTING / 1 OPEN） */
function gwWsCloseAll(): void {
  const reg = gwWsRegistry();
  for (const s of [...reg]) {
    const st = s.readyState;
    if (st === 0 || st === 1) {
      try {
        s.close();
      } catch {
        /* 忽略 */
      }
    } else {
      reg.delete(s);
    }
  }
}

// ---------------- QQ WebSocket 客户端（v32 全量回迁） ----------------

let ws: WebSocket | null = null;
let hbTimer: ReturnType<typeof setInterval> | null = null;
let hbInterval = 41250;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelay = 2000;
let wantClose = false;
/** v9 QQ 连接锁续期器：QQ 在线期间每 30s 刷 state/qq-ws-lock.json——云端函数的
 *  cron-cycle 分支看到本锁新鲜就不另开第二条连接（同一账号两条连接会互踢会话） */
let qqLockTimer: ReturnType<typeof setInterval> | null = null;
/** v12 QQ 凭证看门狗：QQ 在线期间每 30s 重读运行包——手机 App 点了「断开连接」后
 *  运行包里 QQ 段被移除时长连接即拆（真机 QQ 上 TA 下线），网页重新接入后自动点亮。 */
let qqCfgTimer: ReturnType<typeof setInterval> | null = null;
/** 事件去重（t + msg id → 时间戳；QQ 平台对未确认事件可能重推） */
const qqSeen = new Map<string, number>();
/** v11 连接防抖：connectQq 全程在飞标记——网关启动 / refresh（凭证重推） / 30s 重试
 *  三路并发 connectQq 会同时开两条 WebSocket，QQ 平台互踢会话，杀成「永远正在连接」。 */
let qqConnecting = false;
/** v30 连接尝试序号：挂死的旧尝试作废后，其 finally 不再回写 qqConnecting（防双飞） */
let qqAttemptSeq = 0;

function qqState(): QqWsState {
  return rt ? rt.qq : { state: 'disabled', sessionId: '', botName: '', lastSeq: 0, lastEventAt: 0, events: 0, reconnects: 0, lastError: '', hbOk: false, hbAt: 0 };
}

function stopHbTimer(): void {
  if (hbTimer) {
    clearInterval(hbTimer);
    hbTimer = null;
  }
}

function wsSend(obj: unknown): void {
  try {
    ws?.send(JSON.stringify(obj));
  } catch {
    /* 连接已关忽略 */
  }
}

function pruneSeen(): void {
  if (qqSeen.size > QQ_SEEN_MAX) {
    const entries = [...qqSeen.entries()].sort((a, b) => a[1] - b[1]);
    for (const [k] of entries.slice(0, qqSeen.size - QQ_SEEN_MAX)) qqSeen.delete(k);
  }
}

function scheduleReconnect(gen: number): void {
  if (!rt || rt.gen !== gen || wantClose || !gwTeardownIsCurrent()) return;
  rt.qq.state = 'connecting';
  rt.qq.reconnects += 1;
  reconnectDelay = Math.min(Math.round(reconnectDelay * 1.6), 30000);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    void connectQq(gen);
  }, reconnectDelay);
}

async function connectQq(gen: number): Promise<void> {
  if (!rt || rt.gen !== gen || wantClose || !gwTeardownIsCurrent()) return;
  // v11 并发防抖：一轮连接在飞（config→token→网关地址→WS 握手）就不再开第二条
  if (qqConnecting) return;
  // v11 僵尸连接防抖：上一条 socket 还活着/还在握手就不再开新的
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  qqConnecting = true;
  const myAttempt = ++qqAttemptSeq;
  // v30 连接尝试看门狗：Bun 的 fetch 在 token/网关地址上偶发挂死（AbortSignal.timeout
  // 不触发——v14 已知坑），qqConnecting 永卡 true → 后续重试全部 no-op。60s 仍在飞
  // 就作废本轮（换序号使旧尝试的 finally 不再回写标志）+ 走重连。
  const attemptWatch = setTimeout(() => {
    if (!qqConnecting || myAttempt !== qqAttemptSeq) return;
    if (!rt || rt.gen !== gen || wantClose || !gwTeardownIsCurrent()) {
      qqConnecting = false;
      return;
    }
    console.log('[im-gateway] QQ 连接尝试 60s 未返回（fetch 挂死）→ 作废本轮、走重连');
    qqAttemptSeq++;
    qqConnecting = false;
    scheduleReconnect(gen);
  }, 60_000);
  try {
    const q = rt.qq;
    try {
      // 凭证来自用户 Supabase 运行包 / 本地直推（loadConfig 60s 缓存；换绑/改密钥 60s 内跟上）
      const cfg = await rt.core.loadConfig(true);
      if (!cfg.qq || !cfg.qq.appId) {
        q.state = 'disabled';
        q.lastError = '';
        // v10：没凭证不是终态——手机 App 接入 QQ / 自动同步运行包后这里要自己亮起来。
        // 30 秒后再查一次（fetch 一次 config.json，重活轻）。
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          void connectQq(gen);
        }, 30000);
        return;
      }
      q.state = 'connecting';
      const token = await rt.core.qqToken(cfg);
      // 取 WSS 网关地址（官方：GET /gateway，鉴权 QQBot <access_token>）
      const gwr = await fetch(QQ_GATEWAY_API, {
        headers: { Authorization: 'QQBot ' + token },
        signal: AbortSignal.timeout(20000),
      });
      if (!gwr.ok) {
        q.state = 'error';
        // v23 token 自愈：400/401/403 多半是平台侧把 token 挤过期（或凭证真失效）——清缓存
        // 重取，下一轮 connectQq 拿新 token；凭证真错时 100016 直接浮出成 lastError
        const authish = gwr.status === 400 || gwr.status === 401 || gwr.status === 403;
        if (authish) {
          try { await rt.core.qqTokenReset(); } catch { /* 老核心没导出时忽略 */ }
          q.lastError = `QQ 网关地址获取失败 ${gwr.status}（token 已重置待重试；若持续出现请核对 AppID/AppSecret）`;
        } else {
          q.lastError = `QQ 网关地址获取失败 ${gwr.status}`;
        }
        scheduleReconnect(gen);
        return;
      }
      const gwj = (await gwr.json().catch(() => null)) as { url?: string } | null;
      const wssUrl = gwj?.url;
      if (!wssUrl) {
        q.state = 'error';
        q.lastError = 'QQ 网关地址获取失败：回包无 url';
        scheduleReconnect(gen);
        return;
      }
      wantClose = false;
      // v27b 热重载竞态防泄漏：取 token / 网关地址是 async 窗口——期间模块又被重载则本
      // 轮连接作废（新一代已接管），不再创建 WebSocket
      if (!gwTeardownIsCurrent()) return;
      ws = gwWsTrack(new WebSocket(wssUrl));
      // v14 握手看门狗：WS 握手挂在网络里（onopen/onclose 都不来）时旧版会永远停在
      // 「connecting」——20s 内还没进入 ready 就强拆走重连（按 socket 打标，不误伤新一轮尝试）。
      const sock = ws;
      setTimeout(() => {
        if (!rt || rt.gen !== gen || wantClose) return;
        if (ws !== sock) return; // 已被新一轮尝试替换：不管旧连接
        if (rt.qq.state === 'connecting') {
          console.log('[im-gateway] QQ WS 握手看门狗触发（20s 未就绪）→ 强拆重连');
          try {
            ws?.close();
          } catch {
            /* 忽略 */
          }
          scheduleReconnect(gen);
        }
      }, 20000);
      ws.onmessage = (ev: MessageEvent) => {
        if (!rt || rt.gen !== gen || wantClose) return;
        try {
          void handleWsFrame(JSON.parse(String(ev.data)) as Record<string, any>, gen, token);
        } catch {
          /* 非 JSON 帧忽略 */
        }
      };
      ws.onclose = (ev: CloseEvent) => {
        stopHbTimer();
        console.log('[im-gateway] QQ WS close:', ev.code, ev.reason?.slice(0, 80), 'gen', gen);
        if (rt && rt.gen === gen && !wantClose) scheduleReconnect(gen);
      };
      ws.onerror = () => {
        /* onclose 兜底重连；这里只记状态 */
        if (rt && rt.gen === gen) rt.qq.state = rt.qq.sessionId ? 'connecting' : 'error';
      };
    } catch (e) {
      q.state = 'error';
      q.lastError = String((e as Error)?.message || e).slice(0, 160);
      scheduleReconnect(gen);
    }
  } finally {
    clearTimeout(attemptWatch);
    // v30：只有「未被作废」的尝试才回写复位（挂死旧尝试迟到返回时不再碰新尝试的标志）
    if (myAttempt === qqAttemptSeq) qqConnecting = false;
  }
}

async function handleWsFrame(f: Record<string, any>, gen: number, token: string): Promise<void> {
  if (!rt || rt.gen !== gen || !gwTeardownIsCurrent()) return;
  const q = rt.qq;
  const op = Number(f.op);
  if (typeof f.s === 'number' && f.s > 0) q.lastSeq = f.s;

  if (op === 10) {
    // Hello：心跳周期 + 登录鉴权（有会话则 Resume 断点续传，官方补发遗漏事件）
    hbInterval = Number(f.d?.heartbeat_interval) || 41250;
    stopHbTimer();
    q.hbOk = true;
    hbTimer = setInterval(() => {
      if (!rt || rt.gen !== gen || wantClose) {
        stopHbTimer();
        return;
      }
      // v27 僵尸连接自愈①：socket 已关（Bun 偶发不派发 close 事件）——不依赖 onclose，
      // 直接走重连（Resume 续传）。
      if (!ws || ws.readyState !== 1) {
        stopHbTimer();
        if (!wantClose) {
          console.log('[im-gateway] QQ WS 心跳发现连接已死（onclose 未派发）→ 主动重连');
          scheduleReconnect(gen);
        }
        return;
      }
      // 上一轮心跳没收到 ACK → 连接僵死，断开走重连（Resume 续传）
      if (!q.hbOk) {
        try {
          ws.close();
        } catch {
          /* 忽略 */
        }
        return;
      }
      q.hbOk = false;
      wsSend({ op: 1, d: q.lastSeq || null });
    }, hbInterval);
    if (q.sessionId && q.lastSeq) {
      wsSend({ op: 6, d: { token: 'QQBot ' + token, session_id: q.sessionId, seq: q.lastSeq } });
    } else {
      wsSend({
        op: 2,
        d: {
          token: 'QQBot ' + token,
          intents: QQ_INTENTS,
          shard: [0, 1],
          properties: { $os: 'linux', $browser: 'im-gateway', $device: 'im-gateway' },
        },
      });
    }
    return;
  }
  if (op === 11) {
    q.hbOk = true;
    q.hbAt = Date.now(); // v27 心跳新鲜度标记（看门狗僵尸兼底用）
    // 心跳 ACK 到达即代表会话已鉴权（Resume 后平台可能不发 RESUMED——心跳在线就是真在线）
    if (q.state === 'connecting') q.state = 'ready';
    return;
  }
  if (op === 7) {
    // 服务端要求重连：立即断开走 Resume
    console.log('[im-gateway] QQ WS op7 reconnect 指令');
    try {
      ws?.close();
    } catch {
      /* 忽略 */
    }
    return;
  }
  if (op === 9) {
    // Identify/Resume 参数错（会话失效等）：重置会话重新鉴权
    q.sessionId = '';
    q.state = 'connecting';
    q.lastError = 'QQ 平台返回会话无效（op9），重新鉴权中';
    console.log('[im-gateway] QQ WS op9 invalid session:', JSON.stringify(f.d || null).slice(0, 120));
    try {
      ws?.close();
    } catch {
      /* 忽略 */
    }
    return;
  }
  if (op === 0) {
    const t = String(f.t || '');
    if (t === 'READY') {
      q.state = 'ready';
      q.sessionId = String(f.d?.session_id || '');
      q.botName = String(f.d?.user?.username || f.d?.user?.nickname || '');
      q.lastError = '';
      q.hbAt = Date.now(); // v27 新鲜度起点
      reconnectDelay = 2000;
      console.log('[im-gateway] QQ WS READY:', q.botName, 'session', q.sessionId.slice(0, 8));
      return;
    }
    if (t === 'RESUMED') {
      q.state = 'ready';
      q.lastError = '';
      q.hbAt = Date.now(); // v27 新鲜度起点
      reconnectDelay = 2000;
      console.log('[im-gateway] QQ WS RESUMED: session', q.sessionId.slice(0, 8), 'seq', q.lastSeq);
      return;
    }
    if (t === 'C2C_MESSAGE_CREATE' || t === 'GROUP_AT_MESSAGE_CREATE') {
      q.lastEventAt = Date.now();
      q.events += 1;
      const d = f.d || {};
      console.log('[im-gateway] QQ event:', t, 'id=', String(d.id || '').slice(0, 18));
      const key = t + ':' + String(d.id || '');
      const seenAt = qqSeen.get(key);
      qqSeen.set(key, Date.now());
      pruneSeen();
      if (seenAt) return; // 平台重推的同一条消息：不重复回复
      // v25 真机「正在输入」：收到真机用户消息、core 生成回复期间置位（仅对有内容的消息事件）
      const hasContent = String(d.content || '').trim() !== '' || (Array.isArray(d.attachments) && d.attachments.length > 0);
      if (hasContent) gwTypingSet('qq', t === 'GROUP_AT_MESSAGE_CREATE' ? String(d.group_openid || '') : String(d.author?.id || ''));
      // 消息代答复用云端核心（人设/表情包/语音条/历史回写全在内）；cfg 走 60s 缓存
      try {
        const cfg = await rt.core.loadConfig(false);
        const handled = await rt.core.handleQqEvent(cfg, t, d);
        console.log('[im-gateway] QQ 处理', handled ? '已回复' : '跳过（无内容）');
      } catch (e) {
        q.lastError = String((e as Error)?.message || e).slice(0, 160);
        console.log('[im-gateway] QQ 处理失败:', q.lastError);
      } finally {
        gwTypingClear('qq');
      }
      return;
    }
    return; // 其它事件（好友添加等）忽略
  }
}

function stopQq(): void {
  wantClose = true;
  stopHbTimer();
  qqConnecting = false;
  if (qqLockTimer) {
    clearInterval(qqLockTimer);
    qqLockTimer = null;
  }
  if (qqCfgTimer) {
    clearInterval(qqCfgTimer);
    qqCfgTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  try {
    ws?.close();
  } catch {
    /* 忽略 */
  }
  ws = null;
}

/** v12 拆除 QQ 通道（凭证被移除 ≠ 停网关）：关长连接、清会话、置 disabled、停刷锁；
 *  30s 后自动重查凭证（网页重新接入 → 自动点亮）。微信轮询与网关本身不受影响。 */
function disableQqChannel(gen: number): void {
  if (!rt || rt.gen !== gen) return;
  const q = rt.qq;
  stopHbTimer();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  wantClose = true; // 停在飞帧/心跳；30s 后重查前复位
  try {
    ws?.close();
  } catch {
    /* 忽略 */
  }
  ws = null;
  q.sessionId = '';
  q.state = 'disabled';
  q.lastError = '';
  q.hbOk = false;
  reconnectDelay = 2000;
  console.log('[im-gateway] QQ 凭证已从运行包移除（网页断开）→ 长连接已拆除，TA 在真机 QQ 上下线');
  reconnectTimer = setTimeout(() => {
    if (!rt || rt.gen !== gen) return;
    wantClose = false;
    void connectQq(gen);
  }, 30000);
}

// ---------------- 微信长轮询循环 ----------------

async function wxLoop(gen: number): Promise<void> {
  let errs = 0;
  // v21 心跳写节流：旧版每个 10s 轮询轮都写一次 Storage 心跳（一天 8640 次——高频程序化
  // 直写正是触发 Supabase 免费层风控 402 的写放大主源之一）；60s 一次足够表达在线语义
  //（读侧窗口都是分钟级）。
  let lastHbAt = 0;
  // v16：v15 的定时主动消息（早安/晚安）已按机主定调删除——主动消息改由站内「主动发消息」
  // 引擎驱动（deliverProactiveMsg → 网关 op=send-active → cloudSendActive），本循环只管收发
  while (rt && rt.gen === gen && gwTeardownIsCurrent()) {
    const wx = rt.wx;
    // v25 真机「正在输入」：置位不在这里——tick 内部先跑 getupdates 空闲长轮（服务端挂 ~35s），
    // 在 tick 前置位会让 typing 在空闲期也亮着（站内会话常驻「对方正在输入」）；改由上方 fetch
    // 观察器精确置位（handleWxMsg 起点的 /ilink/bot/getconfig + sendtyping 状态）。这里只留
    // finally 兑底：tick 返回/抛错即本轮收发结束，没等到 sendtyping 收尾也把 typing 清掉。
    try {
      const n = (await rt.core.tick()) as number;
      errs = 0;
      wx.lastRunAt = Date.now();
      wx.lastError = '';
      if (n > 0) wx.replied += n;
      if (Date.now() - lastHbAt > 60_000) {
        lastHbAt = Date.now();
        // v22 心跳写彻底 fire-and-forget（不再 await——云端写经 fetch 断路器短路/超时都不
        // 再拖慢轮询节奏；心跳只表达在线语义，失败不影响收发）
        void rt.core.writeHeartbeat({ source: 'im-gateway' }).catch(() => undefined);
      }
    } catch (e) {
      const msg = String((e as Error)?.message || e);
      wx.lastError = msg.slice(0, 160);
      wx.lastRunAt = Date.now();
      glog('[im-gateway] wxLoop 异常：' + msg.slice(0, 120));
      if (msg.indexOf('TOKEN_EXPIRED') >= 0) {
        // 微信 Token 过期：等主人回手机 App 重新扫码（期间静默，5 分钟再探一次）
        await sleep(300000);
      } else if (msg.indexOf('未配置') >= 0 || msg.indexOf('运行包缺失') >= 0) {
        await sleep(60000);
      } else {
        errs++;
        await sleep(Math.min(5000 * errs, 30000));
      }
      continue;
    } finally {
      gwTypingClear('wx');
    }
    // 正常周期：getupdates 服务端挂 ~35s；空闲（未接入微信）也 10s 一探，不热转
    await sleep(10000);
  }
}

// ---------------- v14 僵尸自愈看门狗 ----------------

/** 实测根因（用户反馈「QQ 接入过一会会断开 / AI 不回消息 / 断连」）：Bun 的 fetch 在
 *  中继长连接上偶发挂死——AbortSignal.timeout 不触发（Bun 已知坑），wxLoop 卡在 tick()
 *  里、connectQq 卡在取凭证/网关地址里：进程活着、HTTP 状态页活着，但收发全部停摆
 *  （状态页上 lastRunAt / reconnects 永远停在同一秒）。旧拉活机制全部失灵：keeper 只看
 *  端口、页面只看 running 标志、云端被连接锁挡住。
 *  看门狗：每 20s 检查一次活力——微信循环 lastRunAt 冻结 >150s（正常 ≤60s 一轮；
 *  TOKEN_EXPIRED 的 5 分钟静默重探除外）→ 判定僵尸 → process.exit(1)：im-keeper.sh 检测端口
 *  掉线秒级拉起 + gateway-state.json 启动自恢复 → 全量自愈（比永远僵尸强得多）。 */
let gwWatchTimer: ReturnType<typeof setInterval> | null = null;
let gwQqSig = '';
let gwQqSigAt = 0;

function startGwWatchdog(gen: number): void {
  if (gwWatchTimer) clearInterval(gwWatchTimer);
  gwWatchTimer = setInterval(() => {
    if (!rt || rt.gen !== gen || !gwTeardownIsCurrent()) {
      if (gwWatchTimer) clearInterval(gwWatchTimer);
      return;
    }
    // ① 微信循环冻结（含启动宽限 30s：lastRunAt=0 时不判）
    const wxStaleMs = Date.now() - rt.wx.lastRunAt;
    const tokenWait = /TOKEN_EXPIRED|Token 已过期/.test(rt.wx.lastError);
    if (rt.wx.lastRunAt > 0 && wxStaleMs > (tokenWait ? 400_000 : 150_000)) {
      console.log('[im-gateway] 僵尸自愈：微信循环冻结 ' + Math.round(wxStaleMs / 1000) + 's → 重启进程（keeper 拉起 + 自恢复）');
      glog('[im-gateway] 僵尸自愈：微信循环冻结 ' + Math.round(wxStaleMs / 1000) + 's → 重启进程');
      process.exit(1);
    }
    // v30 首轮冻结盲区补上：lastRunAt===0（首轮 tick 从未返回）且网关已启动 >150s → 同样是
    // 冻结。旧版 lastRunAt=0 直接跳过 = 首轮挂死（fetch 挂死/Bun 超时失灵）永不自愈，
    // 状态页永远「running 但 lastRunAt=0」——「接入后发消息不回」的僵尸盲区之一。
    if (rt.wx.lastRunAt === 0 && Date.now() - rt.startedAt > 150_000) {
      console.log('[im-gateway] 僵尸自愈：首轮 tick 冻结 >150s（lastRunAt=0）→ 重启进程');
      glog('[im-gateway] 僵尸自愈：首轮 tick 冻结 >150s（lastRunAt=0）→ 重启进程');
      process.exit(1);
    }
    // v32 ② QQ 卡在 connecting/error 且不再推进（健康重试每 ≤30s 必动 reconnects/lastError）
    const qqSig = [rt.qq.state, rt.qq.reconnects, rt.qq.events, rt.qq.lastError, rt.qq.lastSeq].join('|');
    if (qqSig !== gwQqSig) {
      gwQqSig = qqSig;
      gwQqSigAt = Date.now();
    } else if (
      (rt.qq.state === 'connecting' || rt.qq.state === 'error') &&
      Date.now() - gwQqSigAt > 150_000
    ) {
      console.log('[im-gateway] 僵尸自愈：QQ 连接停摆 ' + rt.qq.state + ' 超过 150s → 重启进程（keeper 拉起 + 自恢复）');
      process.exit(1);
    }
    // v32 ③ 僵尸连接自愈②（20s 独立看门狗——不依赖心跳定时器存活）：QQ 状态是 ready 但
    // socket 已死（远端断开 onclose 不派发）或心跳新鲜度超 150s → 主动走重连（Resume 续传）。
    const hbStale = Date.now() - rt.qq.hbAt > 150_000;
    if (rt.qq.state === 'ready' && (hbStale || !ws || ws.readyState === 2 || ws.readyState === 3)) {
      console.log(
        '[im-gateway] 僵尸自愈：QQ 状态 ready 但' +
          (hbStale ? '心跳已 ' + Math.round((Date.now() - rt.qq.hbAt) / 1000) + 's 无 ACK' : '连接已死（onclose 未派发）') +
          ' → 主动重连（Resume 续传）',
      );
      scheduleReconnect(gen);
    }
  }, 20_000);
}

// ---------------- 生命周期 ----------------

function statusJson(): Record<string, unknown> {
  // v25 真机「正在输入」：每通道 { contactKey, since }（120 秒陈旧兜底——过期项不输出，
  // 站内 GET 轮询拿它把「对方正在输入…」同步到对应会话）；网关没跑时输出空对象保持结构稳定
  const typingOut: { wx?: TypingEntry; qq?: TypingEntry } = {};
  const tw = gwTypingOf('wx');
  if (tw) typingOut.wx = tw;
  const tq = gwTypingOf('qq');
  if (tq) typingOut.qq = tq;
  // v2.5.6 连发档位回显（网站 ClawBot 页展示「连发：N 条/次」）；v32 QQ 档位回迁
  const replyCountOut = { weixin: readChannelReplyCount('weixin'), qq: readChannelReplyCount('qq') };
  // v31 延迟回复档位回显（网站设置页显示当前延迟秒数）
  const delayReplyOut = { weixin: readChannelDelaySec('weixin'), qq: readChannelDelaySec('qq') };
  // v31 引擎健康快照（真实报错透传 + 客户端 LLM 漂移自愈用）：personaReady/llmModel 一眼
  // 可见——网关 local-config.json 里的模型与站内 API 配置漂移（中转站下架旧模型名导致
  // 真机零回复）时，客户端拿到 engine.llmModel 对比当前配置即可自动重推运行包。
  const engineOut = engineSnapshot();
  if (!rt) {
    return { running: false, qq: { state: 'disabled' }, wx: { running: false }, typing: typingOut, replyCount: replyCountOut, delayReply: delayReplyOut, supaWrite: gwSupaBreakerOut(), engine: engineOut };
  }
  return {
    running: true,
    startedAt: rt.startedAt,
    ref: rt.ref,
    mode: rt.mode,
    // v27b 泄漏可观测性：wsAlive=本代 WS 连接健康；wsTracked=全进程注册表里活着的 WS
    // 总数（跨代累计——健康网关稳态恒为 1；>1 即存在泄漏代）
    qq: { ...rt.qq, hbInterval, wsAlive: ws && ws.readyState === 1 ? 1 : 0, wsTracked: [...gwWsRegistry()].filter((s) => s.readyState === 0 || s.readyState === 1).length },
    wx: { running: true, ...rt.wx },
    typing: typingOut,
    // v2.5.6 连发档位回显
    replyCount: replyCountOut,
    // v31 延迟回复档位回显
    delayReply: delayReplyOut,
    // v22 Supabase 写通道熔断状态（站内 ClawBox 通道状态源同字段消费）
    supaWrite: gwSupaBreakerOut(),
    // v31 引擎健康快照（llmReady/llmModel/personaReady）
    engine: engineOut,
  };
}

/** v22 云端写熔断观测字段：{ state, fails, lastErr, until }——ok=云端镜像正常写；
 *  cooling=冷却中（云端写全走本地）；halfopen=冷却到期的探测瞬间（对外同按受限理解） */
function gwSupaBreakerOut(): { state: GwSupaBreaker['state']; fails: number; lastErr: string; until: number } {
  const b = gwSupaBreaker();
  return { state: b.state, fails: b.fails, lastErr: b.lastErr, until: b.until };
}

// ---------------- v8 自恢复：网关状态落盘（重启/热重载后自动拉起） ----------------

/** 落盘文件（只存中继参数——不含用户项目密钥，密钥仍只在浏览器）：服务重启后读它自动恢复在线。
 *  用户反馈「有时候会断连」的根因之一：网关状态在内存里，mini-service 重启（热重载/进程重启）
 *  就丢，没人打开页面就再也没人拉起，TA 静默下线直到主人发现。落盘 + 启动自恢复后不再依赖有人开着页面。 */
const STATE_FILE = 'gateway-state.json';

function stateFilePath(): string {
  return fileURLToPath(new URL('./' + STATE_FILE, import.meta.url));
}

interface PersistedState {
  v: 1;
  supaUrl: string;
  ref: string;
  relayUrl: string;
  relaySecret: string;
  savedAt: number;
}

function readPersistedState(): PersistedState | null {
  try {
    const raw = readFileSync(stateFilePath(), 'utf8');
    const j = JSON.parse(raw) as PersistedState;
    if (j && j.v === 1 && typeof j.relayUrl === 'string' && typeof j.relaySecret === 'string' && j.relaySecret) return j;
    return null;
  } catch {
    return null;
  }
}

function writePersistedState(s: PersistedState): void {
  try {
    writeFileSync(stateFilePath(), JSON.stringify(s));
  } catch {
    /* 落盘失败不影响本次运行 */
  }
}

function clearPersistedState(): void {
  try {
    unlinkSync(stateFilePath());
  } catch {
    /* 本就不存在 */
  }
}

/** 探测云端函数代际：ping 动作（所有版本都无害）带 ver>=8 才支持 read-file 中继 */
async function probeRelayCapability(relayUrl: string, relaySecret: string): Promise<{ ok: boolean; msg: string }> {
  try {
    const r = await fetch(relayUrl + '?action=ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Task-Secret': relaySecret },
      body: '{}',
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; ver?: number } | null;
    if (r.status === 401) return { ok: false, msg: '任务密钥不匹配：请回手机 App 设置 → 云端助手 重新点「一键部署」升级函数' };
    if (!j || !j.ok) return { ok: false, msg: '云端函数不可达或未部署（HTTP ' + r.status + '）——请确认已完成一键部署' };
    if ((Number(j.ver) || 0) < 8) return { ok: false, msg: '云端函数是旧版（不带中继读能力）——请回手机 App 设置 → 云端助手 再点一次「一键部署」' };
    return { ok: true, msg: '' };
  } catch (e) {
    return { ok: false, msg: '连不上云端函数：' + String((e as Error)?.message || e).slice(0, 80) };
  }
}

async function startGateway(supaUrl: string, supaKey: string, ref: string, relayUrl: string, relaySecret: string): Promise<{ ok: boolean; msg: string }> {
  const url = String(supaUrl || '').replace(/\/+$/, '');
  const key = String(supaKey || '');
  const relay = String(relayUrl || '').replace(/\/+$/, '');
  const rsecret = String(relaySecret || '');
  // v2.5.0 本地模式：无任何 Supabase 凭证（url 为空）→ 允许，走本地直推配置；
  // url 非空但不是合法 Supabase 地址 → 报错（防拼写错静默降级本地）
  if (url && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) return { ok: false, msg: 'supaUrl 不是有效的 Supabase 项目地址' };
  if (rt && rt.ref === ref) return { ok: true, msg: '网关已在运行' };

  // v19 级联根修：不再「先探测后停旧」——按候选通道逐个【物化 + 真读一次运行包】，全通过
  // 才停旧换新。旧版流程（探测中继 402 → 降级直连 → 先停旧网关 → 直连 Storage 也 402 →
  // 新网关起不来）会把唯一还在线的网关弄死（用户实测：项目被平台限制（402 restricted）时
  // 网关静默全灭，微信/QQ 全部下线）。现在：中继优先（任务密钥部署时注入、不随 JWT 轮换），
  // 读不成再试直连；两条都读不成 → 报错返回，【不动现有 rt】（秒回加速照常跑，页面看门狗
  // 每 6 秒会再来试——限制解除即自动恢复）。探测（probeRelayCapability）只作日志参考。
  const candidates: Array<'relay' | 'direct' | 'local'> = [];
  if (relay && rsecret) candidates.push('relay');
  if (key.length >= 20) candidates.push('direct');
  // v2.5.0 本地模式候选（无凭证时）：有直推配置就能免费跑（loadConfig 本地优先）
  if (!candidates.length) {
    if (readLocalConfig()) {
      candidates.push('local');
    } else {
      return { ok: false, msg: '缺少启动配置：本机没有 local-config.json 直推配置，也没填云端凭证——到 设置 → ClawBot 接入一次微信即可' };
    }
  }
  let lastFail = '';
  for (const mode of candidates) {
    if (mode === 'relay') {
      const probe = await probeRelayCapability(relay, rsecret);
      if (!probe.ok) console.log('[im-gateway] 中继探测不通过（继续真实试读兜底）：', probe.msg);
    }
    const core = materializeCore(mode === 'local' ? '' : url, mode === 'relay' ? '' : key, mode === 'relay' ? relay : '', mode === 'relay' ? rsecret : '');
    // v27b 热重载竞态防泄漏：物化/读包是 async 窗口（中继 25s 超时最坏）——期间模块又被
    // bun --hot 重载（连续编辑场景）则本轮启动作废（新一代已在启动）；旧版照样组装 rt
    // + 起 wxLoop/connectQq——拆除函数只拆「上一代已存在的资源」，对本代「迟到创建」的
    // 资源鞭长莫及（实测连发几次编辑后进程内又叠出 5 条 QQ WS——泄漏以新形态复发）。
    if (!gwTeardownIsCurrent()) {
      console.log('[im-gateway] 热重载竞态：启动窗口内模块已重载 → 本轮启动作废（新一代已接管）');
      return { ok: false, msg: '模块已热重载：本轮启动作废（新一代已接管）' };
    }
    // 启动自检：真实读一次运行包（密钥错/包缺失立刻换下一候选，不静默空转）
    try {
      await core.loadConfig(true);
    } catch (e) {
      lastFail = lastFail || String((e as Error)?.message || e).slice(0, 120);
      console.log('[im-gateway] ' + mode + '通道读运行包失败：', lastFail);
      continue;
    }
    // v27b 同上：读包又是一个 async 窗口——重读一次代际（stopGateway 的 await 同理）
    if (!gwTeardownIsCurrent()) {
      console.log('[im-gateway] 热重载竞态：读包窗口内模块已重载 → 本轮启动作废（新一代已接管）');
      return { ok: false, msg: '模块已热重载：本轮启动作废（新一代已接管）' };
    }
    // 新通道就绪：此刻才停旧换新（级联根修——旧网关一直在线到这一步）
    if (rt) await stopGateway();
    if (!gwTeardownIsCurrent()) {
      console.log('[im-gateway] 热重载竞态：停旧窗口内模块已重载 → 本轮启动作废（新一代已接管）');
      return { ok: false, msg: '模块已热重载：本轮启动作废（新一代已接管）' };
    }
    // 中继模式落盘（自恢复用；直连模式不落盘——密钥不该进磁盘；本地模式无凭证不落盘）
    if (mode === 'relay') {
      writePersistedState({ v: 1, supaUrl: url, ref: ref || url.replace(/^https:\/\//, '').split('.')[0], relayUrl: relay, relaySecret: rsecret, savedAt: Date.now() });
    } else {
      clearPersistedState();
    }
    // 上面 loadConfig 已通过：组装 rt 并启动全部循环
    const gen = 1;
    rt = {
      gen,
      ref: ref || url.replace(/^https:\/\//, '').split('.')[0],
      startedAt: Date.now(),
      mode,
      // v20 连接参数快照：push-config 热重物化用（同一套参数 + 新本地注入）
      supaUrl: url,
      supaKey: mode === 'relay' ? '' : key,
      relayUrl: mode === 'relay' ? relay : '',
      relaySecret: mode === 'relay' ? rsecret : '',
      core,
      wx: { lastRunAt: 0, lastError: '', replied: 0 },
      qq: { state: 'connecting', sessionId: '', botName: '', lastSeq: 0, lastEventAt: 0, events: 0, reconnects: 0, lastError: '', hbOk: false, hbAt: Date.now() },
    };
  // qqSeen 跨连接保留无意义：清掉
  qqSeen.clear();
  wantClose = false;
  reconnectDelay = 2000;
  void wxLoop(gen);
  void connectQq(gen);
  // v14 僵尸自愈看门狗（fetch 挂死/循环停摆 → process.exit → keeper 拉起 + 自恢复）
  startGwWatchdog(gen);
  // v9：QQ 连接锁续期（每 30s）——QQ 在线期间云端函数 cron-cycle 看到新鲜锁就不另开
  // 第二条连接（同一账号两条连接会互踢会话）。只有【真在线（ready）】才占锁——连接
  // 挂了（connecting/error）不再刷锁：锁过期后云端接手，网关自愈重连成功后重新占锁。
  if (qqLockTimer) clearInterval(qqLockTimer);
  qqLockTimer = setInterval(() => {
    if (!rt || rt.gen !== gen || !gwTeardownIsCurrent()) {
      if (qqLockTimer) clearInterval(qqLockTimer);
      return;
    }
    if (rt.qq.state !== 'ready') return; // 没真在线不占锁
    void rt.core.refreshQqWsLock('gw').catch(() => undefined);
  }, 30000);
  // v12 凭证看门狗（每 30s）：QQ 在线期间重读运行包——手机 App「断开连接」后凭证段
  // 被移除时拆长连接（真机 QQ 上 TA 下线）；网络读失败不打扰在线连接。
  if (qqCfgTimer) clearInterval(qqCfgTimer);
  qqCfgTimer = setInterval(() => {
    if (!rt || rt.gen !== gen || !gwTeardownIsCurrent()) {
      if (qqCfgTimer) clearInterval(qqCfgTimer);
      return;
    }
    if (rt.qq.state === 'disabled') return; // disabled 分支自己的 30s 重查已覆盖
    void rt.core
      .loadConfig(true)
      .then((cfg: { qq?: { appId?: string } } | null) => {
        if (!rt || rt.gen !== gen) return;
        if (!cfg || !cfg.qq || !cfg.qq.appId) disableQqChannel(gen);
      })
      .catch(() => undefined);
  }, 30000);
    return { ok: true, msg: '网关已启动：QQ WebSocket 长连接 + 微信自动回复' + (mode === 'relay' ? '（云端函数中继通道）' : mode === 'local' ? '（本地配置模式，免云端）' : '') };
  }
  // 两条通道都读不成运行包：不动现有 rt（若有——秒回加速照常在线），如实报因；
  // 页面看门狗每 6 秒会再试（Supabase 平台限制解除即自动恢复）。
  return {
    ok: false,
    msg:
      '网关读取云端运行包失败（中继/直连两条通道都试过）：' +
      (lastFail || '未知原因') +
      '——多为 Supabase 项目被平台限制（402）或运行包未同步；网站开着时网关会自动重试恢复',
  };
}

async function stopGateway(): Promise<{ ok: boolean; msg: string }> {
  if (!rt) {
    clearPersistedState();
    return { ok: true, msg: '网关本就未在运行' };
  }
  const cur = rt;
  rt = null;
  stopQq();
  if (gwWatchTimer) {
    clearInterval(gwWatchTimer);
    gwWatchTimer = null;
  }
  clearPersistedState(); // v8：自恢复状态一并清掉（重启后不再自动拉起）
  cur.gen = -1; // 让微信循环自然退出（下一轮 while 判定失败）
  return { ok: true, msg: '网关已停止（QQ 长连接已断开、微信自动回复已停）' };
}

// ---------------- v26 热重载泄漏根治（重复回复风暴根修） ----------------

/** 模块每被 bun --hot 重新求值一次就登记一代拆除函数（globalThis 槽位）。新代加载时：
 *  ①调上一代拆除函数（旧 rt.gen=-1 → 旧 wxLoop 下一轮 while 退出；wantClose=true →
 *    旧帧处理/心跳/重连全停；stopQq 关旧 socket + 停全部 QQ 定时器；看门狗停）；
 *  ②WebSocket 注册表兜底再关一遍（更早代没拆干净的、拆函数丢失的）；
 *  ③登记本代的拆除函数供下代调用。此后进程内任意时刻只有一代循环 + 一条 QQ WS 在跑。
 *  实测（v26 之前）：ss 可见同进程 7 条连到 QQ 网关 IP 的 socket、8 个活跃 session_id
 *  交错 RESUMED——每条都在独立收同一条消息并回复 → 真机「一条消息被回五六遍」。 */
const GW_TEARDOWN_SLOT = '__gwLeakTeardown';

function installGwLeakTeardown(): void {
  const g = globalThis as Record<string, unknown>;
  const prev = g[GW_TEARDOWN_SLOT] as (() => void) | undefined;
  if (typeof prev === 'function') {
    try {
      prev();
      console.log('[im-gateway] 热重载：上一代循环/连接已拆除（防泄漏重复回复）');
    } catch {
      /* 旧代拆不干净不阻塞新代启动（注册表兜底会再关） */
    }
  }
  gwWsCloseAll(); // 兜底：注册表里还活着的 socket 全关（旧代码没登记拆除函数时的保险）
  const myTeardown = () => {
    wantClose = true; // 旧代帧处理/心跳/重连判定全停
    if (rt && rt.gen !== -1) rt.gen = -1; // 旧 wxLoop 下一轮 while 退出（stopGateway 同款手法）
    stopQq(); // 关旧 socket + 停 hb/lock/cfg/reconnect 全部定时器
    if (gwWatchTimer) {
      clearInterval(gwWatchTimer);
      gwWatchTimer = null;
    }
    gwWsCloseAll(); // 注册表兜底：拆函数覆盖不到的早期 socket 一并关闭
  };
  g[GW_TEARDOWN_SLOT] = myTeardown;
  CUR_TEARDOWN = myTeardown; // v27b 本代标识（async 边界后的代际自检用）
  // v29 槽位持有者兜底（根治「拆了旧的、新的没起来」）：模块评估风暴里，领取槽位的那代
  // 可能中途崩掉/启动竞态作废/自恢复失败——上一代已被它拆光、它自己又没跑起来 → 网关静默
  // 下线或连接冻结在 connecting（实测 rt 归属代 ≠ 槽位持有代时全部定时器/重连守卫失活）。
  // 槽位持有代在评估早期（任何可能崩的代码之前）挂一个 20s 自愈定时器：届时若没有健康的
  // rt（rt 为 null 或已被拆成 gen=-1），用落盘参数自行拉起——保证「最后一个槽位持有代」
  // 永远有一个在跑的网关。新一代接槽后本定时器的代际自检自然失活。
  try {
    setTimeout(() => {
      if (!gwTeardownIsCurrent()) return; // 已被更新一代接槽：不是本代的事
      if (rt && rt.gen !== -1) return; // 已有健康 rt（本代正常启动/别代启动且未被拆）
      const ps = readPersistedState();
      if (!ps) {
        // v31 本地模式兜底（真机微信/QQ「AI 不回消息」服务端半边根修）：local 模式无凭证
        // 不落盘——旧版重启/热重载后槽位兜底永远等不到落盘参数，网关静默下线（QQ/微信
        // 全断，直到手动再接入）。本地直推配置还在就足以本地模式拉起（loadConfig 本地优先）。
        if (!readLocalConfig()) return;
        console.log('[im-gateway] 槽位兜底：20s 内未见健康网关 → 本地模式自愈拉起（无落盘参数）');
        void startGateway('', '', 'local', '', '')
          .then((r) => {
            if (r.ok) console.log('[im-gateway] 槽位兜底：本地模式网关已自愈恢复在线');
          })
          .catch(() => undefined);
        return;
      }
      console.log('[im-gateway] 槽位兜底：20s 内未见健康网关 → 用落盘参数自行拉起（评估风暴自愈）');
      void startGateway(ps.supaUrl, '', ps.ref, ps.relayUrl, ps.relaySecret)
        .then((r) => {
          if (r.ok) console.log('[im-gateway] 槽位兜底：网关已自愈恢复在线');
        })
        .catch(() => undefined);
    }, 20_000);
  } catch {
    /* 定时器挂不上（极端环境）不影响主流程 */
  }
}

installGwLeakTeardown();

// ---------------- HTTP 服务（Caddy 转发 /api/im-gateway?XTransformPort=3100） ----------------

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    // v13 本地 TTS 合成端点（云端核心 QQ 语音条用；仅本机/本进程访问，不经 Caddy 对外）
    if (url.pathname === '/tts' && req.method === 'POST') {
      return handleLocalTts(req);
    }
    // v20 本地识图端点（云端核心 QQ 入站图片转描述用；同 TTS 仅本机访问）
    if (url.pathname === '/vlm' && req.method === 'POST') {
      return handleLocalVlm(req);
    }
    // v21 本地历史端点（核心 appendQqHistory / saveWxHistory 镜像落盘；仅本机访问）
    if (url.pathname === '/hist' && req.method === 'POST') {
      return handleLocalHist(req);
    }
    // v2.5.8 入站图片落盘端点（核心 saveInboundImg 调；仅本机访问）：{ b64 } → public/im-img/
    // 返回 { ok, path }（path = /im-img/im-<sha1>.<ext>——历史条目带 img 路径，网站渲染真图）。
    if (url.pathname === '/im-img' && req.method === 'POST') {
      try {
        const body = (await req.json()) as { b64?: string };
        const b64 = typeof body.b64 === 'string' ? body.b64.replace(/^data:[^,]+,/, '') : '';
        if (!b64) return Response.json({ ok: false, error: 'empty b64' }, { status: 400 });
        const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
        const path = saveInboundImage(bytes);
        if (!path) return Response.json({ ok: false, error: 'not an image or too large' }, { status: 200 });
        return Response.json({ ok: true, path });
      } catch (e) {
        return Response.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 80) }, { status: 400 });
      }
    }
    // v22 本地历史兜底读（GET /hist?channel=qq|wx）：核心云端历史读失败且内存为空时
    // 回落读本机镜像文件（sources.ts v22 的 localHistFetch 调这里）；仅本机访问（不经 Caddy 对外）
    if (url.pathname === '/hist' && req.method === 'GET') {
      const ch = url.searchParams.get('channel') === 'qq' ? 'qq' : 'wx';
      const msgs = readLocalHist(ch === 'qq' ? LOCAL_QQ_HIST_FILE : LOCAL_WX_HIST_FILE);
      return Response.json({ ok: true, msgs, n: msgs.length });
    }
    // v26 本地微信轮询态（POST /state {buf, seen, at} → local-wx-state.json；GET /state 读回）：
    // 游标/已回清单双写本地——Supabase 402 受限期间（断路器把云端写全短路）重启/热重载
    // 不再从陈旧云端游标重收整批积压重回复（「一条消息被回五六遍」的放大源）。
    // 仅本机访问（不经 Caddy 对外）；写失败不影响收发主流程。
    if (url.pathname === '/state' && req.method === 'POST') {
      let body: Record<string, any> = {};
      try {
        body = (await req.json()) as Record<string, any>;
      } catch {
        return Response.json({ ok: false, error: 'bad json' }, { status: 400 });
      }
      const buf = typeof body.buf === 'string' ? body.buf.slice(0, 4096) : '';
      if (!buf) return Response.json({ ok: false, error: 'empty buf' }, { status: 400 });
      const seen = Array.isArray(body.seen) ? (body.seen as unknown[]).map((x) => String(x)).slice(0, 200) : [];
      try {
        const file = localFilePath(LOCAL_WX_STATE_FILE);
        // v4.6.0 dev watcher protection: cursor and already-seen list both unchanged → skip write.
        // Previously, every poll wrote at a fresh timestamp; the file content changed every time → the Next dev
        // watcher kept rebuilding infinitely (logged-in web/APP page reloads infinitely, E2E and real-device preview both affected).
        // The at field is only a "last real change" marker; when state is unchanged it stays at the old value.
        let prev: { buf?: unknown; seen?: unknown } | null = null;
        try {
          prev = JSON.parse(readFileSync(file, 'utf8')) as { buf?: unknown; seen?: unknown };
        } catch { /* never written */ }
        const prevBuf = prev && typeof prev.buf === 'string' ? prev.buf : '';
        const prevSeen = prev && Array.isArray(prev.seen) ? (prev.seen as unknown[]).map((x) => String(x)).join('\u0000') : '';
        if (prevBuf === buf && prevSeen === seen.join('\u0000')) {
          return Response.json({ ok: true, unchanged: true });
        }
        writeFileSync(file, JSON.stringify({ buf, seen, at: Number(body.at) || Date.now() }));
        return Response.json({ ok: true });
      } catch (e) {
        return Response.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 80) }, { status: 503 });
      }
    }
    if (url.pathname === '/state' && req.method === 'GET') {
      let data: { buf: string; seen: string[]; at: number } | null = null;
      try {
        const j = JSON.parse(readFileSync(localFilePath(LOCAL_WX_STATE_FILE), 'utf8')) as { buf?: string; seen?: string[]; at?: number };
        if (j && typeof j.buf === 'string' && j.buf) data = { buf: j.buf, seen: Array.isArray(j.seen) ? j.seen : [], at: Number(j.at) || 0 };
      } catch {
        /* 没写过 → null */
      }
      return Response.json({ ok: true, data });
    }
    // v31 永久记忆端点（仅本机访问）：核心 loadMem/saveMem 调用——真机聊天永久摘要存本机文件
    if (url.pathname === '/mem' && req.method === 'GET') {
      const ch = url.searchParams.get('channel') === 'qq' ? 'qq' : 'wx';
      return Response.json({ ok: true, digest: readLocalMem(ch) });
    }
    if (url.pathname === '/mem' && req.method === 'POST') {
      let body: Record<string, any> = {};
      try {
        body = (await req.json()) as Record<string, any>;
      } catch {
        return Response.json({ ok: false, error: 'bad json' }, { status: 400 });
      }
      const ch = String(body.channel || '') === 'qq' ? 'qq' : 'wx';
      const digest = typeof body.digest === 'string' ? body.digest.slice(0, 8000) : '';
      writeLocalMem(ch, digest);
      glog('[im-gateway] 永久记忆已落盘（' + ch + '）：' + digest.length + ' 字');
      return Response.json({ ok: true });
    }
    if (url.pathname !== '/api/im-gateway') {
      return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    }
    if (req.method === 'GET') {
      return Response.json(statusJson());
    }
    if (req.method === 'POST') {
      let body: Record<string, any> = {};
      try {
        body = (await req.json()) as Record<string, any>;
      } catch {
        return Response.json({ ok: false, msg: '请求体不是 JSON' }, { status: 400 });
      }
      const op = String(body.op || '');
      if (op === 'start') {
        const r = await startGateway(
          String(body.supaUrl || ''),
          String(body.supaKey || ''),
          String(body.ref || ''),
          String(body.relayUrl || ''),
          String(body.relaySecret || ''),
        );
        return Response.json(r);
      }
      if (op === 'stop') {
        return Response.json(await stopGateway());
      }
      // v20 push-config：网站同步运行包时同源直推（绕开 Storage 402/502 拒收）：落盘
      // local-config.json / local-emoticons.json；网关运行中即时热重物化（loadConfig 本地
      // 优先 + 直推表情包并入清单，QQ/微信循环不断线——Storage 受限期间网关人设/连发/
      // 表情包/语音配置照样最新）。云端上传成败与此无关（两路并行互不阻断）。
      // pkg=null = 清除本地直推（回退云端 Storage 为配置源——测试清理/排查用）。
      if (op === 'push-config') {
        const pkg = body.pkg && typeof body.pkg === 'object' ? (body.pkg as Record<string, unknown>) : null;
        if (!body.hasOwnProperty?.('pkg') || body.pkg === undefined) {
          return Response.json({ ok: false, msg: '运行包格式不对（缺 pkg 对象）' }, { status: 200 });
        }
        try {
          if (pkg === null) {
            try { unlinkSync(localFilePath(LOCAL_CONFIG_FILE)); } catch { /* 本就不存在 */ }
            try { unlinkSync(localFilePath(LOCAL_EMOTICONS_FILE)); } catch { /* 本就不存在 */ }
          } else {
            writeFileSync(localFilePath(LOCAL_CONFIG_FILE), JSON.stringify(pkg));
            if (Array.isArray(body.emoticons)) {
              writeFileSync(localFilePath(LOCAL_EMOTICONS_FILE), JSON.stringify(body.emoticons));
            } else {
              try { unlinkSync(localFilePath(LOCAL_EMOTICONS_FILE)); } catch { /* 本就不存在 */ }
            }
          }
          if (rt) {
            const core = materializeCore(rt.supaUrl, rt.supaKey, rt.relayUrl, rt.relaySecret);
            rt.core = core; // 热生效：本轮在飞的旧核心跑完，下一轮 tick/handleQqEvent 自然换新
            console.log('[im-gateway] 运行包直推已热生效（loadConfig 本地优先 + 直推表情包并入）');
            glog('[im-gateway] 运行包直推已热生效');
          } else {
            // v30 接入即秒回：网关没在跑（rt 因热重载/自恢复失败静默丢失，UI 开关仍显示开）→
            //  落盘参数还在就立即用新直推的运行包自动拉起（loadConfig 本地优先，刚落盘的
            //  pkg 即刻生效）——「接入后发消息不回，要手动关开秒回加速才回」的服务端半边根修。
            //  没有落盘参数（从未启动过网关）则等客户端 ensureImGatewayRunning 带凭证拉起。
            const ps = readPersistedState();
            if (ps) {
              glog('[im-gateway] 直推时网关未运行 → 用落盘参数自动拉起');
              void startGateway(ps.supaUrl, '', ps.ref, ps.relayUrl, ps.relaySecret)
                .then((r) => glog('[im-gateway] 直推自愈：' + (r.ok ? '网关已自动拉起' : '拉起失败 ' + r.msg)))
                .catch((e) => glog('[im-gateway] 直推自愈异常：' + String((e as Error)?.message || e).slice(0, 80)));
            } else {
              glog('[im-gateway] 直推落盘（网关未运行且无落盘参数——等待客户端带凭证拉起）');
            }
          }
          return Response.json({
            ok: true,
            msg: pkg === null
              ? '本地直推已清除（网关回退云端 Storage 配置源）'
              : '运行包已直推本机网关' + (rt ? '（已热生效）' : '（网关未运行：已存盘并尝试自动拉起）'),
          });
        } catch (e) {
          return Response.json({ ok: false, msg: '直推落盘失败：' + String((e as Error)?.message || e).slice(0, 100) }, { status: 200 });
        }
      }
      // v21 聊天历史本地通道（网站拉取优先读网关本机文件——Storage 402/502 受限期间
      // 真机收发记录照常显示；网关不在线时网站自己回退云端 Storage 直读/中继）
      if (op === 'qq-history' || op === 'wx-history') {
        const file = op === 'qq-history' ? LOCAL_QQ_HIST_FILE : LOCAL_WX_HIST_FILE;
        const msgs = readLocalHist(file);
        return Response.json({ ok: true, msgs, n: msgs.length });
      }
      // v16 send-active（站内「主动发消息」引擎触发）：把站内已生成的主动内容发到真机
      // 微信/QQ（cloudSendActive：微信用最近会话上下文、QQ 用活跃消息接口——QQ 每月限 4 条）。
      // v31 指纹幂等（机主实测截图实锤：6 条关怀消息完整重复两遍）：通道/网关两级路径在
      // 「服务端已发出但回包慢/客户端超时判失败」时会各自再发一遍——同 (channel+texts)
      // 指纹 5 分钟内只真发一次，重复请求直接回成功（上层不重试、不炸流程）。
      if (op === 'send-active') {
        if (!rt) return Response.json({ ok: false, error: '网关未在运行' }, { status: 200 });
        const g = globalThis as Record<string, unknown>;
        if (!(g.__gwActiveFp instanceof Map)) g.__gwActiveFp = new Map<string, number>();
        const fpMap = g.__gwActiveFp as Map<string, number>;
        const fp = JSON.stringify([String(body.channel || ''), Array.isArray(body.texts) ? body.texts : []]).slice(0, 500);
        const prevAt = fpMap.get(fp);
        if (prevAt && Date.now() - prevAt < 5 * 60_000) {
          glog('[im-gateway] send-active 幂等命中：同内容 5 分钟内已转发过，跳过（防重复发送）');
          return Response.json({ ok: true, sent: 0, deduped: true, msg: '同内容 5 分钟内已转发过——防重复直接跳过' });
        }
        try {
          const cfg = await rt.core.loadConfig(false);
          const r = await rt.core.cloudSendActive(cfg, String(body.channel || ''), Array.isArray(body.texts) ? body.texts : []);
          if (r && (r as { ok?: boolean }).ok) {
            // 发送成功才记指纹（失败不记：下轮重试不受拦）
            fpMap.set(fp, Date.now());
            if (fpMap.size > 60) {
              const cutoff = Date.now() - 5 * 60_000;
              for (const [k, at] of [...fpMap.entries()]) if (at < cutoff) fpMap.delete(k);
            }
          }
          return Response.json(r);
        } catch (e) {
          return Response.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 140) }, { status: 200 });
        }
      }
      // v10 refresh（v32 恢复）：手机 App 周期性重推运行包后，通知网关立即重查 QQ 凭证（只对
      // disabled 生效——已连接/连接中不动，防双连接）。免去等待 30s 重试周期。
      // v12：先复位 wantClose——disableQqChannel 拆连接后留着 true，connectQq 会直接早退。
      if (op === 'refresh') {
        if (rt && rt.qq.state === 'disabled') {
          wantClose = false;
          void connectQq(rt.gen);
          return Response.json({ ok: true, msg: 'QQ 凭证待重查：已发起重连' });
        }
        return Response.json({ ok: true, msg: rt && rt.qq.state !== 'disabled' ? 'QQ 已在线，无需重连' : '网关未在运行' });
      }
      // v2.5.6 连发档位（网站 im-channel-sync 每轮推送）：{wx?: n, qq?: n} → 写
      // local-channel-settings.json（网关核心经 __GW_REPLY_COUNT 槽位读、_shared/reply-engine
      // 三通道服务读同一份）；v32 QQ 档位回迁——真机回复条数全部跟随网页选择
      if (op === 'reply-count') {
        const wxN = Math.floor(Number(body.wx));
        const qqN = Math.floor(Number(body.qq));
        const vals: { weixin?: number; qq?: number } = {};
        if (wxN >= 1 && wxN <= 30) vals.weixin = wxN;
        if (qqN >= 1 && qqN <= 30) vals.qq = qqN;
        if (!Object.keys(vals).length) {
          return Response.json({ ok: false, msg: '档位不对（1~30）' }, { status: 200 });
        }
        writeChannelReplyCounts(vals);
        glog('[im-gateway] 连发档位已更新：' + JSON.stringify(vals));
        return Response.json({ ok: true, msg: '连发档位已更新（真机回复条数跟随网页选择）' });
      }
      // v31 延迟回复档位（网站 im-channel-sync 每轮推送）：{wx?: 秒, qq?: 秒} → 写
      // local-channel-settings.json 的 delayReply 段（0 = 立即回；核心经 __GW_REPLY_DELAY
      // 槽位读，真机消息进合并队列、窗口到期一次回——用户可设时长）
      if (op === 'reply-delay') {
        const wxSec = Math.floor(Number(body.wx));
        const qqSec = Math.floor(Number(body.qq));
        const vals: { weixin?: number; qq?: number } = {};
        if (wxSec >= 0 && wxSec <= 3600) vals.weixin = wxSec;
        if (qqSec >= 0 && qqSec <= 3600) vals.qq = qqSec;
        if (!Object.keys(vals).length) {
          return Response.json({ ok: false, msg: '延迟秒数不对（0~3600）' }, { status: 200 });
        }
        writeChannelReplyDelays(vals);
        glog('[im-gateway] 延迟回复档位已更新：' + JSON.stringify(vals) + '（0 = 立即回）');
        return Response.json({ ok: true, msg: '延迟回复已设置（' + JSON.stringify(vals) + ' 秒）' });
      }
      // v2.8 MCP 开关同步（网站 op:mcp-state 直推）：把 MCP 开关清单合进 local-config.json
      // mcp 段（reply-engine 60s 缓存自动吸收，不重物化不断线）——真机微信/QQ 回复引擎的
      // MCP 工具清单与网站「下一轮立即生效」同口径。
      if (op === 'mcp-state') {
        const on = Array.isArray(body.on) ? (body.on as unknown[]).filter((x): x is string => typeof x === 'string') : null;
        if (on === null) {
          return Response.json({ ok: false, msg: '缺 on 数组（当前开启的 MCP id 清单）' }, { status: 200 });
        }
        try {
          const file = localFilePath(LOCAL_CONFIG_FILE);
          let cfg: Record<string, unknown> = {};
          try {
            cfg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
          } catch { /* 无既有配置 → 空对象起步 */ }
          // v4.6.0 dev watcher protection: on list unchanged → skip write (at is just a sync timestamp; writing every poll
          // makes the Next dev watcher keep rebuilding infinitely — same root cause as /state).
          const curOn = cfg.mcp && Array.isArray((cfg.mcp as { on?: unknown[] }).on)
            ? ((cfg.mcp as { on: unknown[] }).on).map((x) => String(x)).join(',')
            : '';
          if (curOn === on.join(',')) {
            return Response.json({ ok: true, unchanged: true, msg: 'MCP 开关未变化（跳过落盘）' });
          }
          cfg.mcp = { on, at: Date.now() };
          writeFileSync(file, JSON.stringify(cfg));
          glog('[im-gateway] MCP 开关已同步：' + on.length + ' 个开启（reply-engine 下轮生效）');
          return Response.json({ ok: true, msg: 'MCP 状态已同步（真机回复引擎 ' + on.length + ' 个 MCP 开启，下一轮生效）' });
        } catch (e) {
          return Response.json({ ok: false, msg: '同步失败：' + String((e as Error)?.message || e).slice(0, 100) }, { status: 200 });
        }
      }
      return Response.json({ ok: false, msg: '未知 op：' + (op || '(空)') }, { status: 400 });
    }
    return Response.json({ ok: false, msg: 'method ' + req.method }, { status: 405 });
  },
});

console.log('[im-gateway] listening on :3100 — QQ WebSocket + 微信 iLink 7x24');

// v8 启动自恢复：落盘状态存在（上次是在线状态）→ 自动拉起网关（中继模式；服务重启/
// 热重载/进程崩溃后不再静默掉线——「有时候会断连」的根因修复）。失败只记日志，等页面拉起兑底。
// v31 本地模式自恢复：local 模式无凭证不落盘——旧版重启后静默下线（真机微信/QQ 全断）。
// 本地直推配置（local-config.json）在 → 本地模式直接拉起（loadConfig 本地优先，零凭证要求）。
{
  const ps = readPersistedState();
  if (ps) {
    void startGateway(ps.supaUrl, '', ps.ref, ps.relayUrl, ps.relaySecret)
      .then((r) => console.log('[im-gateway] 自恢复：', r.ok ? '已恢复在线' : '失败 ' + r.msg))
      .catch((e) => console.log('[im-gateway] 自恢复失败：', String((e as Error)?.message || e)));
  } else if (!rt && readLocalConfig()) {
    void startGateway('', '', 'local', '', '')
      .then((r) => console.log('[im-gateway] 本地模式自恢复：', r.ok ? '已恢复在线（本地直推配置）' : '失败 ' + r.msg))
      .catch((e) => console.log('[im-gateway] 本地模式自恢复失败：', String((e as Error)?.message || e)));
  }
}

// stress 1
// stress 2
// stress 3
// stress 4
// stress 5
// stress 6
// stress 7
// stress 8
