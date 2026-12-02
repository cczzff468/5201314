/**
 * ============================================================================
 * Memory MCP 服务端（任务B · 机主令「Memory MCP 落地」）—— 知识图谱 stdio 常驻子进程
 * ============================================================================
 *
 * 落地规格（机主令原文）：
 *  - stdio 子进程常驻：npx -y @modelcontextprotocol/server-memory@2.2.2（锁版本），
 *    守护进程，崩溃自动重启（懒拉起：首次调用 spawn，退出后置空、下次调用重新拉起）；
 *  - MEMORY_FILE_PATH 指向持久化路径（.data/memory-graph.json），重启记忆不丢；
 *  - 启动失败明确报错（绝不静默假装写入成功）；
 *  - 工具映射：create_entities / create_relations / add_observations / search_nodes /
 *    read_graph（server-memory 官方原语，前端 mcp_kg_memory 的 action 语义在这里翻译）。
 *
 * 协议：JSON-RPC 2.0 over stdio（newline-delimited JSON，与 server-memory 2.2.2 一致）：
 *  initialize 握手（一次性）→ notifications/initialized → tools/call 按需调用。
 *
 * 线程安全：模块级单例子进程 + 请求 id 分发（并发请求复用同一进程）；
 * 请求超时 20s（超时 reject 但不杀进程——慢查询不该连坐整个服务）。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SERVER_PKG = '@modelcontextprotocol/server-memory@2.2.2'; // 机主令：锁版本
const MEMORY_FILE = join(process.cwd(), '.data', 'memory-graph.json');
const REQ_TIMEOUT_MS = 20_000;
/** 本地安装的 server-memory 入口（npm i @modelcontextprotocol/server-memory@2.2.2
 *  锁版本装进项目依赖）：优先 node 直跑（零下载零延迟）；不存在时回退 npx -y（首次
 *  下载可能 >20s → initialize 超时，因此本地安装是生产推荐形态） */
const LOCAL_ENTRY = join(process.cwd(), 'node_modules', '@modelcontextprotocol', 'server-memory', 'dist', 'index.js');
const INIT_TIMEOUT_MS = 60_000; // 握手超时放宽（npx 回退路径首次下载需要时间）

interface PendingReq {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let proc: ChildProcess | null = null;
let nextId = 1;
const pending = new Map<number, PendingReq>();
let initialized = false;
let initPromise: Promise<void> | null = null;
/** 最近一次启动失败原因（诊断/如实报错用；启动失败绝不静默） */
let lastSpawnError = '';

function ensureDirs(): void {
  try {
    mkdirSync(dirname(MEMORY_FILE), { recursive: true });
  } catch {
    /* 已存在/权限异常忽略（server-memory 首写会自己建） */
  }
}

/** 懒拉起子进程（崩溃自动重启：exit → proc=null，下次调用重新 spawn） */
function ensureProc(): ChildProcess {
  if (proc && !proc.killed && proc.exitCode === null) return proc;
  ensureDirs();
  const hasLocal = existsSync(LOCAL_ENTRY);
  proc = hasLocal
    ? spawn('node', [LOCAL_ENTRY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, MEMORY_FILE_PATH: MEMORY_FILE },
      })
    : spawn('npx', ['-y', SERVER_PKG], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, MEMORY_FILE_PATH: MEMORY_FILE },
      });
  if (!hasLocal) {
    // npx 回退路径：首次下载耗时（>20s 常见）——日志如实记录，勿当崩溃
    console.warn('[memory-graph] 本地包缺失，回退 npx -y（首次下载可能较慢）:', LOCAL_ENTRY);
  }
  proc.stdout?.setEncoding('utf8');
  let buf = '';
  proc.stdout?.on('data', (chunk: string) => {
    buf += chunk;
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const p = pending.get(msg.id)!;
          pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message || 'MCP 错误'));
          else p.resolve(msg.result);
        }
      } catch {
        /* 非 JSON 行（server-memory 日志）忽略 */
      }
    }
  });
  proc.stderr?.setEncoding('utf8');
  proc.stderr?.on('data', (chunk: string) => {
    const s = String(chunk);
    if (/error|fatal/i.test(s)) lastSpawnError = s.slice(0, 200);
  });
  proc.on('error', (e) => {
    lastSpawnError = `spawn 失败：${e.message}`;
    failAll(`Memory MCP 进程启动失败：${e.message}`);
    proc = null;
  });
  proc.on('exit', (code) => {
    if (code !== 0 && code !== null) lastSpawnError = `进程退出 code=${code}`;
    failAll('Memory MCP 进程已退出（重启中，下次调用自动拉起）');
    proc = null;
    initialized = false; // 新进程需重新握手
    initPromise = null;
  });
  return proc;
}

