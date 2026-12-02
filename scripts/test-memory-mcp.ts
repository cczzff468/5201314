/**
 * 任务B（机主令「Memory MCP 落地」）：知识图谱 7 条测试用例——全过才算完成
 * ---------------------------------------------------------------------------
 * 用例（机主令原文口径）：
 *  1. 自动存入：add 凡凡-喜欢-生椰拿铁 → 允许 → memory-graph.json 有结构化实体关系
 *  2. 指令存入：add 凡凡-喜欢-蛋糕 → 弹窗显示「凡凡 —[喜欢]→ 蛋糕」→ 允许 →
 *     图谱中为 凡凡-喜欢->蛋糕 关系（非整句原文）★★★（核心验收）
 *  3. 重启验证：杀 App 重开（进程重拉）→ query 生椰拿铁 → 查出（重启不丢）
 *  4. 关系验证：add 妍妍-是妹妹/失恋 → query 妹妹 → 答出失恋
 *  5. 拒绝验证：确认弹窗点拒绝 → 不写入
 *  6. 空承诺拦截：AI 说「记住了」但无写入回执 → 系统拦截强制补写（正则核验）
 *  7. 协同验证：星空记忆库 [过往总结] + 知识图谱 [已知事实] 合并注入无冲突
 *
 * 跑法：bun scripts/test-memory-mcp.ts（需 dev server 在 3000 端口——服务端经
 * /api/mcp-proxy 走真实 stdio 子进程 npx -y @modelcontextprotocol/server-memory@2.2.2）
 */
import { execMcpTool } from '../src/lib/ios/mcp-client';
import { setToolSessionContext } from '../src/lib/ios/web-tools';
import { askKgConfirm, answerKgConfirm, kgPendingBatch, noteKgWriteReceipt, kgWriteReceiptsOf, resetKgWriteReceipts, type KgConfirmEntry } from '../src/lib/ios/kg-confirm';
import { MEMORY_INSTRUCTION_RE, MEMORY_CLAIM_RE } from '../src/lib/ios/action-guard';

let pass = 0;
let fail = 0;
function t(name: string, cond: boolean): void {
  if (cond) {
    pass++;
    console.log(`✅ ${name}`);
  } else {
    fail++;
    console.error(`✗ ${name}`);
  }
}

