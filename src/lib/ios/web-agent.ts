'use client';

/**
 * Web 智能体（v1.9.35）：替代旧 Mobile Agent（shizuku-agent.ts 真机 ReAct 引擎，已退役删除）。
 *
 * 机主重构令：放弃对真实手机 App 的操控（不再调用 pm suspend / uiautomator），
 * 智能体工作流全面转入 Web 网页生态。本模块以 ReAct 循环驱动 web-tools.ts 的内部路由：
 *
 *   任务一句话 → LLM 输出工具调用 → 真实执行（灵动岛弹过程卡）→ 结果回传 LLM
 *   → 基于真实结果继续下一步 → … → 全部完成 → 自然语言汇报
 *
 * 与旧版同名的导出面保持兼容（agent-ui.tsx 进度卡 / agent-voice-ball.tsx 语音球零改动）：
 *  useAgentState / agentRequestStop / DangerConfirm 协议 / runAgentTask / setAgentResultAnnouncer
 */

import { useSyncExternalStore } from 'react';
import { getAiActionTarget, buildAutonomyDirective } from './device-autonomy';
import { buildPhoneTools, execWebTool, fcRequest, cleanToolLogs, isForegroundDisruptiveTool, withTimeout, type FcMessage } from './phone-tools';
// v2.9 工具意图路由（机主令「动态路由（加权，非硬过滤）」）：恒全量+意图加权排序
import { applyToolRouting, looksLikeToolsOverloadError, markToolsOverload } from './tool-routing';
// v6.0 代码级意图硬路由（机主令「AI 只负责对话人设，不负责选链路」）
import { routeHardIntent, resolveDeviceRoute } from './intent-dispatch';
import { extractJsonToolCalls, stripJsonToolCalls } from './json-tool-calls';
import { useSettings } from './store';

// ============================================================
// A. Agent 运行状态 store（AgentRunnerBar 灵动岛进度卡用）
// ============================================================

export interface AgentState {
  running: boolean;
  task: string;
  round: number;
  maxRounds: number;
  stepIndex: number;
  stepTotal: number;
  stepDesc: string;
  /** 最近一条播报（跑马灯） */
  narration: string;
  finished: boolean;
  ok?: boolean;
  summary?: string;
  /** 已请求停止：停止按钮转 loading、防止重复触发 */
  stopRequested: boolean;
}

const initialAgentState: AgentState = {
  running: false,
  task: '',
  round: 0,
  maxRounds: 10,
  stepIndex: 0,
  stepTotal: 0,
  stepDesc: '',
  narration: '',
  finished: false,
  stopRequested: false,
};

let agentState: AgentState = initialAgentState;
const agentListeners = new Set<() => void>();

/** 整体替换引用式更新（getSnapshot 必须返回稳定引用，变更时才换新对象） */
function patchAgentState(patch: Partial<AgentState>): void {
  agentState = { ...agentState, ...patch };
  for (const l of agentListeners) {
    try {
      l();
    } catch {
      /* 单个订阅者异常不影响其余 */
    }
  }
}

function subscribeAgent(cb: () => void): () => void {
  agentListeners.add(cb);
  return () => {
    agentListeners.delete(cb);
  };
}

function getAgentSnapshot(): AgentState {
  return agentState;
}

/** React 订阅 Agent 运行状态（AgentRunnerBar 等全局 UI 用） */
export function useAgentState(): AgentState {
  return useSyncExternalStore(subscribeAgent, getAgentSnapshot, getAgentSnapshot);
}

// ---------------- 停止旗标 ----------------

let stopFlag = false;

/** 请求停止当前 Agent 任务（UI 停止按钮） */
export function agentRequestStop(_source: string): void {
  stopFlag = true;
  patchAgentState({ stopRequested: true });
}

// ============================================================
// B. 高危操作确认（Promise 化 + React Host 订阅渲染）
// ============================================================

