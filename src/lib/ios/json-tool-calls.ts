'use client';

/**
 * v2.3.0 F-11 裸 JSON 工具调用提取（机主实测「在别的 App 让 AI 切回聊天，偶尔显示
 * {"name": "getForegroundApp", "arguments": {}} 没反应」）：
 * 部分弱模型会把工具调用直接写成 JSON 文本（混在 content / 流式正文 / 分段里）而
 * 不走 tool_calls 通道。本模块提供纯函数提取与剥除——
 *  - phone-tools.ts 工具轮：零 tool_calls 回复里提取 → 按真实工具调用执行；
 *  - chat-stream-store.ts 流式管线：segSink 投递关口拦截整段 JSON（防上屏）+
 *    finalize 前对 raw 提取代执行 + 正文剥除。
 * 独立小模块（零依赖）：两处 import 不引入循环依赖。
 *
 * v2.3.1 剥除根修（机主实测「让 AI 定闹钟，一直显示 {"name": "setRealAlarm",
 * "arguments": {"hour": 16, "minute": 23}}」）：旧版 stripJsonToolCalls 只删
 * 「整行恰是 JSON」的行——模型把工具调用 JSON **内联**拼在正文后面（同一行，无换行）
 * 或 pretty-print 多行展开时一个字都剥不掉，裸 JSON 照样进聊天气泡。改为
 * span 式剥除：字符串感知的大括号配对扫出全部完整 {...} 片段，是工具调用的
 * 无论出现在行首/行中/行尾/代码块里一律切除；另加尾部残缺 JSON 清理（流被掐断
 * 在半个 JSON 上时的收尾兜底）与「像不像半个工具 JSON」判定（分段扣留用）。
 *
 * v2.3.2 裸格式二「工具名{参数}」（机主实测「AI 定闹钟显示 setRealAlarm{"hour":17,
 * "minute":52}，切回界面/锁应用全是这样」）：部分模型不写 {"name":…,"arguments":…}
 * 包裹形状，而是**函数名直接拼参数 JSON**——setRealAlarm{"hour":17} /
 * lockApp{"packageName":"xx"}。本版四大函数全部支持该形状。
 *
 * v2.4.47 XML 标签形状（机主实测「聊天气泡打印 getStepCount 等尖括号标签」灾难级
 * 泄漏）：部分模型把工具调用写成 XML 标签文本直接流进气泡。本版四大函数全部支持
 * XML 形状，与裸 JSON 走同一条提取/剥除/扣留链路（chat-stream-store / phone-tools /
 * web-agent 全部调用点零改动自动受益）：
 *  - 形状 A 工具名做标签：<getStepCount></getStepCount> /
 *    <setRealAlarm>{"hour":16,"minute":23}</setRealAlarm> /
 *    <lockApp packageName="com.tencent.mm" minutes="30"/>（标签属性即参数；
 *    内层 JSON 含 parameters/input/arguments 单键包裹时自动解包）；
 *  - 形状 B 包裹标签：<function_call>{"name":…}</function_call> /
 *     / <tool_calls>…</tool_calls>（antml: 前缀全兼容）；
 *  - 形状 C invoke 双层：<invoke name="x"><parameter name="k">v</parameter></invoke>
 *    （Claude 系原生格式，参数值自动还原数字/布尔）；
 *  - 参数键解包：arguments / parameters / input 三键同权（裸 JSON 同步支持——旧版
 *    只认 arguments，模型写 {"name":"setVolume","parameters":{"volume":50}} 时参数
 *    整层丢失 → 机主实测「音量调了没反应」的根因之一）；
 *  - 半截扣留扩展：未闭合的工具标签（<getStepCount> 没等来 </getStepCount>、文尾
 *    停在 <getStepCoun 半个标签名上）与 JSON 括号不配平同口径扣住拼下一段；
 *  - 尾部抢救：闭标签丢失但内层 JSON 参数对象完整延伸到文尾 → 照常提取执行
 *    （后到的孤悬闭标签由剥除链路兜底清掉）。
 * v3.9 形状 E 通用包裹标签·工具名在内容里（机主实测「让 AI 看步数回复
 *  <system>getStepCount</system>、查联系人回复 <system>searchRealContact</system>、
 *  查位置回复 <system>getRealLocation</system>、查文件回复 <system>listFiles</system>」）：
 *  部分模型把工具名塞进 <system>/<tool>/<function> 这类通用标签的【内容】里当文本输出。
 *  本版四大函数全部支持——内容三形态归一（纯工具名 / 工具名+参数 JSON / 完整调用
 *  JSON）+ 属性 name/tool 兜底；闭标签没来的半截走扣留链路（内容须像已知工具名才扣）。
 *
 * v5.0 形状 F/G（机主令「彻底终结底层代码泄露」·实测泄漏形状）：
 *  - 形状 F 括号实参：模型把工具调用写成「工具名(参数=值)」的代码式文本——
 *    [调用工具：setVolume(volume=0, streamType="media")] / [工具调用：queryWeather(city="濮阳")]
 *    / 裸拼正文 setVolume(volume=0)。旧版方括号标签正则要求名字后紧跟 ']'，
 *    括号实参形态整段不命中 → 原样漏进气泡。本版新增 findParenCallSpans：
 *    已知工具名 + 括号内是 k=v 实参（带引号字符串/裸词/数字/布尔/JSON 值）才算调用，
 *    前置方括号标签连同调用一起剥除，与裸 JSON 走同一条提取/剥除/扣留链路。
 *  - 形状 G 冒号分隔：工具名与参数对象之间隔一个冒号——searchRealContact:{"name":"妍妍"}。
 *    toolNamePrefixOf 新增冒号识别（'(' 与 ':' 同为合法分隔），提取/剥除/半截判定同步受益。
 * v6.1 形状 H + 工具名模糊归一（机主实测泄漏「[mcd_mcd(action="order", item="双层吉士汉堡套餐,大
 * 薯条,冰可乐", address="凡凡老地方")]原样进气泡，AI 还嘴上说点好了」双根因）：
 *   - 形状 H：方括号包裹的括号实参调用（v5.0 已用 G 指冒号分隔形状，此版顺延为 H），无任何前缀标签——[mcd_mcd(action=…)]。
 *     连同方括号整体提取/剥除，绝不残留孤立的「[]」；
 *   - 工具名抄错（mcd_mcd 少个 p）旧版 isKnownToolName 不认 → 整段不命中 → 泄漏。
 *     本版经 mcp-registry.resolveMcpToolName 模糊归一：mcd_mcd/mcd_weather/weather_weather
 *     都归到真名，提取出的调用名一律归一后交给执行层（phone-tools execWebTool 同步归一双保险）。
 */

import { resolveMcpToolName } from './mcp-registry';

/** 工具名全集（与 phone-tools TOOL_CAPS 全量同步；v2.3.0 共 52 个 + 第二十九轮 7 个感知/浏览器工具）
 *  v3.0（机主令「彻底删除原生打开 App」）：openScreen/openRealApp/openApp 从提取清单移除
 *  ——模型幻觉手写的打开类调用不再被提取执行（工具本体已下线，execWebTool 也无此工具）；
 *  残留文本由 phone-tools 的 cleanToolLogs 剥除正则兜底清洗，不再泄漏进气泡。 */
