/**
 * 人设一致性校验器（v3.7 · 机主令「校验器增加人设一致性检查」）：
 * 角色发言中自称/被提及的性别与人设字段冲突 → 拦截重生成。
 *
 * 病根：群聊多成员互聊时模型偶尔把男角色演成女生（自称「人家/本仙女/姐」等），
 * 或女角色用男性自称（「老子/爷/哥们」）。提示词铁律（persona-immutable）是第一道防线，
 * 这里是第二道：产出文本的机械校验——命中冲突词且与人设性别相反 → 判定冲突。
 *
 * 口径（宁可漏报不可误报——「兄弟们」这类泛称呼男女都在用，不算冲突）：
 * - 男角色（gender 含「男」）出现女性自称/口癖：人家、本仙女、本公主、老娘、姐们儿、
 *   小女子、姐自称（「姐今天」「姐就不」）、姐姐我、妹妹我、我是女生/女孩/女孩子等；
 * - 女角色（gender 含「女」）出现男性自称：老子、爷（自称）、哥们、兄弟自称（「兄弟我」）、
 *   我是男生/男人等；
 * - gender 未知/非男女 → 恒不冲突（零误报兜底）。
 */

/** 女性自称/口癖（男角色出现即冲突） */
const FEMALE_SELF_RE =
  /人家(?!的|都|是|说|家)|本仙女|本公主|本女王|老娘|姐们儿|小女子|(?:^|[^你我他她它])姐(?!姐|们|弟|妹)(?:今天|刚才|就是|不|还|都|要|先|来|给)|姐姐我|妹妹我|我是(?:个)?(?:女生|女孩|女孩子|妹子|小仙女)|人家是(?:个)?(?:女生|女孩子)|人家是女(?:的|孩)/;

/** 男性自称/口癖（女角色出现即冲突） */
const MALE_SELF_RE =
  /老子(?!子)|(?:^|[^你我他她它])爷(?!爷|们|俩|的)(?:今天|刚才|就是|不|还|都|要|先|来|给)?|哥们儿?|兄弟我|我是(?:个)?(?:男生|男人|爷们)|咱爷们|爷傲娇/;

/** 人设性别归一：'男' | '女' | null（未知/其他） */
export function personaGenderOf(gender?: string | null): 'male' | 'female' | null {
  const g = typeof gender === 'string' ? gender.trim() : '';
  if (!g) return null;
  if (g.includes('男') || /^(m|male)$/i.test(g)) return 'male';
  if (g.includes('女') || /^(f|female|fm)$/i.test(g)) return 'female';
  return null;
}

/**
 * 检查一段角色发言是否与人设性别冲突（自称性别词 vs 人设字段相反）。
 * 返回 true = 冲突（调用方拦截/重生成）；false = 无冲突。
 * 性别未知恒 false；空文本恒 false。
 */
export function genderConflictsWithPersona(text: string, gender?: string | null): boolean {
  const g = personaGenderOf(gender);
  if (!g) return false;
  const t = String(text || '');
  if (!t.trim()) return false;
  if (g === 'male') return FEMALE_SELF_RE.test(t);
  return MALE_SELF_RE.test(t);
}
