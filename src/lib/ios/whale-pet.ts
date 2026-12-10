/**
 * 小鲸鲸桌宠状态机（v4.9.8 机主令「变成桌宠：眨眼/生气/坐下/转圈/思考/打盹…」）。
 *
 * 全局状态（同一时刻所有小鲸鲸共享——她们是同一个 DeepSeek娘）：
 * - idle            空闲待机（呼吸浮动+缓慢摇摆+随机眨眼+碎碎念小动作）
 * - thinking        思考干活（加速浮动+波浪嘴+冒泡泡+汗珠，语音球 LLM 请求中触发）
 * - waitingQuestion 等你提问（蓝色问号标+歪头+眼巴巴看着你，语音会话开着且没在思考）
 * - waitingApproval 等待确认（红色感叹号+O型嘴；接口已留，触发方后续接审批弹窗）
 * - celebrating     做完啦庆祝（蹦跳三下+笑眼+星星爱心，瞬态 ~3s 自动回 idle）
 * - error           出错炸毛（XX眼+高频抖动+橙色叉号，瞬态 ~3.6s）
 * - sleeping        打盹（久等没消息：闭眼+深呼吸+画面变暗+Zzz；任何互动即醒）
 * - dizzy           被甩晕（@@眼+晕乎乎歪着飘，瞬态 ~2.6s，抓住左右甩触发）
 *
 * 表情/姿态差分立绘（public/img/float-ball/whale/<expr>.webp，内容高度统一归一化，
 * 换帧零抖动）：base/blink/happy/angry/dizzy/xx/shy/sad/think/oh/wink/eat/read/hug/sit。
 *
 * 消费方：FloatBallSkin.tsx（渲染器 + useBallPet 交互手势）；agent-voice-ball.tsx
 * （thinking/waitingQuestion/celebrating 真实联动）。
 */

import { create } from 'zustand';

/** 小鲸鲸表情/姿态差分（= 精灵文件名） */
export const WHALE_EXPRS = [
  'base',
  'blink',
  'happy',
  'angry',
  'dizzy',
  'xx',
  'shy',
  'sad',
  'think',
  'oh',
  'wink',
  'eat',
  'read',
  'hug',
  'sit',
] as const;
export type WhaleExpr = (typeof WHALE_EXPRS)[number];

/** 差分精灵路径（public 下本地自托管） */
export function whaleSprite(expr: WhaleExpr): string {
  return `/img/float-ball/whale/${expr}.webp`;
}

/** 桌宠全局状态 */
export type WhalePetState =
  | 'idle'
  | 'thinking'
  | 'waitingQuestion'
  | 'waitingApproval'
  | 'celebrating'
  | 'error'
  | 'sleeping'
  | 'dizzy';

/** 状态 → 表情差分映射（眨眼由渲染器叠加） */
export const WHALE_STATE_EXPR: Record<WhalePetState, WhaleExpr> = {
  idle: 'base',
  thinking: 'think',
  waitingQuestion: 'base',
  waitingApproval: 'oh',
  celebrating: 'happy',
  error: 'xx',
  sleeping: 'blink',
  dizzy: 'dizzy',
};

/** 瞬态状态（到时自动回 idle；其余为持续态直到被显式切走） */
const TRANSIENT_MS: Partial<Record<WhalePetState, number>> = {
  celebrating: 3000,
  error: 3600,
  dizzy: 2600,
};

/** 打盹判定：持续 idle 且无任何活动超过此时长（ms） */
export const WHALE_SLEEP_AFTER_MS = 170_000;

interface WhalePetStore {
  state: WhalePetState;
  /** 最近一次活动（互动/思考/来消息都算）——打盹调度的依据 */
  lastActivity: number;
  /** 切换状态（瞬态到时自动回 idle；切进非瞬态会清掉未到时的瞬态回退） */
  setPetState: (s: WhalePetState) => void;
  /** 记一次活动（打盹中则立即醒来） */
  noteActivity: () => void;
}

let revertTimer: number | null = 0;

export const useWhalePet = create<WhalePetStore>((set, get) => ({
  state: 'idle',
  lastActivity: Date.now(),
  setPetState: (s) => {
    if (revertTimer) {
      window.clearTimeout(revertTimer);
      revertTimer = 0;
    }
    set({ state: s, lastActivity: Date.now() });
    const ms = TRANSIENT_MS[s];
    if (ms) {
      revertTimer = window.setTimeout(() => {
        revertTimer = 0;
        // 只在还停在同一瞬态时回 idle（期间被切走就不抢）
        if (useWhalePet.getState().state === s) useWhalePet.setState({ state: 'idle' });
      }, ms);
    }
  },
  noteActivity: () => {
    if (useWhalePet.getState().state === 'sleeping') set({ state: 'idle' });
    set({ lastActivity: Date.now() });
  },
}));

