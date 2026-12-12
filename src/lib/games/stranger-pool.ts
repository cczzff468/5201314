/**
 * 游戏 AI 路人池（客户端版，v4.9.47）：
 * 「和 AI 玩的也能匹配 AI，AI 联系人不够的话」——单机开局 / 多人房间拉 AI 时，
 * 用户自己的 AI 角色联系人不足（或一个都没有），从这池子里随机补位成牌友/跳友。
 * 与服务端 lib/server/game-core.ts STRANGER_POOL 同一套人设（客户端不能 import 服务端模块，
 * 这里是等价副本，改人设时两边同步）。
 */
export interface StrangerProfile {
  name: string;
  persona: string;
  expressStyle: string;
  occupation: string;
}

export const GAME_STRANGER_POOL: StrangerProfile[] = [
  { name: '阿星', persona: '网吧认识的游戏搭子，性格开朗爱开玩笑，牌品好输了也不恼', expressStyle: '简短口语，偶尔玩梗', occupation: '游戏搭子' },
  { name: '老铁', persona: '东北来出差的老哥，豪爽实在，喜欢称兄道弟', expressStyle: '东北味，爱说老铁/整挺好', occupation: '出差老哥' },
  { name: '小鹿', persona: '大学生，晚上宿舍开黑，游戏里话不多但出手果断', expressStyle: '偶尔蹦一句，多用表情词', occupation: '大学生' },
  { name: '半糖', persona: '奶茶店上班的姑娘，围观高手直播学的打法，胜负心不强', expressStyle: '软妹语气，爱用哈哈', occupation: '奶茶店店员' },
  { name: '大熊', persona: '健身房认识的壮哥，打牌慢半拍但记性极好', expressStyle: '嗓门大，爱发语音样子的大字', occupation: '健身教练' },
  { name: '落日', persona: '夜猫子自由职业者，斗地主十年老玩家', expressStyle: '淡定，喜欢说稳了', occupation: '自由职业者' },
  { name: '阿豪', persona: '烧烤店老板，收摊后打两把放松', expressStyle: '市井热心肠，爱催出牌', occupation: '烧烤店老板' },
  { name: '浮生', persona: '图书馆管理员，安静但暗藏胜负欲', expressStyle: '文绉绉偶尔冒成语', occupation: '图书馆管理员' },
];

/** 随机挑 n 个路人（排除指定名字，避免和已上桌重名） */
export function pickStrangers(n: number, excludeNames: string[] = []): StrangerProfile[] {
  const used = new Set(excludeNames);
  const out: StrangerProfile[] = [];
  const pool = [...GAME_STRANGER_POOL];
  while (out.length < n && pool.length > 0) {
    const i = Math.floor(Math.random() * pool.length);
    const p = pool.splice(i, 1)[0];
    if (!used.has(p.name)) {
      out.push(p);
      used.add(p.name);
    }
  }
  // 池子不够（理论 n ≤ 8 不会发生）：循环复用
  while (out.length < n) {
    const p = GAME_STRANGER_POOL[out.length % GAME_STRANGER_POOL.length];
    out.push({ ...p, name: `${p.name}${Math.floor(Math.random() * 90) + 10}` });
  }
  return out;
}
