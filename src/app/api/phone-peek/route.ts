import { NextRequest, NextResponse } from 'next/server';
import { completeWithFallback, extractUpstreamConfig, readJsonBody } from '@/lib/server-llm';
import { extractPeekJson, normalizePeekPartial, PEEK_APP_HINTS, PEEK_SECTIONS, type PeekSection } from '@/lib/phone-peek';

export const runtime = 'nodejs';

/**
 * 「查手机」内容包生成（v4.9.77 新 App 的后端；v4.9.78 机主令「主界面有的 APP，
 * AI 手机里面都要有」新增 apps 段——按 AppId 懒生成通用卡片）。
 *
 * 前端把「TA 的人设（buildPersonaSystemPrompt 组装的全套人设文本）+ 机主名字 +
 * 双方最近真实聊天行 + 记忆召回块 + 本次要生成/刷新的 sections」发给本接口，
 * 由 LLM 产出 TA 手机里的内容 JSON（设备/备注/与亲友的聊天/朋友圈/相册/
 * 备忘录/日历/最近播放/短信/通话记录 + apps 段各 App 卡片），前端归一化后按联系人缓存展示。
 *
 * 「换一批」：sections 只传要刷新的段——system 里只要求输出这些字段，其余由前端
 * 保留旧值（本接口无状态，天然支持分段刷新）。
 *
 * apps 段：请求带 appTargets（AppId 列表，≤6 个）——system 按 PEEK_APP_HINTS
 * 逐 App 拼内容要求，前端把生成结果按 key 并进 pack.apps。
 *
 * v4.9.81：X 论坛/美团/淘宝从 apps 通用卡片升级为专门 section（forum/meituan/taobao），
 * PEEK_APP_HINTS 里的旧条目保留只为兼容旧缓存回落。
 *
 * 请求：{ config?, charName, persona?, ownerName?, history?: string[], memories?,
 *         sections?: string[], appTargets?: string[] }
 * 响应：{ pack: Partial<PeekPack> } / { error }
 *
 * v4.9.81 新增专门段（机主令「根据人设记忆上下文生成」）：forum（TA平时刷的帖子）/
 * meituan（订单）/taobao（订单与购物车）/wallet（微信钱包零钱与明细）/playlists（音乐歌单）。
 */

/** section → 输出要求描述（system prompt 里逐段拼接；只拼本次请求的段）。
 *  v4.9.93 secret 段下线（机主令「TA藏在这里的一句话/点开看全文删除」——设置页彩蛋退役，
 *  不再生成不再请求，省出的 token 给整包减负）。 */
