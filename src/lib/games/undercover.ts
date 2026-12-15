/**
 * 谁是卧底（v4.9.70 新游戏）共享库：词对库 + 阶段时限 + 轮次状态 + 计票判定。
 *
 * 玩法（服务端权威状态机，见 /api/online/game 的 uc* handlers）：
 *  ① deal 阶段：开局系统随机挑一组近似词对（避开 usedPairs 最近 16 组），随机 1 人为卧底
 *     （成员 ≥7 人时 2 个卧底）——卧底拿 b 词、其余拿 a 词。词只下发本人（redact 机制
 *     完全参考你画我猜的「candidates 只下发画者」：room 视图 uc.wordForMe 只填自己那一份，
 *     AI 归属人另发 myAiWords——归属人代跑描述/投票要喂 TA 的词与身份）。
 *  ② describe 阶段：按座位序轮流描述，每人 25s 一句话（≤40 字、不能包含自己的词——
 *     服务端 ucContainsWord 判定即拒；「过」也可以）。全员描述完自动进 vote。
 *  ③ vote 阶段：全员投票 20s，每人 1 票（不能投自己、不能投已出局者）；得票最多者出局，
 *     平票 → 本轮无人出局；全员弃票 → 也进下一轮。谁投了谁全员公开可见（经典玩法）。
 *  ④ reveal 阶段：出局揭晓 10s——是卧底 → 平民阵营赢；不是 → 进下一轮 describe（出局者
 *     不再参与）。3 轮没揪出卧底 → 卧底赢。
 *  ⑤ 计分：平民赢所有存活平民 +3；卧底赢每个存活卧底 +5（直接累加 member.score）。
 *  看门狗：全部走 dgTimeup 同款模式（客户端到点 POST ucTimeup，服务端验 phaseAt 幂等推进）。
 */

/** 官方词对库（情侣/日常近似词对；a=平民词，b=卧底词——相近但不同，描述才有迷惑性） */
export const UC_PAIRS: Array<{ a: string; b: string }> = [
  { a: '奶茶', b: '咖啡' },
  { a: '口红', b: '眉笔' },
  { a: '猫', b: '狗' },
  { a: '火锅', b: '烤肉' },
  { a: '拥抱', b: '牵手' },
  { a: '电影', b: '电视剧' },
  { a: '结婚', b: '订婚' },
  { a: '裙子', b: '大衣' },
  { a: '西瓜', b: '哈密瓜' },
  { a: '篮球', b: '排球' },
  { a: '玫瑰', b: '康乃馨' },
  { a: '香水', b: '护手霜' },
  { a: '地铁', b: '公交' },
  { a: '高铁', b: '飞机' },
  { a: '蛋糕', b: '面包' },
  { a: '雪碧', b: '可乐' },
  { a: '苹果', b: '梨' },
  { a: '睫毛膏', b: '眼线笔' },
  { a: '戒指', b: '项链' },
  { a: '日记', b: '备忘录' },
  { a: '闹钟', b: '手表' },
  { a: '雨伞', b: '遮阳伞' },
  { a: '袜子', b: '拖鞋' },
  { a: '书包', b: '行李箱' },
  { a: '吉他', b: '尤克里里' },
  { a: '滑雪', b: '滑冰' },
  { a: '婚礼', b: '求婚' },
  { a: '情书', b: '贺卡' },
  { a: '生日', b: '纪念日' },
  { a: '外卖', b: '堂食' },
  { a: '熬夜', b: '失眠' },
  { a: '窗帘', b: '百叶窗' },
  { a: '沙发', b: '躺椅' },
  { a: '番茄酱', b: '沙拉酱' },
  { a: '熊猫', b: '小熊猫' },
  { a: '月饼', b: '汤圆' },
  { a: '番茄', b: '圣女果' },
  { a: '医生', b: '护士' },
  { a: '大海', b: '湖泊' },
];

