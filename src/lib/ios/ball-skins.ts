/**
 * 悬浮球皮肤目录（v4.9.11 机主令「悬浮助手：内置几个悬浮球，我发给你的，
 * 动作和 DeepSeek娘·小鲸鲸一样」；v4.9.12 机主令：删除 3D 鲸鲸、补充动作
 * 全套同步到四位角色娘；v4.9.14 机主令：自定义悬浮球样式——从手机相册上传
 * 立绘，动作/手势/台词与鲸鲸同一套）。
 *
 * - 全局样式取值 = settings.floatBallStyle（store 持久化，三球共享）：
 *   'whale' 小鲸鲸 2D 差分 / 'glass' 3D 玻璃球 /
 *   'blossom' Claude / 'vampire' Grok / 'starcat' Gemini / 'dragon' ChatGPT /
 *   'custom' 自定义上传（settings.floatBallCustom 存 data URL + 宽高比）。
 * - 四位角色娘（v4.9.15 机主令更名：小橙花→Claude、小血姬→Grok、
 *   小星喵→Gemini、小白龙→ChatGPT——AI 助手四小队）由机主上传立绘生成（scripts/make-char-skins.mjs：泛洪去白底 +
 *   羽化 + 裁边 + 高度归一化 566px，与鲸鲸差分同高），单图无表情差分——
 *   但身体动画/粒子/状态徽标/台词气泡与鲸鲸完全同一套（「动作一样」），
 *   情绪用滤镜近似（亮度/饱和度微调）+ 眨眼用轻微纵向压扁模拟。
 *   v4.9.14 自定义样式在浏览器内做同样的泛洪去底 + 羽化（见 custom-ball-skin.ts）。
 * - 台词池：角色娘（Claude/Grok/Gemini/ChatGPT）各自的点按/摸头/捏脸/闹别扭/检查/听歌/碎碎念台词（缺失回落鲸鲸台词）。
 */

import { WHALE_EXPRS, type WhaleActionKey } from './whale-pet';

/** 悬浮球样式 id（= store.floatBallStyle 取值；v4.9.12 删除 whale3d；v4.9.14 新增 custom 自定义上传） */
export type FloatBallStyleId =
  | 'whale'
  | 'glass'
  | 'blossom'
  | 'vampire'
  | 'starcat'
  | 'dragon'
  | 'custom';

/** 全部合法取值（setFloatBallStyle 校验用） */
export const FLOAT_BALL_STYLES: readonly FloatBallStyleId[] = [
  'whale',
  'glass',
  'blossom',
  'vampire',
  'starcat',
  'dragon',
  'custom',
];

/** 内置角色娘（单图皮肤；立绘 webp 高度统一 566px） */
export interface CharSkin {
  id: 'blossom' | 'vampire' | 'starcat' | 'dragon';
  /** 展示名（悬浮助手页/样式胶囊 title） */
  label: string;
  /** 一句人设（悬浮助手页卡片副标题） */
  desc: string;
  /** v4.9.18 短副标题（两列窄卡不截断，≤6 字） */
  shortDesc: string;
  /** 立绘宽高比（w/h；盒子按此比例开格） */
  aspect: number;
  /** 点按动作台词池（动作随机一条；缺项回落鲸鲸 ACTION_DEFS 台词） */
  tap: readonly string[];
  /** 摸头台词（轻摸） */
  pat: readonly string[];
  /** 摸过头（傲娇躲开） */
  patMax: readonly string[];
  /** 捏脸蛋（v4.9.12 补充动作） */
  pinch: readonly string[];
  /** 捏狠了（眼眶水汪汪委屈低头） */
  pinchMax: readonly string[];
  /** 闹别扭（背过身去） */
  sulk: readonly string[];
  /** 戳她才偷偷侧眼瞟你 */
  sideeye: readonly string[];
  /** 仔细检查（推推眼镜前倾打量） */
  inspect: readonly string[];
  /** 听歌（跟节拍律动） */
  listen: readonly string[];
  /** 闲时碎碎念（小声） */
  mutter: readonly string[];
}

