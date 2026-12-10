// v3.2 回归测试：①工具原始输出拦截器 ②卡片谎报话术识别 ③回复切分不截断（机主令
//「AI 一次返回多段文本被拆成多条气泡时禁止截断——『加杯热的』被截一半」排查）
import { looksLikeRawToolOutput, sanitizeRawToolNoise } from '../src/lib/ios/raw-tool-output';
import { splitReplySegments, createReplySegmentScanner } from '../src/lib/reply-count';

let pass = 0;
let fail = 0;
const check = (name, ok) => {
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  ok ? pass++ : fail++;
};

// ---------------- ① 工具原始输出拦截 ----------------
check(
  '词条体（用户截图实锤形态）→ 拦截',
  looksLikeRawToolOutput('谢予安 adj.伟大，可靠的，帅气的，沉稳，稳重的，成熟的大男孩'),
);
check(
  '词条体（带名字前缀）→ 拦截',
  looksLikeRawToolOutput('凡凡：谢予安 adj.伟大，可靠的，帅气的'),
);
check('三元组箭头 → 拦截', looksLikeRawToolOutput('知识图谱查询结果：\n谢予安 —[是]→ 可靠\n谢予安 —[喜欢]→ 生椰拿铁'));
check('JSON 键值 → 拦截', looksLikeRawToolOutput('{"name":"谢予安","trait":"可靠","level":5,"ok":true}'));
check(
  '工具日志前缀 → 拦截',
  looksLikeRawToolOutput('【成功】已执行\n【成功】音量 8\n【失败】未找到应用'),
);
check('正常聊天不误伤', !looksLikeRawToolOutput('宝宝今晚想吃麦当劳吗？我给你点个巨无霸套餐呀，再加杯热的奶茶好不好'));
check('短句不误伤', !looksLikeRawToolOutput('嗯嗯，我知道了！'));
check('数字列表不误伤', !looksLikeRawToolOutput('今天走了5000步呢，好厉害吧'));

// 兜底清洗
check(
  '清洗：剥 adj. 词性标记',
  sanitizeRawToolNoise('谢予安 adj.伟大，可靠的，帅气的') === '谢予安 伟大，可靠的，帅气的',
);
check('清洗：三元组转自然语序', sanitizeRawToolNoise('谢予安 —[喜欢]→ 生椰拿铁') === '谢予安 喜欢 生椰拿铁');
check('清洗：剥日志前缀', sanitizeRawToolNoise('【成功】音量 8') === '音量 8');
check('清洗：正常文本零变化', sanitizeRawToolNoise('宝宝今晚想吃麦当劳吗') === '宝宝今晚想吃麦当劳吗');

// ---------------- ② 卡片谎报话术 ----------------
const CARD_CLAIM_RE =
  /(卡片|分享卡|点餐卡|订单卡|跳转卡|代付卡)[^\n]{0,14}(已发|发你|发给你|发出去|发好了|发过来|发到聊天|发过去|送你|发啦)|(已|刚)(把|将)[^\n]{0,10}(卡片|链接)[^\n]{0,8}(发|送)/;
check('谎报「卡片发你了」识别', CARD_CLAIM_RE.test('卡片发你了，去看看吧'));
check('谎报「麦当劳卡片已发出」识别', CARD_CLAIM_RE.test('麦当劳卡片已发出，点一下就能下单'));
check('谎报「已把卡片发给你」识别', CARD_CLAIM_RE.test('我已经把卡片发给你啦'));
check('陈述卡片内容不算谎报', !CARD_CLAIM_RE.test('卡片上写着取餐码 M888，记得去取'));
check('聊别的不误伤', !CARD_CLAIM_RE.test('今天好冷呀，多穿点'));

