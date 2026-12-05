import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth/server';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

export const runtime = 'nodejs';

/**
 * 微信 bot token 服务端登记簿（v4.7.0 · 机主令「已连到其它环境能不能自动断开接入新的」）。
 *
 * 【背景】iLink 协议没有「解绑」API——本站「断开接入」只清本地 token，微信侧的绑定
 * 关系一直活着；换手机/清浏览器数据/重装 APK 后再扫同一个微信号，官方状态机返回
 * binded_redirect（这个 Bot 已绑定到当前环境，不再签发新凭证）。官方插件
 * （openclaw-weixin login-qr.ts）对该状态的处理是「已连接过此 OpenClaw，无需重复
 * 连接——复用本地已有凭证」；我们本地凭证恰好丢了，才被卡死。
 *
 * 【方案】服务端常驻登记簿——每次接入成功（QR confirmed）都把 botToken 记进来；
 * GET 时顺手合并网关 local-config.json 与 ~/.weixin-mcp/accounts/ 里发现的 token
 * 并回写登记。此后：
 * ① 取二维码（get_bot_qrcode）的 local_token_list 合并登记簿（后端认环境亲缘，
 *    手机端 KV 丢了也认得出「是同一个环境」）；
 * ② 遇 binded_redirect：拿登记簿里的候选 token 逐个 getupdates 校验，第一个活的
 *    就是原有绑定 → 直接采纳接管（重存登录态 + 推网关/通道 + 恢复已连接视图）——
 *    「自动断开旧的、接入新的」的等价实现（绑定关系本来就是同一条，无需换凭证）。
 *
 * 鉴权：两端口都要求登录会话（token 是 bot 凭证，不裸奔）。
 */

/** AppConfig 里的登记簿键（value = JSON 数组 [{token, botId?, baseUrl?, savedAt}]） */
const REGISTRY_KEY = 'weixin-token-registry';
/** 登记簿上限（协议 local_token_list 最多 10 个；留余量存最近 20 条历史） */
const REGISTRY_MAX = 20;
/** 出参上限（与协议 local_token_list 同口径） */
const EXPORT_CAP = 10;

interface RegistryEntry {
  token: string;
  botId?: string;
  baseUrl?: string;
  savedAt: number;
}

/** 仓库根（mini-services 在项目根下）：src/app/api/weixin-ilink/tokens/route.ts 上跳 6 级 */
function repoRoot(): string {
  try {
    return dirname(dirname(dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))));
  } catch {
    return process.cwd();
  }
}

async function readRegistry(): Promise<RegistryEntry[]> {
  try {
    const row = await db.appConfig.findUnique({ where: { key: REGISTRY_KEY } });
    if (!row) return [];
    const list = JSON.parse(row.value) as RegistryEntry[];
    return Array.isArray(list) ? list.filter((e) => e && typeof e.token === 'string' && e.token) : [];
  } catch {
    return [];
  }
}

/** 合并登记（同 token 去重置顶；最新在前；落库） */
async function mergeRegistry(entries: Array<Partial<RegistryEntry> & { token: string }>): Promise<RegistryEntry[]> {
  const cur = await readRegistry();
  const byToken = new Map<string, RegistryEntry>();
  for (const e of cur) byToken.set(e.token, e);
  for (const e of entries) {
    if (!e.token) continue;
    const prev = byToken.get(e.token);
    byToken.set(e.token, {
      token: e.token,
      botId: e.botId || prev?.botId,
      baseUrl: e.baseUrl || prev?.baseUrl,
      savedAt: e.savedAt ?? Date.now(),
    });
  }
  const list = [...byToken.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)).slice(0, REGISTRY_MAX);
  try {
    const value = JSON.stringify(list);
    await db.appConfig.upsert({
      where: { key: REGISTRY_KEY },
      create: { key: REGISTRY_KEY, value },
      update: { value },
    });
  } catch {
    /* 落库失败：本次仍返回合并结果（内存口径），下次调用重试 */
  }
  return list;
}

/** 顺带发现 token 的两个服务端位置（读到即登记，登记簿成为唯一权威） */
async function discoverServerTokens(): Promise<RegistryEntry[]> {
  const found: RegistryEntry[] = [];
  // ① 内置网关运行配置（mini-services/im-gateway/local-config.json 的 wechat 段）
  try {
    const cfgPath = join(repoRoot(), 'mini-services', 'im-gateway', 'local-config.json');
    if (existsSync(cfgPath)) {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as {
        wechat?: { botToken?: string; botId?: string; baseUrl?: string } | null;
      };
      const wx = cfg?.wechat;
      if (wx?.botToken && wx.baseUrl) {
        found.push({ token: wx.botToken, botId: wx.botId, baseUrl: wx.baseUrl, savedAt: Date.now() });
      }
    }
  } catch {
    /* 坏文件/无文件：跳过 */
  }
  // ② weixin-mcp 官方账号目录（~/.weixin-mcp/accounts/*.json）
  try {
    const accDir = join(homedir(), '.weixin-mcp', 'accounts');
    if (existsSync(accDir)) {
      for (const f of readdirSync(accDir)) {
        if (!f.endsWith('.json') || f.endsWith('.cursor.json')) continue;
        try {
          const acc = JSON.parse(readFileSync(join(accDir, f), 'utf8')) as {
            token?: string;
            baseUrl?: string;
            userId?: string;
            savedAt?: string;
          };
          if (acc.token && acc.baseUrl) {
            found.push({
              token: acc.token,
              botId: acc.userId,
              baseUrl: acc.baseUrl,
              savedAt: acc.savedAt ? Date.parse(acc.savedAt) || Date.now() : Date.now(),
            });
          }
        } catch {
          /* 坏账号文件跳过 */
        }
      }
    }
  } catch {
    /* 目录读不了：跳过 */
  }
  return found;
}

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const discovered = await discoverServerTokens();
    const list = discovered.length ? await mergeRegistry(discovered) : await readRegistry();
    return NextResponse.json({
      ok: true,
      tokens: list.slice(0, EXPORT_CAP).map((e) => ({
        token: e.token,
        ...(e.botId ? { botId: e.botId } : {}),
        ...(e.baseUrl ? { baseUrl: e.baseUrl } : {}),
      })),
    });
  } catch {
    return NextResponse.json({ ok: false, tokens: [] }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { token?: unknown; botId?: unknown; baseUrl?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!token || token.length > 512) return NextResponse.json({ error: 'invalid_token' }, { status: 400 });
  const botId = typeof body?.botId === 'string' ? body.botId.slice(0, 128) : undefined;
  const baseUrl =
    typeof body?.baseUrl === 'string' && /^https?:\/\//.test(body.baseUrl) ? body.baseUrl.slice(0, 200) : undefined;
  const list = await mergeRegistry([{ token, botId, baseUrl, savedAt: Date.now() }]);
  return NextResponse.json({ ok: true, count: list.length });
}