const TOOL_NAME_RE_SRC =
  'sendWebMessage|postForum|likePost|playMusic|getWebState|saveMemo|setAlarm|queryWeather|freezeApp|getWebInstalledApps|getUsageStats|getRecentApps|pullBackToChat|searchWebApp|sendNotification|searchContacts|openChat|getCalendarEvents|addCalendarEvent|getTodoList|addTodo|searchRealApp|freezeRealApp|unfreezeRealApp|lockApp|setVolume|tapScreen|swipeScreen|inputText|pressKey|lookScreen|takeScreenshot|sendScreenshot|switchToChat|getForegroundApp|getBatteryStatus|getVolume|getRecentSMS|getRecentNotifications|setBrightness|getBrightness|setRingerMode|setRealAlarm|startCountdown|createCalendarEvent|makePhoneCall|sendSMS|searchRealContact|toggleFlashlight|getRealLocation|getStepCount|getCurrentActivity|getSleepData|listFiles|readFileContent|saveTextToFile|downloadFile|getNowPlaying|controlRealMusic|getRealCalendarEvents|getClipboard|getNetworkState|openWebBrowser|searchWeb|webSearch|sendWebLink|highlightWebText';

/** 工具名集合（裸 JSON / XML 标签提取时 O(1) 校验用） */
export const TOOL_NAME_SET = new Set(TOOL_NAME_RE_SRC.split('|'));

/** v2.7 工具名总校验：静态清单 + MCP 工具族泛匹配（mcp_amap / mcp_luckin…按开关动态注册，
 *  具体名单在 mcp-registry.ts，这里只认 mcp_ 前缀形状——零依赖防循环）。
 *  v2.8 根修：旧版手误写成自递归 isKnownToolName(name)（RangeError 栈溢出）——裸 JSON
 *  工具调用提取路径一进就崩，模型手写调用的文本兜底提取从不生效（泄漏链路的一环）。
 *  本意是查静态集合：TOOL_NAME_SET.has(name)。 */
export function isKnownToolName(name: string): boolean {
  if (TOOL_NAME_SET.has(name)) return true;
  if (/^mcp_[a-z0-9_]+$/i.test(name)) return true;
  // v6.1 近似名也算已知（mcd_mcd 这类手误）——形状匹配关口放行，
  // 提取层负责把名字归一成真名再交给执行层。
  return resolveMcpToolName(name) != null;
}

/** 单个 {...} 片段的最大扫描跨度（防极端长文本死循环） */
const MAX_SPAN = 4000;

/** v2.4.47 参数包裹键：arguments / parameters / input 三键同权（弱模型三选一随机用） */
const ARGS_KEYS = ['arguments', 'parameters', 'input'] as const;

/** v2.4.47 XML 包裹标签名（形状 B；antml: 前缀变体一并收录） */
const XML_WRAPPER_TAGS = new Set([
  'function_call', 'function_calls', 'tool_call', 'tool_calls', 'fc',
  'antml:function_call', 'antml:function_calls', 'antml:tool_call', 'antml:tool_calls',
]);

/** v3.9 形状 E 通用包裹标签名：工具名写在【标签内容】里（机主实测 <system>getStepCount</system>）。
 *  只在内容/属性解析成已知工具调用时才算调用（防普通正文里的 <system> 误伤）。 */
const XML_GENERIC_TAGS = new Set([
  'system', 'tool', 'tools', 'function', 'functions',
  'tool_use', 'use_tool', 'call_tool', 'call', 'cmd',
]);

/** 开标签解析：<name attrs...> / <name attrs.../>（name 允许 antml: 前缀） */
const OPEN_TAG_RE = /^<([A-Za-z_][A-Za-z0-9_:-]*)((?:[^<>]*?))(\/?)>/;

/** invoke 开标签（形状 C）：<invoke name="toolName" ...> */
const INVOKE_OPEN_RE = /^<(antml:)?invoke\s+([^<>]*?)>/;

/**
 * 字符串感知的大括号配对扫描：找出文本里所有【完整闭合】的顶层 {...} 片段。
 * 返回 [start, end] 闭区间下标对（end 是配对的 '}' 下标）。
 * 字符串字面量里的花括号不参与配对（JSON 转义感知）。
 */
function scanBraceSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  if (!text || !text.includes('{')) return spans;
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('{', i);
    if (start < 0) break;
    let depth = 0;
    let end = -1;
    let inStr = false;
    let esc = false;
    for (let j = start; j < text.length && j < start + MAX_SPAN; j++) {
      const ch = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) break; // 从 start 起没有闭合片段：后面不可能再有完整片段
    spans.push([start, end]);
    i = end + 1;
  }
  return spans;
}

/** span 前紧贴的调用前缀：工具名（允许隔一个 '('，如 setRealAlarm( 后跟 {...}）。
 *  返回 null = 前面没有紧贴的工具名（普通正文/其它标识符/隔了空格都算无）。
 *  v2.3.2：裸格式二提取/剥除共用——start = 工具名（含 '('）的起点下标；
 *  paren = 前缀带 '('（剥除时后随的配对 ')' 一并吞掉，无残留）。 */
function toolNamePrefixOf(text: string, spanStart: number): { fn: string; start: number; paren: boolean } | null {
  const lo = Math.max(0, spanStart - 44);
  let seg = text.slice(lo, spanStart);
  let cut = 0;
  let paren = false;
  // 可选一层 '(' 包裹：setRealAlarm({...})——剥除时连 '(' 一起切，')' 由外层 strip 的残留清理收尾
  if (seg.endsWith('(')) {
    cut = 1;
    paren = true;
    seg = seg.slice(0, -1);
  } else {
    // v5.0 形状 G 冒号分隔：searchRealContact:{"name":"妍妍"} / queryWeather: {"city":"濮阳"}——
    // 工具名与参数对象之间隔一个冒号（中英文都认，允许冒号后尾随空白）。旧版只认 '('，
    // 冒号形状整段不命中 → 裸函数名+JSON 原样漏进气泡（机主实测 searchRealContact:{"name":"妍妍"}）。
    const trimmed = seg.replace(/\s+$/, '');
    if (trimmed.endsWith(':') || trimmed.endsWith('：')) {
      cut = seg.length - (trimmed.length - 1); // 吞掉冒号及其后的尾随空白
      seg = trimmed.slice(0, -1);
    }
  }
  const m = seg.match(/[A-Za-z_][A-Za-z0-9_]*$/);
  if (!m || !isKnownToolName(m[0])) return null;
  return { fn: m[0], start: spanStart - cut - m[0].length, paren };
}

/** 已解析 JSON 对象 → 工具调用形状校验与归一（null = 不是工具调用） */
function parseToolCallShape(obj: unknown): { name: string; args: Record<string, unknown> } | null {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  let name = '';
  let argsRaw: unknown = {};
  let flat = false;
  if (typeof o.name === 'string' && o.name) {
    name = o.name;
    // v2.4.47：arguments/parameters/input 三键同权——旧版只认 arguments，模型写
    // {"name":"setVolume","parameters":{"volume":50}} 时参数整层丢失（音量无反应根因）
    const key = ARGS_KEYS.find((k) => o[k] !== undefined);
    if (key !== undefined) {
      argsRaw = o[key];
      flat = false;
    } else {
      // v2.3.2 扁平形状：{"name":"setRealAlarm","hour":17,"minute":52}——没有参数
      // 包裹键时其余键整体作为参数（模型忘了嵌套层的常见病）
      argsRaw = {};
      flat = true;
    }
  } else if (o.function && typeof o.function === 'object' && !Array.isArray(o.function)) {
    const fn = o.function as Record<string, unknown>;
    if (typeof fn.name === 'string' && fn.name) {
      name = fn.name;
      const key = ARGS_KEYS.find((k) => fn[k] !== undefined);
      argsRaw = key !== undefined ? fn[key] : {};
    }
  }
  if (!name || !isKnownToolName(name)) return null;
  // 参数值只认对象或字符串（OpenAI 流式增量形状 "arguments": "{\"k\":1}"）；
  // 数组/数字等 → 不是工具调用
  if (Array.isArray(argsRaw)) return null;
  if (argsRaw !== null && argsRaw !== undefined && typeof argsRaw !== 'object' && typeof argsRaw !== 'string') {
    return null;
  }
  let args: Record<string, unknown> = {};
  if (typeof argsRaw === 'string') {
    try {
      const p = JSON.parse(argsRaw) as unknown;
      if (p && typeof p === 'object' && !Array.isArray(p)) args = p as Record<string, unknown>;
    } catch {
      /* arguments 是非法 JSON 字符串 → 空参数 */
    }
  } else if (argsRaw && typeof argsRaw === 'object') {
    args = argsRaw as Record<string, unknown>;
  }
  // v2.3.2 扁平形状归一：除 name（与 function）外的全部键作为参数
  if (flat) {
    const rest: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      if (k === 'name' || k === 'function') continue;
      rest[k] = v;
    }
    if (Object.keys(rest).length > 0) args = rest;
  }
  return { name, args };
}