/** 各阶段时限（秒）：deal 发词过渡 5s 自动进 describe；describe 单人 25s（超时替 TA 记
 *  「（想了一会儿没说出口）」轮下一位）——v4.9.71 机主令整段描述预算 150s（UC_DESC_TOTAL_SECONDS，
 *  预算耗尽没说的这轮不说了，直接进讨论）；discuss 讨论 150s（v4.9.71 新阶段：描述完
 *  给 150 秒自由讨论，AI 按人设记忆上下文参与）；vote 20s（超时未投算弃票）；reveal 10s
 *  自动开下一轮；over 终局不计时（房间此时已 ended，看门狗不武装）。 */
export const UC_PHASE_SECONDS: Record<UcPhase, number> = { deal: 5, describe: 25, discuss: 150, vote: 20, reveal: 10, over: 3600 };

/** v4.9.71 整段描述阶段总预算（秒）：机主令「一人一句描述，时间 150 秒」——
 *  快桌全员说完提前进讨论；慢桌到点没说的这轮不说了，直接进讨论。 */
export const UC_DESC_TOTAL_SECONDS = 150;

export type UcPhase = 'deal' | 'describe' | 'discuss' | 'vote' | 'reveal' | 'over';
/** 座位身份：normal=平民（拿 a 词）/ undercover=卧底（拿 b 词）/ blank=白板（v4.9.71 新增：
 *  不发词，听着大家的描述含糊带过，谁都不投 TA 就赢了心跳） */
export type UcRole = 'normal' | 'undercover' | 'blank';
/** 终局胜负阵营 */
export type UcWinner = 'civilians' | 'undercover';

/** v4.9.71 大厅人数配置（机主令「可以设置平民卧底白板多少个」） */
export interface UcSetupCfg {
  civilians: number;
  undercover: number;
  blanks: number;
  /** 自定义词对（选词配置=自定义时填；空=随机词库） */
  wordA?: string;
  wordB?: string;
  /** v4.9.74 自定义词池（机主令「选词配置是你写几个词语，然后随机词语」）：
   *  写几个词（空格/逗号/顿号/换行隔开），每局从词池里随机抽两个不同的当词对 */
  wordPool?: string;
}

/** 词池解析：空格/逗号/顿号/分号/换行切词，去重去空，单个词≤12字，最多 60 个（返回顺序保留） */
export function parseUcWordPool(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of String(raw ?? '').split(/[\s,，、;；\n\r\t]+/)) {
    const t = w.trim().slice(0, 12);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 60) break;
  }
  return out;
}

/** v4.9.74 从词池随机抽两个不同的词当词对（a=平民词，b=卧底词；池里不到 2 个返回 null） */
export function ucPairFromPool(raw: string): { a: string; b: string } | null {
  const pool = parseUcWordPool(raw);
  if (pool.length < 2) return null;
  const i = Math.floor(Math.random() * pool.length);
  let j = Math.floor(Math.random() * (pool.length - 1));
  if (j >= i) j += 1;
  return { a: pool[i], b: pool[j] };
}

/** 服务端权威状态（stateJson 全量存；词不下发视图——按 assignments + pairIdx 现算） */
export interface UcState {
  phase: UcPhase;
  round: number;
  /** UC_PAIRS 下标（本局词对；自定义词对时 -1） */
  pairIdx: number;
  /** v4.9.71 自定义词对（选词配置=自定义时用；随机时 null） */
  customPair: { a: string; b: string } | null;
  /** v4.9.74 自定义词池原文（再来一局从它续抽随机词对） */
  wordPool: string;
  /** v4.9.71 大厅人数配置快照（开局带进状态，再来一局照它重开） */
  ucCfg: { civilians: number; undercover: number; blanks: number } | null;
  /** rowId → 身份（normal/undercover/blank）；中途退房者保留记录（不复活，照常判身份） */
  assignments: Record<string, UcRole>;
  /** 当前描述者在存活座位表（按座位序）里的下标 */
  speakerIdx: number;
  /** v4.9.71 本段描述阶段开始时刻（ms，150s 总预算基准；每次进 describe 刷新） */
  descAt: number;
  /** 本局全部描述流水（跨轮保留，视图截尾下发） */
  descriptions: Array<{ rowId: string; text: string; round: number }>;
  /** 本轮投票：rowId → 投给谁（每轮进入 vote 时清空） */
  votes: Record<string, { to: string }>;
  /** 已出局成员（投票出局 + 中途退房，都不再参与） */
  outRowIds: string[];
  /** 本次揭晓的出局者（null=平票/弃票无人出局）+ TA 是不是卧底（reveal 卡展示用） */
  revealOutRowId: string | null;
  revealIsUndercover: boolean | null;
  winner: UcWinner | null;
  /** 全局守卫键：任何状态推进 +1（客户端看门狗/动画去重的唯一依据） */
  turnSeq: number;
  /** 本阶段开始的时刻（ms，客户端倒计时用；与 dg.phaseAt 同款口径） */
  phaseAt: number;
  /** 最近用过的词对下标（去重，最多记 16 组） */
  usedPairs: number[];
}

