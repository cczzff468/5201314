/**
 * 真心话大冒险·情侣版（v4.9.65）共享库：轮次状态 + 官方题库（LLM 失败/无 AI 出题人
 * 时的服务端兜底）+ 放弃惩罚 + AI 作答回落语。
 *
 * 玩法：转盘同时决定「谁 + 真心话/大冒险」；房里有 AI 成员时随机一位 AI 当出题人
 * （归属人浏览器按人设 LLM 生成更走心的题，超时/失败回落官方题库）；被抽中的真人
 * 在答题卡作答、AI 按人设作答；放弃 → 惩罚。全过程写房间聊天（gameSysMsg）——
 * 「聊天里就能玩」。
 */

export interface TdLogEntry {
  rowId: string;
  qType: 'truth' | 'dare';
  question: string;
  /** 出题 AI 的成员行 id（null=官方题库） */
  askerRowId: string | null;
  answer: string;
  skipped: boolean;
  at: number;
}

export interface TdState {
  /** idle=可转盘；asking=题已出等作答 */
  phase: 'idle' | 'asking';
  /** 每转一次 +1（前端转盘动画/AI 守卫键的唯一序） */
  turnSeq: number;
  targetRowId: string | null;
  qType: 'truth' | 'dare' | null;
  askerRowId: string | null;
  question: string;
  /** 出题人 LLM 升级过题（true=不再允许覆盖） */
  qUpgraded: boolean;
  log: TdLogEntry[];
}

export function initTdState(): TdState {
  return { phase: 'idle', turnSeq: 0, targetRowId: null, qType: null, askerRowId: null, question: '', qUpgraded: false, log: [] };
}

/** 官方真心话题库（情侣向：回忆/偏好/小秘密/当下心情，避免查户口式枯燥） */
export const TD_TRUTH_BANK: string[] = [
  '第一次见到我时，你心里第一句吐槽是什么？',
  '说出一个你偷偷改过、但我一直没发现的习惯。',
  '你觉得我们之间最像电影的一幕是哪次？',
  '最近一次因为我偷笑是什么时候？',
  '如果只能保留我的一种技能，你留哪个？',
  '你手机里最舍不得删的和我有关的东西是什么？',
  '我做过哪件小事让你意外感动了很久？',
  '吵架时你心里最常出现但没说出口的那句话？',
  '你觉得我最性感的瞬间是什么时候？',
  '我们第一次约会你在路上想了什么？',
  '我哪个表情包风格最戳你笑点？',
  '说出一个你希望我改掉的小毛病（真心话不能赖账）。',
  '你理想中和我的十年后是什么画面？',
  '哪一首歌一响你就想起我？',
  '你有没有假装没看见我的消息过？为什么？',
  '我做的哪道菜/买的哪个东西你其实不喜欢但没说？',
  '你觉得我最不了解你的一面是什么？',
  '我们之间你最想重来一次的瞬间？',
  '如果用三个词形容你眼里的我，是哪三个？',
  '你偷偷羡慕过我们身边哪对的状态吗？',
  '你最怕我生气的点是什么？',
  '说出一件你从来没告诉过我的小事。',
  '我送的东西里你最喜欢的其实是什么？',
  '你有没有在朋友面前炫耀过我？说的哪句？',
  '深夜一个人的时候，你偶尔会想我什么？',
];

/** 官方大冒险题库（情侣向：软萌/整活/肢体小动作，全部可远程完成） */
export const TD_DARE_BANK: string[] = [
  '用你最肉麻的语气对我说一句晚安，发语音也行。',
  '模仿我平时说话的语气，来一段经典三连。',
  '立刻唱一句你觉得最适合我们俩的歌。',
  '用表情包拼出我们的一次约会，发到这个房间。',
  '给对方起一个今天限定的外号，要用它叫我三次。',
  '写一句土味情话，必须带上今天的日期。',
  '学一种动物叫声，让我们猜是什么。',
  '把手机相册里第五张照片形容出来（不能发图）。',
  '用戏精腔念一遍「宝，我今天去输液了」。',
  '说出我们之间你最想再去一次的地方，并安排一个日期。',
  '发一段 10 秒的舞蹈，动作自选，不许划水。',
  '用普通话、方言、悄悄话各说一遍「我喜欢你」。',
  '夸我三句，不许重复用词。',
  '讲一个我们之间你最想拍成短片的故事，60 字内讲完。',
  '模仿一位明星宣布我们要结婚的语气。',
  '给我点一杯你觉得最适合我今天心情的饮品并解释原因。',
  '把你的锁屏壁纸形容出来，让大家评价。',
  '立刻给对方发一个 15 秒的亲亲语音。',
  '用四个表情符号总结你这个星期。',
  '站起来原地转三圈，转完说一句祝福我们的话。',
];

/** 放弃的惩罚（服务端随机挑一条写进记录；软萌向） */
export const TD_PENALTIES: string[] = [
  '唱一句《孤勇者》跑调版',
  '对着屏幕比心并说「今晚我洗碗」',
  '发一个 15 秒土味情话语音',
  '学猫叫三声',
  '夸在场每个人一句（不许重样）',
  '下次约会你请客',
  '给对方写一句藏头诗（就现在）',
  '用最嗲的语气说「哥哥/姐姐我错了」',
  '深蹲十个并数出声',
  '把你的输入法首屏截图发出来',
];

/** AI 被抽中但 LLM 挂了时的作答回落（保持人设感不冷场） */
export const TD_AI_ANSWER_FALLBACKS: string[] = [
  '这题嘛…先卖个关子，下次当面告诉你~',
  '哎呀被你问到了，答案当然是最喜欢你这一点！',
  '让我想想…嗯，答案和你有关。',
  '这个问题我要保守秘密，但可以透露：和你有关~',
  '答就答！反正答案你肯定爱听~',
];

export function pickFromBank(list: string[], avoid?: string): string {
  const pool = avoid ? list.filter((q) => q !== avoid) : list;
  const src = pool.length > 0 ? pool : list;
  return src[Math.floor(Math.random() * src.length)];
}

/** 转盘目标：优先不与上次相同（人数 ≥2 时） */
export function pickTdTarget(rows: Array<{ id: string }>, lastId: string | null): string {
  if (rows.length === 0) return '';
  const pool = lastId && rows.length > 1 ? rows.filter((r) => r.id !== lastId) : rows;
  const src = pool.length > 0 ? pool : rows;
  return src[Math.floor(Math.random() * src.length)].id;
}