// 开发环境暴露调试句柄（端到端验证状态动画用；生产构建自动消失）
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  (window as unknown as Record<string, unknown>).__whalePet = useWhalePet;
}

/** 点按/手势触发的互动动作（渲染器里定义动画/台词，这里只有键）。
 *  v4.9.12 机主令补充动作：pinch/pinchMax（捏脸蛋/捏狠了委屈低头）、
 *  sulk/sideeye（闹别扭背过身/戳她偷偷侧眼瞟你）、inspect（推推圆眼镜
 *  仔细检查）、listen（听歌跟节拍律动）。 */
export type WhaleActionKey =
  | 'wave'
  | 'shy'
  | 'dance'
  | 'swim'
  | 'eat'
  | 'pout'
  | 'sit'
  | 'hug'
  | 'wink'
  | 'spray'
  | 'run'
  | 'read'
  | 'sad'
  | 'roll'
  | 'pat'
  | 'patMax'
  | 'pinch'
  | 'pinchMax'
  | 'sulk'
  | 'sideeye'
  | 'inspect'
  | 'listen';

/** 台词池 */
export const WHALE_LINES = {
  /** 摸头（轻摸：眯眼+脸红+爱心） */
  pat: ['摸摸头…', '嘿嘿…', '头发要乱啦', '最喜欢摸摸了', '再摸一下下…'],
  /** 摸过头（傲娇躲开） */
  patMax: ['再摸呆毛要扁啦！', '够了够了！呆毛要歪了', '哼，不理你了！', '呆毛是限量的！'],
  /** 双击翻滚 */
  roll: ['转圈圈～', '呼——一圈！', '尾巴啪嗒！'],
  /** 被甩晕 */
  dizzy: ['晕乎乎…', '游不直了啦…', '天旋地转…'],
  /** 闲时碎碎念（小声） */
  mutter: [
    '…今天也要开心地过',
    '深海的水压刚刚好',
    '主人在忙什么呢…',
    '尾巴尾巴，摇一下',
    '呆毛自己会动哦',
    '围裙上的小鲸鱼是我姐妹',
    '悄悄记下这一刻…',
    '海面今天也很平静吧',
  ],
  /** 打哈欠 */
  yawn: ['呜哇…困困', '哈～欠…', '有点想睡了…'],
  /** 啃小零食 */
  snack: ['嚼嚼嚼…', '咔嚓咔嚓…', '小零食时间！'],
  /** 捏脸蛋（脸颊被揪起来、鼓鼓的） */
  pinch: ['呀！别捏脸蛋…', '脸被揪起来啦…', '鼓鼓的…说话都漏风', '轻、轻一点捏…'],
  /** 捏狠了（眼眶水汪汪委屈低头） */
  pinchMax: ['呜…捏疼了啦…', '眼眶都湿了…', '再捏要哭给你看！', '脸要被捏长了呜呜…'],
  /** 闹别扭（扭头背对着你，呆毛耷拉） */
  sulk: ['哼！不理你了！', '背过去生气气～', '呆毛都耷拉了…', '哼，谁要理你呀…'],
  /** 戳她才偷偷侧眼瞟你（闹别扭时戳一下触发） */
  sideeye: ['…才没有偷偷看你', '…就瞟一眼，一眼哦', '…你先道歉我再转回来', '…有没有想我？才不说'],
  /** 仔细检查（推推圆眼镜，身体微微前倾打量） */
  inspect: ['嗯…让我仔细看看', '推推眼镜…这条是重点', '字有点小…凑近看看', '检查！认真检查中…'],
  /** 听歌（跟节拍轻轻晃身体、尾巴打拍子） */
  listen: ['♪ 跟着节拍摇～', '这歌好听！尾巴打拍子～', '耳朵竖起来听～', '噔噔咚～噔噔咚～'],
  /** 用尾鳍挠挠后脑勺（闲时） */
  scratch: ['后脑勺有点痒…', '用尾巴挠挠…舒服', '尾巴比手好用～'],
  /** 偷偷探头（闲时：从屏幕边缘冒出来又缩回去） */
  peek: ['（偷偷探头…）', '被发现了吗…', '（缩回去…）', '就看一下下…'],
  /** 伸懒腰（看书看累了） */
  stretch: ['伸个懒腰～', '脖子酸了…唔哇', '哈～舒展～'],
} as const;