/** 一段原始文本是否恰是一个工具调用 JSON（span 判定用，与提取同口径） */
function parseToolCallText(raw: string): { name: string; args: Record<string, unknown> } | null {
  try {
    return parseToolCallShape(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * 文本里全部「工具调用 span」定位（提取与剥除共用同一口径，防两处判定不一致）：
 *  - 形状一 {"name":…,"arguments":…} / {"function":{…}}：span 即调用；
 *  - 形状二（v2.3.2）工具名紧贴参数：setRealAlarm{"hour":17} / lockApp({…})——
 *    start 含前缀工具名与可选 '('，剥除时整体切除。
 * 返回按文本顺序排列的 span 列表（start 升序）。
 */
interface CallSpanInfo {
  start: number;
  end: number;
  call: { name: string; args: Record<string, unknown> };
}

function findCallSpans(text: string): CallSpanInfo[] {
  const infos: CallSpanInfo[] = [];
  for (const [s, e] of scanBraceSpans(text)) {
    const frag = text.slice(s, e + 1);
    const shaped = parseToolCallText(frag);
    if (shaped) {
      infos.push({ start: s, end: e, call: shaped });
      continue;
    }
    // v2.3.2 形状二：span 前紧贴工具名（允许隔一个 '('）→ span 就是参数对象
    const p = toolNamePrefixOf(text, s);
    if (!p) continue;
    try {
      const obj = JSON.parse(frag) as unknown;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
      // 参数对象自身是调用形状（{"name":"setRealAlarm",...} 且前面又有工具名）时以包裹形状优先，
      // 避免双重解释；前缀工具名仅在该对象不含 name 键时作为调用名
      const o = obj as Record<string, unknown>;
      if (typeof o.name === 'string' && o.name && isKnownToolName(o.name)) continue;
      // 前缀带 '(' 时后随的配对 ')' 一并吞进 span（马上setRealAlarm({...})就好 → 马上就好）
      let end = e;
      if (p.paren) {
        const m = text.slice(e + 1).match(/^\s*\)/);
        if (m) end = e + m[0].length;
      }
      infos.push({ start: p.start, end, call: { name: p.fn, args: o } });
    } catch {
      /* 参数片段不是合法 JSON → 不是形状二 */
    }
  }
  return infos;
}

// ---------------- v2.4.47 XML 标签形状 ----------------

/** 从 attrs 文本里解析属性键值对（name="v" / name='v'） */
function parseTagAttrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out[m[1]] = m[3] ?? m[4] ?? '';
  return out;
}

/** 在 from 起找闭标签 </tag…>（前缀版与去前缀版都认），返回闭区间位置；null = 没找到 */
function findCloseTag(text: string, tag: string, from: number): { start: number; end: number } | null {
  const base = tag.includes(':') ? tag.slice(tag.indexOf(':') + 1) : tag;
  const candidates = base === tag ? [tag] : [tag, base];
  let best: { start: number; end: number } | null = null;
  for (const t of candidates) {
    const re = new RegExp('</' + t + '\\s*>');
    const m = re.exec(text.slice(from));
    if (m) {
      const start = from + m.index;
      const end = start + m[0].length - 1;
      if (!best || end < best.end) best = { start, end };
    }
  }
  return best;
}

/** 形状 A 内容归一：内层 JSON 优先（调用形状 / parameters-input-arguments 单键解包 /
 *  普通参数对象与属性合并）→ 属性兜底 */
function parseToolTagContent(
  name: string,
  attrsRaw: string,
  inner: string,
): { name: string; args: Record<string, unknown> } {
  const attrArgs: Record<string, unknown> = parseTagAttrs(attrsRaw);
  const trimmed = inner.trim();
  if (trimmed) {
    try {
      const obj = JSON.parse(trimmed) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const o = obj as Record<string, unknown>;
        // 内容本身是完整调用形状（{"name":"setVolume","parameters":{…}}）→ 直接用
        if (typeof o.name === 'string' && isKnownToolName(o.name)) {
          const shaped = parseToolCallShape(o);
          if (shaped) return shaped;
        }
        // 单键 parameters/input/arguments 包裹 → 解包一层
        // （<setVolume>{"parameters":{"volume":50}}</setVolume> 的常见病）
        const keys = Object.keys(o);
        if (keys.length === 1 && (ARGS_KEYS as readonly string[]).includes(keys[0])) {
          const v = o[keys[0]];
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            return { name, args: v as Record<string, unknown> };
          }
          if (typeof v === 'string') {
            try {
              const p = JSON.parse(v) as unknown;
              if (p && typeof p === 'object' && !Array.isArray(p)) {
                return { name, args: p as Record<string, unknown> };
              }
            } catch {
              /* 字符串解不开 → 当普通参数对象走 */
            }
          }
        }
        // 普通参数对象 → 与标签属性合并（JSON 优先）
        return { name, args: { ...attrArgs, ...(o as Record<string, unknown>) } };
      }
    } catch {
      /* 内容不是 JSON → 属性兜底 */
    }
  }
  return { name, args: attrArgs };
}

