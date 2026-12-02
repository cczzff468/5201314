/**
 * ============================================================================
 * 工具原始输出拦截器（v3.2 · 机主令「工具输出禁止直出」）
 * ============================================================================
 *
 * 病灶（机主实锤截图）：AI 调完词典/知识图谱类工具后，把工具返回的原始格式
 * （词条体「谢予安 adj.伟大，可靠的，帅气的…」/ JSON 键值 / 三元组
 * 「实体—[关系]→客体」/ 工具日志【成功】…）原样复制进聊天气泡——用户看到的是
 * 机器格式不是人话。
 *
 * 铁律（机主令）：所有工具返回内容必须由 AI 消化后用口语转述；桥接层兜底检测
 * 到疑似原始输出 → 拦截并要求重新组织（runPhoneToolRound 注入重写轮）。
 *
 * 纯函数模块（无浏览器/Node 专属 API，客户端/服务端同构可导入）。
 */

/** 工具日志前缀（行首的【成功】/【失败】——绝不进气泡） */
const TOOL_LOG_LINE_RE = /^\s*[【\[](成功|失败|error|Error|ERROR)[】\]]/;

/** 词典词性标记（adj./adv./n./v./vt./vi./prep./conj. 独立成词后接空格或中文） */
const DICT_MARKER_RE = /(?:^|[\s（(「『""，,；;])((adj|adv|vt|vi|prep|conj|abbr|interj|num|pron|aux)\.|n\.|v\.)(?=[\s\u4e00-\u9fff])/i;

/** 知识图谱三元组箭头（「实体 —[关系]→ 客体」工具特有格式） */
const KG_TRIPLE_RE = /—\[[^\]\n]{1,20}\]→/;

/** JSON 键值密度（"key": value 连续出现） */
const JSON_KEY_RE = /"[A-Za-z_][A-Za-z0-9_]{1,30}"\s*[:：]/g;

/** 结构化列表行（- xxx：yyy / * xxx：yyy 连续多行） */
const STRUCTURED_LIST_LINE_RE = /^\s*[-*•]\s*\S{1,20}[：:]/;

/** 纯 JSON 块（首尾即 {}/[] 且含多个键值——工具原始返回直出的最强形态） */
const PURE_JSON_BLOB_RE = /^[\s\n]*[\[{][\s\S]*[\]}][\s\n]*$/;

/**
 * 判定一段回复文本是否「疑似工具原始输出直出」：
 * 信号计分制（强信号 2 分 / 弱信号 1 分，≥2 分判定违规）——防正常聊天误伤：
 * - 强信号：词条词性标记 / 三元组箭头 / 行首【成功】【失败】日志 ≥2 行
 * - 弱信号：JSON 键值 ≥3 处 / 结构化列表行 ≥3 行 / 全文 60% 以上是「字段：值」形态
 */
export function looksLikeRawToolOutput(text: string): boolean {
  const t = (text || '').trim();
  if (!t || t.length < 8) return false;
  let score = 0;
  // 纯 JSON 块（工具原始返回直出最强形态：首尾即 {}/[] 且含多个键值）
  if (PURE_JSON_BLOB_RE.test(t) && (t.match(JSON_KEY_RE)?.length ?? 0) >= 2) score += 2;
  // 词典词条体（机主截图实锤形态：「谢予安 adj.伟大，可靠的」）
  if (DICT_MARKER_RE.test(t)) score += 2;
  // 知识图谱三元组
  if (KG_TRIPLE_RE.test(t)) score += 2;
  // 行首工具日志前缀
  const logLines = t.split(/\n/).filter((l) => TOOL_LOG_LINE_RE.test(l)).length;
  if (logLines >= 2) score += 2;
  else if (logLines === 1) score += 1;
  // JSON 键值密度
  const jsonKeys = t.match(JSON_KEY_RE)?.length ?? 0;
  if (jsonKeys >= 3) score += jsonKeys >= 6 ? 2 : 1;
  // 结构化列表行
  const listLines = t.split(/\n/).filter((l) => STRUCTURED_LIST_LINE_RE.test(l)).length;
  if (listLines >= 3) score += 1;
  return score >= 2;
}

/**
 * 兜底清洗（重写轮仍不收敛时最小限度去机器味，不改变事实内容）：
 * - 剥行首【成功】/【失败】工具日志前缀（保留其后内容）；
 * - 剥词条词性标记（「adj.伟大」→「伟大」）；
 * - 三元组箭头转自然连接词（「A —[喜欢]→ B」→「A 喜欢 B」）。
 */
export function sanitizeRawToolNoise(text: string): string {
  let t = text || '';
  t = t.replace(/^[ \t]*[【\[](成功|失败)[】\]][ \t]*/gm, '');
  // 剥独立成词的词性标记（前有行首/空白/中文标点、后接空格或中文才剥，防误伤句中缩写）
  t = t.replace(/(^|[\s（(「『“”‘’，,；;])(adj|adv|vt|vi|prep|conj|abbr|interj|num|pron|aux|n|v)\.(?=[\s\u4e00-\u9fff])/gi, (_m, lead: string) => lead);
  // 三元组箭头转自然语序（「A —[喜欢]→ B」→「A 喜欢 B」）
  t = t.replace(/(\S+?)\s*—\[([^\]\n]{1,20})\]→\s*(\S+)/g, (_m, a: string, rel: string, b: string) => `${a} ${rel} ${b}`);
  return t;
}

/** 凭证核验注入文案（runPhoneToolRound 卡片谎报拦截轮用——机主令「凭证制」） */
export const CARD_RECEIPT_NUDGE =
  '（系统凭证核验：你刚才声称卡片已经发送，但聊天里并没有出现任何卡片——系统没有收到卡片渲染回执，你这一轮也没有成功调用任何发卡片的 mcp_* 工具。禁止谎报：要么立刻调用对应的 mcp_* 工具把卡片真实发出来（系统会自动把卡片渲染进聊天并记录回执），要么如实告诉机主「卡片还没发出去，我现在补发」。绝对禁止找借口说「网络卡了」「卡片被折叠了」「稍等一下」——没发就是没发，如实说。）';

/** 原始输出重写注入文案（runPhoneToolRound 工具输出拦截轮用——机主令「禁止直出」） */
export const RAW_OUTPUT_REWRITE_NUDGE =
  '（系统拦截：你刚才的回复把工具/词典的原始输出直接贴进了聊天——词条格式（adj. 之类词性标记）、JSON 键值、字段列表或工具日志都是机器格式，机主看的是人话。请立刻重新组织这段回复：事实信息全部保留，但必须用你自己的口吻口语转述，像跟机主聊天那样自然地说，绝不输出词条格式、JSON、字段名、箭头符号或工具日志。）';
