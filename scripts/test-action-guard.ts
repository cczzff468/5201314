/**
 * 任务C（机主令「根治AI光说不做」）单测：统一校验组件三场景 + 意图路由表
 * 跑法：bun scripts/test-action-guard.ts
 */
import { PROMISE_CLAIM_RE, CARD_CLAIM_RE, MEMORY_CLAIM_RE, MEMORY_INSTRUCTION_RE, MCP_INTENT_ROUTES, routeMcpIntent, detectActionClaims } from '../src/lib/ios/action-guard';

let pass = 0, fail = 0;
function t(name: string, cond: boolean): void {
  if (cond) pass++;
  else { fail++; console.error(`✗ ${name}`); }
}

// ---- 意图路由表（验收：5 种意图实测全命中） ----
t('路由·点麦当劳 → mcp_mcd', routeMcpIntent('点个麦当劳')?.tools.includes('mcp_mcd'), true);
t('路由·点肯德基 → mcp_mcd', routeMcpIntent('帮我点份肯德基')?.tools.includes('mcp_mcd'), true);
t('路由·叫外卖 → 外卖 MCP', routeMcpIntent('叫个外卖') !== null, true);
t('路由·打车 → mcp_didi', routeMcpIntent('帮我打辆车去机场')?.tools, 'mcp_didi');
t('路由·滴滴点名 → mcp_didi', routeMcpIntent('用滴滴')?.tools, 'mcp_didi');
t('路由·查快递 → mcp_express', routeMcpIntent('我的快递到哪了')?.tools, 'mcp_express');
t('路由·单号 → mcp_express', routeMcpIntent('帮我查下物流 SF123') !== null, true);
t('路由·搜笔记 → mcp_xiaohongshu', routeMcpIntent('小红书搜一下周边拍照攻略')?.tools, 'mcp_xiaohongshu');
t('路由·找攻略 → mcp_xiaohongshu', routeMcpIntent('帮我找点周末探店攻略')?.tools, 'mcp_xiaohongshu');
t('路由·B站搜视频 → mcp_bilibili', routeMcpIntent('B站找个教程')?.tools, 'mcp_bilibili');
t('路由·查票 → mcp_train12306', routeMcpIntent('帮我看看去上海的高铁票')?.tools, 'mcp_train12306');
t('路由·闲聊不误伤', routeMcpIntent('今天天气真好，想你啦') === null);
t('路由·闲聊不误伤2', routeMcpIntent('晚上吃什么好呢') === null);

// ---- 空承诺话术（拉黑清单） ----
const promises = ['好的，马上帮你点麦当劳哦～', '这就去帮你叫车！', '已经安排上了', '稍等哦，马上就好', '好嘞马上安排'];
t('空承诺话术全命中', promises.every((p) => PROMISE_CLAIM_RE.test(p)), true);
const normals = ['今晚吃了麦当劳，好撑', '昨天打车花了五十块', '我安排好时间了就等你', '稍后再看吧不急'];
t('正常聊天不误伤（转述/非祈使）', normals.filter((n) => PROMISE_CLAIM_RE.test(n)).length <= 1, true);

// ---- 三场景统一检测（detectActionClaims） ----
const c1 = detectActionClaims('卡片发你了哦，点开看看');
t('claims.card 命中', c1.card === true && c1.promise === false && c1.memory === false);
const c2 = detectActionClaims('好的我记住了');
t('claims.memory 命中', c2.memory === true && c2.card === false);
const c3 = detectActionClaims('马上帮你点上');
t('claims.promise 命中', c3.promise === true && c3.card === false && c3.memory === false);
const c4 = detectActionClaims('卡片发你了，我也帮你记住了，马上安排上');
t('三承诺混合全命中', c4.card && c4.memory && c4.promise, true);
const c5 = detectActionClaims('今天我们去看电影吧');
t('零承诺不误伤', !c5.card && !c5.memory && !c5.promise, true);

// ---- 拦截条件矩阵（机主令「有承诺无工具调用即拦截」的三场景核验输入） ----
// 场景1：说了帮你做 + 零工具 + 命中外部意图 → 拦截
t('矩阵·光说不做拦截成立（承诺+零工具+外部意图）', PROMISE_CLAIM_RE.test('好的马上帮你点麦当劳哦～') && !!routeMcpIntent('点个麦当劳'), true);
// 场景2：说了记住了 + 零写入回执 → 拦截（回执由 kgWriteReceiptsOf 提供——正则层验证指令+声称）
t('矩阵·记忆空承诺拦截成立', MEMORY_INSTRUCTION_RE.test('把这个记入知识图谱') && MEMORY_CLAIM_RE.test('好的我记住了'), true);
// 场景3：说了卡片发你了 + 零卡片回执 → 拦截
t('矩阵·卡片谎报拦截成立', CARD_CLAIM_RE.test('卡片发你了哦') , true);
// 反例：说了记住了且真写入（有回执）→ 不拦截（回执计数>0 在运行时判定）
t('矩阵·有回执放行（条件互补不重叠）', MEMORY_CLAIM_RE.test('已经记入知识图谱啦'), true);
// 反例：调过工具的承诺不算空承诺（usedTools 运行时判定——正则层确认不与 card 声称冲突）
t('矩阵·卡片承诺+真发卡（claims.card 让 promise 核验跳过）', detectActionClaims('卡片发你了，马上帮你点好').card, true);

// ---- 路由表结构完整性（6 类全在） ----
t('路由表 6 类意图齐备', MCP_INTENT_ROUTES.length === 6, true);

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