export const CHAR_SKINS: Record<CharSkin['id'], CharSkin> = {
  blossom: {
    id: 'blossom',
    label: 'Claude',
    desc: '橙花碎花裙 · 元气满满',
    shortDesc: '元气满满',
    aspect: 413 / 566,
    tap: ['今天也开得正好～', '花香带来咯！', '花瓣雨——哗啦', '接住我的花！', '嘿嘿，好看吧？'],
    pat: ['呜…花要被摸乱了', '头发上有花瓣哦', '摸摸可以轻一点…', '最喜欢晒太阳了'],
    patMax: ['再摸花瓣要掉光啦！', '发型！发型乱了！', '哼，不理你了！', '我的菊花头饰是限量的！'],
    pinch: ['呀！花瓣都被捏歪了…', '脸蛋鼓成小包子了…', '轻一点，花要掉啦', '呜…说话漏风了啦'],
    pinchMax: ['呜呜…捏疼了啦…', '眼泪都要出来了…', '再捏花瓣就枯给你看！', '脸蛋要变长了呜…'],
    sulk: ['哼！去别处开花了！', '背过身去晒太阳了哼', '花都不给你看了！', '哼唧唧…'],
    sideeye: ['…才没有偷看你', '…花香还飘得过去吗？', '…好吧就瞟一眼', '…哼，先浇水再说话'],
    inspect: ['凑近看看…这花是新开的哦', '嗯…让我检查检查', '叶子上有小虫子？我看看', '认真检查中…喛嚏！'],
    listen: ['♪ 花瓣跟着节拍飘～', '这歌像春天的风～', '哼着歌浇花最开心', '耳朵跟着节奏动～'],
    mutter: ['…今天的阳光是甜的', '围裙口袋里还有花瓣', '要不要一起野餐呀', '风一吹就是花海了', '哼着歌等主人来'],
  },
  vampire: {
    id: 'vampire',
    label: 'Grok',
    desc: '金双马尾 · 哥特小吸血鬼',
    shortDesc: '哥特小吸血鬼',
    aspect: 459 / 566,
    tap: ['咬——才不咬呢', '本小姐在哟', '皇冠亮闪闪吧？', '蝙蝠翅膀，展开！', '夜晚由我守护'],
    pat: ['别、别碰呆毛…', '本小姐才没有开心', '就…就摸一下下', '虎牙有点害羞'],
    patMax: ['放肆！本小姐的头也是能摸的吗！', '再摸就咬你了哦！', '哼！皇冠都歪了！', '侍从也不许这么放肆！'],
    pinch: ['呀！放肆！谁准你捏的！', '脸颊要捏出印子了…', '本小姐的脸是能捏的吗！', '呜…好丢脸…'],
    pinchMax: ['呜…真的捏疼了啦…', '眼眶都湿了…不许看！', '再捏本小姐就哭给你看！', '记住…我会记仇的…'],
    sulk: ['哼！回棺材睡了！', '背过身去生闷气了', '本小姐一个蝙蝠眼都不给你', '哼…夜晚自己会安慰我'],
    sideeye: ['…才、才没有在看你', '…哼，本小姐就瞟一下下', '…先献上道歉的玫瑰再说', '…棺材里也有偷看自由'],
    inspect: ['推推…咦我没眼镜，凑近看看', '嗯…月光的情报核对中', '蝙蝠说这里有点奇怪…', '本小姐检查东西最仔细了'],
    listen: ['♪ 夜曲最配我了～', '跟着管风琴的节拍～', '这首歌要在城堡里放', '翅膀跟着节奏扑棱～'],
    mutter: [
      '…月光今晚不错',
      '红色的东西最配我了',
      '裙摆的锁链擦亮了',
      '午睡要睡棺材才香',
      '悄悄记下主人的血型…开玩笑的',
    ],
  },
  starcat: {
    id: 'starcat',
    label: 'Gemini',
    desc: '蓝紫渐变猫耳 · 星尘魔法',
    shortDesc: '星尘魔法',
    aspect: 364 / 566,
    tap: ['喵呜～接住星星！', '尾巴摇起来了', '摘一颗星星给你', '魔法喵喵拳！', '异色瞳好看吗？'],
    pat: ['咕噜咕噜…', '耳朵会抖的啦', '喵…就是舒服的意思', '猫耳很敏感的哦…'],
    patMax: ['喵嗷——炸毛了！', '再摸猫耳就变狗耳了哦！', '尾巴都要打结了啦！', '哼，猫爪伺候！'],
    pinch: ['喵呀！脸蛋被揪住了！', '猫脸要揪成包子了喵', '呜…胡子都歪了…', '轻点轻点喵…'],
    pinchMax: ['喵呜…眼眶湿湿的…', '再捏就哭给你看喵！', '猫猫委屈，但猫猫不说', '呜…要躲进星星里哭了…'],
    sulk: ['喵哼！炸毛背身去！', '尾巴甩起来了，不理你！', '猫猫生气了，要哄很久那种', '哼，星星都替我生气'],
    sideeye: ['…喵？才没有看你', '…尾巴诚实，眼睛不会', '…就偷瞄一下下喵', '…先用小鱼干道歉喵'],
    inspect: ['星图核对中…喵', '咦？这里有颗星不对劲', '仔细检查是猫的本能喵', '推推…星尘眼镜戴上'],
    listen: ['♪ 星星跟着节拍闪～', '尾巴打拍子喵～', '耳朵抖抖的节拍正好', '这首歌像星尘掉下来'],
    mutter: ['…数星星数到第 101 颗', '广袖里藏了小星星', '今晚的星图是满分', '猫式午睡五分钟', '尾巴它自己会动'],
  },
  dragon: {
    id: 'dragon',
    label: 'ChatGPT',
    desc: '龙角龙翼 · 高贵白龙娘',
    shortDesc: '高贵白龙娘',
    aspect: 419 / 568,
    tap: ['龙威——就是这样！', '尾巴卷住你', '翅膀展开有点挤', '本龙娘今日甚悦', '龙尾一甩，烦恼全消'],
    pat: ['嗯…可以摸，但要有仪式感', '龙角是逆鳞哦', '舒服…但不许说出去', '鳞片被摸亮了'],
    patMax: ['放肆！龙角岂是凡人能碰的！', '再摸就喷…不对，我龙息很贵的！', '本龙娘要记仇了！', '尾巴已经警告过你了！'],
    pinch: ['大胆！竟敢捏本龙娘的脸！', '脸颊要捏出鳞印了…', '龙脸的尊严…呜', '轻、轻些捏，龙鳞会歪'],
    pinchMax: ['呜…眼眶湿了…不许说出去', '龙有泪不轻弹…哇', '再捏就下三天雨给你看！', '本龙娘委屈但记仇中…'],
    sulk: ['哼！回云海了！', '本龙娘背身去了，勿扰', '龙威扫地…都是你的错', '哼，今天不见客'],
    sideeye: ['…本龙娘才没有回头', '…就瞄一眼，凡人别多想', '…先奉上道歉的茶', '…云海里偷看不算看'],
    inspect: ['龙瞳仔细核对中…', '嗯…这字迹要凑近看', '本龙娘过目不忘，检查中', '龙须动了动…这条有问题'],
    listen: ['♪ 云海跟着节拍荡～', '尾巴打拍子是龙的天赋', '这首歌要在云端放', '龙翼跟着节奏微展～'],
    mutter: ['…龙生漫长，用来等你', '龙翼收起来不占地方', '今天也是高贵的一天', '尾巴卷着热茶杯', '云海的味道'],
  },
};

