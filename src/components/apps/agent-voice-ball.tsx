'use client';

/**
 * C1 语音唤起智能体——Siri 式全屏语音会话 + 悬浮球（v1.7.1 专属人设）：
 *
 * - 悬浮球：屏幕右侧边缘可拖动（v1.9.42 纯白磨砂：白底微透 + backdrop-blur +
 *   柔和落影 + 深色细线麦克风，无任何描边/光环/红点），拖动跟手、松手吸左右边、
 *   位置记忆（localStorage agent-voice-ball-pos-v1）；
 *   点按（位移 < 8px）打开全屏语音会话
 * - 全屏会话（苹果 Siri 式）：黑玻璃背景 + 顶部彩虹光球 + 光球下方助手名牌（名字=
 *   唤醒名）+ 左上关闭 + 中部对话流（用户右侧气泡 / 助手左侧纯文本）+ 底部输入栏
 * - 双重职责（Siri 式闭环）：
 *   ① 闲聊/问答：经 agent-chat.voiceTurn 按专属人设「小灵」（assistant-persona，
 *      名字跟随唤醒名）直接回复，回复经共享 TTS 栈朗读出来；
 *   ② 任务/操作：voiceTurn 识别为 task → 收起会话 → runAgentTask 接管（进度条/急停
 *      由 AgentGlobalLayers 负责）→ 任务结束按追问设置重开会话播报结果（C4）；
 *   语音识别链（离线 → Web Speech → 云端）与连续唤醒循环全部沿用 v1.6.1。
 * - Siri 式开场（新会话）：应一声（assistant-persona 分时段随机问候）→ 朗读 →
 *   播完自动开录（应声→聆听闭环）；继续上次对话不重复问候
 * - 追问模式：语音来源任务结束 → 全屏会话自动重开（结果进对话流 + 15s 无操作自动收起，
 *   任意触摸重新计时）；期间点麦克风即可继续说，免喊唤醒名
 * - 连续对话（Siri 式一问一答，cfg.contChat 默认开）：会话内播报完自动续听进入下一轮
 *   （聊天回合收尾 resumeListening；任务终态追问播报完经 speakAgentResult onEnd 续听）；
 *   播报中用户开口即打断（barge-in：独立麦流 echoCancellation+noiseSuppression + 能量检测，
 *   超阈连续 ~250ms → stopSpeaking + 开录；TTS 前 600ms 起振保护防扬声器回声）；
 *   自动续听轮连续 2 次没听到 → 停止续听提示点麦克风/打字（防对着空气无限循环）；
 *   任务交接（直达动作/任务执行）已同步关会话，续听自然跳过；任务运行中不续听不 barge-in
 * - 显示门槛：APP 原生壳（受「AI 动手」总闸管）或网页端（悬浮球开关默认开即显示，
 *   喊唤醒名/点球都能唤起；真任务仍被原生闸拒绝并原样说明）+ 已解锁 +
 *   悬浮球开关 + 无 Agent 任务运行 + 无通话/来电
 *
 * D3 全局语音助手（第三十五轮：主屏长按唤起已按机主要求删除——assistant-hold
 * 模块下线；唤起仅剩点悬浮球/喊唤醒名两条路）：
 * - 唤起：点悬浮球/喊唤醒名 → 打开会话直接开录（Siri 手势语义）；麦克风不可用/拒绝
 *   授权自动回退聚焦浮层内文字输入框；ESC/关闭按钮退出；会话打开期间其它 UI 冻结
 *   但不卸载（全屏暗化层挡住底层滚动/点击）
 * - 视觉：会话底部上浮入场 + 光球四态（呼吸/监听/思考/说话，克制暖色板无蓝紫主色）+
 *   转写流单行流式（Web Speech 实时增量）+ 指令结果卡片淡入
 * - 指令路由（assistant-commands 本地正则零 LLM 延迟，置于天气/打开 App 直达之后、
 *   LLM 兜底之前）：给TA/联系人发消息（setPendingChatContact + 信息 App 草稿箱预填）、
 *   定闹钟（alarms 表）、建提醒（reminders 表）、放首歌（音乐 store 播放通道）、报时
 *
 * 逻辑在 lib/ios/agent-voice.ts（识别/唤醒/播报）与 lib/ios/agent-chat.ts（聊天大脑），
 * 本组件只做状态编排与渲染。
 */

import dynamic from 'next/dynamic';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Plus, Square, X } from 'lucide-react';
import { useUI, useSettings } from '@/lib/ios/store';
// v4.9.7 悬浮球唯一形象：DeepSeek娘·小鲸鲸全身皮肤（机主令「样式全删，就做一个」）；
// v4.9.8 升级桌宠：点按随机动作/双击翻滚/长按摸头/甩晕 + thinking/waitingQuestion/celebrating 联动
import { useBallPet, BallSkinLayer } from '@/components/ios/FloatBallSkin';
import { useWhalePet } from '@/lib/ios/whale-pet';
import { useIncomingCall } from '@/lib/ios/incoming-call';
import { useOfflineAsr } from '@/lib/ios/offline-asr';
import { isNativePerception, requestMicPermission } from '@/lib/ios/native-perception';
// D3 全局语音助手：指令路由层（发消息/闹钟/提醒/音乐/报时，本地正则零 LLM 延迟）
import {
  matchSendMessageIntent,
  matchAlarmIntent,
  matchReminderIntent,
  matchMusicIntent,
  matchTimeIntent,
  runSendMessage,
  runAlarm,
  runReminder,
  runMusic,
  runTimeReport,
  type CommandCard,
  type CommandOutcome,
} from '@/lib/ios/assistant-commands';
import {
  useAgentVoice,
  useAgentRecorder,
  useAgentWakeLoop,
  useWakeDiag,
  canAgentWakeListen,
  canAgentVoiceActNow,
  canWakeVad,
  consumeAgentTaskVoiceOrigin,
  markAgentTaskVoiceOrigin,
  speakAgentResult,
  assistantVoiceId,
  vibrateSafely,
} from '@/lib/ios/agent-voice';
import { isSpeaking, isTtsConfigured, speakUserTts, stopSpeaking } from '@/lib/ios/tts-client';
import { isWebSpeechSupported } from '@/lib/ios/web-speech';
import { voiceTurn } from '@/lib/ios/agent-chat';
import { pushStatusBarTone, popStatusBarTone } from '@/lib/ios/status-bar-tone';
import { assistantGreeting } from '@/lib/ios/assistant-persona';
import { matchOpenAppIntent, openAppPage } from '@/lib/ios/agent-app-nav';
import { matchWeatherIntent, runWeatherReport } from '@/lib/ios/agent-weather';
// v2.6 ClawBot 页避让：ClawBot 页挂载期间抑制悬浮球显示（pub/sub，见模块注释）
import {
  isAgentBallSuppressed,
  subscribeAgentBallSuppressed,
} from '@/lib/ios/agent-ball-suppress';

// Agent 运行状态探针：web-agent 引擎体量大，不能静态打进本组件包体——
// 借道 agent-ui（PhoneShell 本就 dynamic 引它）订阅运行态，只回传一个轻量布尔
const AgentRunningProbe = dynamic(() => import('@/components/apps/agent-ui').then((m) => m.AgentRunningProbe), {
  ssr: false,
});

// ---------------- 常量 ----------------

const BALL_SIZE = 38;
/** 吸边后距屏幕左右边缘的间距 */
const BALL_EDGE = 6;
/** 球默认锚位（bottom 偏移，与 className 同步）——v2.6 下移：避开内容常驻区
 *  （safe-area 之上约 110px；同步悬浮球缩小 ~15%：44 → 38）；
 *  v4.9.7 再上移 110→210：悬浮工具球（52px，bottom 104）同在右下角，两球现在都是
 *  小鲸鲸全身形象（视觉高度 > 球径），错位叠放避免重叠成「双鲸」 */
const BALL_BOTTOM = 210;
/** 位置记忆键 */
const POS_KEY = 'agent-voice-ball-pos-v1';
/** 点按判定位移阈值（px） */
const TAP_SLOP = 8;
/** 会话内提示自动消退 */
const MSG_CLEAR_MS = 6000;
/** 追问模式自动收起（任务后自动重开的会话，无操作到点收起；任意触摸重新计时） */
const FOLLOWUP_AUTO_CLOSE_MS = 15000;