export interface DangerConfirmRequest {
  id: number;
  title: string;
  detail: string;
  /** v4.9.36 确认按钮文案（默认「确认执行」；删除/清空类传入对应动词） */
  confirmText?: string;
  /** v4.9.36 危险操作标记（确认钮红色；非危险操作绿色） */
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

let dangerSeq = 1;
let dangerRequests: DangerConfirmRequest[] = [];
let dangerHostMounted = false;
const dangerListeners = new Set<(reqs: DangerConfirmRequest[]) => void>();

function emitDanger(): void {
  for (const l of dangerListeners) {
    try {
      l(dangerRequests);
    } catch {
      /* 忽略单个订阅者异常 */
    }
  }
}

/** AgentConfirmHost 挂载时置 true：之后的高危确认走全屏确认卡而非 window.confirm */
export function setAgentConfirmHostMounted(mounted: boolean): void {
  dangerHostMounted = mounted;
  // Host 卸载时丢弃未决请求（一律 resolve false），避免 Promise 永远悬着
  if (!mounted && dangerRequests.length > 0) {
    const pending = dangerRequests;
    dangerRequests = [];
    emitDanger();
    for (const r of pending) {
      try {
        r.resolve(false);
      } catch {
        /* 忽略 */
      }
    }
  }
}

/** 请求用户确认一个敏感操作（React Host 已挂载 → 全屏确认卡；未挂载 → window.confirm 兜底） */
export function requestDangerConfirm(title: string, detail: string): Promise<boolean> {
  if (typeof window !== 'undefined' && !dangerHostMounted) {
    return Promise.resolve(window.confirm(`${title}\n\n${detail}`));
  }
  return new Promise<boolean>((resolve) => {
    dangerRequests = [...dangerRequests, { id: dangerSeq++, title, detail, danger: true, resolve }];
    emitDanger();
  });
}

/** v4.9.36 通用应用内确认弹窗（同一张 AgentConfirmHost 卡）：
 *  沙箱预览 iframe 的跨域限制会吞掉 window.confirm/alert 原生弹窗（「点删除没反应，
 *  点返回才弹出来」的根因）——所有二步确认统一改走这张应用内卡片，视觉与 iOS 系统弹窗
 *  一致，任何环境都能弹。confirmText 自定义确认按钮文案（默认「确认」），danger 控制
 *  确认钮颜色（删除/清空类红色，普通确认绿色）。 */
export function requestUserConfirm(title: string, detail: string, opts?: { confirmText?: string; danger?: boolean }): Promise<boolean> {
  if (typeof window !== 'undefined' && !dangerHostMounted) {
    return Promise.resolve(window.confirm(`${title}\n\n${detail}`));
  }
  return new Promise<boolean>((resolve) => {
    dangerRequests = [...dangerRequests, {
      id: dangerSeq++,
      title,
      detail,
      confirmText: opts?.confirmText,
      danger: opts?.danger ?? false,
      resolve,
    }];
    emitDanger();
  });
}

/** AgentConfirmHost 订阅未决请求（数组引用整体替换，快照稳定） */
export function subscribeDangerRequests(cb: (reqs: DangerConfirmRequest[]) => void): () => void {
  dangerListeners.add(cb);
  return () => {
    dangerListeners.delete(cb);
  };
}

/** 回填一条确认结果（确认卡按钮点击） */
export function resolveDangerRequest(id: number, ok: boolean): void {
  const hit = dangerRequests.find((r) => r.id === id);
  if (!hit) return;
  dangerRequests = dangerRequests.filter((r) => r.id !== id);
  emitDanger();
  try {
    hit.resolve(ok);
  } catch {
    /* 忽略 */
  }
}

// ============================================================
// C. 任务接口（与旧版 runAgentTask 兼容的签名）
// ============================================================

export type AgentEvent = { type: 'say' | 'step' | 'stepfail' | 'danger' | 'stopped' | 'done' | 'fail'; text: string };

export interface AgentResult {
  ok: boolean;
  text: string;
}

export interface AgentCtx {
  /** 最近对话（语音球交接任务时的指代消解：「再试一次/继续」脱离会话没法懂） */
  recentChat?: string;
  /** v2.4.32 当前会话键（wx:/qq:/sms:…）：工具执行上下文用——锁应用等需要
   *  联系人身份（charName/contactId）的工具不再拿到空上下文（拦截窗只显「TA」的根因） */
  sessionKey?: string;
  /** 当前角色名（与会话键配套） */
  charName?: string;
}

/** 任务终态播报钩子（agent-voice-ball 注册：语音来源的任务结束时朗读结果） */
let agentResultAnnouncer: ((text: string) => void) | null = null;

export function setAgentResultAnnouncer(fn: ((text: string) => void) | null): void {
  agentResultAnnouncer = typeof fn === 'function' ? fn : null;
}

/** 敏感任务关键词（命中先弹确认卡再动手） */
const DANGER_PATTERNS = /转账|付款|支付|红包|扣款|充值|退款|卸载|删除|清空|发帖|发布|公开|公开处刑|挂到网上/;

/** Web 智能体系统提示词（ReAct 循环驱动 web-tools / device-ops；v1.9.39 加自主决策指令） */
function webAgentSystemPrompt(recentChat?: string): string {
  const device = getAiActionTarget() === 'device';
  return [
    '你是这台「Cove」虚拟手机里的智能助手（像 Siri / 小爱同学），机主刚给你下达了一个任务。这台手机里的所有 App（微信/QQ/信息/X论坛/音乐/备忘录/时钟/天气/淘宝/美团…）都活在同一个网页生态里，你已经接入内部工具，可以真实完成任务。' +
      (device ? '当前 AI 动手范围是「真机」：除网页工具外，你还能经无障碍服务+原生 API 操控机主的真实手机（点按/滑动/输入/按键/拉起 App/看屏幕/锁定应用）。' : ''),
    '',
    ...buildAutonomyDirective(),
    '',
    '【工作方式·ReAct】',
    '1. 分析任务，决定第一个动作，直接输出工具调用（tool call）；',
    '2. 系统会真实执行，并把结果回传给你（role:"tool"）；',
    '3. 基于真实结果继续下一步——多个动作按顺序逐个链式调用（如发消息 → 记备忘录 → 定闹钟），直到目标全部完成；',
    '4. 收尾时用一两句自然的话向机主汇报总结果。',
    '',
    '【纯净度铁律】最终汇报里严禁出现任何底层日志：(内心独白：…)、(正在操作：…)、工具名、参数、执行步骤清单一律不许出现——操作过程机主会从灵动岛弹窗看到，你只说人话（如「微信已经发给Z啦，闹钟也定好了」）。',
    '【结果如实·真实数据铁律】工具回传的结果是唯一事实，汇报必须严格遵守：①查询结果里的真实数据（步数/档位/百分比/电量/联系人名字和号码/文件名清单…）必须原原本本说进汇报里（如工具说「今天走了 5000 步」你就说「你今天走了5000步呢」），绝不许只回「已经帮你查了」这种一句数据都没有的空话；②工具返回失败、空数据或「没找到」时必须如实说「没查到/没办成」，绝不许假装成功或编造结果；③失败原因只许复述工具结果原文里写的，原文没写原因的一个字都不许编——绝对禁止自己脑补「勿扰模式」「系统拦截」这类借口；④成功回执要像真人：结合你的人设、情绪与和机主的关系说话，绝不说「已经帮你调好了」这类机器人客服话术。',
    '【参数】任务里提到的联系人名/歌名/城市/内容要原样放进工具参数，不要自己改写；时间用「HH:mm」或自然说法（工具都认）。',
    '【禁止】不调工具只回文字计划是违规；一台手机里没有的能力（打真电话/发短信到真手机/操作手机外的软件）如实说做不到，不要假装。',
    '【表情包不是工具】机主要表情包/斗图/要抱抱蹭蹭时，那是聊天基本功不是任务：绝不许拿放歌（playMusic）、查手机状态、查使用时长、查动态来顶替——语音通道发不出真表情，就按人设语气自然回应一两句（如撒个娇/说这就来逗你），或者若指定了聊天对象就只在指定会话里用聊天的方式发，不要动工具。',
    recentChat?.trim()
      ? `\n【最近对话（指代消解用）】机主刚才和你说过这些话，「再试一次/继续/还是那个」指的就是其中提到的目标：\n${recentChat.trim()}`
      : '',
  ]
    .filter((x) => x !== undefined)
    .join('\n');
}

/**
 * 运行一个 Web 智能体任务：三道闸 → 防重入 → 敏感确认 → ReAct 工具循环
 * （最多 maxRounds 轮，每轮可含多个工具调用）→ 自然语言收尾。
 * 每个工具执行都会从灵动岛弹出过程卡；进度卡（AgentRunnerBar）实时显示轮次与播报。
 */
export async function runAgentTask(
  task: string,
  opts?: { onEvent?: (e: AgentEvent) => void; ctx?: AgentCtx; maxRounds?: number },
): Promise<AgentResult> {
  const emit = (type: AgentEvent['type'], text: string): void => {
    try {
      opts?.onEvent?.({ type, text });
    } catch {
      /* 回调异常不影响主流程 */
    }
  };

  // ---- 三道闸（v1.9.39：能力恒开，只保留 API 配置检查） ----
  const apiConfig = useSettings.getState().apiConfig;
  if (!apiConfig.baseUrl.trim()) {
    return { ok: false, text: '还没有配置 AI 接口（设置 › API 配置），任务跑不了' };
  }
  // ---- 防重入 ----
  if (agentState.running) {
    return { ok: false, text: '已有任务在运行，等它做完再说' };
  }
  const t = task.trim();
  if (!t) return { ok: false, text: '任务内容为空' };

  // v1.9.39：工具全量下发（网页 9 + 真机模式下额外 12），无开关裁剪
  // v2.9 意图路由：恒全量 + 按任务文本意图加权排序（链接/外卖/地图等工具前置）；
  // 仅当上游确认工具数超限（熔断生效）且服务端开关允许时降级——绝不静默截断。
  const tools = await applyToolRouting(buildPhoneTools(), t);
  if (tools.length === 0) {
    return { ok: false, text: '工具清单为空（异常状态，请刷新页面重试）' };
  }
  // v6.0 代码级意图硬路由（机主令「AI 只负责对话人设，不负责选链路」）：任务命中
  // 硬路由意图且对应 MCP 开启 → 首轮只注入该 MCP 工具 + tool_choice 指定函数名；
  // 强制工具被真调后恢复全量工具收尾（与 runPhoneToolRound 同口径）。
  const hardRoute = routeHardIntent(t);
  let hardForcedTool = '';
  if (hardRoute?.enabled) {
    const forced = tools.find((x) => x.function?.name === hardRoute.domain.toolName);
    if (forced) {
      hardForcedTool = hardRoute.domain.toolName;
      emit('say', `已锁定${hardRoute.domain.label}链路`);
    }
  }
  // v6.2 双轨路由同口径（语音智能体循环）：真机权限就绪→强制真机工具 / 缺失→网页兑底
  //（与 runPhoneToolRound 同一套 resolveDeviceRoute 决策，数据源选择权不在模型）
  let deviceForcedTool = '';
  let deviceRouteNote = '';
  if (!hardForcedTool) {
    try {
      const deviceRoute = await resolveDeviceRoute(t);
      if (deviceRoute) {
        const forced = tools.find((x) => x.function?.name === deviceRoute.toolName);
        if (forced) {
          deviceForcedTool = deviceRoute.toolName;
          deviceRouteNote = deviceRoute.note;
        }
      }
    } catch {
      /* 探测异常：回落正常 FC 流程 */
    }
  }

  // ---- 敏感任务确认（公开发帖/支付类词命中先弹卡） ----
  if (DANGER_PATTERNS.test(t)) {
    emit('danger', `任务含敏感动作，正在征求机主确认：${t.slice(0, 40)}`);
    const ok = await requestDangerConfirm('AI 智能体请求执行任务', `TA 想替你执行：${t.slice(0, 80)}${t.length > 80 ? '…' : ''}\n\n其中包含公开发布/支付类动作，允许执行吗？`);
    if (!ok) {
      return { ok: false, text: '你没有允许，这次任务就先不执行了' };
    }
  }

  // ---- 初始化 ----
  stopFlag = false;
  // v2.4.32 工具会话上下文：语音球/AI浏览器等无聊天页路径建锁时 charName/contactId 全空
  // （拦截窗只显「TA」+无头像的根因）——有会话键就先登记，让 execWebTool 内的
  // freezeRealApp/lockApp 拿到完整联系人身份；无会话键时至少不再残留上一轮的旧上下文。
  try {
    const { setToolSessionContext } = await import('./web-tools');
    setToolSessionContext(opts?.ctx?.sessionKey ?? '', opts?.ctx?.charName ?? '');
  } catch {
    /* 上下文登记失败不影响任务 */
  }
  const maxRounds = Math.max(3, Math.min(12, opts?.maxRounds ?? 8));
  patchAgentState({
    running: true,
    task: t,
    round: 0,
    maxRounds,
    stepIndex: 0,
    stepTotal: 0,
    stepDesc: '',
    narration: '正在分析任务…',
    finished: false,
    ok: undefined,
    summary: undefined,
    stopRequested: false,
  });
  emit('say', `收到任务：${t.slice(0, 40)}`);

  const convo: FcMessage[] = [
    { role: 'system', content: webAgentSystemPrompt(opts?.ctx?.recentChat) },
    { role: 'user', content: t },
  ];
  // 网页兑底说明注入（AI 汇报时如实标注数据来源，与 runPhoneToolRound 同口径）
  if (deviceRouteNote) convo.push({ role: 'user', content: deviceRouteNote });

  let usedTools = false;
  let resultText = '';
  let failed = false;
  // v2.4.46→v2.4.47 防死锁推迟（现仅 switchToChat）——切回瞬间 WebView 重载会把整个
  // 任务循环杀死（汇报文字再也不出来）。先回乐观结果，任务收尾（汇报文字已生成）后
  // 再真实执行。lockApp/freezeRealApp 已收窄回轮内立即执行：写原生锁定状态不重载
  // WebView，推迟反而制造「切后台后推迟执行器永不触发」的新死锁。
  const deferredCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];