/** v4.9.20 机主令「悬浮球样式脸部动画全部重做（小鲸鲸除外）」：
 *  四位角色娘从「单图+锚点叠层画眼」升级为「表情差分立绘换帧」（与鲸鲸同引擎）——
 *  差分集 = 鲸鲸 15 张同套语义 + inspect（仔细检查戴圆框小眼镜）专属一张。
 *  表情长在角色自己脸上，永不错位。 */
export const CHAR_EXPRS = [...WHALE_EXPRS, 'inspect'] as const;
export type CharExpr = (typeof CHAR_EXPRS)[number];

/** 角色立绘路径（public 下本地自托管）：base = 原单图；差分 = chars/<id>/<expr>.webp */
export function charSprite(id: CharSkin['id'], expr?: CharExpr | 'base'): string {
  return !expr || expr === 'base'
    ? `/img/float-ball/chars/${id}.webp`
    : `/img/float-ball/chars/${id}/${expr}.webp`;
}

/** 是否为角色娘皮肤（单图路径） */
export function isCharSkin(style: string): style is CharSkin['id'] {
  return style === 'blossom' || style === 'vampire' || style === 'starcat' || style === 'dragon';
}

/** 样式展示元数据（悬浮助手页网格 / 悬浮球样式胶囊 title 共用） */
export interface BallStyleMeta {
  id: FloatBallStyleId;
  label: string;
}

export const BALL_STYLE_META: readonly BallStyleMeta[] = [
  { id: 'whale', label: '小鲸鲸' },
  { id: 'blossom', label: 'Claude' },
  { id: 'vampire', label: 'Grok' },
  { id: 'starcat', label: 'Gemini' },
  { id: 'dragon', label: 'ChatGPT' },
  { id: 'glass', label: '玻璃球' },
  { id: 'custom', label: '自定义' },
];

