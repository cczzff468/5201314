'use client';

/**
 * ============================================================================
 * 知识图谱 [已知事实] 检索注入（任务B · 双库协同）
 * ============================================================================
 *
 * 双库协同（机主令）：
 *  - 星空记忆库（mem-* 碎片）→ 注入标注 [过往总结]（既有 memoryBlock/recallBlock）
 *  - 知识图谱（Memory MCP 实体-关系三元组）→ 注入标注 [已知事实]（本模块）
 *  查询时合并去重一起注入（本块拼在 memoryBlock 之后，与星空记忆同段呈现）。
 *
 * 范式（同 perception 预热缓存）：
 *  - refreshKgFacts(names)：异步预取（聊天页挂载/发送前 fire-and-forget），
 *    POST /api/mcp-proxy {mcpId:'kgmemory', action:'query'} 逐名 search_nodes；
 *  - kgFactsBlock()：同步读缓存构建 [已知事实] 块（runAiTurn 是同步函数），
 *    无结果返回空串不注入（机主令：无结果不注入空段落）。
 */

/** 代理 URL：浏览器同源相对路径；Node/bun 测试环境补绝对地址 */
const PROXY_URL =
  typeof window !== 'undefined' ? '/api/mcp-proxy' : `${process.env.MCP_PROXY_BASE || 'http://127.0.0.1:3000'}/api/mcp-proxy`;

interface KgFactsCache {
  key: string;
  text: string;
  at: number;
  error: boolean;
}

let cache: KgFactsCache | null = null;
const TTL_MS = 90_000; // 90s：图谱写入低频，长缓存省请求

/**
 * 预取 [已知事实]（fire-and-forget；names = 参与召回的人名/关键词——机主称呼、
 * 角色名等。任一名字查到行即并入；全部无结果/通道失败 → 空串不注入）。
 */
export async function refreshKgFacts(names: string[], sessionKey = ''): Promise<void> {
  const valid = names.map((n) => (n || '').trim()).filter(Boolean);
  const key = [...valid].sort().join('|') + '@' + sessionKey;
  if (cache && cache.key === key && Date.now() - cache.at < TTL_MS) return;
  const lines: string[] = [];
  let errored = false;
  for (const n of valid.slice(0, 4)) {
    try {
      const res = await fetch(PROXY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mcpId: 'kgmemory', args: { action: 'query', keyword: n } }),
        signal: AbortSignal.timeout(6000),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; error?: string } | null;
      if (data && data.ok === true && typeof data.text === 'string') {
        // 只吸收三元组形状的行（A —[关系]→ B），去重
        for (const line of data.text.split('\n')) {
          const t = line.trim();
          if (t && /—\[[^\]]+\]→/.test(t) && !lines.includes(t)) lines.push(t);
        }
      } else if (data && data.ok !== true) {
        errored = true; // 通道失败：本轮不注入（下次重试），绝不注入假空态
      }
    } catch {
      errored = true;
    }
  }
  cache = { key, text: lines.join('\n'), at: Date.now(), error: errored && lines.length === 0 };
}

/**
 * 构建 [已知事实] 块（同步读缓存；空结果/未预取返回空串——机主令：无结果不注入
 * 空段落）。标注口径与星空记忆库区分（[过往总结] vs [已知事实]）。
 */
export function kgFactsBlock(): string {
  if (!cache || !cache.text) return '';
  const lines = cache.text.split('\n').slice(0, 12); // 上限 12 行防 token 膨胀
  if (lines.length === 0) return '';
  return [
    '[已知事实·知识图谱（Memory MCP）]',
    '下面是你记得的关于机主和相关人物的【结构化事实】（实体—[关系]→客体，来自你的知识图谱记忆，是真实发生过的、机主确认过的信息——回答时直接当已知信息用，可自然提起但不要生硬罗列）：',
    ...lines.map((l) => `- ${l}`),
    '（这些是你自己的记忆不是听说——机主问起时按关系如实回答；图谱没有的不要编，想补充新事实用 mcp_kg_memory 写入（会弹确认给机主核对）。）',
  ].join('\n');
}

/** 强制失效（写入成功后调用，下一轮立即拿到新事实） */
export function invalidateKgFacts(): void {
  cache = null;
}