/** 形状 C 内层参数标签：<parameter name="k">v</parameter> → {k: v}（值试 JSON 还原数字/布尔） */
function parseInvokeParams(inner: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const re = /<(antml:)?parameter\s+([^<>]*?)>([\s\S]*?)<\/(?:antml:)?parameter\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) {
    const attrs = parseTagAttrs(m[2] ?? '');
    const key = attrs.name ?? attrs.key ?? '';
    if (!key) continue;
    const rawVal = (m[3] ?? '').trim();
    if (rawVal === '') {
      out[key] = '';
      continue;
    }
    try {
      out[key] = JSON.parse(rawVal) as unknown;
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

/** v3.9 形状 E 内容归一：通用包裹标签（<system>/<tool>/…）内层 → 工具调用（null = 不是调用）。
 *  内容三形态：纯工具名（<system>getStepCount</system>）/ 工具名+参数 JSON
 *  （<system>setVolume{"volume":15}</system>）/ 完整调用 JSON
 *  （<system>{"name":"setVolume","arguments":{…}}</system>）；
 *  属性 name/tool/function 携带已知工具名时兜底（<system name="getStepCount">说明文字</system>）。 */
function parseGenericWrapperContent(
  inner: string,
  attrsRaw: string,
): { name: string; args: Record<string, unknown> } | null {
  const trimmed = inner.trim();
  const attrArgs = parseTagAttrs(attrsRaw);
  const attrToolName =
    typeof attrArgs.name === 'string' && isKnownToolName(attrArgs.name)
      ? attrArgs.name
      : typeof attrArgs.tool === 'string' && isKnownToolName(attrArgs.tool)
        ? attrArgs.tool
        : typeof attrArgs.function === 'string' && isKnownToolName(attrArgs.function)
          ? attrArgs.function
          : '';
  // 属性参数剔除工具名键（name/tool/function 是「指定工具」的元属性，不是业务参数）
  const attrCallArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attrArgs)) {
    if (k === 'name' || k === 'tool' || k === 'function') continue;
    attrCallArgs[k] = v;
  }
  if (!trimmed) {
    // 空内容：属性带已知工具名才算（<system name="getStepCount"></system>）
    return attrToolName ? { name: attrToolName, args: attrCallArgs } : null;
  }
  // 形态一：纯工具名
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
    return isKnownToolName(trimmed) ? { name: trimmed, args: attrCallArgs } : null;
  }
  // 形态二：工具名 + 参数 JSON（参数带裸换行时消毒重试）
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*(\{[\s\S]*\})\s*$/.exec(trimmed);
  if (m) {
    if (!isKnownToolName(m[1])) return null;
    let args: Record<string, unknown> = {};
    let parsed = false;
    for (const frag of [m[2], sanitizeJsonStringNewlines(m[2])]) {
      try {
        const obj = JSON.parse(frag) as unknown;
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          // {"name":…,"arguments":…} 标准形状 → 走 parseToolCallShape 口径
          const o = obj as Record<string, unknown>;
          if (typeof o.name === 'string' && isKnownToolName(o.name)) {
            const shaped = parseToolCallShape(o);
            if (shaped && shaped.name === m[1]) return shaped;
          }
          args = obj as Record<string, unknown>;
          parsed = true;
          break;
        }
      } catch {
        /* 下一次消毒重试 */
      }
    }
    if (!parsed) {
      // 参数 JSON 残缺（流式半截）：按纯名调用收下，参数由扣留链路后续拼齐
      return { name: m[1], args: attrCallArgs };
    }
    return { name: m[1], args };
  }
  // 形态三：完整调用 JSON（含裸换行消毒重试）
  const direct = parseToolCallText(trimmed);
  if (direct) return direct;
  try {
    const sanitized = parseToolCallText(sanitizeJsonStringNewlines(trimmed));
    if (sanitized) return sanitized;
  } catch {
    /* 消毒后也解不开 */
  }
  // 形态四：属性带工具名 + 内容是纯说明文字（无 JSON 花括号/尖括号）
  if (attrToolName && /^[^{}<>]*$/.test(trimmed)) {
    return { name: attrToolName, args: attrCallArgs };
  }
  return null;
}

/**
 * v2.4.47 XML 标签形状工具调用 span 定位（形状 A/B/C + $$ 包裹 + 尾部抢救）：
 *  - 形状 A 工具名做标签（自闭合属性即参数 / 配对标签内层 JSON）；
 *  - 形状 B 包裹标签（function_call 系，内层 JSON 调用，多调用并包全收）；
 *  - 形状 C invoke 双层（antml 兼容）；
 *  - 尾部抢救：配对闭标签没到但内层完整 JSON 参数一直延伸到文尾 → 照常收
 *    （后到的孤悬闭标签由 stripJsonToolCalls 的残留清理兜底）。
 * 同一范围可能产出多条 span（包裹标签内多调用）——提取全收、剥除按区间合并。
 */
function findXmlCallSpans(text: string): CallSpanInfo[] {
  const infos: CallSpanInfo[] = [];
  if (!text || text.indexOf('<') < 0) return infos;
  let i = 0;
  let guard = 0;
  while (i < text.length && guard++ < 2000) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    const head = text.slice(lt, lt + 240);

    // 形状 C：invoke 双层
    const inv = INVOKE_OPEN_RE.exec(head);
    if (inv) {
      const attrs = parseTagAttrs(inv[2] ?? '');
      const invName = attrs.name ?? '';
      if (isKnownToolName(invName)) {
        const tag = (inv[1] ?? '') + 'invoke';
        const close = findCloseTag(text, tag, lt + inv[0].length);
        if (close && close.start - (lt + inv[0].length) <= MAX_SPAN) {
          const args = parseInvokeParams(text.slice(lt + inv[0].length, close.start));
          infos.push({ start: lt, end: close.end, call: { name: invName, args } });
          i = close.end + 1;
          continue;
        }
      }
      i = lt + 1;
      continue;
    }

    // 形状 B：包裹标签 <function_call>…</function_call> 等
    const open = OPEN_TAG_RE.exec(head);
    if (open && XML_WRAPPER_TAGS.has(open[1])) {
      const tag = open[1];
      const afterOpen = lt + open[0].length;
      if (open[3] === '/') {
        i = afterOpen; // 空包裹 <function_call/> 不是调用
        continue;
      }
      const close = findCloseTag(text, tag, afterOpen);
      if (close && close.start - afterOpen <= MAX_SPAN) {
        const inner = text.slice(afterOpen, close.start);
        const innerCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
        const direct = parseToolCallText(inner.trim());
        if (direct) innerCalls.push(direct);
        for (const { call } of findCallSpans(inner)) {
          if (!innerCalls.some((c) => c.name === call.name && JSON.stringify(c.args) === JSON.stringify(call.args))) {
            innerCalls.push(call);
          }
        }
        if (innerCalls.length > 0) {
          for (const c of innerCalls) infos.push({ start: lt, end: close.end, call: c });
          i = close.end + 1;
          continue;
        }
      }
      i = lt + 1;
      continue;
    }

    // 形状 E（v3.9）：通用包裹标签，工具名在内容里——<system>getStepCount</system> /
    // <system>setVolume{"volume":15}</system> / <system>{"name":…,"arguments":…}</system>
    if (open && XML_GENERIC_TAGS.has(open[1])) {
      const tag = open[1];
      const attrsRaw = open[2] ?? '';
      const afterOpen = lt + open[0].length;
      if (open[3] === '/') {
        // 自闭合 <system name="getStepCount"/>：属性带已知工具名才算调用
        const shaped = parseGenericWrapperContent('', attrsRaw);
        if (shaped) {
          infos.push({ start: lt, end: afterOpen - 1, call: shaped });
          i = afterOpen;
          continue;
        }
        i = afterOpen;
        continue;
      }
      const close = findCloseTag(text, tag, afterOpen);
      if (close && close.start - afterOpen <= MAX_SPAN) {
        const inner = text.slice(afterOpen, close.start);
        const shaped = parseGenericWrapperContent(inner, attrsRaw);
        if (shaped) {
          infos.push({ start: lt, end: close.end, call: shaped });
          i = close.end + 1;
          continue;
        }
        // 内容解析不成工具调用（普通正文里的 <system>…</system>）——原样跳过不吞
        i = afterOpen;
        continue;
      }
      // 闭标签没到：半截交给扣留链路（unclosedXmlToolStart 判定内容像工具名才扣）
      i = lt + 1;
      continue;
    }

    // 形状 A：工具名做标签
    if (open && isKnownToolName(open[1])) {
      const tag = open[1];
      const attrsRaw = open[2] ?? '';
      const afterOpen = lt + open[0].length;
      if (open[3] === '/') {
        // 自闭合：<lockApp packageName="com.tencent.mm"/>——属性即参数
        infos.push({ start: lt, end: afterOpen - 1, call: { name: tag, args: parseTagAttrs(attrsRaw) } });
        i = afterOpen;
        continue;
      }
      const close = findCloseTag(text, tag, afterOpen);
      if (close && close.start - afterOpen <= MAX_SPAN) {
        const inner = text.slice(afterOpen, close.start);
        infos.push({ start: lt, end: close.end, call: parseToolTagContent(tag, attrsRaw, inner) });
        i = close.end + 1;
        continue;
      }
      // 尾部抢救：闭标签没到但内层完整 JSON 参数对象一直延伸到文尾（流式掐断/模型忘写
      // 闭标签）——照常收，后到的孤悬闭标签由 strip 残留清理兜底
      const rest = text.slice(afterOpen);
      if (rest.length > 0 && rest.length <= MAX_SPAN && /^[\s{]/.test(rest)) {
        const trimmedRest = rest.trim();
        try {
          const obj = JSON.parse(trimmedRest) as unknown;
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            const lead = rest.length - rest.replace(/^\s+/, '').length;
            const end = afterOpen + lead + trimmedRest.length - 1;
            infos.push({ start: lt, end, call: parseToolTagContent(tag, attrsRaw, trimmedRest) });
            i = end + 1;
            continue;
          }
        } catch {
          /* 不是完整 JSON → 半截，扣留判定（looksLikePartialToolJson）管 */
        }
      }
    }
    i = lt + 1;
  }
  return infos;
}