/** 下发视图（room.uc；完全参考 dg 的个性化下发：词/身份只填本人 + 归属我的 AI 那几份） */
export interface UcView {
  phase: UcPhase;
  round: number;
  /** 我的座位词（只有我的视图非空；deal 起就能看到） */
  wordForMe: string | null;
  /** 我的身份（normal/undercover；对局中只属于我） */
  myRole: UcRole | null;
  /** 我归属的 AI 的词（代跑描述用：rowId → 词） */
  myAiWords: Record<string, string>;
  /** 我归属的 AI 的身份（卧底 AI 描述要混淆视听） */
  myAiRoles: Record<string, UcRole>;
  /** describe 阶段当前该谁描述（其余阶段 null） */
  speakerRowId: string | null;
  /** 描述流水（全员可见，截尾 60 条） */
  descriptions: Array<{ rowId: string; text: string; round: number }>;
  /** v4.9.71 本段描述阶段开始时刻（客户端 150s 总预算倒计时用） */
  descAt: number | null;
  /** 本轮投票（全员公开：rowId → 投给谁） */
  votes: Record<string, string>;
  /** 已出局成员 */
  outRowIds: string[];
  /** 本次揭晓出局者 + 是否卧底（reveal 卡） */
  revealOutRowId: string | null;
  revealIsUndercover: boolean | null;
  /** 终局词对全貌（仅 phase='over' 下发） */
  pairWords: { a: string; b: string } | null;
  /** 终局全员身份（仅 phase='over' 下发） */
  allRoles: Record<string, UcRole> | null;
  /** v4.9.71 终局全员词（机主令「赢了输了以后头像上面会显示每个人的词」：仅 over 下发，
   *  rowId → TA 拿到的词；白板发空串） */
  allWords: Record<string, string> | null;
  winner: UcWinner | null;
  turnSeq: number;
  phaseAt: number;
  /** v4.9.71 等待房下发大厅配置（对局中 null）：平民/卧底/白板人数 */
  setup: { civilians: number; undercover: number; blanks: number } | null;
  /** v4.9.71 等待房下发自定义词对（选词配置=自定义且填全时非空） */
  setupWordA: string;
  setupWordB: string;
  /** v4.9.74 等待房下发自定义词池原文（机主令「写几个词，每局随机抽两个」） */
  setupWordPool: string;
}

export function initUcState(): UcState {
  return {
    phase: 'deal',
    round: 1,
    pairIdx: -1,
    customPair: null,
    wordPool: '',
    ucCfg: null,
    assignments: {},
    speakerIdx: 0,
    descAt: 0,
    descriptions: [],
    votes: {},
    outRowIds: [],
    revealOutRowId: null,
    revealIsUndercover: null,
    winner: null,
    turnSeq: 1,
    phaseAt: Date.now(),
    usedPairs: [],
  };
}

/** 描述归一：去空白/标点、小写（与 dgNormalize 同款口径） */
export function ucNormalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[，。、！？…～·,.!?;:'"“”‘’()（）\[\]【】\s]/g, '');
}

/** 描述含原词判定：去空格标点后包含即拒（服务端 ucDescribe 校验 + 客户端 AI 发言自查共用） */
export function ucContainsWord(text: string, word: string): boolean {
  const t = ucNormalize(text);
  const w = ucNormalize(word);
  return !!w && t.includes(w);
}

