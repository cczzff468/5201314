/**
 * 任务A 输出层补测（卡片型 MCP：滴滴/小红书走前端执行器，不进服务端代理）：
 * 验证 execMcpTool 的真实输出——滴滴缺Key如实演示口径、小红书演示格式示例+搜索词卡。
 * 跑法：bun scripts/test-5mcp-output.ts
 */
// 纯 web 环境兜底（bun 无 window）：mcp-state/idb-kv 均有 SSR 防御
(globalThis as { window?: unknown }).window = undefined;

import { execMcpTool } from '../src/lib/ios/mcp-client';

let pass = 0, fail = 0;
function t(name: string, cond: boolean): void {
  if (cond) pass++;
  else { fail++; console.error(`✗ ${name}`); }
}
function must(name: string, text: string, needle: string): void {
  t(`${name}（含「${needle}」）`, text.includes(needle));
}

const didi = await execMcpTool('mcp_didi', { action: 'quote', from: '望京SOHO', to: '首都机场T3' });
console.log('滴滴输出层 →', String(didi).slice(0, 200), '\n');
must('滴滴估价可调', didi, '预估');
must('滴滴如实演示口径', didi, '演示');

const didiRide = await execMcpTool('mcp_didi', { action: 'ride', from: '望京SOHO', to: '首都机场T3' });
must('滴滴叫车单文本', didiRide, '叫车');

const xhs = await execMcpTool('mcp_xiaohongshu', { keyword: '周末去哪玩' });
console.log('小红书输出层 →', String(xhs).slice(0, 260), '\n');
must('小红书演示格式示例口径', xhs, '以下是演示格式示例，接入官方凭证后展示真实笔记');
must('小红书如实标注未接官方凭证', xhs, '演示数据');
must('小红书教学AI如实转述', xhs, '如实告诉机主');
must('小红书跳搜索词不跳死链', xhs, '跳搜索词');

// 输出层防御：小红书演示标题禁编造口吻
const banned = ['超全攻略', '踩坑总结', '看完少走弯路', '天花板级体验', '直接抄作业'];
const hit = banned.filter((w) => xhs.includes(w));
t(`小红书禁编造口吻标题（命中=${hit.join(',')}）`, hit.length === 0);
t('小红书禁拼 xhslink 短链', !xhs.includes('xhslink.cn'));

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