/** 连续对话防空气循环：自动续听轮连续没听到几次后停止（提示点麦克风/打字继续） */
const CONT_NOHEAR_MAX = 2;
/** barge-in 能量检测采样帧长（ms） */
const BARGE_FRAME_MS = 60;
/** barge-in 连续超阈帧数（4×60ms≈250ms：持续说话才触发，咳嗽/碰撞等瞬态不触发） */
const BARGE_ON_FRAMES = 4;
/** barge-in 能量 RMS 阈值（0~1，固定中等值）：echoCancellation 下 TTS 泄漏远低于此、
 *  人声易超过；可经 window.__ballDebug.bargeRms 现场调（调试口见组件尾部） */
const BARGE_RMS = 0.045;
/** barge-in 起振保护：TTS 开始后前 600ms 忽略能量（扬声器起振/首包延迟期防误触发） */
const BARGE_ONSET_IGNORE_MS = 600;

/** Siri 式光球渐变（D3 视觉定调：克制的中性暖色——琥珀/橙/玫瑰，无蓝无紫；
 *  光球呼吸/监听/思考/说话四态共用这一套色板，只用亮度/节奏区分状态） */
const ORB_CONIC =
  'conic-gradient(from 0deg, #FDE68A, #FDBA74, #FCA5A5, #FDBA74, #FDE68A)';
/** 光球四态的呼吸节奏与亮度（监听更快更亮；思考慢旋；说话强脉冲；待机慢呼吸） */
const ORB_STATES = {
  breath: { glowOpacity: 0.16, breathSec: 4.2, spinSec: 26 },
  listening: { glowOpacity: 0.34, breathSec: 1.6, spinSec: 12 },
  thinking: { glowOpacity: 0.24, breathSec: 2.4, spinSec: 8 },
  speaking: { glowOpacity: 0.4, breathSec: 1.05, spinSec: 10 },
} as const;
type OrbState = keyof typeof ORB_STATES;

/** 浏览器调试开关：localStorage agent-voice-debug=1 时在网页预览里也显示球/会话（仅聊天链路可用） */
function isVoiceDebug(): boolean {
  try {
    return window.localStorage.getItem('agent-voice-debug') === '1';
  } catch {
    return false;
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** v4.9.15 语音助手球皮肤（独立样式宿主）：读 voiceBallStyle 传给皮肤层做样式覆盖。
 *  v4.9.16 机主令「语音助手上面不要显示全部样式」：头顶样式选择胶囊整件删除——
 *  语音球样式只在 设置›悬浮工具›悬浮助手 里选，语音球头顶保持干净。
 *  v4.9.17 机主令「语音助手球样式也能调大小和透明度」：voiceBallScale/voiceBallOpacity
 *  同样以覆盖值传入（与全局球的大小/透明度互不影响，拖拽/命中区不变）。 */
function VoiceBallSkin(props: Omit<Parameters<typeof BallSkinLayer>[0], 'styleId' | 'scaleOverride' | 'opacityOverride'>) {
  const voiceBallStyle = useSettings((s) => s.voiceBallStyle);
  const voiceBallScale = useSettings((s) => s.voiceBallScale);
  const voiceBallOpacity = useSettings((s) => s.voiceBallOpacity);
  return <BallSkinLayer {...props} styleId={voiceBallStyle} scaleOverride={voiceBallScale} opacityOverride={voiceBallOpacity} />;
}

/** 读取记忆的球位置（懒初始化；组件 dynamic ssr:false，window 必然可用） */
function readBallPos(): { x: number; y: number } | null {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof p.x === 'number' && typeof p.y === 'number') return { x: p.x, y: p.y };
  } catch {
    /* 坏数据回默认位 */
  }
  return null;
}

// ---------------- 会话数据 ----------------

interface SessionTurn {
  id: number;
  role: 'user' | 'agent';
  text: string;
  /** D3 指令结果卡片（agent 回复附带时渲染，如「已打开 天气」；淡入出现） */
  card?: CommandCard;
}

