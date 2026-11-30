'use client';

/**
 * 消息通道前端 API 层（v2.5.0 · 机主令「MCP 三通道」）。
 *
 * 三通道 = 三个 mini-service（Caddy 网关 XTransformPort 直转）：
 * - weixin :3120（im-weixin-mcp · 官方 ClawBot API · bkmashiro/weixin-mcp）
 * - qq     :3130（im-qqbot-mcp · QQ 官方机器人 OpenAPI · Pheobe-Southwood/qqbot-mcp）
 * - wecom  :3140（im-wecom · 企微「自建应用」回调模式：企业ID/AgentId/Secret/Token/EncodingAESKey，v2.5.5）
 *
 * 消费方：
 * - 设置 → ClawBot 页（状态胶囊卡/启停/自动回复开关/测试发送）
 * - phone-tools 的 IM 工具（sendImMessage / getImChannelsStatus → AI 主动发消息）
 * - weixin-connect.ts 登录成功后推 token（op:save-token）
 *
 * 全部 fetch 都带超时与静默降级（null / {ok:false}），任何通道服务没起都不
 * 影响主站。回复人设/LLM 由各服务端共享引擎（_shared/reply-engine）承担，
 * 前端不管回复逻辑。
 */

export type ImChannelKind = 'weixin' | 'qq' | 'wecom';

export const IM_CHANNELS: Record<ImChannelKind, { label: string; port: number; desc: string }> = {
  weixin: { label: '微信', port: 3120, desc: '官方 ClawBot 通道（weixin-mcp）' },
  qq: { label: 'QQ', port: 3130, desc: 'QQ 官方机器人（qqbot-mcp）' },
  wecom: { label: '企业微信', port: 3140, desc: '企微自建应用（回调模式）' },
};

function channelUrl(kind: ImChannelKind): string {
  return `/api/im-${kind === 'weixin' ? 'weixin-mcp' : kind === 'qq' ? 'qqbot-mcp' : 'wecom'}?XTransformPort=${IM_CHANNELS[kind].port}`;
}

// ---------------- 类型（三通道状态求并集；缺省字段为该通道不适用） ----------------

export interface ImChannelStatus {
  ok: boolean;
  running?: boolean;            // 轮询/子进程/连接是否在跑
  authed?: boolean;             // wecom：认证成功
  authFailed?: boolean;         // qq/wecom：凭证认证失败（自动重试已停——重新填凭证启动才能恢复）
  gatewayReady?: boolean;       // qq：网关就绪
  hasAccount?: boolean;         // weixin：有账号
  callbackOk?: boolean;         // wecom：企微后台回调 URL 已配通（echostr 验证/消息推送到达过）
  autoReply: boolean;
  replied: number;
  msgCount: number;
  lastMsgAt: number;
  lastError?: string;
  botId?: string;               // wecom（旧智能机器人模式遗留，已废弃）
  corpId?: string;              // wecom v2.5.5：自建应用企业 ID
  agentId?: string;             // wecom v2.5.5：自建应用 AgentId
  appId?: string;               // qq
  accountId?: string;           // weixin
  replyCount?: number;          // 连发条数（v2.5.5 跟随网站选择，服务端回显）
  contacts?: Array<{ userId?: string; key?: string; peerType?: string; lastText?: string; msgCount?: number; count?: number; name?: string }>;
  engine?: { personaReady: boolean; personaName: string; llmReady: boolean; llmModel: string; visionModel?: string; replyCount?: number };
}

export interface ImOpResult { ok: boolean; msg: string }

// ---------------- API ----------------