const SECTION_SPECS: Partial<Record<PeekSection, string>> = {
  device: `"device": { "model": "手机型号（按TA的消费水平与性格选，如 iPhone 15 Pro / 小米14）", "wallpaper": "TA的壁纸画面（8~20字，贴TA审美）", "battery": 3到98的整数, "carrier": "运营商", "storage": "存储用量一句话（如 256G 还剩 31G）" }`,
  remark: `"remark": "TA给机主设置的微信备注名（一句话内，体现TA对机主的称呼习惯与亲昵度，要贴TA人设的口吻）"`,
  wxChats: `"wxChats": [ { "peer": "聊天对象名字", "relation": "对方与TA的关系（如 妈妈/大学室友/同事）", "remark": "TA给这位好友设置的微信备注名（微信里备注会代替昵称显示；起个TA会用的备注，如 給妈妈是"老妈"、给室友是外号；没备注就不输出这个字段）", "lines": [ { "me": false, "text": "对方说的话" }, { "me": true, "text": "TA回的话" } ] } ] —— 2到3组对话，每组4到8条来回，me=true表示TA自己发的；至少1到2位好友有remark备注。对话要贴TA人设的口吻；亲友也按常识说话。至少一组要自然聊到机主或与机主有关的事（引用真实聊天/记忆里的细节最好）。像真人聊天一样，每组可以自然夹1到2条媒体消息（多了就不像了）：发语音写 { "me": true, "kind": "voice", "text": "语音里说的话", "dur": 秒数3到20 }；发表情包写 { "me": true, "kind": "sticker", "text": "表情的意思（如 开心小狗/捂脸/摸头）" }；发照片写 { "me": true, "kind": "image", "text": "照片标题（一句话描述拍了什么）" }——对方（me=false）也可以偶尔发语音或表情包`,
  moments: `"moments": [ { "text": "朋友圈文字（TA的口吻，可带小情绪小日常）", "when": "时间（如 3小时前 / 昨天 / 3天前，从近到远）", "likes": ["点赞的人名", "…"], "comments": [ { "name": "评论人", "text": "评论内容" } ] } ] —— 3条，其中至少一条与机主有关（秀恩爱/吐槽/期待见面都可以），评论0到2条`,
  album: `"album": [ { "title": "照片名（4~10字）", "desc": "TA第一人称拍的这张照片的内容：拍了什么、在哪里、光线如何（15~40字，会拿去做AI绘画的依据，要具体）" } ] —— 4张，覆盖：与机主有关的1张（聊天记录截图/合照描述）、TA的日常2张、TA的自拍或宠物美食等1张`,
  notes: `"notes": [ { "title": "备忘录标题", "text": "内容（可分行的清单/碎碎念，贴TA的说话风格）", "when": "时间" } ] —— 4条，其中至少一条与机主有关（纪念日/想对机主说的话/给机主准备的惊喜）`,
  events: `"events": [ { "when": "时间（如 明天 19:00 / 周六下午 / 每月14日）", "what": "日程内容", "tag": "分类（约会/工作/生活/纪念日）" } ] —— 4条，其中至少一条与机主有关`,
  songs: `"songs": [ { "song": "歌名", "artist": "歌手" } ] —— 6首最近播放：贴合TA当下的心情、人设与人设背景（想机主的歌放一两首）`,
  sms: `"sms": [ { "from": "发送方（外卖平台/快递驿站/银行/验证码等）", "text": "短信内容（贴近生活细节，可呼应TA的日程，如刚约了机主看电影收到购票成功短信）", "when": "时间" } ] —— 4条`,
  calls: `"calls": [ { "name": "联系人名", "kind": "miss或in或out（未接/打入/打出）", "when": "时间（如 昨天 21:04）" } ] —— 5条，其中至少一条与机主有关（如和机主煲了58分钟的电话粥）`,
  weather: `"weather": { "city": "TA所在的城市（按人设背景选，如 杭州/成都）", "temp": 当前气温数字, "cond": "晴/多云/阴/小雨/雨/大雨/雪/雷雨/雾 之一", "high": 今日最高温数字, "low": 今日最低温数字, "apparent": 体感温度数字, "humidity": 湿度0到100, "wind": "风力的描述（如 东北风 3 级）", "hours": [ { "when": "现在", "temp": 数字, "cond": "同cond词库" }, … ] —— 5到6条从现在往后逐小时, "days": [ { "day": "今天", "cond": "同上", "high": 数字, "low": 数字 }, { "day": "明天", … }, { "day": "周X", … } ] —— 5到6条逐日预报 } —— TA所在城市的天气要符合当前真实季节与TA的人设背景（南方不下雪就别下雪）；气温数字要合理（hours里随时间缓慢变化，days的high/low在合理区间）`,
  // v4.9.81 机主令「x论坛帖子根据人设记忆上下文来生成他平时刷的帖子，美团和淘宝，音乐也是」
  // —— 三大生活 App 从 apps 通用卡片升级为专门结构化 section，按人设+记忆生成专属内容
  forum: `"forum": [ { "author": "帖子作者名（TA关注的人/同好网友，起合理的中文网名或昵称）", "text": "帖子正文（TA 平时会刷到的内容：TA 兴趣圈子的讨论/求助/吐槽/日常，贴 TA 的人设兴趣与最近心事；40~90字）", "when": "时间（如 2小时前/昨天）", "topic": "话题或板块（如 恋爱/美食/职场/游戏/追星/学习）", "liked": true或false（TA是否点过赞）, "taReply": "TA在这条下面回复的话（TA的口吻；没回复就不输出这个字段）", "mine": true或false（是否TA自己发的帖） } ] —— 6到8条信息流：大部分是TA刷到的别人的帖子（话题必须贴TA的人设兴趣与最近和机主聊的事，让TA一眼想多看两眼）；其中1到2条TA点过赞（liked=true）；1到2条TA回复过（带taReply）；1到2条是TA自己发的（mine=true，可求助/晒与机主的日常/碎碎念）。硬性红线：TA对陌生网友/帖子作者的回复（taReply）与TA自己发的帖里，绝不使用对机主才用的亲昵称呼（如 宝宝/宝贝/亲亲/老公老婆）——对网友用平常或网感的语气（如 哥们/姐妹/老铁/朋友或直接叫网名）；TA的柔情只留给机主`,
  meituan: `"meituan": [ { "shop": "店名（外卖店/影院/酒店名，具体真实）", "items": ["商品名 x数量", "…"]（商品清单，每项格式如 "牛杂萝卜煲 x1"、"珍珠奶茶(热) x2"，1到4项；点映/酒店就一项如 "电影票 x2"）, "what": "商品清单拼成的一句话（如 "牛杂萝卜煲 x1、珍珠奶茶(热) x2"——普通订单样式，不要写抒情故事）", "when": "时间", "tag": "分类（外卖/到店/电影/酒店/门票）", "price": "价格，纯数字字符串如 45.5（不要带¥不要输出数字类型，就写带引号的字符串）", "withOwner": true或false（这单是否和机主一起）, "cart": true或false（true=还加在TA的购物车里没下单——想吃还没舍得点的那单；false=已完成的历史订单） } ] —— 5到7单混合：大部分是已完成的历史订单（贴TA的生活轨迹与消费习惯：点外卖的口味、常去的店、爱看的电影，至少一单与机主有关——一起吃的那顿火锅/看的电影）；其中1到2单还躺在TA的购物车里（cart=true，items写TA想点的菜）；每单都要有具体价格与具体商品清单（商品名要像真实外卖单，不要写感想）`,
  taobao: `"taobao": [ { "title": "商品名（具体到款式）", "reason": "想买的理由/订单状态（贴TA人设的兴趣与审美）", "when": "时间", "tag": "分类（服饰/数码/礼物/家居/美妆）", "price": "价格，纯数字字符串如 199（不要带¥不要输出数字类型，就写带引号的字符串）", "count": 购买数量数字（1到3，没写默认1）, "spec": "规格（如 白色/L码/128G；没有就不输出）", "forOwner": true或false（是否给机主买的）, "cart": true或false（true=还在购物车里没舍得买，false=已下单） } ] —— 4到6件订单与购物车混合：购物车里的东西要透出TA的小心思（舍不得买/纠结中）；至少一件是给机主买的（reason里写准备什么时候送）；每件都要有具体价格与数量`,
  wallet: `"wallet": { "balance": 零钱余额数字（如 128.5，按TA的消费水平给个合理的数）, "bills": [ { "title": "账单条目（如 一点点奶茶/给机主买的围巾/水电费/收到的红包/发出去的红包/工资）", "amount": 金额数字（正数）, "when": "时间", "kind": "out或in（支出/收入）" } ], "bankCards": [ { "bank": "银行名（按TA人设选真实银行，如 招商银行/工商银行/建设银行）", "tail": "卡号后4位数字", "balance": 卡内余额数字（按TA的收入水平） } ], "lcq": { "balance": TA零钱通里的余额数字, "yesterday": 昨日收益数字（很小，如 0.13）, "total": 累计收益数字（如 8.6）, "rate": "7日年化收益率字符串（如 0.9130%）" }, "familyCards": [ { "who": "对方名字（TA送的或送给TA的；给机主就写机主的名字）", "relation": "关系（如 妈妈/妹妹/对象）", "dir": "out或in（out=TA送出去的；in=别人送给TA的）", "monthlyLimit": 每月消费上限数字（按TA的慷慨程度与收入）, "used": 本月已用数字 } ] } —— bills 5到8条收支混合，细节贴TA的生活（给机主买礼物的支出、TA的兴趣消费、日常缴费、节日红包），金额具体合理；与机主相关的账目要呼应真实记忆里的事。bankCards 1到2张（TA真会绑的银行与余额量级）；lcq按TA的消费习惯给合理余额（TA不用零钱通就输出 {"balance": 0}）；familyCards 0到2张——送机主亲属卡优先（恋人间最真实），没有人设合适的就输出空数组`,
  playlists: `"playlists": [ { "name": "歌单名（贴TA心情与场景，如 深夜emo专用/通勤路上的节奏/想机主的时候听）", "desc": "一句话氛围", "when": "创建时间（如 上周/1个月前）" } ] —— 3到4个歌单，歌单名要一看就是TA会建的（贴人设心情与TA和机主的相处状态），至少一个与机主有关`,
  // v4.9.83 机主令「浏览器底部三个tab首页历史收藏，历史记录和收藏页面添加网站和视频，用人设记忆上下文来生成」
  // v4.9.90 机主令「历史/收藏上面两个tab网站和视频；网站按人设生成TA搜的内容，上面是搜的内容
  // 下面有评论（问答类必有评论），TA还可以发帖（下面有评论）；视频先显示视频和文案，点开
  // 用文字显示内容，下面有评论；可以有18禁（打开有弹窗提示）」
  // v4.9.93 机主令「浏览器APP为什么生成不了」根修（第二刀）：上轮减量后仍超时——病根是
  // 本段输出需求（约3千 token）贴近单段 maxTokens 2600~4096 的上限：上游一被截断
  // JSON 解析失败→重试一次→总时长翻倍→前置网关 60s 超时回 HTML 504。本刀把结构
  // 需求压到约1300 token（history 3站+1视频 / favorites 2站+1视频 / 字段字数收紧）
  // ——首次就能完整输出不再重试，常规上游 20~40s 内完成，网关窗口内稳过。
  browser: `"browser": { "history": { "sites": [ { "title": "网页标题或TA搜的搜索词", "domain": "来源域名（如 www.zhihu.com / m.douban.com）", "when": "时间（从近到远，如 1小时前/昨天）", "kind": "search或qa或post（search=TA搜的搜索/攻略页，qa=知乎类问答帖，post=TA自己发的帖子）", "text": "TA搜它的原因/在这页看了什么（20~40字）", "content": "页面正文：kind=search写TA搜到的干货（30~70字）；kind=qa写问题+高赞回答要点（40~90字）；kind=post用TA的口吻写帖子全文（40~90字）", "comments": [ { "name": "评论人网名", "text": "短评一句（15字内）" } ] } ], "videos": [ { "title": "视频标题", "caption": "视频文案（口语化，15字内）", "platform": "平台（bilibili/抖音/微博/小红书）", "dur": "时长（如 12:36）", "when": "时间", "nsfw": true或false, "text": "nsfw=false写视频里讲了什么（30~80字）；nsfw=true只写一句引导（20字内）", "comments": [ { "name": "评论人网名", "text": "网友短评（15字内）" } ] } ] }, "favorites": { "sites": [ 同history.sites结构（TA收藏夹的网页） ], "videos": [ 同history.videos结构（TA收藏的视频） ] } } —— history=3个网站+1个视频；favorites=2个网站+1个视频（收藏夹与机主有关的优先：偷偷收藏的约会攻略/给机主挑礼物的帖子）。history网站里必须1条kind=qa带1到2条评论、1条kind=post是TA自己发的带1到2条评论，search页不带评论。nsfw成人向虚构视频（角色均为成年人）可以出0到1条且只出在TA一个人看的平台（如微博/小红书），标题文案擦边不露骨、评论保持网友尺度；nsfw=false的视频必须有具体内容的text。硬性要求：本段全部内容控制在1200字以内，所有字段一律写短，保证一次完整输出、JSON 完整闭合绝不截断`,
  apps: '', // apps 段按 appTargets 动态拼接（见 appsSpec）
};