/** 全部调用 span（裸 JSON + XML + 方括号标签 + v5.0 括号实参）按 start 升序（不去重叠——包裹标签内多调用共享区间） */
function allCallSpans(text: string): CallSpanInfo[] {
  return [...findCallSpans(text), ...findXmlCallSpans(text), ...findBracketCallSpans(text), ...findParenCallSpans(text)].sort((a, b) => a.start - b.start);
}

/**
 * v2.8 形状 D：方括号标签工具调用（机主真机微信实测泄漏形状）：
 *   [工具调用:mcp_mcd]{"query":"早餐套餐"}
 *   [工具调用：mcp_mcd]{"query":"早餐套餐 垫肚子 随便推荐一份"}
 *   [MCP工具:mcp_luckin]{"drink":"生椰拿铁"} / [MCP:mcp_amap]{"query":"火锅"}
 * 模型在没有 FC 通道的链路（真机网关 reply-engine）上会自发写这种格式——
 * 识别成真实工具调用执行（参数 = 紧跟的 JSON 对象整体当扁平参数），
 * 绝不当聊天文本发给机主。JSON 跨行/未写到闭括号由 scanBraceSpans 的
 * 闭合配对天然支持（闭合才提取，半截不误伤正文）。
 */
/** v2.8 字符串内裸换行消毒：只转义 JSON 字符串字面量里的 \n/\r（token 间空白不动）——
 *  模型手写调用时把换行直接写进字符串值（JSON.parse 拒收），消毒后可恢复解析 */
function sanitizeJsonStringNewlines(frag: string): string {
  let out = '';
  let inStr = false;
  let esc = false;
  for (const ch of frag) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      out += ch;
      continue;
    }
    if (ch === '"') inStr = true;
    out += ch;
  }
  return out;
}

/** v4.0 方括号标签前缀词全集（findBracketCallSpans 标签正则同步）——半截扣留前缀判定用 */
const BRACKET_LABEL_WORDS = ['工具调用', 'MCP工具', 'MCP调用', '调用工具', 'mcp工具', 'mcp调用', 'MCP', 'mcp', '工具'];

function findBracketCallSpans(text: string): CallSpanInfo[] {
  const infos: CallSpanInfo[] = [];
  if (!text || !text.includes('[') && !text.includes('【')) return infos;
  // v2.8 修正：标签正则不吞 '{'（吞了会把参数 JSON 的开括号吃掉导致 args 丢空）；
  // 前缀词补 plain MCP/mcp 变体；后随 '{' 由 braceStart 扫描处理
  const labelRe = /[【[]\s*(?:工具调用|MCP工具|MCP调用|调用工具|MCP|mcp工具|mcp调用|mcp)\s*[:：]\s*([A-Za-z_][A-Za-z0-9_]*)\s*[】\]]/g;
  let m: RegExpExecArray | null;
  while ((m = labelRe.exec(text)) !== null) {
    const fn = m[1];
    if (!isKnownToolName(fn)) continue;
    // 标签整体（含可选的前置 '{'/'('）从 m.index 起算
    const afterLabel = m.index + m[0].length;
    // 找紧跟的参数 JSON：从标签后第一个 '{' 起（跨行也认）
    let braceStart = -1;
    for (let k = afterLabel; k < Math.min(text.length, afterLabel + 20); k++) {
      const ch = text[k];
      if (ch === '{') { braceStart = k; break; }
      if (ch === '\n' || ch === '\r') continue; // 换行后找
      if (/\s/.test(ch)) continue; // 空白继续找
      if (ch === '（' || ch === '(') continue; // 半层括号包裹
      break; // 其它字符：没参数
    }
    if (braceStart < 0) {
      // 无参数 JSON：无参调用（args={}）——标签本身就是调用
      infos.push({ start: m.index, end: m.index + m[0].length - 1, call: { name: fn, args: {} } });
      continue;
    }
    const braceEnd = scanBraceSpans(text.slice(braceStart))[0];
    if (!braceEnd) continue; // JSON 未闭合：不提取（流式半截），等下一批
    const frag = text.slice(braceStart, braceStart + braceEnd[1] + 1);
    let obj: unknown;
    try {
      obj = JSON.parse(frag);
    } catch {
      // v2.8 实测形状：模型在字符串值里写真实换行（"早餐套餐\n垫肚子"）——JSON.parse
      // 拒收裸控制字符。消毒（只转义字符串内部换行，token 间空白不动）后重试一次
      try {
        obj = JSON.parse(sanitizeJsonStringNewlines(frag));
      } catch {
        continue; // 真坏了：不当调用（正文原样，后续 MALFORMED 兜底）
      }
    }
    let args: Record<string, unknown> = {};
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const o = obj as Record<string, unknown>;
      // {"name":...,"arguments":...} 标准形状 → 走 parseToolCallShape 口径
      if (typeof o.name === 'string' && o.name) {
        const shaped = parseToolCallText(frag) ?? parseToolCallText(sanitizeJsonStringNewlines(frag));
        if (shaped) {
          infos.push({ start: m.index, end: braceStart + braceEnd[1], call: shaped });
          continue;
        }
      }
      args = o; // 扁平参数：{"query":"早餐套餐"}
    } else {
      continue; // 数组/字符串：不是参数对象
    }
    infos.push({ start: m.index, end: braceStart + braceEnd[1], call: { name: fn, args } });
  }
  return infos;
}

// ---------------- v5.0 形状 F：括号实参调用（工具名(参数=值)） ----------------

/**
 * 括号实参字符串 → 参数对象。支持的值形态：
 *  - 带引号字符串：streamType="media" / city='濮阳'
 *  - 裸词：city=濮阳（中文/英文标识符/URL）
 *  - 数字：volume=0 / volume=0.5（负数也认）
 *  - 布尔：on=true / on=false
 *  - JSON 值：params={"a":1}（花括号内的逗号不切分）
 * 键分隔：= / : / ：；对间分隔：顶层逗号（引号/括号内的逗号不切）。
 * 解析不了（某段不是 k=v 形状）返回 null —— 调用方按「正文普通括号」处理，绝不误伤。
 */