export default function AgentVoiceBall() {
  // ---- 门槛状态 ----
  // 懒初始化（本组件 dynamic ssr:false，window 必然可用）：原生壳判定 + 浏览器调试开关
  const [native] = useState(() => isNativePerception() || isVoiceDebug());
  const cfg = useAgentVoice((s) => s.cfg);
  const wakeBlocked = useAgentVoice((s) => s.wakeBlocked);
  const asrReady = useOfflineAsr((s) => s.status === 'ready');
  const locked = useUI((s) => s.locked);
  const screenOff = useUI((s) => s.screenOff);
  const switcherOpen = useUI((s) => s.switcherOpen);
  const callActive = useUI((s) => s.callActive);
  const incomingCall = useIncomingCall((s) => s.call);

  // Agent 是否在跑：经探针订阅（engine 模块 dynamic 拉起，不进本组件包体）
  const [agentRunning, setAgentRunning] = useState(false);
  const agentRunningRef = useRef(false);
  const onRunningChange = useCallback((v: boolean) => {
    agentRunningRef.current = v;
    setAgentRunning(v);
  }, []);

  // autonomy 开关是纯 localStorage（无 store），1.2s 轮询兜出「设置页改完球即时消失」；
  // 网页端不受 autonomy 总闸管（layerOn 里恒 true，球显隐只由悬浮球开关控制）；调试模式免检
  const [autoOn, setAutoOn] = useState(false);
  useEffect(() => {
    if (!native) return undefined;
    const check = () => {
      if (isVoiceDebug()) {
        setAutoOn(true);
        return;
      }
      // v1.9.39：AI 动手能力恒开（无开关）——agent 能力视为常开
      setAutoOn(true);
    };
    check();
    const t = window.setInterval(check, 1200);
    return () => window.clearInterval(t);
  }, [native]);

  // 挂载级开关：APP 原生壳看 autonomy 总闸；网页端只看悬浮球开关（v90.1 起网页也出球，
  // 喊唤醒名/点球都能唤起——修复「叫名字没反应」：此前网页整层不挂载）。
  // 第三十五轮：长按主屏唤起语音助手已按机主要求删除（assistant-hold 模块下线），
  // 层挂载只随悬浮球开关（点悬浮球/喊唤醒名仍可唤起全屏会话）。
  const ballLayerOn = cfg.ball && (native ? autoOn : true);
  const layerOn = ballLayerOn;
  // 瞬时隐藏（保持挂载：唤醒循环/探针不停，只是看不见）；会话打开时层保持可见（渲染处用 layerVisible）
  // v2.6 ClawBot 页避让：ClawBot 页挂载期间整球隐藏（步骤二二维码卡不被遮挡）；
  // 离开页面（setAgentBallSuppressed(false)）即恢复
  const [ballSuppressed, setBallSuppressed] = useState(isAgentBallSuppressed);
  useEffect(() => subscribeAgentBallSuppressed(setBallSuppressed), []);
  const visible =
    ballLayerOn && !ballSuppressed && !locked && !screenOff && !switcherOpen && !agentRunning && !callActive && !incomingCall;

  // ---- 会话状态 ----
  const [sessionOpen, setSessionOpen] = useState(false);
  const sessionOpenRef = useRef(false);
  useEffect(() => {
    sessionOpenRef.current = sessionOpen;
  }, [sessionOpen]);
  // 第四十二轮（机主截图「语音助手唤起界面状态栏那里还是有白色的」双根修）：
  // ① 白条根因：会话层未出血——inset-0 只到安全区内缩顶（sat-eff），其上露出底下 App 的
  //    出血条带（浅色 App 采出白/浅色）→ 深色语音会话顶上顶着一条白——改挂 data-bleed
  //    （渲染处）反向逃逸到物理屏顶，黑底铺满，状态栏浮在黑底上；
  // ② 黑字压黑底根因：基调探针按「被会话盖住的浅色 App」采样出黑字——会话打开期间
  //    强制推亮色基调（白字），关闭自动弹回。
  useEffect(() => {
    if (!sessionOpen) return;
    const id = pushStatusBarTone('light');
    return () => popStatusBarTone(id);
  }, [sessionOpen]);
  const [turns, setTurns] = useState<SessionTurn[]>([]);
  const turnsRef = useRef<SessionTurn[]>([]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const turnIdRef = useRef(0);
  /** 会话内提示/错误（toast 式，自动消退） */
  const [sessionMsg, setSessionMsg] = useState('');
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const routingRef = useRef(false);
  const [inputDraft, setInputDraft] = useState('');
  const sessionMsgClearRef = useRef<number | null>(null);
  /** 连续对话：当前是否处于自动续听（UI 状态行用「聆听中…」，逻辑用 autoListenRef） */
  const [autoListenUi, setAutoListenUi] = useState(false);

  const appendTurn = useCallback((role: 'user' | 'agent', text: string, card?: CommandCard): void => {
    const t = text.trim();
    if (!t && !card) return;
    turnIdRef.current += 1;
    const turn: SessionTurn = { id: turnIdRef.current, role, text: t, card: card ?? undefined };
    setTurns((prev) => [...prev, turn]);
  }, []);

  const appendTurnRef = useRef(appendTurn);
  useEffect(() => {
    appendTurnRef.current = appendTurn;
  }, [appendTurn]);

  // 对话流自动滚到底（新消息/状态变化时；用户上翻时不强拉——以「距底 < 80px」为准）
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [turns, thinking, speaking, sessionMsg]);

  // 会话提示自动消退
  useEffect(() => {
    if (sessionMsgClearRef.current !== null) window.clearTimeout(sessionMsgClearRef.current);
    if (!sessionMsg) return undefined;
    sessionMsgClearRef.current = window.setTimeout(() => setSessionMsg(''), MSG_CLEAR_MS);
    return () => {
      if (sessionMsgClearRef.current !== null) window.clearTimeout(sessionMsgClearRef.current);
    };
  }, [sessionMsg]);

  // ---- 追问模式（C4，任务后免喊唤醒名继续说）----
  //
  // normal ──(语音来源任务结束，追问窗口开)──▶ followup（会话自动重开，结果进对话流）
  // followup ──(15s 无操作到点)──▶ normal（自动收起，恢复常规唤醒循环）
  // followup ──(任意触摸)──▶ 重新计时（视为仍在互动）
  // followup ──(用户执行新任务/点关闭)──▶ normal
  const [followup, setFollowup] = useState(false);
  const followupUntilRef = useRef(0);
  const [followupLeft, setFollowupLeft] = useState(FOLLOWUP_AUTO_CLOSE_MS);

  const clearFollowup = useCallback((): void => {
    followupUntilRef.current = 0;
    setFollowup(false);
    setFollowupLeft(FOLLOWUP_AUTO_CLOSE_MS);
  }, []);

  /** 触摸续期（追问模式下任意触摸把自动收起期限推后一个窗口） */
  const bumpFollowup = useCallback((): void => {
    if (!followupUntilRef.current) return;
    followupUntilRef.current = Date.now() + FOLLOWUP_AUTO_CLOSE_MS;
    setFollowupLeft(FOLLOWUP_AUTO_CLOSE_MS);
  }, []);

  // ---- 录音器（链路：离线 → Web Speech → 云端，见 agent-voice.ts） ----
  // 路由函数经 ref 透传（routeUtterance 声明在后；识别结果落地时取最新闭包）
  const routeRef = useRef<(t: string) => Promise<void> | void>(() => undefined);
  // 连续对话：续听开录实现（声明在后，经 ref 透传给 recorder onResult，照 routeRef 同款打破声明序）
  const resumeListeningRef = useRef<() => void>(() => undefined);
  /** 当前录音轮是否为「连续对话自动开录」（问候/续听 = true；用户手点 = false）：
   *  只有自动轮的空结果才走续听循环，防空气无限循环；用户说话命中即清零 */
  const autoListenRef = useRef(false);
  /** 自动轮连续「没听到」计数（连续 CONT_NOHEAR_MAX 次 → 停止自动续听） */
  const noHearStreakRef = useRef(0);
  /** 续听累计次数（window.__ballDebug 调试口观测用） */
  const resumeCountRef = useRef(0);
  /** D3 无麦自动回退：录音启动失败（无麦克风/权限拒绝）时聚焦浮层内文字输入框 */
  const assistantInputRef = useRef<HTMLInputElement | null>(null);
  const focusAssistantInput = useCallback((): void => {
    // 微任务后聚焦：避开当前 pointer 事件栈，防止部分浏览器把 focus 抢回按压目标
    window.setTimeout(() => {
      try {
        assistantInputRef.current?.focus({ preventScroll: true });
      } catch {
        /* 聚焦失败不影响提示文案 */
      }
    }, 60);
  }, []);
  const rec = useAgentRecorder({
    onResult: (r) => {
      if (r === null) {
        // 连续对话防空气循环：自动续听轮连续 2 次没听到 → 停止续听（提示点麦克风/打字继续），
        // 未到上限则自动再听一轮（Siri 式持续听，波形 UI 即续听态）；用户手点的轮维持原提示
        if (autoListenRef.current && sessionOpenRef.current && useAgentVoice.getState().cfg.contChat) {
          noHearStreakRef.current += 1;
          if (noHearStreakRef.current >= CONT_NOHEAR_MAX) {
            autoListenRef.current = false;
            noHearStreakRef.current = 0;
            setAutoListenUi(false);
            setSessionMsg('先说到这里，点麦克风或打字继续');
            return;
          }
          resumeListeningRef.current();
          return;
        }
        setSessionMsg('没听到有效内容，请再试一次或直接打字');
        return;
      }
      if (r.ok) {
        noHearStreakRef.current = 0; // 命中即重置：下一轮重新计数
        autoListenRef.current = false; // 本轮已进路由，是否续听由回合收尾决定
        setAutoListenUi(false);
        setSessionMsg('');
        void routeRef.current(r.text);
      } else {
        autoListenRef.current = false; // 识别链路报错不自动续听（避免错误无限循环）
        setAutoListenUi(false);
        setSessionMsg(r.error);
      }
    },
    onStartError: (msg) => {
      setSessionMsg(msg);
      // D3：浏览器无麦克风/拒绝授权 → 自动回退到浮层内文字输入框（无麦环境可验证）
      if (sessionOpenRef.current) focusAssistantInput();
    },
  });
  const recRef = useRef(rec);
  useEffect(() => {
    recRef.current = rec;
  }, [rec]);

  // ---- 连续对话 ①：自动续听 ----
  // 调用点：聊天/打字回合收尾（routeUtterance finally，routingRef 清零后）与任务终态追问播报完
  // （speakAgentResult onEnd）。任务/直达动作收尾时已同步关会话（sessionOpenRef 同 tick 置 false），
  // 这里自然跳过；任务运行中（agentRunning）不续听。守卫全部用 ref/现场读，不依赖渲染时序。
  const resumeListening = useCallback((): void => {
    if (!sessionOpenRef.current || routingRef.current || agentRunningRef.current) return;
    if (!useAgentVoice.getState().cfg.contChat) return;
    if (recRef.current.phase !== 'idle') return; // 已在录/正在起录（如 barge-in 已先开）：不重复开
    autoListenRef.current = true;
    setAutoListenUi(true);
    resumeCountRef.current += 1;
    recRef.current.start();
  }, []);
  // 最新实现经 ref 透传（recorder onResult 声明在前拿不到闭包；照 routeRef 同款模式）
  useEffect(() => {
    resumeListeningRef.current = resumeListening;
  }, [resumeListening]);

  // ---- 会话开合 ----
  /** 开会话时跳过自动开录（追问重开/播报在放等场景；一次性，用后即清） */
  const skipAutoStartRef = useRef(false);

  // ---- 会话内 TTS（聊天回复朗读；共享 tts-client 栈，音色=助手音色（v1.8），未设则跟随语音 API 全局默认）----
  const speakInSession = useCallback(async (text: string): Promise<void> => {
    if (!isTtsConfigured()) return;
    stopSpeaking(); // 打断上一条未播完的播报（token 机制）
    setSpeaking(true);
    try {
      await speakUserTts({ text, voiceId: assistantVoiceId() || undefined });
    } catch {
      /* 合成失败静默：文字已在对话流里 */
    } finally {
      setSpeaking(false);
    }
  }, []);

  /** 直达动作前让会话「出现并可读」的最短停留：喊名唤起必须能看到全屏会话与自己说的话、
   *  以及助手的应答，之后才收起去切页/执行（修「喊名字全屏会话不出现/一闪而过」） */
  const SESSION_SHOW_MS = 1400;
  const sleepBrief = useCallback((): Promise<void> => new Promise<void>((r) => window.setTimeout(r, SESSION_SHOW_MS)), []);

  /** Siri 式开场：应一声（分时段随机问候）→ 朗读 → 播完自动开录（应声→聆听闭环）。
   *  仅在新会话（对话流为空）时用，继续上次对话不重复问候；TTS 未配置则立即开录。 */
  const greetOnOpen = useCallback(async (): Promise<void> => {
    const line = assistantGreeting();
    appendTurnRef.current('agent', line);
    await speakInSession(line);
    if (sessionOpenRef.current && !routingRef.current && recRef.current.phase === 'idle') {
      autoListenRef.current = true; // 问候后的开录算自动轮：空结果走续听循环
      setAutoListenUi(true);
      recRef.current.start();
    }
  }, [speakInSession]);

  const openSession = useCallback(
    (opts?: { autoRecord?: boolean; followupMode?: boolean; greet?: boolean }) => {
      // 开场问候时先不录（麦克风吃 TTS）：问候播完由 greetOnOpen 自动开录
      const willGreet = opts?.greet === true && turnsRef.current.length === 0;
      skipAutoStartRef.current = willGreet || opts?.autoRecord === false || isSpeaking();
      setSessionMsg('');
      setThinking(false);
      sessionOpenRef.current = true; // 同步置位：问候/续听守卫不等 commit（旧 ref 未同步时 TTS 未配置路径会漏开录）
      setSessionOpen(true);
      if (willGreet) void greetOnOpen();
      if (opts?.followupMode) {
        followupUntilRef.current = Date.now() + FOLLOWUP_AUTO_CLOSE_MS;
        setFollowupLeft(FOLLOWUP_AUTO_CLOSE_MS);
        setFollowup(true);
      }
    },
    [greetOnOpen],
  );

  const closeSession = useCallback((): void => {
    clearFollowup();
    sessionOpenRef.current = false; // 同步收口：续听/barge-in 守卫同 tick 内即见「已关」（不等 commit）
    setSessionOpen(false);
    setSessionMsg('');
    setThinking(false);
    setSpeaking(false);
    routingRef.current = false;
    autoListenRef.current = false;
    noHearStreakRef.current = 0;
    setAutoListenUi(false);
    recRef.current.cancel();
    stopSpeaking();
  }, [clearFollowup]);

  // 开会话自动开录（skipAutoStart 时跳过一次）；关会话收尾丢弃
  useEffect(() => {
    if (!sessionOpen) {
      recRef.current.cancel();
      return undefined;
    }
    if (skipAutoStartRef.current) {
      skipAutoStartRef.current = false;
      return undefined;
    }
    if (recRef.current.phase === 'idle') {
      autoListenRef.current = false; // 开会话自动开录（非续听轮）：空结果走原提示不循环
      recRef.current.start();
    }
    return undefined;
  }, [sessionOpen]);

  // ---- D3 ESC 退出会话（键盘路径；捕获阶段优先于底层 Escape 处理并阻断冒泡）----
  useEffect(() => {
    if (!sessionOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeSession();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [sessionOpen, closeSession]);

  // ---- 任务执行（Siri → Agent 交接）----
  /** 执行任务：收起会话 → dynamic import 拉起 runAgentTask → 全局进度条接管；
   *  被能力闸/防重入拒绝（闸全部同步判定，promise 秒回）→ 重开会话把原因作为助手回复展示。
   *  追问模式随执行退出；上一条播报立即打断（TTS token 机制）；
   *  任务真正跑起来后标记「语音唤起来源」（终态播报/追问模式据此判定） */
  const execute = useCallback(
    async (raw: string): Promise<void> => {
      const text = raw.trim();
      if (!text) return;
      vibrateSafely(18);
      recRef.current.cancel();
      clearFollowup();
      stopSpeaking();
      setSpeaking(false);
      setThinking(false);
      routingRef.current = false;
      autoListenRef.current = false; // 任务交接：退出连续对话循环（结果由追问模式收口）
      noHearStreakRef.current = 0;
      setAutoListenUi(false);
      sessionOpenRef.current = false; // 同步收口（同 closeSession）：防交接窗口内续听/barge-in 误触发
      setSessionOpen(false);
      setSessionMsg('');
      try {
        const { runAgentTask } = await import('@/lib/ios/web-agent');
        // 「再试一次/继续/还是不行」这类模糊指代脱离会话就没法办：把最近对话一并交给
        // Agent 规划层（recentChat 注入 system prompt），LLM 才知道「再试」的是什么任务
        const recent = turnsRef.current
          .slice(-6)
          .map((t) => `${t.role === 'user' ? '机主' : '助手'}：${t.text}`)
          .join('\n');
        // 闸拒绝会在同一微任务链里返回；250ms 内有结果即视为被拒（真任务不可能秒完成）
        const running = runAgentTask(text, { ctx: recent ? { recentChat: recent } : undefined });
        const early = await Promise.race([
          running,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 250)),
        ]);
        if (early === null) {
          // 任务真正跑起来了：标记「语音唤起来源」。（能力闸/防重入拒绝不会走到
          // runAgentTask 的 finally，提前标记会污染后续非语音任务）
          markAgentTaskVoiceOrigin();
        } else {
          // 被拒（或极端秒完成）：结果/原因作为助手回复进对话流并重开会话
          appendTurnRef.current('agent', early.text);
          setSessionOpen(true);
        }
      } catch (err) {
        appendTurnRef.current('agent', err instanceof Error ? err.message : '任务启动失败，请重试');
        setSessionOpen(true);
      }
    },
    [clearFollowup],
  );

  // ---- D3 指令路由收尾：回复 + 结果卡片进会话流 → 需要切 App 的先停留再收会话切页 → TTS 播报 ----
  // （与天气/打开 App 直达同款节奏；TTS 失败静默，文字与卡片已在浮层里）
  const finishDirect = useCallback(
    async (out: CommandOutcome): Promise<void> => {
      appendTurnRef.current('agent', out.reply, out.card);
      if (out.ok && out.nav) {
        await sleepBrief(); // 会话可见停留（用户看到自己说的话+应答+结果卡片）
        closeSession(); // App 窗口 z-40 在会话层下：先收会话再切页
        openAppPage(out.nav);
      }
      await speakInSession(out.reply);
    },
    [closeSession, speakInSession],
  );

  // ---- 语音回合路由（聊天/任务一体，见 agent-chat.ts）----
  const routeUtterance = useCallback(
    async (raw: string): Promise<void> => {
      const text = raw.trim();
      if (!text || routingRef.current) return;
      routingRef.current = true;
      recRef.current.cancel();
      vibrateSafely(12);
      appendTurnRef.current('user', text);
      // ---- 直达 ①：天气查询（v1.8，纯本地意图零 LLM 延迟）——查城市+写天气 App+朗读一步
      //      到位，修「查天气只开个天气 App 就没了」；「打开天气」（无地点、句首打开动词）
      //      不算查询，落到直达 ② 只开 App 不播报。
      //      喊名唤起时全屏会话必须先出现（用户看到自己说的话+助手应答，停 1.4s），
      //      再收起切进天气页——朗读走全局 TTS 栈，收会话后继续播完
      const openLead = /^(帮我打开|给我打开|打开|开启|启动|进入|切到|切换到)/.test(text);
      const wIntent = matchWeatherIntent(text);
      if (wIntent && (wIntent.location || !openLead)) {
        setThinking(true);
        const rep = await runWeatherReport(wIntent.location);
        setThinking(false);
        appendTurnRef.current('agent', rep.reply, rep.ok ? { title: '已打开 天气', detail: rep.city || undefined } : undefined);
        if (rep.ok) {
          await sleepBrief(); // 会话可见停留（修喊名直达闪退）
          closeSession(); // App 窗口 z-40 在会话层下：先收会话再切页
          openAppPage('weather');
        }
        await speakInSession(rep.reply);
        return;
      }
      // ---- 直达 ②：纯打开意图（打开微信/淘宝…）——不进 LLM、不依赖 Shizuku 是否启动，
      //      直接切**网页内（本项目虚拟手机）**对应应用页面；真实手机应用不会被拉起。
      //      会话先出现应答（1.4s）再收起切页，朗读收会话后继续
      const nav = matchOpenAppIntent(text);
      if (nav) {
        const ok = openAppPage(nav.appId);
        const reply = ok ? `好嘞，${nav.label}打开啦~` : `现在不方便打开${nav.label}哦~`;
        appendTurnRef.current('agent', reply, ok ? { title: `已打开 ${nav.label}` } : undefined);
        if (ok) await sleepBrief();
        closeSession();
        await speakInSession(reply);
        return;
      }
      // ---- 直达 ③：D3 指令路由（assistant-commands，本地关键词/正则零 LLM 延迟）----
      //      发消息 → 闹钟 → 提醒 → 播放音乐 → 报时（顺序即优先级）；全部复用既有通道
      //      （setPendingChatContact/信息草稿箱、时钟/提醒事项 IndexedDB、音乐 store 播放）；
      //      匹配不上落 LLM 兜底
      const msgIntent = matchSendMessageIntent(text);
      if (msgIntent) {
        setThinking(true);
        const out = await runSendMessage(msgIntent);
        setThinking(false);
        await finishDirect(out);
        return;
      }
      const alarmIntent = matchAlarmIntent(text);
      if (alarmIntent) {
        const out = await runAlarm(alarmIntent);
        await finishDirect(out);
        return;
      }
      const remIntent = matchReminderIntent(text);
      if (remIntent) {
        const out = await runReminder(remIntent);
        await finishDirect(out);
        return;
      }
      if (matchMusicIntent(text)) {
        setThinking(true);
        const out = await runMusic();
        setThinking(false);
        await finishDirect(out);
        return;
      }
      if (matchTimeIntent(text)) {
        await finishDirect(runTimeReport());
        return;
      }
      setThinking(true);
      try {
        const history = turnsRef.current
          .slice(-10)
          .filter((t) => t.text.length < 500)
          .map((t) => ({ role: t.role, text: t.text }));
        // 历史里去掉刚追加的这条 user（voiceTurn 的 user 消息由本回合文本承担）
        if (history.length > 0 && history[history.length - 1].role === 'user') history.pop();
        const r = await voiceTurn(text, history);
        if (r.mode === 'task') {
          // LLM 判成任务但其实是纯打开意图（改写后动词丢失等）：再兜一次网页内直达
          const nav2 = matchOpenAppIntent(r.task);
          if (nav2) {
            const ok = openAppPage(nav2.appId);
            const reply = ok ? `好嘞，${nav2.label}打开啦~` : `现在不方便打开${nav2.label}哦~`;
            setThinking(false);
            appendTurnRef.current('agent', reply, ok ? { title: `已打开 ${nav2.label}` } : undefined);
            if (ok) await sleepBrief();
            closeSession();
            await speakInSession(reply);
            return;
          }
          await execute(r.task);
          return; // execute 内部已收尾（会话关闭/重开），不再回 idle 提示
        }
        appendTurnRef.current('agent', r.reply);
        setThinking(false); // 播报期间不占「思考中」：状态行显示正在说，麦克风可点（手动打断与 barge-in 同语义）
        await speakInSession(r.reply);
      } finally {
        setThinking(false);
        routingRef.current = false;
        // 连续对话：聊天/打字回合自然收尾 → 自动续听进入下一轮（任务/直达动作已同步关会话，这里自然跳过）
        resumeListening();
      }
    },
    [execute, speakInSession, closeSession, resumeListening, finishDirect],
  );
  // 识别结果落地 → 最新路由闭包（recorder 的 onResult 经 routeRef 透传）
  useEffect(() => {
    routeRef.current = routeUtterance;
  }, [routeUtterance]);

  // ---- 连续对话 ②：barge-in 播报打断 ----
  // speaking 期间挂轻量麦克风监听：独立 getUserMedia 流（必须 echoCancellation+noiseSuppression，
  // 否则扬声器里的 TTS 声会误触发）+ AudioContext + AnalyserNode 能量检测；
  // 超阈连续 BARGE_ON_FRAMES 帧（≈250ms）→ fireBargeIn（stopSpeaking + 转入聆听）。
  // 防 TTS 回声：TTS 开始后前 600ms 忽略能量（扬声器起振期）+ AEC 硬约束 + 持续超阈才触发。
  // 资源收口：停止播报/关会话/任务运行/组件卸载 → effect cleanup 立即停轨 + close(ctx)；
  // 无麦克风权限/设备占用 → 静默放弃 barge-in（播报照常播完，点麦克风仍可打断）。
  const bargeRef = useRef({ armed: false, triggered: 0, lastRms: 0 });
  /** barge-in 触发收口：打断 TTS → 立即开录（仅会话内；任务运行中不接） */
  const fireBargeIn = useCallback((): void => {
    stopSpeaking();
    setSpeaking(false); // 立即同步熄「正在说」态（播报 promise 随后 resolve，状态行不再矛盾）
    if (sessionOpenRef.current && recRef.current.phase === 'idle' && !agentRunningRef.current) {
      autoListenRef.current = true; // barge-in 转入的聆听算自动轮：空结果走续听循环
      setAutoListenUi(true);
      recRef.current.start();
    }
  }, []);
  useEffect(() => {
    // 不监听的条件：非播报中 / 会话已关 / 任务运行中 / 录音器已在录音（续听轮本身就在听）/
    // 环境无麦克风能力（静默放弃，不打扰播报）
    if (!speaking || !sessionOpen || agentRunning) return undefined;
    if (recRef.current.phase !== 'idle') return undefined;
    if (!navigator.mediaDevices?.getUserMedia) return undefined;
    let aborted = false;
    let timer: number | null = null;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    const release = (): void => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      try {
        stream?.getTracks().forEach((t) => t.stop());
      } catch {
        /* ignore */
      }
      stream = null;
      try {
        void ctx?.close().catch(() => undefined);
      } catch {
        /* ignore */
      }
      ctx = null;
      bargeRef.current.armed = false;
    };
    bargeRef.current.armed = true;
    bargeRef.current.lastRms = 0;
    void (async (): Promise<void> => {
      try {
        // APK 原生壳：与唤醒/录音同款前置权限（已授予零开销直通；未授予弹系统框，授权后下次生效）
        if (isNativePerception()) {
          const mp = await requestMicPermission().catch(() => null);
          if (!mp || mp.granted !== true) {
            release();
            return;
          }
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        if (aborted) {
          release();
          return;
        }
        const w = window as Window & { webkitAudioContext?: typeof AudioContext };
        const Ctor = window.AudioContext ?? w.webkitAudioContext;
        if (!Ctor) {
          release();
          return;
        }
        const c = new Ctor();
        void c.resume().catch(() => undefined);
        const analyser = c.createAnalyser();
        analyser.fftSize = 512;
        c.createMediaStreamSource(stream).connect(analyser);
        ctx = c;
        const buf = new Float32Array(analyser.fftSize);
        const onsetAt = performance.now(); // 起振保护起点（≈TTS 出声起点）
        let hot = 0;
        timer = window.setInterval(() => {
          if (aborted) return;
          if (performance.now() - onsetAt < BARGE_ONSET_IGNORE_MS) return; // 起振保护
          if (c.state !== 'running') {
            void c.resume().catch(() => undefined);
            return;
          }
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.sqrt(sum / buf.length);
          bargeRef.current.lastRms = rms;
          // 阈值可经 window.__ballDebug.bargeRms 现场调（默认固定中等值，别过度工程）
          const dbg = (window as Window & { __ballDebug?: { bargeRms?: unknown } }).__ballDebug;
          const th = typeof dbg?.bargeRms === 'number' ? dbg.bargeRms : BARGE_RMS;
          hot = rms >= th ? hot + 1 : 0;
          if (hot >= BARGE_ON_FRAMES) {
            aborted = true;
            release(); // 先释放监听流再开录：避免两路争麦
            bargeRef.current.triggered += 1;
            fireBargeIn();
          }
        }, BARGE_FRAME_MS);
      } catch {
        release(); // 无权限/设备占用等：静默放弃 barge-in
      }
    })();
    return () => {
      aborted = true;
      release();
    };
  }, [speaking, sessionOpen, agentRunning, fireBargeIn]);

  // ---- 追问倒计时（followup && 会话开 && 全空闲才走表；任意触摸经 bumpFollowup 续期）----
  useEffect(() => {
    if (!followup || !sessionOpen) return undefined;
    if (thinking || speaking || rec.phase !== 'idle') return undefined;
    const tick = () => {
      const left = followupUntilRef.current - Date.now();
      if (left <= 0) {
        closeSession();
        return;
      }
      setFollowupLeft(left);
    };
    tick();
    const t = window.setInterval(tick, 250);
    return () => window.clearInterval(t);
  }, [followup, sessionOpen, thinking, speaking, rec.phase, closeSession]);

  // ---- C4 任务终态播报 + 追问模式入口 ----
  const layerOnRef = useRef(layerOn);
  useEffect(() => {
    layerOnRef.current = layerOn;
  }, [layerOn]);
  const handleResultRef = useRef<(text: string) => void>(() => undefined);
  const onAgentFinished = (text: string) => {
    // 语音来源标记读后即清：本次终态是否属于「语音唤起启动的任务」
    const voiceOrigin = consumeAgentTaskVoiceOrigin();
    const cfgNow = useAgentVoice.getState().cfg;
    // ① 追问模式入口（闸门见上方状态机注释；开关关/闸门不过→直接回常规循环）
    if (voiceOrigin && cfgNow.followup && layerOnRef.current && canAgentVoiceActNow()) {
      appendTurnRef.current('agent', text);
      openSession({ autoRecord: false, followupMode: true });
    }
    // ② TTS 播报（内部再判 开关||语音来源、isTtsConfigured、闸门，不满足静默跳过）；
    //    播报完（或被打断/失败的收尾）且会话开着（追问窗口）→ 连续对话自动续听，
    //    优先级不变：仍是「播报完再听」，不抢在会话重开/播报之前
    speakAgentResult(text, {
      voiceOrigin,
      onEnd: () => resumeListeningRef.current(),
    });
  };
  useEffect(() => {
    handleResultRef.current = onAgentFinished;
  });
  // 注册终态播报钩子：dynamic import（不把引擎静态打进本组件包体）；卸载解绑。
  // 序号防竞态：StrictMode 双挂载时旧 cleanup 不得误清新一次注册
  const regSeqRef = useRef(0);
  useEffect(() => {
    const seq = ++regSeqRef.current;
    let alive = true;
    void import('@/lib/ios/web-agent').then((m) => {
      if (!alive || seq !== regSeqRef.current) return;
      m.setAgentResultAnnouncer((text: string) => handleResultRef.current(text));
    });
    return () => {
      alive = false;
      void import('@/lib/ios/web-agent').then((m) => {
        if (seq === regSeqRef.current) m.setAgentResultAnnouncer(null);
      });
    };
  }, []);

  // ---- 连续唤醒监听 ----
  // 通道选择（useAgentWakeLoop 内）：① 离线引擎就绪 → 端侧分块转写；② Web Speech → 实时监听
  // （Google 不可达自动降级）；③ VAD 说话检测 + 服务端识别（免下载模型、不依赖 Google）。
  // 此处只判「至少一条通道可用」（组件 dynamic ssr:false，惰性初始化时 window 必可用）
  const [wsWakeOk] = useState(() => isWebSpeechSupported());
  const [vadOk] = useState(() => canWakeVad());
  // 唤醒循环门槛保持原有口径（cfg.ball 悬浮球层）：D3 语音助手启用只保证「长按唤起的会话」可用，
  // 不因此把喊名监听（麦克风常驻）也拉起来——关悬浮球的老用户不应凭空开始耗麦克风流
  const wakeOn = ballLayerOn && cfg.listen && !wakeBlocked && (asrReady || wsWakeOk || vadOk);
  // 重试信号：设置页「重试」按钮 bump → 唤醒循环立即重建（清熔断/换通道）
  const retrySeq = useWakeDiag((s) => s.retrySeq);
  const onWake = useCallback(
    (task: string | null) => {
      setSessionMsg('');
      if (task) {
        appendTurnRef.current('user', task); // 一句话直达：先记进对话流再路由
        setSessionOpen(true);
        void routeUtterance(task);
      } else {
        // 只喊了名字 → 应一声（新会话问候，播完自动开录），等继续说
        openSession({ greet: true });
      }
    },
    [routeUtterance, openSession],
  );
  const canListen = useCallback(() => canAgentWakeListen(sessionOpenRef.current, agentRunningRef.current), []);
  // enabled 只随总启用态启停；锁屏/通话/会话打开等暂停条件由 canListen 每轮动态判断
  useAgentWakeLoop({ enabled: wakeOn, name: cfg.name, canListen, onWake, retrySignal: retrySeq });

  // ---- 悬浮球拖拽（framer-motion，吸边 + 位置记忆） ----
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => readBallPos());
  const dragMovedRef = useRef(false);

  const persistPos = useCallback((p: { x: number; y: number }) => {
    try {
      window.localStorage.setItem(POS_KEY, JSON.stringify(p));
    } catch {
      /* 存储不可用仅本次会话生效 */
    }
  }, []);

  const onDragEnd = (info: { offset: { x: number; y: number } }) => {
    const lr = layerRef.current?.getBoundingClientRect();
    const base = pos ?? { x: BALL_EDGE, y: 0 };
    if (!lr || lr.width < BALL_SIZE || lr.height < BALL_SIZE) return;
    // y：上下留 6px 安全边；x：按球心在中线左侧/右侧吸附对应用边
    const yRange = lr.height - BALL_BOTTOM - BALL_SIZE - BALL_EDGE;
    const ny = clamp(base.y + info.offset.y, -yRange, yRange);
    const centerX = lr.width - BALL_SIZE + base.x + info.offset.x + BALL_SIZE / 2;
    const nx = centerX < lr.width / 2 ? -(lr.width - BALL_SIZE - BALL_EDGE) : BALL_EDGE;
    const next = { x: nx, y: ny };
    setPos(next);
    persistPos(next);
  };

  // v2.6 记忆位置夹回视口：挂载/窗口（预览壳）尺寸变化时把记忆的拖拽位置 clamp 进
  // 当前可视区——换窗口/换设备后球绝不半出屏（机主截图：球剪在右缘）；onDragEnd 吸边语义不变
  useEffect(() => {
    const clampIntoView = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const lr = layerRef.current?.getBoundingClientRect();
        if (!lr || lr.width < BALL_SIZE || lr.height < BALL_SIZE) return prev;
        const yRange = Math.max(0, lr.height - BALL_BOTTOM - BALL_SIZE - BALL_EDGE);
        const next = {
          x: clamp(prev.x, -(lr.width - BALL_SIZE - BALL_EDGE), BALL_EDGE),
          y: clamp(prev.y, -yRange, yRange),
        };
        if (next.x === prev.x && next.y === prev.y) return prev;
        return next;
      });
    };
    clampIntoView();
    window.addEventListener('resize', clampIntoView);
    return () => window.removeEventListener('resize', clampIntoView);
  }, []);

  // ---- 动作 ----
  // v4.9.8 小鲸鲸桌宠：点按随机动作（挥手/害羞/跳舞/游泳/干饭/鼓脸/坐边晃腿/抱抱/wink/喷水/
  // 小跑/看书/委屈）先演完，再开语音会话；双击翻滚；长按摸头（不触发原功能）；抓住左右甩会晕
  // v4.9.15 语音助手球独立样式（机主令「语音助手悬浮球可以独自选择悬浮球样式」）：
  // 台词源跟语音球自己的 voiceBallStyle 走（角色娘台词各自性格出）
  const pet = useBallPet({ styleId: () => useSettings.getState().voiceBallStyle });
  const origTimer = useRef<number>(0);

  // 桌宠状态联动：思考干活（LLM 请求中）/ 等你提问（会话开着且没在思考）/ 做完啦庆祝
  const wasThinkingRef = useRef(false);
  useEffect(() => {
    const st = useWhalePet.getState();
    if (thinking) {
      wasThinkingRef.current = true;
      st.setPetState('thinking');
    } else if (wasThinkingRef.current) {
      // 刚干完活：蹦跳庆祝 ~3s 后回到会话语境（会话还开着就继续等你提问）
      wasThinkingRef.current = false;
      st.setPetState('celebrating');
      window.setTimeout(() => {
        const cur = useWhalePet.getState();
        if (cur.state === 'idle') cur.setPetState(sessionOpenRef.current ? 'waitingQuestion' : 'idle');
      }, 3200);
    } else if (sessionOpen) {
      st.setPetState('waitingQuestion');
    } else if (st.state !== 'idle' && st.state !== 'sleeping' && st.state !== 'dizzy') {
      st.setPetState('idle');
    }
  }, [thinking, sessionOpen]);
  const openFromBall = useCallback(() => {
    clearFollowup(); // 手动开会话：不处于追问模式
    openSession({ greet: true });
    // 唤醒监听被熔断时点球给出可见原因（此前只藏设置页，用户不知道喊名为何没反应）
    const blocked = useAgentVoice.getState().wakeBlocked;
    if (blocked) setSessionMsg(blocked);
  }, [clearFollowup, openSession]);

  const toggleMic = useCallback(() => {
    bumpFollowup();
    // 手动接管：退出自动续听循环（下一轮回复播报完按开关重新续听）
    autoListenRef.current = false;
    noHearStreakRef.current = 0;
    setAutoListenUi(false);
    if (recRef.current.phase === 'recording' || recRef.current.phase === 'starting') {
      recRef.current.stop();
      return;
    }
    if (speaking) {
      stopSpeaking(); // 播报中点麦克风：先打断 TTS 再开录（barge-in 的手动同义路径）
      setSpeaking(false);
    }
    if (recRef.current.phase === 'idle' && !thinking) recRef.current.start();
  }, [bumpFollowup, speaking, thinking]);

  const clearTranscript = useCallback(() => {
    setTurns([]);
    turnIdRef.current = 0;
    setSessionMsg('已清空对话');
  }, []);

  // ---- 调试口（验完保留，供浏览器 E2E/真机排查连续对话状态机与 barge-in 建流/释流）----
  // window.__ballDebug：每次渲染同步快照；bargeRms 可写自定义阈值（检测循环每帧读取，
  // 这里只兜底初始化不覆盖用户设置）；bargeFire() 可无麦模拟一次打断（stopSpeaking+开录）
  useEffect(() => {
    const w = window as Window & { __ballDebug?: Record<string, unknown> };
    const d = (w.__ballDebug ??= {});
    d.sessionOpen = sessionOpen;
    d.thinking = thinking;
    d.speaking = speaking;
    d.recPhase = rec.phase;
    d.autoListen = autoListenRef.current;
    d.noHearStreak = noHearStreakRef.current;
    d.resumeCount = resumeCountRef.current;
    d.bargeArmed = bargeRef.current.armed;
    d.bargeTriggered = bargeRef.current.triggered;
    d.bargeLastRms = bargeRef.current.lastRms;
    if (typeof d.bargeRms !== 'number') d.bargeRms = BARGE_RMS;
    d.bargeFire = () => fireBargeIn();
  });

  if (!layerOn) return null;

  const recBusy = rec.phase === 'starting' || rec.phase === 'recording';
  const showWave = recBusy && rec.levels.length > 0;
  // 光球四态：说话 > 思考 > 监听 > 待机呼吸（同套暖色板，只换亮度/节奏）
  const orbState: OrbState = speaking ? 'speaking' : thinking ? 'thinking' : recBusy ? 'listening' : 'breath';
  const orb = ORB_STATES[orbState];
  /** 转写流单行：录音/识别中显示 Web Speech 实时增量文本（无麦环境为空，不打扰） */
  const liveText = (recBusy || rec.phase === 'recognizing') && rec.partial ? rec.partial : '';

  return (
    <div
      ref={layerRef}
      className="pointer-events-none absolute inset-0 z-[57]"
      style={{ visibility: visible || sessionOpen ? 'visible' : 'hidden' }}
      data-testid="agent-voice-layer"
      data-agent-voice-layer=""
      data-suppress-edge-gesture
    >
      {/* 本组件专用动画/滚动条样式（类名唯一，不外泄） */}
      <style>{`@keyframes agentVoiceSpin{to{transform:rotate(360deg)}}@keyframes agentVoiceBreath{0%,100%{transform:scale(1);opacity:.7}50%{transform:scale(1.05);opacity:1}}.ph-voice-scroll{scrollbar-width:none;-ms-overflow-style:none}.ph-voice-scroll::-webkit-scrollbar{display:none}`}</style>

      {/* Agent 运行状态探针（dynamic 拉起 agent-ui → web-agent；纯副作用不渲染内容） */}
      <AgentRunningProbe onChange={onRunningChange} />

      {/* ================= 全屏语音会话（Siri 式；D3：底部上浮入场 + 四态光球 + 转写流 + 结果卡片） ================= */}
      <AnimatePresence>
        {sessionOpen ? (
          <motion.div
            key="agent-voice-session"
            initial={{ opacity: 0, y: 56 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 32 }}
            transition={{ duration: 0.26, ease: [0.32, 0.72, 0, 1] }}
            role="dialog"
            aria-label="语音助手会话"
            data-testid="agent-voice-session"
            data-bleed=""
            className="pointer-events-auto absolute inset-0 z-[1] flex flex-col overflow-hidden bg-black/85 backdrop-blur-2xl"
            onPointerDown={bumpFollowup}
          >
            {/* 关闭（左上；v4.9.13 与底部键盘托盘同一套玻璃质感） */}
            <button
              type="button"
              aria-label="关闭语音会话"
              onClick={closeSession}
              data-testid="agent-voice-close"
              className="absolute left-4 top-[52px] z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.09] text-white/85 ring-1 ring-white/[0.12] backdrop-blur-xl transition-all duration-200 active:scale-95 active:bg-white/[0.16] active:ring-white/[0.22]"
            >
              <X className="h-[19px] w-[19px]" strokeWidth={2.1} />
            </button>

            {/* Siri 光球（D3 四态：呼吸/监听/思考/说话——同套暖色板，亮度/节奏随状态变化；
                环境柔光呼吸 + 盘内慢旋柔化极光盘 + 白芯，无硬边） */}
            <div className="pointer-events-none absolute left-1/2 top-[108px] h-[92px] w-[92px] -translate-x-1/2" aria-hidden="true">
              {/* 环境柔光（随状态呼吸；监听/说话更亮更快） */}
              <div
                className="absolute -inset-4 rounded-full blur-xl"
                style={{
                  background: ORB_CONIC,
                  opacity: orb.glowOpacity,
                  animation: `agentVoiceBreath ${orb.breathSec}s ease-in-out infinite`,
                }}
              />
              {/* 主体：圆盘内慢旋 aurora（blur 柔化，无硬边；思考时旋得最快） */}
              <div className="absolute inset-0 overflow-hidden rounded-full ring-1 ring-white/10">
                <div
                  className="absolute -inset-[30%]"
                  style={{ background: ORB_CONIC, filter: 'blur(16px)', opacity: 0.8, animation: `agentVoiceSpin ${orb.spinSec}s linear infinite` }}
                />
                {/* 中心白芯（通透感） */}
                <div
                  className="absolute inset-[18%] rounded-full"
                  style={{ background: 'radial-gradient(closest-side, rgba(255,255,255,0.5), rgba(255,255,255,0.08) 62%, transparent)' }}
                />
                {/* 顶部内高光（玻璃质感） */}
                <div className="absolute inset-0 rounded-full" style={{ background: 'radial-gradient(120% 70% at 50% 0%, rgba(255,255,255,0.16), transparent 55%)' }} />
              </div>
            </div>

            {/* 助手名牌（光球正下方，Siri 呼出后的身份标识） */}
            <div className="pointer-events-none absolute inset-x-0 top-[210px] flex flex-col items-center" aria-hidden="true">
              <span className="text-[15px] font-medium tracking-wide text-white/85" data-testid="agent-voice-name">
                {cfg.name || '小灵'}
              </span>
            </div>

            {/* 转写流（单行流式：录音/识别中实时显示 Web Speech 增量文本；识别完成落对话流） */}
            <div className="pointer-events-none absolute inset-x-6 top-[236px] flex h-[22px] items-center justify-center" aria-live="polite">
              {liveText ? (
                <span className="max-w-full truncate text-[13.5px] leading-[22px] text-white/70" data-testid="agent-voice-live-text">
                  {liveText}
                </span>
              ) : null}
            </div>

            {/* 对话流（用户右侧气泡 / 助手左侧文本 + 指令结果卡片，Siri 式） */}
            <div
              ref={transcriptRef}
              className="ph-voice-scroll absolute inset-x-5 bottom-[118px] top-[262px] flex flex-col gap-3.5 overflow-y-auto"
              data-testid="agent-voice-transcript"
            >
              {turns.length === 0 && !sessionMsg ? (
                <div className="mt-2 text-center text-[14px] leading-relaxed text-white/40">
                  说点什么，或直接下达任务
                </div>
              ) : null}
              {turns.map((t) =>
                t.role === 'user' ? (
                  <div
                    key={t.id}
                    className="bub-force-break ml-auto max-w-[82%] whitespace-pre-wrap rounded-[22px] rounded-br-md bg-white/15 px-4 py-2.5 text-[15px] leading-relaxed text-white"
                  >
                    {t.text}
                  </div>
                ) : (
                  <div key={t.id} className="mr-auto max-w-[88%]">
                    {/* D3 指令结果卡片（如「已打开 天气」；淡入出现） */}
                    {t.card ? (
                      <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.28, ease: 'easeOut' }}
                        role="status"
                        data-testid="agent-voice-card"
                        className="mb-2 rounded-[18px] bg-white/[0.08] px-4 py-3 ring-1 ring-white/12 backdrop-blur-md"
                      >
                        <p className="text-[13px] font-semibold tracking-wide text-white/90">{t.card.title}</p>
                        {t.card.detail ? <p className="mt-1 truncate text-[12px] leading-[16px] text-white/60">{t.card.detail}</p> : null}
                      </motion.div>
                    ) : null}
                    {t.text ? (
                      <p className="whitespace-pre-wrap text-[15.5px] leading-[1.7] text-white/95">{t.text}</p>
                    ) : null}
                  </div>
                ),
              )}
              {/* 追问模式提示（C4） */}
              {followup ? (
                <div className="mx-auto rounded-full bg-white/10 px-3.5 py-1.5 text-[12px] text-white/60" role="status" data-testid="agent-voice-followup-hint">
                  可直接继续说 · {Math.max(1, Math.ceil(followupLeft / 1000))}s
                </div>
              ) : null}
            </div>

            {/* 状态行（波形 / 识别中 / 思考中 / 朗读中 / 提示） */}
            <div className="pointer-events-none absolute inset-x-0 bottom-[92px] flex h-6 items-center justify-center gap-2" aria-live="polite">
              {showWave ? (
                <span className="flex h-5 items-center gap-[3px]" aria-hidden="true">
                  {rec.levels.slice(-16).map((v, i) => (
                    <span key={`${i}-${rec.levels.length}`} style={{ height: `${Math.max(4, v * 18)}px` }} className="w-[3px] rounded-full bg-white/85" />
                  ))}
                </span>
              ) : rec.phase === 'recognizing' ? (
                <span className="flex items-center gap-1.5 text-[12.5px] text-white/65">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> 识别中…
                </span>
              ) : thinking ? (
                <span className="flex items-center gap-1.5 text-[12.5px] text-white/65">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> 思考中…
                </span>
              ) : speaking ? (
                <span className="flex items-center gap-1 text-[12.5px] text-white/65" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <span
                      key={i}
                      className="w-[3px] rounded-full bg-white/70"
                      style={{ height: '12px', animation: `agentVoiceBreath ${0.9 + i * 0.18}s ease-in-out infinite` }}
                    />
                  ))}
                  <span className="ml-1">正在说…</span>
                </span>
              ) : sessionMsg ? (
                <span className="max-w-[86%] truncate text-[12.5px] text-white/60" role="status" data-testid="agent-voice-msg">
                  {sessionMsg}
                </span>
              ) : recBusy ? (
                <span className="text-[12.5px] text-white/55">{autoListenUi ? '聆听中…' : '请说出任务或想聊的…'}</span>
              ) : null}
            </div>

            {/* 底部输入栏（+ 清空 / 输入框 / 麦克风——iOS Siri 同布局）。
                v4.9.13 机主令「打字键盘再美化（合理）」：磨砂键盘托盘（顶部发丝线 +
                深色磨砂底）把输入区从背景里拎出来；输入胶囊/两侧按钮统一玻璃质感 +
                细描边 + 焦点增亮，图标改线条风（细笔画），录音红保留（功能性色） */}
            <form
              className="absolute inset-x-0 bottom-0 z-10 flex items-center gap-2.5 border-t border-white/[0.07] bg-black/25 px-4 pb-[20px] pt-3.5 backdrop-blur-2xl"
              onSubmit={(e) => {
                e.preventDefault();
                const t = inputDraft.trim();
                if (!t) return;
                setInputDraft('');
                void routeUtterance(t);
              }}
            >
              <button
                type="button"
                aria-label="清空对话"
                onClick={clearTranscript}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.09] text-white/85 ring-1 ring-white/[0.12] backdrop-blur-xl transition-all duration-200 active:scale-95 active:bg-white/[0.16] active:ring-white/[0.22]"
              >
                <Plus className="h-[19px] w-[19px]" strokeWidth={2.1} />
              </button>
              <input
                ref={assistantInputRef}
                value={inputDraft}
                onChange={(e) => setInputDraft(e.target.value)}
                placeholder={cfg.name ? `问${cfg.name}点什么，或直接下达任务` : '问点什么，或直接下达任务'}
                aria-label="问点什么，或直接下达任务（麦克风不可用时的文字输入）"
                data-testid="agent-voice-input"
                className="h-11 min-w-0 flex-1 rounded-[22px] bg-white/[0.09] px-[18px] text-[15px] text-white outline-none ring-1 ring-white/[0.12] backdrop-blur-xl transition-all duration-200 selection:bg-white/25 placeholder:text-white/35 focus:bg-white/[0.13] focus:ring-white/30"
              />
              <button
                type="button"
                aria-label={recBusy ? '停止录音' : '开始录音'}
                onClick={toggleMic}
                disabled={thinking}
                data-testid="agent-voice-mic"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition-all duration-200 active:scale-95 disabled:opacity-40 ${
                  recBusy
                    ? 'bg-[#FF453A] shadow-[0_6px_20px_rgba(255,69,58,0.50)] ring-1 ring-white/25'
                    : 'bg-white/[0.09] ring-1 ring-white/[0.12] backdrop-blur-xl active:bg-white/[0.16] active:ring-white/[0.22]'
                }`}
              >
                {recBusy ? <Square className="h-[15px] w-[15px] fill-current" strokeWidth={2.2} /> : <Mic className="h-[19px] w-[19px]" strokeWidth={2.1} />}
              </button>
            </form>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* ================= 悬浮球（v1.9.42 白色简约，可拖动吸边） =================
          设计语言：纯白磨砂玻璃圆片（白底微透 + 柔和落影 + 深色细线麦克风），
          极简不抢镜。无边框无光环无红点——任何附加装饰都已删除（机主指定：
          删透明边框；唤醒暂停等原因点球时以会话消息提示，见 openFromBall） */}
      <motion.button
        type="button"
        aria-label="语音助手（拖动移位，点按说话）"
        drag
        dragConstraints={layerRef}
        dragElastic={0.12}
        dragMomentum={false}
        whileTap={{ scale: 0.92 }}
        onPointerDown={(e) => {
          dragMovedRef.current = false;
          pet.onPointerDown(e);
        }}
        onPointerUp={(e) => {
          // 点按/双击：小鲸鲸先做动作（手势里双击=翻滚），再开语音会话；长按摸头不触发原功能
          if (!dragMovedRef.current) {
            if (pet.onPointerUp(true, e)) {
              window.clearTimeout(origTimer.current);
              origTimer.current = window.setTimeout(openFromBall, 540);
            }
          } else {
            pet.onPointerUp(false, e);
          }
        }}
        onDrag={(_e, info) => {
          if (Math.abs(info.offset.x) > TAP_SLOP || Math.abs(info.offset.y) > TAP_SLOP) dragMovedRef.current = true;
          pet.onDragMove(info);
        }}
        onDragEnd={(_e, info) => {
          pet.onDragEnd();
          onDragEnd(info);
        }}
        animate={pos ? { x: pos.x, y: pos.y } : undefined}
        transition={{ duration: 0.16 }}
        style={{ bottom: BALL_BOTTOM, visibility: ballLayerOn && !sessionOpen && !ballSuppressed ? 'visible' : 'hidden' }}
        className="pointer-events-auto absolute right-0 flex h-[38px] w-[38px] touch-none select-none items-center justify-center rounded-full"
        data-testid="agent-voice-ball"
      >
        {/* v4.9.8 小鲸鲸桌宠：全局状态（思考/等你提问/庆祝/睡觉/甩晕）+ 本球点按动作 +
            待机呼吸摇摆/眨眼/碎碎念/视线跟随；v4.9.16 场景联动（耳机/键盘/书本/充电睡觉）。
            v4.9.15 语音助手球独立样式：球身用 voiceBallStyle（与全局样式互不影响）；
            v4.9.16 头顶样式胶囊已删（机主令「语音助手上面不要显示全部样式」）——样式在设置里选 */}
        <VoiceBallSkin face={pet.face} action={pet.action} ballSize={BALL_SIZE} />
      </motion.button>
    </div>
  );
}
