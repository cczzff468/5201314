/**
 * ============================================================================
 * 承诺动作强制校验器（任务C · 机主令「根治AI光说不做」）—— 三场景统一组件
 * ============================================================================
 *
 * 病根统一（机主令原文「AI 的嘴不可信」）：
 *   点麦当劳（承诺不干活）、记知识图谱（说记住了没写入）、发卡片（没发说发了）
 *   ——都是同一类：话术和行动脱钩。
 * 解法也统一（本组件 = 三场景共用的校验器）：
 *   说了「帮你做」  → 必须有工具调用记录（runPhoneToolRound usedTools 核验）
 *   说了「记住了」  → 必须有 create_entities 写入回执（kgWriteReceiptsOf 核验）
 *   说了「卡片发你了」→ 必须有卡片渲染回执（cardReceiptsOf 核验）
 *   有承诺无回执 → 拦截重生成（forceNext tool_choice:required 逼真做或如实认错）。
 *
 * 附带（机主令【三】意图路由表）：「不知道用哪个工具」的兜底——五类外部意图
 * 命中即注入路由提示，不允许因不知道用啥而选择只说话。
 */

// ---------------- 意图路由表（机主令【三】） ----------------

/** 五类高频外部意图 → 对应 MCP 工具（机主令原文清单；AI 不确定时系统注入路由提示） */
export const MCP_INTENT_ROUTES: Array<{ re: RegExp; tools: string[]; label: string }> = [
  { re: /点(个|份|一下)?(麦当劳|肯德基|外卖|餐|汉堡|炸鸡)|(美团|饿了么)?外卖|叫(个)?外卖|想(吃|喝)点(什么|东西)/, tools: ['mcp_mcd', 'mcp_paotui'], label: '外卖点餐' },
  { re: /(打(个|辆)?车|叫车|滴滴|去(机场|车站|公司|家|学校)|打车去|载我一程)/, tools: ['mcp_didi'], label: '打车出行' },
  { re: /(查(一|个|一下|下)?(快递|物流|单号|轨迹|件)|我的快递|快递到哪|快递怎么还(没|不)来|取件码)/, tools: ['mcp_express'], label: '快递物流' },
  { re: /(搜(一下|个)?(笔记|攻略|小红书)|小红书(搜|找|看看)|找[点个]?[^，。\n]{0,10}(攻略|笔记|探店|拍照)|周末(去哪|玩什么))/, tools: ['mcp_xiaohongshu'], label: '小红书搜笔记' },
  { re: /(搜(一下|个)?(视频|B站|b站)|B站(搜|找|看看)|找(视频|教程|番剧)|看(什么|什么视频))/, tools: ['mcp_bilibili'], label: 'B站搜视频' },
  { re: /(买(火车)?票|查(车次|票|余票)|高铁|火车|回老家|去上海|去北京.*车)/, tools: ['mcp_train12306'], label: '火车票务' },
];

/** 消息是否命中外部意图路由（命中 → 必进工具轮 + nudge 点名路由工具） */
export function routeMcpIntent(userText: string): { tools: string; label: string } | null {
  const t = String(userText || '');
  for (const r of MCP_INTENT_ROUTES) {
    if (r.re.test(t)) return { tools: r.tools.join(' / '), label: r.label };
  }
  return null;
}

// ---------------- 承诺话术检测（三场景统一） ----------------

/** 空承诺话术（机主令【一】2：拉黑清单——后面没跟真实工具调用的一律禁止） */
export const PROMISE_CLAIM_RE =
  /(马上|这就|立刻|现在)(就|去)?(帮你|给你)(点|叫|查|买|订|安排|发|送|播|放|记)|(马上|这就|立刻)(去)?(安排上|安排好|办好|弄好|搞定)|(已经|已)(安排(好|上|了)|帮你(点|叫|查|买|订|发|送)了?|点上|叫好|订好|安排上)|稍等(一下|哦|哈)|等(我|你)一(下|会儿)哦|(好嘞|好的|好呀)[^，。\n]{0,6}(马上|这就|安排)/;

/** 卡片谎报话术（v3.2 凭证制既有，移入统一组件） */
export const CARD_CLAIM_RE =
  /(卡片|分享卡|点餐卡|订单卡|跳转卡|代付卡)[^\n]{0,14}(已发|发你|发给你|发出去|发好了|发过来|发到聊天|发过去|送你|发啦)|(已|刚)(把|将)[^\n]{0,10}(卡片|链接)[^\n]{0,8}(发|送)/;

/** 记忆空承诺话术（任务B：说了「记住了」但零写入回执） */
export const MEMORY_CLAIM_RE =
  /(已?记住|记住了|帮你记(了|下|好)|已经记(下|入|好)|记进(了)?(图谱|知识图谱|记忆)|已存(入|好)|存好了|帮你存(了|好))/;

/** 指令式记忆信号（机主下令「记住XX」） */
export const MEMORY_INSTRUCTION_RE =
  /记住(?!了)|记入|记一下|(?<![被他她它们])记下|帮我记|记进|存进|存入|写进(知识图谱|图谱|记忆)|记到(知识图谱|图谱|记忆)/;

/** 三场景承诺检测结果（收尾核验输入：有承诺 → 必须有对应回执，否则拦截重生成） */
export interface ActionClaims {
  /** 说了「马上帮你点/已经安排上了」类行动承诺 → 必须有工具调用记录（usedTools） */
  promise: boolean;
  /** 说了「卡片发你了」→ 必须有卡片渲染回执（cardReceiptsOf） */
  card: boolean;
  /** 说了「记住了/已记入」→ 必须有知识图谱写入回执（kgWriteReceiptsOf） */
  memory: boolean;
}

/** 一次扫描检出全部三类承诺（runPhoneToolRound 收尾统一核验——一次修完三处生效） */
export function detectActionClaims(text: string): ActionClaims {
  const t = String(text || '');
  return {
    promise: PROMISE_CLAIM_RE.test(t),
    card: CARD_CLAIM_RE.test(t),
    memory: MEMORY_CLAIM_RE.test(t),
  };
}
