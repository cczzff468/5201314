/** 五子棋 AI 难度档（单人挑战可选；联机 AI 代跑用 medium） */
export type GmLevel = 'easy' | 'medium' | 'hard';

export const GM_LEVEL_NAMES: Record<GmLevel, string> = {
  easy: '简单',
  medium: '中等',
  hard: '困难',
};