function parseParenArgs(raw: string): Record<string, unknown> | null {
  const t = raw.trim();
  if (!t) return {};
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of t) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === '\'') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') {
      depth++;
      cur += ch;
      continue;
    }
    if (ch === '}' || ch === ')' || ch === ']') {
      depth--;
      cur += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  const out: Record<string, unknown> = {};
  for (const p of parts) {
    const kv = p.trim();
    if (!kv) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|[:：])\s*([\s\S]*)$/.exec(kv);
    if (!m) return null; // 不是 k=v 形状：整段不像括号实参 → 正文普通括号
    const key = m[1];
    let valRaw = m[2].trim();
    // 带引号的值恒为字符串（模型显式标了类型："13800138000" 是电话号码不是数字——
    // 数字化会丢前导零/变科学计数法）；只有裸词才尝试数字/布尔还原。
    let quoted = false;
    if (valRaw.length >= 2 && ((valRaw.startsWith('"') && valRaw.endsWith('"')) || (valRaw.startsWith('\'') && valRaw.endsWith('\'')))) {
      valRaw = valRaw.slice(1, -1);
      quoted = true;
    }
    if (quoted) out[key] = valRaw;
    else if (valRaw === 'true') out[key] = true;
    else if (valRaw === 'false') out[key] = false;
    else if (valRaw !== '' && /^-?\d+(\.\d+)?$/.test(valRaw)) out[key] = Number(valRaw);
    else if (valRaw.startsWith('{')) {
      try {
        out[key] = JSON.parse(sanitizeJsonStringNewlines(valRaw));
      } catch {
        out[key] = valRaw;
      }
    } else out[key] = valRaw;
  }
  return out;
}

/**
 * v5.0 形状 F 扫描（机主实测「[调用工具：setVolume(volume=0, streamType="media")] 原样进气泡」）：
 *  - 方括号标签形态：[调用工具：setVolume(volume=0, streamType="media")] / [工具调用：queryWeather(city="濮阳")]
 *    ——旧版方括号正则要求名字后紧跟 ']'，此形态整段不命中 → 泄漏。本版前置标签连同调用一起剥；
 *  - 裸函数调用形态：setVolume(volume=0) 直接拼在正文里。
 * 判定口径：函数名必须是已知工具名（isKnownToolName）+ 括号内是 k=v 实参（或空）。
 * 普通正文的中文括号/英文括号（「（马上就好）」「movie(2024)」）函数名不在清单 → 不命中，零误伤。
 */