/** 计票：返回 { max=最高票数, outRowId=唯一最高者（平票/零票 → null 本轮无人出局） } */
export function ucTally(votes: Record<string, { to: string } | undefined>): { max: number; outRowId: string | null } {
  const counts = new Map<string, number>();
  for (const v of Object.values(votes)) {
    if (!v?.to) continue;
    counts.set(v.to, (counts.get(v.to) ?? 0) + 1);
  }
  let max = 0;
  let top: string | null = null;
  let tie = false;
  for (const [id, c] of counts) {
    if (c > max) { max = c; top = id; tie = false; }
    else if (c === max) tie = true;
  }
  if (max === 0 || !top || tie) return { max: 0, outRowId: null };
  return { max, outRowId: top };
}

/** 描述轮推进：还有下一位 → speakerIdx+1 返回 false；全员说完 → 返回 true（该进 vote） */
export function ucNextSpeaker(st: UcState, aliveRowIds: string[]): boolean {
  if (st.speakerIdx + 1 >= aliveRowIds.length) return true;
  st.speakerIdx += 1;
  return false;
}

/** 挑词对：避开 usedPairs 最近 16 组（全用光就重置再来）；返回 UC_PAIRS 下标 */
export function ucPickPair(usedPairs: number[]): number {
  const seen = new Set(usedPairs.slice(-16));
  const pool = UC_PAIRS.map((_, i) => i).filter((i) => !seen.has(i));
  const idxPool = pool.length > 0 ? pool : UC_PAIRS.map((_, i) => i);
  return idxPool[Math.floor(Math.random() * idxPool.length)];
}

/** 开局发词：v4.9.71 可配（机主令「可以设置平民卧底白板多少个」+「选词配置可以随机也可以
 *  自定义」）——卧底/白板人数来自大厅配置（越界自动夹回合法域），词对用自定义或随机词库；
 *  写 assignments（前 undercover 个=卧底，接着 blanks 个=白板，其余平民）并记账 usedPairs。 */
export function ucDeal(
  st: UcState,
  rowIds: string[],
  opts: { undercover?: number; blanks?: number; customPair?: { a: string; b: string } | null } = {},
): void {
  const custom = opts.customPair && opts.customPair.a && opts.customPair.b
    ? { a: opts.customPair.a.slice(0, 12), b: opts.customPair.b.slice(0, 12) }
    : null;
  if (custom) {
    st.customPair = custom;
    st.pairIdx = -1;
  } else {
    st.customPair = null;
    st.pairIdx = ucPickPair(st.usedPairs);
    st.usedPairs.push(st.pairIdx);
    if (st.usedPairs.length > 16) st.usedPairs = st.usedPairs.slice(-16);
  }
  const pool = [...rowIds];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  // 越界夹回：至少留 2 个平民（卧底 ≤ 总-2）；白板不挤占平民的底线（平民 ≥ 2）
  const fallbackUc = rowIds.length >= 7 ? 2 : 1;
  let undercoverCount = Math.max(1, Math.min(opts.undercover ?? fallbackUc, rowIds.length - 2));
  let blankCount = Math.max(0, Math.min(opts.blanks ?? 0, rowIds.length - undercoverCount - 2));
  if (rowIds.length - undercoverCount - blankCount < 2) {
    // 极小桌面（3 人配白板等）：先砍白板保平民
    blankCount = Math.max(0, rowIds.length - undercoverCount - 2);
    if (rowIds.length - undercoverCount - blankCount < 2) undercoverCount = Math.max(1, rowIds.length - blankCount - 2);
  }
  const assignments: Record<string, UcRole> = {};
  for (let i = 0; i < rowIds.length; i++) {
    assignments[pool[i]] = i < undercoverCount ? 'undercover' : i < undercoverCount + blankCount ? 'blank' : 'normal';
  }
  st.assignments = assignments;
}

/** 某成员拿到的词（pairIdx + 身份现算；白板/没发到词的座位返回 ''；自定义词对优先） */
export function ucWordFor(pairIdx: number, role: UcRole | undefined, customPair?: { a: string; b: string } | null): string {
  if (!role || role === 'blank') return '';
  if (customPair) return role === 'undercover' ? customPair.b : customPair.a;
  const pair = UC_PAIRS[pairIdx];
  if (!pair) return '';
  return role === 'undercover' ? pair.b : pair.a;
}
