'use client';

/**
 * 主动消息真机跟随（v16，机主定调「主动发消息让他跟跟随网站里面设置的」）：
 * 网站的「主动发消息」引擎（ProactiveMsgWatcher：定时/事件/自主/提醒/焦虑关怀五类触发；
 * 情侣空间作息提醒经 fireProactiveNudge 同样汇入）每次给角色投递主动消息时，就把同一份
 * 内容转发到真机微信/QQ，让真机上的 TA 跟着网站设置一起主动开口。
 * v4.7.0（机主令「只要是主动发信息的都让他也可以发到真机微信QQ里面」）：转发不再要求
 * 该联系人恰好是「绑定角色」——通道在线就转发（全部主动消息都到真机）。
 *
 * 转发链路（两级，静默 best-effort，绝不阻塞站内投递）：
 * ① 本站内置 IM 网关（/api/im-gateway?XTransformPort=3100，op=send-active）：网关在线时
 *    用它转发——走本站服务器，零用户配额消耗；
 * ② 云端函数 send-active 动作（经 /api/cloud-deploy 代理同源转发）：仅在网关没跑且
 *    用户「云端轮询」开关开着时兜底（尊重「停用=零配额消耗」的语义——停用轮询后主动
 *    转发不再烧用户的函数配额）。
 *
 * 微信侧用最近会话上下文（state/wx-lastctx.json，24h 内）代发；QQ 侧走活跃消息接口
 * （state/qq-active.json 记的 openid；QQ 平台限每用户每月 4 条，超限该次转发报错，
 * 静默记日志不影响站内）。旧版 v15 的 QQ 早安/晚安定时器已删除——主动时机完全由
 * 网站里各角色的「主动发消息」设置决定。
 */

import { wxCloudSnapshot } from './store';
import { fetchImChannelStatus, imChannelSend, type ImChannelKind } from '../im-channels';
// v22 云端健康断路器：熔断冷却期云端兑底转发直接跳过（免烧注定失败的请求）
import { cloudCooling } from './cloud-health';

/** 网关 HTTP 入口（经 Caddy 反代：浏览器同源 fetch，端口走 XTransformPort 查询参数） */
const GW_URL = '/api/im-gateway?XTransformPort=3100';

// ---------------- v31 转发指纹守卫（机主实测：真机上主动消息 6 条完整重复两遍） ----------------
// 根因形态：「通道服务实际已发出，但回包慢/客户端超时判失败」→ 上层判定未送达 → 换网关
// 路径把同一份内容再发一遍。同一份 (channel+texts) 指纹在 5 分钟窗口内只转发一次；
// 指纹存 localStorage（跨标签页共享——两个页面同时触发也不会双发）。网关侧另有同款
// 幂等（op=send-active 指纹表），双层防护。

const RELAY_FP_KEY = 'proactive-relay-fp-v1';
const RELAY_FP_WINDOW_MS = 5 * 60_000;

function loadRelayFps(): Record<string, number> {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(RELAY_FP_KEY) : null;
    const j = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function relayFpHit(fp: string): boolean {
  const map = loadRelayFps();
  const at = map[fp];
  return typeof at === 'number' && Date.now() - at < RELAY_FP_WINDOW_MS;
}

function relayFpNote(fp: string): void {
  try {
    const map = loadRelayFps();
    const now = Date.now();
    // 顺手清理过期项（表不无限膨胀）
    for (const k of Object.keys(map)) {
      if (now - map[k] >= RELAY_FP_WINDOW_MS) delete map[k];
    }
    map[fp] = now;
    if (typeof window !== 'undefined') window.localStorage.setItem(RELAY_FP_KEY, JSON.stringify(map));
  } catch {
    /* localStorage 不可用：本会话内存态由下方 Map 兜底 */
  }
}

/** 本会话内存兜底（localStorage 读写异常时至少同页内不双发） */
const relayFpMem = new Map<string, number>();

export interface RelayResult {
  ok: boolean;
  via: 'gateway' | 'cloud' | 'none';
  sent?: number;
  error?: string;
  /** v31 指纹守卫命中（同内容 5 分钟内已转发过，本次跳过） */
  deduped?: boolean;
}

/** 该联系人是否是真机通道的绑定角色 + 云端已部署（③云端函数兑底的门槛，与旧版一致）。
 *  v4.7.0（机主令「只要是主动发信息的都让他也可以发到真机微信QQ里面」）：
 *  ①MCP 通道转发不再看绑定角色——通道在线就转发（手机端登录态丢了/换浏览器了也照转，
 *  通道服务端自己知道发谁）。relayBound 仅保留给③云端函数兑底链路。 */
function relayTargetReady(_app: 'wx', _contactId: string): boolean {
  const st = wxCloudSnapshot();
  if (st.platform !== 'supabase' || !(st.supabase?.deployedAt ?? 0)) return false;
  return true;
}

/** ① MCP 三通道转发（v2.5.5 新增，不要求云端部署）：通道在线就逐条 imChannelSend
 *  （服务端发给最近联系人 = 真机上的机主）；任一条成功即算送达 */
async function relayViaChannels(app: 'wx', texts: string[]): Promise<RelayResult> {
  const kind: ImChannelKind = 'weixin';
  try {
    const st = await fetchImChannelStatus(kind);
    const online = Boolean(st?.running);
    if (!st || !online) return { ok: false, via: 'none', error: '通道未在线' };
    let sent = 0;
    for (const t of texts) {
      const r = await imChannelSend(kind, t);
      if (r.ok) sent++;
    }
    if (sent > 0) return { ok: true, via: 'gateway', sent };
    return { ok: false, via: 'none', error: '通道发送失败' };
  } catch (e) {
    return { ok: false, via: 'none', error: e instanceof Error ? e.message : String(e) };
  }
}

/** ① 网关转发：op=send-active（网关在线时用；服务器侧零用户配额） */
async function relayViaGateway(app: 'wx', texts: string[]): Promise<RelayResult> {
  try {
    const r = await fetch(GW_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'send-active', channel: app, texts }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!r.ok) return { ok: false, via: 'gateway', error: 'HTTP ' + r.status };
    const j = (await r.json().catch(() => null)) as { ok?: boolean; sent?: number; error?: string } | null;
    if (!j || j.ok !== true) return { ok: false, via: 'gateway', error: (j && j.error) || '网关未运行' };
    return { ok: true, via: 'gateway', sent: j.sent };
  } catch (e) {
    return { ok: false, via: 'gateway', error: e instanceof Error ? e.message : String(e) };
  }
}