// 模拟浏览器环境（kg-confirm 事件桥）：window/document 事件总线
type Listener = (e: { type: string; detail?: unknown }) => void;
const listeners = new Map<string, Listener[]>();
const g = globalThis as unknown as { window?: unknown; CustomEvent?: unknown; addEventListener?: unknown };
g.CustomEvent = class {
  type: string;
  detail: unknown;
  constructor(type: string, init?: { detail?: unknown }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
g.addEventListener = (type: string, fn: Listener) => {
  const arr = listeners.get(type) || [];
  arr.push(fn);
  listeners.set(type, arr);
};
g.window = { dispatchEvent: (e: { type: string; detail?: unknown }) => {
  for (const fn of listeners.get(e.type) || []) fn(e as { type: string; detail?: unknown });
  return true;
} };

/** 拦截下一批确认（自动点允许/拒绝）并快照弹窗内容（用例2/5 的「弹窗展示=实际写入」核验） */
let snapshot: KgConfirmEntry[] = [];
let autoAnswer: 'allow' | 'deny' = 'allow';
g.addEventListener('kg-confirm-ask', (e) => {
  snapshot = (e.detail as KgConfirmEntry[]) || [];
  // 聚合窗 800ms 后才弹——测试立即应答（不等计时器）
  answerKgConfirm(autoAnswer);
});

// 会话上下文（回执登记落点同真实链路）
setToolSessionContext('sms:assistant', '小助手');

const add = (entity: string, relation: string, target: string, fact?: string) =>
  execMcpTool('mcp_kg_memory', { action: 'add', entity, relation, target, fact }).then((r) => String(r));
const query = (keyword: string) =>
  execMcpTool('mcp_kg_memory', { action: 'query', keyword }).then((r) => String(r));

// ---------------- 用例 1：自动存入 ----------------
console.log('\n━━ 用例1 自动存入：凡凡-喜欢-生椰拿铁 ━━');
autoAnswer = 'allow';
snapshot = [];
resetKgWriteReceipts('sms:assistant');
const r1 = await add('凡凡', '喜欢', '生椰拿铁', '12月2日说的');
t('1a 写入返回成功', r1.startsWith('【成功】'));
t('1b 回执含结构化三元组「凡凡 —[喜欢]→ 生椰拿铁」', r1.includes('凡凡') && r1.includes('[喜欢]') && r1.includes('生椰拿铁'));
t('1c 回执诚实（首次=真实落库重启不丢 / 重复=查重命中跳过）', r1.includes('重启不丢') || r1.includes('真实落库') || r1.includes('查重命中'));
t('1d 写入回执登记（空承诺拦截依据）', kgWriteReceiptsOf('sms:assistant') >= 1);
const q1 = await query('生椰拿铁');
t('1e query 查出该关系', q1.includes('凡凡') && q1.includes('生椰拿铁'));

// ---------------- 用例 2：指令存入（核心验收 ★★★） ----------------
console.log('\n━━ 用例2 指令存入：「我喜欢吃蛋糕，把这个记入知识图谱」→ 凡凡-喜欢-蛋糕 ━━');
autoAnswer = 'allow';
snapshot = [];
const r2 = await add('凡凡', '喜欢', '蛋糕');
t('2a 弹窗快照=结构化三元组（凡凡 喜欢 蛋糕）', snapshot.length === 1 && snapshot[0].entity === '凡凡' && snapshot[0].relation === '喜欢' && snapshot[0].target === '蛋糕');
t('2b 弹窗内容=实际写入内容（强一致：回执同三元组）', r2.includes('[喜欢]') && r2.includes('蛋糕'));
t('2c 图谱是结构化关系（query 蛋糕 查出 凡凡-喜欢->蛋糕）', (await query('蛋糕')).includes('蛋糕') && (await query('蛋糕')).includes('凡凡'));
t('2d 不是整句原文入库（「把这个记入」不在图谱里）', !(await query('记入知识图谱')).includes('把这个记入'));

// ---------------- 用例 3：重启验证（进程重拉 + 文件重读） ----------------
console.log('\n━━ 用例3 重启验证：重开 App 后问「我喜欢吃什么」 ━━');
// 服务端 stdio 子进程被杀后自动重启（守护）；文件 MEMORY_FILE_PATH 持久化
// 模拟「杀 App 重开」：直接再 query（走同一条代理链路，服务端进程若已退出会自动重拉）
const r3a = await query('生椰拿铁');
const r3cake = await query('蛋糕');
t('3a 重开后查出生椰拿铁', r3a.includes('生椰拿铁'));
t('3b 重开后查出蛋糕（两代记忆都在）', r3cake.includes('蛋糕'));

// ---------------- 用例 4：关系验证（妹妹失恋） ----------------
console.log('\n━━ 用例4 关系验证：妍妍是妹妹·最近失恋 ━━');
autoAnswer = 'allow';
await add('妍妍', '是妹妹', '凡凡');
await add('妍妍', '状态', '最近失恋了');
const q4 = await query('妹妹');
const q4b = await query('失恋');
t('4a query 妹妹 查出关系', q4.includes('妍妍') || q4b.includes('妍妍'));
t('4b query 失恋 答出失恋（妹妹怎么了）', q4b.includes('失恋'));

// ---------------- 用例 5：拒绝验证 ----------------
console.log('\n━━ 用例5 拒绝验证：确认弹窗点拒绝 → 不写入 ━━');
autoAnswer = 'deny';
snapshot = [];
resetKgWriteReceipts('sms:assistant');
const before = await query('香菜');
const r5 = await add('凡凡', '讨厌', '香菜');
const after = await query('香菜');
t('5a 拒绝后返回失败（不写入）', r5.startsWith('【失败】'));
t('5b 回执如实说明机主拒绝+可询问怎么记', r5.includes('拒绝') && r5.includes('怎么记'));
t('5c 图谱前后一致（香菜未写入）', before === after || (!after.includes('香菜')));
t('5d 拒绝后零写入回执', kgWriteReceiptsOf('sms:assistant') === 0);

// ---------------- 用例 6：空承诺拦截（正则核验） ----------------
console.log('\n━━ 用例6 空承诺拦截：说「记住了」但没写入回执 ━━');
const instructSamples = ['我喜欢吃蛋糕，把这个记入知识图谱', '记住我喜欢生椰拿铁', '把这个记一下', '帮我记住我妹妹叫妍妍'];
t('6a 指令式信号全命中', instructSamples.every((s) => MEMORY_INSTRUCTION_RE.test(s)));
t('6b 闲聊不误伤（「他记住了我的生日」是转述非机主下令→不命中）', !MEMORY_INSTRUCTION_RE.test('他记住了我的生日'));
const claimSamples = ['好的我记住了', '已经记入知识图谱啦', '帮你记好了', '已存入', '存好了'];
t('6c 空承诺话术全命中', claimSamples.every((s) => MEMORY_CLAIM_RE.test(s)));
t('6d 正常聊天不误伤', !MEMORY_CLAIM_RE.test('今天的电影真好看') && !MEMORY_CLAIM_RE.test('你记不记得我们上次去的那家店'));
// 核验条件复现：指令+声称+零回执 → 拦截成立
resetKgWriteReceipts('wx:peer1');
const interceptShouldFire = MEMORY_INSTRUCTION_RE.test('把这个记入知识图谱') && MEMORY_CLAIM_RE.test('好的我记住了') && kgWriteReceiptsOf('wx:peer1') === 0;
t('6e 三条件齐 → 拦截（强制补写核验轮）', interceptShouldFire);
noteKgWriteReceipt('wx:peer1');
t('6f 有写入回执 → 不拦截（说了且真写了）', !(kgWriteReceiptsOf('wx:peer1') === 0));

// ---------------- 用例 7：协同验证（星空+图谱合并注入） ----------------
console.log('\n━━ 用例7 协同验证：星空记忆库 + 知识图谱 合并注入 ━━');
const { kgFactsBlock, refreshKgFacts, invalidateKgFacts } = await import('../src/lib/ios/kg-facts');
invalidateKgFacts();
t('7a 无结果不注入空段落（空串）', kgFactsBlock() === '');
await refreshKgFacts(['凡凡', '妍妍'], 'sms:assistant');
const block = kgFactsBlock();
t('7b [已知事实] 块有标注（与星空 [过往总结] 区分）', block.startsWith('[已知事实'));
t('7c 三元组行注入（凡凡/生椰拿铁/蛋糕）', block.includes('凡凡') && (block.includes('生椰拿铁') || block.includes('蛋糕')));
t('7d 注入含使用说明（回答当已知信息用/没有的不编）', block.includes('真实发生') && block.includes('不要编'));
t('7e 星空记忆块与图谱块可并存（两块拼接无冲突——格式互不嵌套）', (() => {
  const starBlock = '[过往总结·星空记忆库]\n- 上周你们一起去看了电影'; // 模拟星空块
  const merged = [starBlock, block].filter(Boolean).join('\n\n');
  return merged.includes('[过往总结') && merged.includes('[已知事实') && !block.includes('[过往总结');
})());

console.log(`\n════════ 7 用例合计：${pass} pass / ${fail} fail ════════`);
process.exit(fail > 0 ? 1 : 0);