function findParenCallSpans(text: string): CallSpanInfo[] {
  const infos: CallSpanInfo[] = [];
  if (!text || !/[（(]/.test(text)) return infos;
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*[（(]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const fn = m[1];
    if (!isKnownToolName(fn)) continue;
    const open = m.index + m[0].length - 1; // '(' / '（' 的下标
    // 找配对闭括号（字符串感知；k=v 值里可能带 JSON/引号）
    let depth = 0;
    let end = -1;
    let inStr = false;
    let q = '';
    for (let j = open; j < text.length && j < open + MAX_SPAN; j++) {
      const ch = text[j];
      if (inStr) {
        if (ch === q) inStr = false;
        continue;
      }
      if (ch === '"' || ch === '\'') {
        inStr = true;
        q = ch;
        continue;
      }
      if (ch === '(' || ch === '（') depth++;
      else if (ch === ')' || ch === '）') {
        depth--;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) continue; // 未闭合：流式半截（looksLikePartialToolJson 的形状 F 扣留判定管）
    const inner = text.slice(open + 1, end);
    if (/[\r\n]/.test(inner)) continue; // 跨行的大段不是代码式调用（正文误伤防线）
    const args = parseParenArgs(inner);
    if (args === null) continue; // 括号里不是 k=v 实参（普通正文括号）
    // 前置方括号标签：[调用工具：name(…)] —— 标签连同调用一起算进 span（剥除整体切除）
    let start = m.index;
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    const labelM = /[【[]\s*(?:工具调用|MCP工具|MCP调用|调用工具|MCP|mcp工具|mcp调用|mcp)\s*[:：]\s*$/.exec(before);
    if (labelM) start = m.index - labelM[0].length;
    // 后置闭方括号：name(…)】 —— 仅在方括号标签形态时连 ']' 一起吞（裸调用后的 ']' 属正文）
    let stop = end;
    if (labelM) {
      const afterM = /^\s*[】\]]/.exec(text.slice(end + 1));
      if (afterM) stop = end + afterM[0].length;
    }
    // v6.1 形状 H：无标签的方括号包裹 [mcd_mcd(action="order", item="…")]（机主实测
    // 泄漏形状）：名字直接跟在 '[' 后（至多隔空白）、闭括号后紧跟 ']'/'】' →
    // 连方括号一起吞（否则剥除后正文里残留孤立的「[]」）。
    if (!labelM) {
      const openM = /[【[]\s*$/.exec(before);
      if (openM) {
        const closeM = /^\s*[】\]]/.exec(text.slice(end + 1));
        if (closeM) {
          start = m.index - openM[0].length;
          stop = end + closeM[0].length;
        }
      }
    }
    infos.push({ start, end: stop, call: { name: fn, args } });
    re.lastIndex = stop + 1;
  }
  return infos;
}

/** 把完整 span 覆盖的字符替换为 NUL（下标不漂移）——未闭合判定时掩掉已配平内容用 */
function maskSpans(text: string, spans: Array<{ start: number; end: number }>): string {
  if (spans.length === 0) return text;
  const chars = text.split('');
  for (const s of spans) {
    for (let k = Math.max(0, s.start); k <= s.end && k < chars.length; k++) chars[k] = '\u0000';
  }
  return chars.join('');
}

/** 文本尾部的半个标签名是否是已知工具标签的（严格或完整）前缀：<getStepCoun / <function_call */
const KNOWN_TAG_PREFIX_NAMES = [
  ...TOOL_NAME_SET,
  'function_call', 'function_calls', 'tool_call', 'tool_calls', 'fc',
  'antml:function_call', 'antml:function_calls', 'antml:tool_call', 'antml:tool_calls',
  'invoke', 'antml:invoke', 'parameter', 'antml:parameter',
  // v3.9 形状 E 通用包裹标签（<system>…半截标签名前缀）
  ...XML_GENERIC_TAGS,
];
function isKnownTagPrefix(frag: string): boolean {
  if (!frag) return true; // 裸 '<' 结尾：等下一段标签名
  if (/^mcp_/i.test(frag)) return true; // v2.7：MCP 工具族标签（<mcp_amap 等）前缀泛匹配
  return KNOWN_TAG_PREFIX_NAMES.some((n) => n.startsWith(frag));
}

/**
 * v2.4.47 文本里最后一个「未闭合 XML 工具标签」的起点下标（-1 = 无）：
 *  - 开标签完整但后面没有配对闭标签（<getStepCount> 或 <setRealAlarm>{"hour":16, 半截）；
 *  - 文尾停在没写完的开标签上（<getStepCoun）。
 * 已配平的完整调用 span 先掩掉——那些标签对里的 '<' '>' 不算未闭合。
 */
function unclosedXmlToolStart(text: string): number {
  if (!text || text.indexOf('<') < 0) return -1;
  const complete = allCallSpans(text);
  const masked = maskSpans(text, complete);
  // 文尾半个开标签：<getStepCoun → 已知标签名前缀 → 未闭合
  const tailM = /<([A-Za-z_][A-Za-z0-9_:-]*)$/.exec(masked);
  if (tailM && isKnownTagPrefix(tailM[1])) return masked.lastIndexOf('<');
  // 完整开标签但缺闭标签
  const openRe = /<([A-Za-z_][A-Za-z0-9_:-]*)((?:[^<>]*?))(\/?)>/g;
  let m: RegExpExecArray | null;
  let unclosed = -1;
  while ((m = openRe.exec(masked))) {
    const tag = m[1];
    if (m[3] === '/') continue; // 自闭合
    if (tag === 'invoke' || tag === 'antml:invoke') {
      const attrs = parseTagAttrs(m[2] ?? '');
      if (!isKnownToolName(attrs.name ?? '')) continue;
    } else if (tag === 'parameter' || tag === 'antml:parameter') {
      continue; // parameter 半截由外层 invoke 未闭合规律覆盖
    } else if (XML_GENERIC_TAGS.has(tag)) {
      // v3.9 形状 E：通用包裹标签仅当后续内容像工具名/JSON 开头才按未闭合扣留
      // （普通正文里的 <system>你好</system> 不扣）；
      // 且闭标签得真没来（下方统一判）
      const rest = masked.slice(m.index + m[0].length).replace(/^[\s\n\r\t]+/, '');
      const restNameM = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
      const looksTool = rest.startsWith('{') || (restNameM !== null && isKnownTagPrefix(restNameM[1]));
      if (!looksTool) continue;
    } else if (!(isKnownToolName(tag) || XML_WRAPPER_TAGS.has(tag))) {
      continue;
    }
    const base = tag.includes(':') ? tag.slice(tag.indexOf(':') + 1) : tag;
    const closeAlt = tag !== base ? '</(?:' + tag + '|' + base + ')\\s*>' : '</' + tag + '\\s*>';
    if (!new RegExp(closeAlt).test(masked.slice(m.index + m[0].length))) unclosed = m.index;
  }
  return unclosed;
}

/**
 * 从文本中提取裸 JSON / XML 标签工具调用：{"name": "工具名", "arguments": {…}} /
 * {"function": {"name":…}} / 代码块包裹 / 内联拼在正文里 / 工具名紧贴参数对象
 * （v2.3.2）/ XML 标签形状（v2.4.47：<工具名>{…}</工具名>、<function_call>{…}</function_call>、
 * <invoke name=…><parameter …>…</invoke>、属性即参数自闭合）。提取后按真实工具调用
 * 执行——绝不把底层调用形状当聊天消息发给机主。重复调用按 name+args 去重。
 */
export function extractJsonToolCalls(text: string): Array<{ name: string; args: Record<string, unknown> }> {
  const out: Array<{ name: string; args: Record<string, unknown> }> = [];
  // v4.0：'[', '【' 也算「可能有调用」——方括号标签形状（[MCP调用:mcp_mcd]）无参数时
  // 文本里既没有 '{' 也没有 '<'，旧版提前 return 导致无参标签调用原样泄漏进气泡
  //（机主实测「点麦当劳收到 [MCP调用:mcp_mcd] 文本」根因）。
  // v5.0：'(' / '（' 同入判定——括号实参形状（setVolume(volume=0)）一个花括号尖括号
  // 方括号都没有，旧版提前 return 导致泄漏（机主实测 [调用工具：setVolume(volume=0…)]）。
  if (
    !text ||
    (!text.includes('{') && !text.includes('<') && !text.includes('[') && !text.includes('【') && !text.includes('(') && !text.includes('（'))
  )
    return out;
  const seen = new Set<string>();
  for (const { call } of allCallSpans(text)) {
    // v6.1 工具名归一：提取出的调用必须能被执行层认出来——mcd_mcd 这类手误名
    // 归一成 mcp_mcd（手机工具名本就精确命中，不受影响）。
    const canonical = TOOL_NAME_SET.has(call.name) ? call.name : (resolveMcpToolName(call.name) ?? call.name);
    const key = `${canonical}:${JSON.stringify(call.args)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ name: canonical, args: call.args });
    }
  }
  return out;
}

/**
 * 文本剥掉裸 JSON / XML 标签工具调用片段（收尾文本/分段里不再显示任何底层调用形状）。
 * span 式剥除：调用无论出现在哪（整行 / 内联拼在正文同行 / pretty-print 多行 /
 * 代码块包裹 / XML 标签带属性带内层 JSON）一律按区间整体切除。
 * v2.4.47 追加：孤悬闭标签（尾部抢救后到的 </工具名>）与空包裹壳
 * （<function_call></function_call>）一并清掉，绝不放尖括号标签上屏。
 * 返回 null = 整段全被剥空（调用方可不投递本段）。
 */
export function stripJsonToolCalls(text: string): string | null {
  if (!text) return null;
  // v4.0：'[', '【' 同入判定（与 extractJsonToolCalls 同步）——无参数的
  // [MCP调用:xx] 标签也要能被剥掉，绝不上屏。
  // v5.0：'(' / '（' 同入（形状 F 括号实参）。无任何括形字符时文本恒为正文，原样返回。
  if (
    !text.includes('{') &&
    !text.includes('<') &&
    !text.includes('[') &&
    !text.includes('【') &&
    !text.includes('(') &&
    !text.includes('（')
  ) {
    const t = text.trim();
    return t.length > 0 ? t : null;
  }
  let out = text;
  // 代码块包裹的 ```json / ```xml ... ``` 整块删除（块内非工具调用的原样保留）：
  // v2.3.2 块首允许「工具名{」开头；v2.4.47 块首允许 '<'（XML 标签形状）——
  // 是否真删由回调里的提取判定把关（不含工具调用的 fenced 块原样保留）
  out = out.replace(
    new RegExp(
      '```(?:json|xml)?\\s*[\\r\\n]+\\s*(?:"name"\\s*:|\\{|<|(?:' + TOOL_NAME_RE_SRC + ')\\s*\\(?\\s*\\{)[\\s\\S]*?```',
      'g',
    ),
    (m) => (extractJsonToolCalls(m).length > 0 ? '' : m),
  );
  // span 式内联剥除：全部完整闭合的工具调用区间合并（重叠取最大）后从后往前切除
  // （下标不漂移）。覆盖裸 JSON 三形状 + XML 三形状 + 尾部抢救。
  const spans = allCallSpans(out);
  if (spans.length > 0) {
    const ranges: Array<[number, number]> = [];
    for (const s of spans) {
      const last = ranges[ranges.length - 1];
      if (last && s.start <= last[1] + 1) {
        if (s.end > last[1]) last[1] = s.end;
      } else {
        ranges.push([s.start, s.end]);
      }
    }
    for (let k = ranges.length - 1; k >= 0; k--) {
      out = out.slice(0, ranges[k][0]) + out.slice(ranges[k][1] + 1);
    }
  }
  const trimmed = out
    // v2.4.47 孤悬闭标签与空包裹壳：尾部抢救先收走了调用后到的 </工具名>、
    // 内层调用被独立剥除后剩下的 <function_call></function_call> 空壳——一律清掉
    // （v3.9 注：通用包裹标签 <system>/<tool> 不进此清理——非工具内容的标签对必须原样
    // 保留；形状 E 完整调用对由 span 整体切除无残留、无尾部抢救故无孤悬闭标签）
    .replace(new RegExp('</(?:' + TOOL_NAME_RE_SRC + '|(?:antml:)?(?:function_call|function_calls|tool_call|tool_calls))\\s*>', 'g'), '')
    .replace(/<(?:antml:)?(?:function_call|function_calls|tool_call|tool_calls)\s*\/?>(?:\s*<\/(?:antml:)?(?:function_call|function_calls|tool_call|tool_calls)\s*>)?/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    // v2.3.2 形状二剥除后的孤悬 ')'：setRealAlarm({...}) 切掉「setRealAlarm({…}」后
    // 残下的右括号（仅在行尾/紧随空白时清——防误吞正文里的成对括号另一半）
    .replace(/(^|\s)\)(\s|$)/g, '$1$2')
    .trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 「像不像半个工具调用」：JSON 括号没配平（有未闭合的 '{' 且开头是 '{' 或出现了
 * "name"/"function" 键）或 v2.4.47 XML 工具标签没闭合（<getStepCount> 没等来
 * </getStepCount>、文尾停在 <getStepCoun 半个标签名上）——流式分段扣留判定用
 * （pretty-print 多行 JSON 会被分段器按换行撕成多条、XML 标签会被拦腰撕开，单条
 * 看着都是残缺的——扣住等后续增量拼齐再判定，绝不把半截调用放上屏）。
 */
export function looksLikePartialToolJson(text: string): boolean {
  if (!text) return false;
  // v2.4.47 XML 半截扣留：未闭合的工具标签先判（<getStepCount> 单独一段没有 '{'）
  if (unclosedXmlToolStart(text) >= 0) return true;
  // v5.0 形状 F 半截扣留：文尾停在未闭合的「工具名(k=v,」上（')' / ']' 还没来）——
  // 流式分段把代码式调用拦腰撕开时单段不构成完整调用，扣住拼下一段再判定，防半截上屏
  //（机主实测 [调用工具：setVolume(volume=0, streamTyp 半截泄漏的同族根因）。
  {
    const pm = /([A-Za-z_][A-Za-z0-9_]*)\s*[（(][^（()（）\r\n]*$/.exec(text);
    if (pm && isKnownToolName(pm[1])) return true;
  }
  // v4.0 方括号标签半截扣留：[MCP调用:mcp_mc（']' 还没来）/ [MCP调（半个前缀词）——
  // 流式分段把标签拦腰撕开时单段不够成调用，扣住拼下一段再判定，防半截标签上屏
  {
    const tail = text.trimEnd();
    const lastOpen = Math.max(tail.lastIndexOf('['), tail.lastIndexOf('【'));
    if (lastOpen >= 0) {
      const frag = tail.slice(lastOpen + 1).trim();
      if (frag.length > 0 && frag.length <= 12 && BRACKET_LABEL_WORDS.some((w) => w.startsWith(frag))) return true;
      if (/[【[]\s*(?:工具|MCP|mcp)(?:调用|工具)?\s*[:：]\s*[A-Za-z0-9_]*$/i.test(tail)) return true;
    }
  }
  if (!text.includes('{')) return false;
  const stack: number[] = [];
  let inStr = false;
  let esc = false;
  let sawKey = false;
  let sawFnPrefix = false;
  for (let j = 0; j < text.length; j++) {
    const ch = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      if (text.startsWith('"name"', j) || text.startsWith('"function"', j)) sawKey = true;
    } else if (ch === '{') {
      // v2.3.2：顶层 '{' 前紧贴工具名（setRealAlarm{"hour":17, 半截）——形状二残缺
      if (stack.length === 0 && toolNamePrefixOf(text, j)) sawFnPrefix = true;
      stack.push(j);
    } else if (ch === '}') stack.pop();
  }
  if (stack.length === 0) return false; // 括号配平：不是残缺 JSON，交给正常提取/展示
  return /^\s*\{/.test(text) || sawKey || sawFnPrefix;
}

/**
 * 切掉文尾的残缺工具调用（流被掐断在半个调用上：`…定好闹钟哦{"name": "setRe` 或
 * `…我看看哈<getStepCount>{"hour":16,`）。JSON 侧：字符串感知找最外层未闭合的 '{'，
 * 从它到文尾若像工具调用 JSON 整段切除。XML 侧（v2.4.47）：文尾停在未闭合的工具
 * 标签上——标签后是空/参数 JSON 残渣时从 '<' 整段切；标签后已跟成段正文时只剥掉
 * 孤悬开标签、正文保留。返回原样 = 文尾没有残缺调用。
 */
export function stripTrailingPartialToolJson(text: string): string {
  if (!text) return text;
  // v2.4.47 XML 尾巴优先（<setRealAlarm>{"hour":16, 两层都残——从 '<' 切最干净）
  if (text.includes('<')) {
    const p = unclosedXmlToolStart(text);
    if (p >= 0) {
      const openM = /^<([A-Za-z_][A-Za-z0-9_:-]*)[^<>]*?>/.exec(text.slice(p));
      if (!openM) {
        // 文尾半个标签名（<getStepCoun）：从 '<' 切
        return text.slice(0, p).replace(/[\s]+$/, '');
      }
      const afterOpen = p + openM[0].length;
      const rest = text.slice(afterOpen);
      // v3.9 形状 E：通用包裹标签（<system>…）后跟工具名/JSON 残渣 → 同按调用切
      // （<system>setVolume{"volume":15 流式半截：工具名开头的正文形状）
      const genericTag = XML_GENERIC_TAGS.has(openM[1]);
      const genericToolish =
        genericTag &&
        (rest.startsWith('{') || /^[A-Za-z_][A-Za-z0-9_]*(\s*\{|$)/.test(rest.trim()));
      const jsonish =
        rest.trim() === '' || /^[\s{]/.test(rest) || /"(?:name|arguments|parameters|input)"\s*:/.test(rest) || genericToolish;
      if (jsonish) {
        return text.slice(0, p).replace(/[\s]+$/, '');
      }
      // 标签后跟着成段正文：只剥掉孤悬开标签，正文保留
      // （通用包裹标签的普通正文 <system>你好 —— 保留正文同理）
      return (text.slice(0, p) + text.slice(afterOpen)).replace(/\s{2,}/g, ' ').trimEnd();
    }
  }
  // v5.0 形状 F 尾巴：文尾停在未闭合的「工具名(k=v,…」上（流被掐断/模型没写完 '）'）——
  // 从工具名整段切；前置方括号标签（[调用工具：setVolume(volume=0）一并吞掉，绝不留残壳上屏
  {
    const pm = /([A-Za-z_][A-Za-z0-9_]*)\s*[（(][^（()（）\r\n]*$/.exec(text);
    if (pm && isKnownToolName(pm[1])) {
      let cutAt = pm.index;
      const before = text.slice(Math.max(0, pm.index - 30), pm.index);
      const labelM = /[【[]\s*(?:工具调用|MCP工具|MCP调用|调用工具|MCP|mcp工具|mcp调用|mcp)\s*[:：]\s*$/.exec(before);
      if (labelM) cutAt = pm.index - labelM[0].length;
      // v6.1 形状 H 尾巴：无标签方括号半截 [mcd_mcd(item="双层吉… —— '[' 与名字直接
      // 紧贴时连同一起切（不切的话剥除后残留孤 '['）。
      if (!labelM) {
        const openChar = text.slice(Math.max(0, cutAt - 1), cutAt);
        if (openChar === '[' || openChar === '【') cutAt -= 1;
      }
      return text.slice(0, cutAt).replace(/[ \t]+$/, '').trimEnd();
    }
  }
  if (!text.includes('{')) return text;
  // 括号栈扫描：结束时栈底元素 = 最外层未闭合 '{' 的下标
  const stack: number[] = [];
  let inStr = false;
  let esc = false;
  for (let j = 0; j < text.length; j++) {
    const ch = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') stack.push(j);
    else if (ch === '}') stack.pop();
  }
  if (stack.length === 0) return text; // 无未闭合括号
  const outermost = stack[0];
  const tail = text.slice(outermost);
  // 从最外层未闭合 '{' 到文尾须像工具调用 JSON 才切（普通文本里少个 '}' 不动）：
  // 含 "name"/"function" 键，或 v2.3.2 形状二——'{' 前紧贴工具名（连工具名一起切）
  const fnPre = toolNamePrefixOf(text, outermost);
  if (!/"(?:name|function)"\s*:/.test(tail) && !fnPre) return text;
  const cutAt = fnPre ? fnPre.start : outermost;
  return text.slice(0, cutAt).replace(/[ \t]+$/, '').trimEnd();
}