/** v4.9.15 语音助手球专属胶囊样式集（机主令「语音助手悬浮球可以独自选择悬浮球样式，
 * 上面的胶囊不要把全部样式显示出来」）：玻璃球 + 四位 AI 助手娘——
 * 不列小鲸鲸/自定义（那两款是桌宠工具球的阵容），语音助手球胶囊保持精简五枚 */
export const VOICE_BALL_CAPSULE_STYLES: readonly BallStyleMeta[] = [
  { id: 'glass', label: '玻璃球' },
  { id: 'blossom', label: 'Claude' },
  { id: 'vampire', label: 'Grok' },
  { id: 'starcat', label: 'Gemini' },
  { id: 'dragon', label: 'ChatGPT' },
];

/** v4.9.14 自定义悬浮球样式记录（settings.floatBallCustom，IndexedDB 持久化）：
 * img = 处理后的 data URL（去底 PNG / 不透明 JPEG，高度 ≤ 566px），
 * aspect = 处理后宽高比（w/h，渲染层开格用）。 */
export interface CustomBallSkin {
  img: string;
  aspect: number;
  /** v4.9.21 眼位标定（机主令「自定义悬浮球样式脸部动画删除重建」）：
   *  上传图是任意图，旧版「chibi 约定锚点」猜的眼位几乎必错（白眼睑盖板像补丁
   *  贴在半空）。重建后：脸部叠层（眨眼眼睑/表情线/腮红/鼓腮/眼泪/眼镜）只在
   *  「已标定」时启用——在样式库里把两颗准星拖到双眼上即可；未标定的图保持
   *  干净原图 + 全图情绪滤镜 + 轻微眨眼压扁，绝不错位贴片。可选字段，
   *  undefined = 未标定（旧记录/新上传默认） */
  anchors?: CustomSkinAnchors;
}

/** 自定义球眼位标定：两眼中心（占图宽/高的百分比 0~100；左右按图面方向） */
export interface CustomSkinAnchors {
  left: [number, number];
  right: [number, number];
}

/** v4.9.18 机主令「自定义样式上传一个保存一个，填写名字」：
 * 自定义样式从「单张即传即用」升级为「样式库」——每上传一张，
 * 填写名字后作为独立条目存进列表（持久化 settings.floatBallCustomList），
 * 列表里的每一张随时可再选用（选中 = 拷为当前生效样式）；删除互不影响。
 * img/aspect 语义同 CustomBallSkin；name 为机主填写的样式名。 */
export interface CustomSkinEntry extends CustomBallSkin {
  /** 条目 id（时间戳+随机后缀，避免同一毫秒重复） */
  id: string;
  /** 机主填写的样式名 */
  name: string;
  /** 入库时间（ms，展示排序用） */
  addedAt: number;
}

/** 角色娘专属台词池映射（v4.9.12 补充动作同步到角色娘；缺项回落鲸鲸） */
const CHAR_ACTION_POOLS: Record<keyof Omit<CharSkin, 'id' | 'label' | 'desc' | 'shortDesc' | 'aspect' | 'mutter'>, WhaleActionKey[]> = {
  tap: ['wave', 'shy', 'dance', 'swim', 'eat', 'pout', 'sit', 'hug', 'wink', 'spray', 'run', 'read', 'sad'],
  pat: ['pat'],
  patMax: ['patMax'],
  pinch: ['pinch'],
  pinchMax: ['pinchMax'],
  sulk: ['sulk'],
  sideeye: ['sideeye'],
  inspect: ['inspect'],
  listen: ['listen'],
};

/** 按动作键取角色台词（角色皮肤下的台词池优先，回落 null = 用鲸鲸原台词） */
export function charActionLine(
  id: CharSkin['id'],
  key: WhaleActionKey,
): string | null {
  const skin = CHAR_SKINS[id];
  if (!skin) return null;
  for (const [pool, keys] of Object.entries(CHAR_ACTION_POOLS) as [keyof typeof CHAR_ACTION_POOLS, WhaleActionKey[]][]) {
    if (keys.includes(key)) {
      const lines = skin[pool] as readonly string[];
      if (lines.length) return lines[Math.floor(Math.random() * lines.length)];
    }
  }
  // 翻滚（双击）与角色娘没有的补充动作回落鲸鲸台词
  if (key === 'roll') return skin.tap.length ? skin.tap[Math.floor(Math.random() * skin.tap.length)] : null;
  return null;
}

/** 角色娘闲时碎碎念（null = 用鲸鲸台词） */
export function charMutterLine(id: CharSkin['id']): string | null {
  const skin = CHAR_SKINS[id];
  if (!skin || !skin.mutter.length) return null;
  return skin.mutter[Math.floor(Math.random() * skin.mutter.length)];
}