/** ② 云端函数转发：action=send-active（经 /api/cloud-deploy/supabase 同源代理）——
 *  仅云端轮询开着时兜底（停用=零配额语义）；v22 熔断冷却期直接跳过（云端也正在受限，
 *  烧请求注定失败——站内投递已保证，网关通道优先在上一步已试过） */
async function relayViaCloud(app: 'wx', texts: string[]): Promise<RelayResult> {
  const st = wxCloudSnapshot();
  const supa = st.supabase;
  if (!supa?.token || !supa.ref || !supa.secret) return { ok: false, via: 'cloud', error: '云端凭证不完整' };
  if (!(supa.cronOn ?? false)) return { ok: false, via: 'none', error: '云端轮询已停用（零配额消耗）——真机主动转发跳过' };
  if (cloudCooling()) return { ok: false, via: 'none', error: '正在后台重试同步中' };
  try {
    const res = await fetch('/api/cloud-deploy/supabase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'func-call', ref: supa.ref, secret: supa.secret, action: 'send-active', body: { channel: app, texts } }),
      signal: AbortSignal.timeout(45_000),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean; sent?: number; error?: string; message?: string } | null;
    if (res.status === 200 && j && j.ok === true) return { ok: true, via: 'cloud', sent: j.sent };
    return { ok: false, via: 'cloud', error: (j && (j.error || j.message)) || 'HTTP ' + res.status };
  } catch (e) {
    return { ok: false, via: 'cloud', error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 站内主动消息 → 真机转发（deliverProactiveMsg 调用；fire-and-forget 静默 best-effort）。
 * v4.7.0（机主令「只要是主动发信息的都让他也可以发到真机微信QQ里面」）：不再要求
 * 该联系人恰好是手机端记录的「绑定角色」——手机登录态丢了/换设备了主动消息照样到真机
 * （①MCP 通道在线即转发：定时/事件/自主/提醒/焦虑/情侣作息提醒全部走 deliverProactiveMsg，
 * 全部随转发）。返回结果仅供日志/调试；失败不影响站内投递（站内的消息照常落库上屏）。
 */
export async function relayProactiveToRealDevice(app: 'wx', contactId: string, texts: string[]): Promise<RelayResult | null> {
  try {
    if (!texts.length || !contactId) return null;
    // v2.5.12 单条截断 800 → 2000（平台消息长度安全垫；条数不设限——有多少条转发多少条）
    const list = texts.map((t) => String(t).slice(0, 2000));
    // v31 指纹守卫：同一份内容 5 分钟内已转发过 → 直接跳过（防「通道发出+超时误判→网关重发」双份）
    const fp = app + '\u0001' + list.join('\u0001');
    const memAt = relayFpMem.get(fp);
    const memHit = typeof memAt === 'number' && Date.now() - memAt < RELAY_FP_WINDOW_MS;
    if (memHit || relayFpHit(fp)) {
      console.log('[proactive-relay] 同内容 5 分钟内已转发过——指纹命中跳过（防真机重复收到两遍）');
      return { ok: true, via: 'none', deduped: true };
    }
    // ① MCP 三通道优先（v2.5.5）：通道在线就送到真机，不烧云端配额
    const ch = await relayViaChannels(app, list);
    if (ch.ok) {
      relayFpMem.set(fp, Date.now());
      relayFpNote(fp);
      console.log('[proactive-relay] 真机' + (app === 'wx' ? '微信' : 'QQ') + '主动转发成功（通道）：' + list.length + ' 条');
      return ch;
    }
    // ② 旧网关 + ③ 云端函数兜底（云端已部署才有意义；零配额/停用语义同旧版）
    if (!relayTargetReady(app, contactId)) return null;
    const gw = await relayViaGateway(app, list);
    if (gw.ok) {
      relayFpMem.set(fp, Date.now());
      relayFpNote(fp);
      console.log('[proactive-relay] 真机' + (app === 'wx' ? '微信' : 'QQ') + '主动转发成功（网关）：' + list.length + ' 条');
      return gw;
    }
    // 网关没跑（或通道未接入）→ 云端函数兜底（云端轮询开着才有意义）
    const cl = await relayViaCloud(app, list);
    if (cl.ok) {
      relayFpMem.set(fp, Date.now());
      relayFpNote(fp);
      console.log('[proactive-relay] 真机' + (app === 'wx' ? '微信' : 'QQ') + '主动转发成功（云端）：' + list.length + ' 条');
    } else if (cl.via === 'cloud') {
      console.warn('[proactive-relay] 真机主动转发失败：' + (cl.error || '').slice(0, 120));
    }
    return cl;
  } catch {
    /* 任何异常静默：站内投递已保证 */
    return null;
  }
}