function failAll(msg: string): void {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error(msg));
    pending.delete(id);
  }
}

/** JSON-RPC 请求（不初始化检查——调用方先 init） */
function rpc(method: string, params?: unknown, timeoutMs = REQ_TIMEOUT_MS): Promise<unknown> {
  const p = ensureProc();
  const id = nextId++;
  const wrapped = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Memory MCP 请求超时（${method}，${timeoutMs / 1000}s）`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
  });
  p.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} }) + '\n');
  return wrapped;
}

/** initialize 握手（每进程一次；notifications/initialized 后才算就绪） */
async function ensureInit(): Promise<void> {
  if (initialized) return;
  if (!initPromise) {
    initPromise = (async () => {
      await rpc('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'cove-memory-bridge', version: '3.3.0' },
      }, INIT_TIMEOUT_MS);
      const p = ensureProc();
      p.stdin?.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      initialized = true;
    })();
  }
  await initPromise;
}

// ---------------- 对外 API（mcp-proxy kgmemory 通道调用） ----------------

interface McpToolResult {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
  await ensureInit();
  return (await rpc('tools/call', { name, arguments: args })) as McpToolResult;
}

function resultText(r: McpToolResult | null | undefined): string {
  return (r?.content || []).map((c) => (typeof c.text === 'string' ? c.text : '')).join('\n').trim();
}

export interface KgGraph {
  entities?: Array<{ name?: string; entityType?: string; observations?: string[] }>;
  relations?: Array<{ from?: string; to?: string; relationType?: string }>;
}

/** 解析 server-memory 2.2.2 的工具输出（content[0].text = JSON 字符串：
 *  search_nodes/read_graph 返回 {"entities":[...],"relations":[...]}）；
 *  解析失败返回 null（调用方按行兜底） */
function tryParseGraph(text: string): KgGraph | null {
  try {
    const j = JSON.parse(text) as KgGraph;
    if (j && typeof j === 'object' && (Array.isArray(j.entities) || Array.isArray(j.relations))) return j;
  } catch {
    /* 非 JSON（变体输出）走行兜底 */
  }
  return null;
}

/** 图谱 → 三元组行（关系行「A —[rel]→ B」优先；实体行带 observations） */
function graphLines(g: KgGraph): string[] {
  const lines: string[] = [];
  for (const r of g.relations || []) {
    if (r.from && r.to && r.relationType) lines.push(`${r.from} —[${r.relationType}]→ ${r.to}`);
  }
  for (const e of g.entities || []) {
    if (!e.name) continue;
    const obs = (e.observations || []).filter(Boolean);
    // 只输出有关系行的实体的 observations（孤立实体太吵；有观察值的保留一行）
    if (obs.length > 0) lines.push(`${e.name}（${obs.join('；')}）`);
  }
  return lines;
}

/** 会话开始检索注入：search_nodes(关键词) → 三元组行清单（空结果返回 []） */
export async function kgSearchNodes(query: string): Promise<string[]> {
  if (!query.trim()) return [];
  try {
    const text = resultText(await callTool('search_nodes', { query }));
    if (!text) return [];
    const g = tryParseGraph(text);
    if (g) return graphLines(g);
    // 非 JSON 输出兜底：按行拆（空行丢弃）
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 1);
  } catch (e) {
    // 启动失败/超时：如实抛给上层（绝不静默空结果——那会让 AI 以为图谱是空的）
    throw new Error(e instanceof Error ? e.message : String(e));
  }
}

/** 指令式/自动记忆写入（create_entities + create_relations，写前 search 查重）：
 *  返回写入回执文本（「已记入知识图谱：A —[关系]→ B」或「已存在，跳过」） */
export async function kgWriteTriple(
  entity: string,
  relation: string,
  target: string,
  fact?: string,
): Promise<{ ok: boolean; text: string; deduped: boolean }> {
  entity = (entity || '').trim();
  relation = (relation || '').trim();
  target = (target || '').trim();
  if (!entity || !relation || !target) {
    return { ok: false, text: 'add 需要完整三元组：entity（主体）+ relation（关系）+ target（客体），如「凡凡-喜欢-生椰拿铁」', deduped: false };
  }
  try {
    // 写入前查重（机主令：已存在跳过/更新，防重复实体）——按结构化字段精确比对
    const text = resultText(await callTool('search_nodes', { query: entity }));
    const g = tryParseGraph(text);
    const dup = (g?.relations || []).some(
      (r) => (r.from || '').trim() === entity && (r.to || '').trim() === target && (r.relationType || '').trim() === relation,
    );
    if (dup) {
      return { ok: true, text: `知识图谱里已有「${entity} —[${relation}]→ ${target}」，本次跳过（查重命中，不重复写入）。`, deduped: true };
    }
    // create_entities：两端实体（已存在的 server-memory 内部会跳过）
    await callTool('create_entities', {
      entities: [
        { name: entity, entityType: 'person_or_thing', observations: [] },
        { name: target, entityType: 'person_or_thing', observations: [] },
      ],
    });
    // create_relations：一条三元组
    await callTool('create_relations', {
      relations: [{ from: entity, to: target, relationType: relation }],
    });
    // 事实注记（observation 挂在主体实体上，search_nodes 可召回）
    if (fact && fact.trim()) {
      await callTool('add_observations', { observations: [{ entityName: entity, contents: [fact.trim()] }] });
    }
    return { ok: true, text: `已记入知识图谱：${entity} —[${relation}]→ ${target}${fact ? `（${fact}）` : ''}（真实落库 memory-graph.json，重启不丢）`, deduped: false };
  } catch (e) {
    return { ok: false, text: `写入失败（如实重试）：${e instanceof Error ? e.message : String(e)}`, deduped: false };
  }
}

/** read_graph → 实体/关系统计清单（list 口径） */
export async function kgReadGraph(): Promise<KgGraph> {
  const text = resultText(await callTool('read_graph', {}));
  const g = tryParseGraph(text);
  if (g) return g;
  // 非 JSON 兜底：粗解析实体/关系行
  const entities: KgGraph['entities'] = [];
  const relations: KgGraph['relations'] = [];
  for (const line of text.split('\n')) {
    const rel = /^\s*(.+?)\s*—\[(.+?)\]→\s*(.+)$/.exec(line);
    if (rel) relations.push({ from: rel[1], relationType: rel[2], to: rel[3] });
    else if (line.trim()) entities.push({ name: line.trim().replace(/^[-•]\s*/, '').split(/[：:（(]/)[0] });
  }
  return { entities, relations };
}

/** 诊断信息（体检/启动失败如实报错用） */
export function kgStatus(): { alive: boolean; file: string; pkg: string; lastError: string } {
  return {
    alive: !!(proc && proc.exitCode === null),
    file: MEMORY_FILE,
    pkg: SERVER_PKG,
    lastError: lastSpawnError,
  };
}