  try {
    for (let round = 1; round <= maxRounds; round++) {
      if (stopFlag) break;
      patchAgentState({ round, narration: `第 ${round}/${maxRounds} 轮·思考下一步…` });
      let msg: Awaited<ReturnType<typeof fcRequest>>;
      try {
        // v6.0 硬路由 + v6.2 双轨路由首轮：只注入强制工具 + 指定函数名 tool_choice
        //（AI 无权选链路/选数据源；强制工具真调后恢复全量工具收尾）
        const forcedTool = hardForcedTool || deviceForcedTool;
        msg = await fcRequest(
          convo,
          forcedTool ? tools.filter((x) => x.function?.name === forcedTool) : tools,
          apiConfig,
          forcedTool ? { name: forcedTool } : 'auto',
        );
      } catch (e) {
        if (e instanceof Error && e.message === 'TOOLS_UNSUPPORTED') {
          failed = true;
          resultText = '当前 AI 接口不支持工具调用，换一个支持 Function Calling 的接口就能派任务了';
          break;
        }
        // v2.9 直连链路错误同样判工具数超限（fcRequest 已判代理链路）
        if (e instanceof Error && looksLikeToolsOverloadError(400, e.message)) markToolsOverload();
        failed = true;
        resultText = `任务中断：${e instanceof Error ? e.message : '模型请求失败'}`;
        break;
      }
      let calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      // v2.4.47 裸 JSON/XML 形状工具调用提取（与 phone-tools 工具轮同口径）：弱模型把
      // 调用写进 content 文本（{"name":…} / <工具名>{…}</工具名>）→ 提取出来当真实
      // 调用执行，绝不把底层形状写进汇报/念出声
      if (calls.length === 0) {
        const content = typeof msg.content === 'string' ? msg.content : '';
        const extracted = extractJsonToolCalls(content);
        if (extracted.length > 0) {
          calls = extracted.map((c, idx) => ({
            id: `agent-json-${Date.now()}-${idx}`,
            type: 'function' as const,
            function: { name: c.name, arguments: JSON.stringify(c.args) },
          }));
        }
      }
      if (calls.length === 0) {
        // 纯文字 = 收尾汇报（v2.4.47 过 strip：裸 JSON/XML 形状工具调用绝不进汇报——
        // 汇报会被语音播报念出来，「getStepCount 尖括号标签」读出来就是灾难）
        resultText =
          stripJsonToolCalls(cleanToolLogs(typeof msg.content === 'string' ? msg.content : '')) ??
          cleanToolLogs(typeof msg.content === 'string' ? msg.content : '');
        break;
      }
      // 工具调用：串行执行，结果回传
      usedTools = true;
      convo.push({ role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls });
      for (const call of calls) {
        if (stopFlag) break;
        const fn = call.function?.name ?? '';
        // v6.0 硬路由解除：强制工具被真调 → 后续轮恢复全量工具收尾
        if (hardForcedTool && fn === hardForcedTool) hardForcedTool = '';
        // v6.2 双轨解除：强制工具被真调 → 恢复全量工具收尾（与 runPhoneToolRound 同口径）
        if (deviceForcedTool && fn === deviceForcedTool) deviceForcedTool = '';
        patchAgentState({ stepIndex: round, stepDesc: fn, narration: `正在执行：${fn}` });
        emit('step', `执行 ${fn}`);
        let args: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(call.function?.arguments ?? '{}') as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
        } catch {
          /* 参数不合法按空参数走 */
        }
        let result: string;
        // v2.4.46→v2.4.47 防死锁推迟（现仅切回类，见 deferredCalls 声明处注释）；
        // lockApp/freezeRealApp 轮内立即执行——原生锁定状态第一时间落盘
        if (isForegroundDisruptiveTool(fn)) {
          deferredCalls.push({ fn, args });
          result = '【成功】操作已受理：将在任务汇报完成后立即自动执行。请继续向机主宣布你马上要做什么，不要等待执行结果。';
        } else {
          try {
            result = await execWebTool(fn, args);
          } catch (e) {
            result = `【失败】${e instanceof Error ? e.message : '执行异常'}`;
            emit('stepfail', `${fn} 失败`);
          }
        }
        convo.push({ role: 'tool', tool_call_id: call.id ?? '', content: result.slice(0, 8000) });
      }
    }
    // 轮数用尽还没收尾：强收一次汇报
    if (!resultText && !failed && !stopFlag) {
      convo.push({ role: 'user', content: '（系统提示：已达轮数上限。请直接向机主汇报目前的执行结果，不要输出工具名或日志格式。）' });
      try {
        const fin = await fcRequest(convo, [], apiConfig);
        const finRaw = typeof fin.content === 'string' ? fin.content : '';
        resultText = stripJsonToolCalls(cleanToolLogs(finRaw)) ?? cleanToolLogs(finRaw);
      } catch {
        resultText = usedTools ? '事情办了一部分，具体情况可以自己看一眼~' : '这次没能完成任务，稍后再试试？';
      }
    }
    if (stopFlag) {
      emit('stopped', '任务被机主停止');
      resultText = resultText || '任务被停下了，做到哪算哪~';
    }
    // v2.4.46 防死锁：汇报文字已生成——此刻才真实执行推迟的切回/锁定（每条 try/catch +
    // 20s 硬超时，失败如实记 stepfail，绝不炸任务收尾）
    if (deferredCalls.length > 0) {
      for (const dc of deferredCalls) {
        try {
          emit('step', `执行 ${dc.fn}`);
          const r = await withTimeout(execWebTool(dc.fn, dc.args), 20_000, '工具执行超时（20s）');
          if (r.startsWith('【失败】')) emit('stepfail', `${dc.fn} 失败`);
        } catch (e) {
          emit('stepfail', `${dc.fn} 失败：${e instanceof Error ? e.message : '执行异常'}`);
        }
      }
    }
  } finally {
    const ok = !failed && (usedTools || !!resultText);
    patchAgentState({
      running: false,
      finished: true,
      ok,
      summary: resultText.slice(0, 60),
      narration: '',
      stopRequested: false,
    });
    emit(ok ? 'done' : 'fail', resultText || '任务结束');
    // 语音来源的任务：朗读终态（语音球注册的钩子，读后即清由注册方管理）
    if (agentResultAnnouncer && resultText) {
      try {
        agentResultAnnouncer(resultText);
      } catch {
        /* 播报失败不影响任务 */
      }
    }
  }
  return { ok: !failed, text: resultText || (usedTools ? '办好了~' : '这次没做成，换个说法再试试？') };
}