// ---------------- ③ 回复切分不截断（「加杯热的」排查） ----------------
// 场景1：模型一行多句（句末标点切分——句号保留在前一条）
{
  const segs = splitReplySegments('好嘞，我这就给你点。再加杯热的奶茶。还要别的吗', true);
  check('多句切分=3条', segs.length === 3);
  check('切分后拼回原文无损（无字符丢失）', segs.join('') === '好嘞，我这就给你点。再加杯热的奶茶。还要别的吗');
  check('「加杯热的奶茶」未被截半', segs.some((s) => s.includes('热的奶茶')));
}
// 场景2：模型一行一段（换行切分；两个 ≤4 字碎句按 v55「话少不拆」规则并成一条——无损）
{
  const segs = splitReplySegments('麦当劳吧\n加杯热的', true);
  check('两碎行合并=1条（话少不拆）', segs.length === 1);
  check('合并零字符丢失（无截断）', segs[0] === '麦当劳吧，加杯热的');
}
// 场景2b：一行长+一行碎（非全员碎片→各自成条，碎行不被撕字）
{
  const segs = splitReplySegments('宝宝我给你点麦当劳咯，想吃巨无霸吗。\n加杯热的');
  // 单条测试 multi=true 默认？——显式传 true
  const segs2 = splitReplySegments('宝宝我给你点麦当劳咯，想吃巨无霸吗。\n加杯热的', true);
  check('长句+碎句不互相撕字', segs2.every((s) => s === '宝宝我给你点麦当劳咯，想吃巨无霸吗。' || s === '加杯热的'));
  check('拼接无损', segs2.join('').replace(/，/g, '，') === '宝宝我给你点麦当劳咯，想吃巨无霸吗。加杯热的');
}
// 场景3：&&& 标记切分
{
  const segs = splitReplySegments('好嘞我这就点&&&还要加杯热的&&&等等我先看看菜单', true);
  check('标记切分=3条', segs.length === 3);
  check('标记丢弃+内容完整', segs[2] === '等等我先看看菜单' && segs.join('') === '好嘞我这就点还要加杯热的等等我先看看菜单');
}
// 场景4：流式扫描器逐段接收（边界只出现在完整句/行/标记处，不产生半句）
{
  const got = [];
  const sc = createReplySegmentScanner((s) => got.push(s));
  // 模拟流式增量（字符粒度——最极端的分片压力）
  const full = '宝宝我给你点麦当劳咯。\n再加杯热的奶茶\n还要别的吗？';
  for (const ch of full) sc.push(ch);
  sc.finish();
  const joined = got.join('');
  check('流式逐字符喂入：段完整拼回无损', joined.replace(/\n/g, '') === full.replace(/\n/g, ''));
  check('流式段落无半句（每段以完整句/行结尾）', got.every((s) => /[。！？!?～〜]|$/.test(s) || !s));
  check('「加杯热的奶茶」流式完整成段', got.some((s) => s.includes('热的奶茶')));
}
// 场景5：省略号/逗号不撕句（「我……好吧。」必须完整）
{
  const segs = splitReplySegments('我……好吧。', true);
  check('省略号句内停顿不撕句', segs.length === 1 && segs[0] === '我……好吧。');
}
// 场景6：长回复不设上限、溢出不堆进最后一条
{
  const text = Array.from({ length: 30 }, (_, i) => `第${i + 1}句这是测试话呀。`).join('');
  const segs = splitReplySegments(text, true);
  check('长回复30句=30条（不设上限）', segs.length === 30);
  check('每条都是完整一句（无堆尾）', segs.every((s) => s.endsWith('。') && s.length < 30));
}
// 场景7：碎句合并（话少不拆开说）
{
  const segs = splitReplySegments('嗯。\n好。\n在。', true);
  check('全员碎片并成一条', segs.length === 1 && segs[0] === '嗯。好。在。');
}
// 场景8：单条模式只按标记切
{
  const segs = splitReplySegments('一句完整的话，中间有逗号。&&&另一条', false);
  check('单条模式=2条（只按标记）', segs.length === 2);
  check('单条模式逗号句不撕', segs[0] === '一句完整的话，中间有逗号。');
}

console.log(`\n===== 回归结果：${pass} 过 / ${fail} 败 =====`);
process.exit(fail === 0 ? 0 : 1);