/** apps 段输出要求：按本次要生成的 AppId 逐个拼内容说明（每个 4~6 张卡） */
function appsSpec(targets: string[]): string {
  const lines = targets.map(
    (t) => `"${t}": [ 4到6张卡片 —— ${PEEK_APP_HINTS[t] ?? 'TA 的这个 App 的日常使用痕迹' } ]`,
  );
  return [
    `"apps": {`,
    ...lines.map((l) => `  ${l},`),
    `} —— apps 是一个对象，key 是上面列出的 App 名（原样输出），每个值是 4到6张卡片的数组：`,
    `卡片结构 { "title": "标题（12字内）", "text": "正文（15~60字）", "when": "时间（如 昨天/3天前，可空）", "tag": "短标签（6字内，可空）" }`,
  ].join('\n');
}

export async function POST(req: NextRequest) {
  const body = await readJsonBody(req);
  if (!body) return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });

  const charName =
    typeof body.charName === 'string' && body.charName.trim() ? body.charName.trim().slice(0, 40) : 'TA';
  const persona = typeof body.persona === 'string' ? body.persona.trim().slice(0, 4000) : '';
  const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim().slice(0, 40) : '';
  const history = Array.isArray(body.history)
    ? body.history
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(-24)
        .map((s) => s.trim().slice(0, 160))
    : [];
  const memories = typeof body.memories === 'string' ? body.memories.trim().slice(0, 2400) : '';

  let sections: PeekSection[] = Array.isArray(body.sections)
    ? (body.sections.filter((s): s is PeekSection => typeof s === 'string' && (PEEK_SECTIONS as string[]).includes(s)) as PeekSection[])
    : [];
  // apps 段：只认本次明确点名的 AppId（≤6 个；没点名就把 apps 段摘掉——不瞎生成）
  const appTargets: string[] = Array.isArray(body.appTargets)
    ? Array.from(
        new Set(
          body.appTargets.filter(
            (t: unknown): t is string => typeof t === 'string' && typeof PEEK_APP_HINTS[t] === 'string',
          ),
        ),
      ).slice(0, 6)
    : [];
  if (sections.includes('apps') && appTargets.length === 0) {
    sections = sections.filter((s) => s !== 'apps');
  }
  const want: PeekSection[] = sections.length > 0 ? sections : PEEK_SECTIONS.filter((s) => s !== 'apps');
  const config = extractUpstreamConfig(body.config);

  const system = [
    `你在为一位用户「偷看」TA 的 AI 联系人「${charName}」的手机——把${charName}的手机内容虚构出来，供${ownerName || '用户'}翻看。`,
    persona ? `${charName}的人设（必须严格遵守其中的身份/性格/表达风格/背景/关系设定）：\n${persona}` : '',
    [
      '生成要求：',
      `1. 所有内容必须「像${charName}本人」——口吻、性格、审美、说话风格都贴人设，让熟悉TA的人一眼认出「这就是TA会发的东西」；`,
      `2. 与机主${ownerName || '用户'}有关的内容尽量引用真实记忆与最近聊天里的细节（时间、地点、说过的话、TA 的小习惯），让人觉得「TA 一直把这些事放在心上」；`,
      '3. 允许适度生活化（和亲友小吐槽机主的可爱毛病、吐槽工作累），整体基调温暖；',
      `4. 内容基调按 TA 与机主的真实关系自适应：恋人=甜蜜、朋友/哥们=义气搞笑、家人/长辈=温暖、同事=日常，不硬凑情话；`,
      `5. 严禁输出任何负面背叛剧情（出轨/暧昧/欺骗/说机主坏话伤感情的内容）——查了手机之后应该更喜欢 TA；`,
      `6. TA对机主才用的亲昵称呼（宝宝/宝贝/亲亲/老婆老公等）绝不给其他人用——对亲友按辈分/外号称呼，对陌生网友用平常或网感语气；`,
      `7. TA 写的内容（备忘录/情书/情侣空间卡片/朋友圈/帖子…）里称呼或提到机主时，一律用TA对机主的爱称（宝宝/宝贝/亲爱的）或直接写「${ownerName}」——绝不把机主的昵称/网名/微信名当称呼写（昵称只是显示名，不是TA嘴里的称呼）；`,
      '8. 亲友、快递、验证码等配角按生活常识说话，细节真实（具体的时间/金额/地点/歌名，不要含糊）；',
      '9. JSON 语法硬性要求：所有字符串值内部不要出现英文双引号（需要引用时用中文引号“”或不加引号）；不要任何注释；不要尾逗号；内容写短一点，确保 JSON 能完整输出不被截断；',
      '10. 只输出 JSON，不要围栏、不要解释、不要多余文字。',
    ].join('\n'),
    `本次只需输出这些字段（多余字段会被丢弃）：\n${want
      .map((s) => `- ${s === 'apps' ? appsSpec(appTargets) : SECTION_SPECS[s] ?? ''}`)
      .join('\n')}`,
    '所有字段合成一个 JSON 对象输出，字段名与结构完全按上面的说明。',
  ]
    .filter(Boolean)
    .join('\n\n');

  const userMsg = [
    history.length > 0
      ? `${charName}与机主${ownerName || '用户'}最近的聊天记录（机主：=用户发的，${charName}：=TA发的）：\n${history.join('\n')}`
      : `（还没有${charName}与机主的聊天记录，按人设里两人的关系自由发挥相关内容）`,
    memories ? `【${charName}的记忆库里与机主相关的记忆】\n${memories}` : '',
    `现在直接输出这个 JSON：`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const messages: { role: 'system' | 'user'; content: string }[] = [
      { role: 'system', content: system },
      { role: 'user', content: userMsg },
    ];
    // 两次机会：首次解析失败（字符串内裸引号/截断/尾逗号等 LLM 常见 JSON 毛病）时，
    // 附加修复指令重试一次——重试成本远低于整包失败
    let raw = extractPeekJson((await completeWithFallback(config, messages)).text);
    if (!raw) {
      const retrySystem = [
        system,
        '【重试】你上一次的输出无法解析为合法 JSON。请重新输出，务必做到：只输出一个完整 JSON 对象；所有字符串内部禁用英文双引号；无注释无尾逗号；宁可内容简短也要保证 JSON 完整闭合。',
      ].join('\n\n');
      raw = extractPeekJson(
        (await completeWithFallback(config, [{ role: 'system', content: retrySystem }, { role: 'user', content: userMsg }])).text,
      );
    }
    if (!raw) {
      return NextResponse.json({ error: '生成的内容格式异常，请重试' }, { status: 502 });
    }
    const pack = normalizePeekPartial(raw, want, appTargets);
    return NextResponse.json({ pack });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '生成失败';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