/** 查某通道状态（服务没起/超时 → null） */
export async function fetchImChannelStatus(kind: ImChannelKind): Promise<ImChannelStatus | null> {
  try {
    const res = await fetch(channelUrl(kind), { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    return (await res.json()) as ImChannelStatus;
  } catch {
    return null;
  }
}

/** 通道操作（start/stop/auto/send/contacts/save-token…）
 *  v2.5.7 超时 20s → 45s（机主令「启动通道失败：连不上通道服务：signal timed out」根修）：
 *  QQ 点「启动」要 spawn 子进程 + initialize + 12s 网关验定，旧版 20s 前端先掐死——
 *  服务端其实还在跑并最终启动成功，前端却弹「连不上通道服务」把用户带沟里。 */
export async function imChannelOp(kind: ImChannelKind, op: string, extra: Record<string, unknown> = {}): Promise<ImOpResult> {
  try {
    const res = await fetch(channelUrl(kind), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op, ...extra }),
      signal: AbortSignal.timeout(45_000),
    });
    const j = (await res.json().catch(() => null)) as ImOpResult | null;
    if (!res.ok || !j?.ok) return { ok: false, msg: j?.msg || `通道 ${IM_CHANNELS[kind].label} 操作失败（${res.status}）` };
    return j;
  } catch (e) {
    return { ok: false, msg: '连不上通道服务：' + (e instanceof Error ? e.message.slice(0, 60) : String(e)) };
  }
}

/** 主动发消息（AI 工具/测试发送）。to 缺省 = 各通道最近联系人 */
export async function imChannelSend(kind: ImChannelKind, text: string, to?: string, targetType?: 'c2c' | 'group'): Promise<ImOpResult> {
  const extra: Record<string, unknown> = { text };
  if (to) extra.to = to;
  if (to) extra.targetId = to;
  if (targetType) extra.targetType = targetType;
  if (kind === 'wecom') extra.chatId = to;
  return imChannelOp(kind, 'send', extra);
}

/** 企微专用：查服务器出口 IP（填企微后台「企业可信IP」用，op:egress-ip） */
export async function fetchWecomEgressIp(): Promise<string | null> {
  try {
    const res = await fetch(channelUrl('wecom'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'egress-ip' }),
      signal: AbortSignal.timeout(12_000),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean; ip?: string } | null;
    return j?.ok && j.ip ? j.ip : null;
  } catch {
    return null;
  }
}

/** 三通道状态一次拉齐（并行；设置页/AI 工具用） */
export async function fetchAllImChannels(): Promise<Record<ImChannelKind, ImChannelStatus | null>> {
  const [weixin, qq, wecom] = await Promise.all([
    fetchImChannelStatus('weixin'),
    fetchImChannelStatus('qq'),
    fetchImChannelStatus('wecom'),
  ]);
  return { weixin, qq, wecom };
}

// ---------------- v2.5.1 聊天记录单向同步（真机 → 网站） ----------------

/** 通道历史条目（服务端 local-channel-history.json 的条目；服务端视角：user=真机上发消息的人、assistant=TA 的回复） */
export interface ImChannelHistoryMsg {
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

/**
 * 拉某通道全部分桶历史（{ [peer]: msgs }）——网站单向同步专用：
 * - 微信/企微通道 → 合进网站的微信聊天界面（绑定角色线程）；
 * - QQ 通道 → 合进网站的 QQ 聊天界面（绑定角色线程）。
 * 服务没起/超时 → null（静默降级，不影响主站）。
 */
export async function fetchImChannelHistory(kind: ImChannelKind): Promise<Record<string, ImChannelHistoryMsg[]> | null> {
  try {
    const res = await fetch(channelUrl(kind), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'channel-history' }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { ok?: boolean; history?: Record<string, ImChannelHistoryMsg[]> } | null;
    if (!j?.ok || !j.history || typeof j.history !== 'object') return null;
    return j.history;
  } catch {
    return null;
  }
}

/**
 * 微信扫码登录成功后把 botToken/baseUrl/botId 推给 weixin 通道服务
 *（静默尽力而为：服务没起/失败都不打扰登录主流程——通道页会引导手动恢复）。
 */
export async function pushWeixinTokenToChannel(token: string, baseUrl: string, userId?: string): Promise<void> {
  try {
    await fetch(channelUrl('weixin'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'save-token', token, baseUrl, ...(userId ? { userId } : {}) }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    /* 静默：通道服务未起时账号未同步，通道页有手动恢复入口 */
  }
}
