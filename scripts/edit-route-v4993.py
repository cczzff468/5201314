# -*- coding: utf-8 -*-
"""v4.9.93 route.ts 编辑：①secret 段下线 ②浏览器 SPEC 减量（第二刀）
②的病根：浏览器段输出需求(约3千token)贴近单段 maxTokens 2600~4096 上限，
上游一截断 JSON 解析失败→重试一次→总时长翻倍→前置网关 60s 超时回 HTML 504。
压到约1300 token：history 3站+1视频 / favorites 2站+1视频 / 字段字数收紧。
"""
import io

P = '/home/z/my-project/src/app/api/phone-peek/route.ts'


def sub(old, new, must=1):
    with io.open(P, encoding='utf-8') as f:
        s = f.read()
    n = s.count(old)
    assert n == must, f'expect {must} got {n}: {old[:60]!r}'
    s = s.replace(old, new)
    with io.open(P, 'w', encoding='utf-8') as f:
        f.write(s)
    print(f'OK {old[:40]!r} -> {new[:40]!r}')


# ① 头部注释去掉「小心思」
sub(
    '由 LLM 产出 TA 手机里的内容 JSON（设备/备注/小心思/与亲友的聊天/朋友圈/相册/',
    '由 LLM 产出 TA 手机里的内容 JSON（设备/备注/与亲友的聊天/朋友圈/相册/',
)

# ② SECTION_SPECS 声明改 Partial（secret 下线后不再是全键映射）
sub(
    '/** section → 输出要求描述（system prompt 里逐段拼接；只拼本次请求的段） */\n'
    "const SECTION_SPECS: Record<PeekSection, string> = {",
    '/** section → 输出要求描述（system prompt 里逐段拼接；只拼本次请求的段）。\n'
    " *  v4.9.93 secret 段下线（机主令「TA藏在这里的一句话/点开看全文删除」——设置页彩蛋退役，\n"
    " *  不再生成不再请求，省出的 token 给整包减负）。 */\n"
    "const SECTION_SPECS: Partial<Record<PeekSection, string>> = {",
)

# ③ 删 secret 段描述行
sub(
    '  secret: `"secret": "TA藏在手机里没告诉机主的一段小心思（50~90字，TA的第一人称口吻，温暖或俏皮，可以和机主最近聊的事呼应）"`,\n',
    '',
)

# ④ system 拼接处补 ?? ''（Partial 后可能缺键）
sub(
    "      .map((s) => `- ${s === 'apps' ? appsSpec(appTargets) : SECTION_SPECS[s]}`)",
    "      .map((s) => `- ${s === 'apps' ? appsSpec(appTargets) : SECTION_SPECS[s] ?? ''}`)",
)

# ⑤ 浏览器 SPEC 整段替换（减量）
OLD_BROWSER = (
    '  browser: `"browser": { "history": { "sites": [ { "title": "网页标题或TA搜的搜索词", '
    '"domain": "来源域名（如 www.zhihu.com / m.douban.com / tieba.baidu.com）", '
    '"when": "时间（从近到远，如 1小时前/昨天/3天前）", '
    '"kind": "search或qa或post（search=TA搜的搜索/攻略页，qa=知乎类问答帖，post=TA自己发的帖子）", '
    '"text": "TA搜它的原因/在这页看了什么（贴TA人设兴趣与最近心事；20~50字）", '
    '"content": "页面正文：kind=search写TA搜到的干货内容（40~100字）；kind=qa写问题+高赞回答的要点（50~120字）；'
    'kind=post用TA的口吻写TA发的帖子全文（40~110字）", '
    '"comments": [ { "name": "评论人网名/昵称", "text": "评论内容（网友短评，1~2条一句一条）" } ] } ], '
    '"videos": [ { "title": "视频标题（贴TA会看的内容）", "caption": "视频文案（视频下面那句话，口语化，15字内）", '
    '"platform": "平台（bilibili/抖音/微博/小红书）", "dur": "时长（如 12:36）", "when": "时间", '
    '"nsfw": true或false（18+成人向虚构视频才true；可以出1到2条，角色均为成年人）, '
    '"text": "nsfw=false时写视频里讲了什么（40~120字，点开用文字看这个视频）；'
    'nsfw=true时只写一句引导（如 到底删减了什么，完整版点开看，30字内）", '
    '"comments": [ { "name": "评论人网名", "text": "网友短评（nsfw视频的评论也只是带点荤味的网友口吻，不露骨）" } ] } ] }, '
    '"favorites": { "sites": [ 同history.sites结构（TA收藏夹里的网页） ], '
    '"videos": [ 同history.videos结构（TA收藏的视频） ] } } '
    '—— history是TA最近的浏览记录：3到5个网站+2个视频；favorites是TA收藏夹：2到3个网站+2个视频'
    '（与机主有关的优先，比如偷偷收藏的约会攻略/给机主挑礼物的帖子）。'
    '网站里至少1条kind=qa的问答帖、至少1条kind=post是TA自己发的帖子（按人设+与机主的记忆，'
    '比如晒合照/求助感情问题/分享日常），qa和post都带comments评论（别人评论的）；search页可不带评论。'
    'nsfw成人向视频只出在TA一个人看的平台（如微博/小红书），标题文案擦边暧昧但不露骨，评论保持网友尺度；'
    '普通视频必须有具体内容的text。整段 JSON 控制篇幅：宁可每条短一点，也要保证一次完整输出，绝不写超长导致 JSON 截断`,'
)

NEW_BROWSER = (
    '  // v4.9.93 机主令「浏览器APP为什么生成不了」根修（第二刀）：上轮减量后仍超时——病根是\n'
    '  // 本段输出需求（约3千token）贴近单段 maxTokens 2600~4096 的上限：上游一被截断\n'
    '  // JSON 解析失败→重试一次→总时长翻倍→前置网关 60s 超时回 HTML 504。本刀把结构\n'
    '  // 需求压到约1300 token（history 3站+1视频 / favorites 2站+1视频 / 字段字数收紧）\n'
    '  // ——首次就能完整输出不再重试，常规上游 20~40s 内完成，网关窗口内稳过。\n'
    '  browser: `"browser": { "history": { "sites": [ { "title": "网页标题或TA搜的搜索词", '
    '"domain": "来源域名（如 www.zhihu.com / m.douban.com）", '
    '"when": "时间（从近到远，如 1小时前/昨天）", '
    '"kind": "search或qa或post（search=TA搜的搜索/攻略页，qa=知乎类问答帖，post=TA自己发的帖子）", '
    '"text": "TA搜它的原因/在这页看了什么（20~40字）", '
    '"content": "页面正文：kind=search写TA搜到的干货（30~70字）；kind=qa写问题+高赞回答要点（40~90字）；'
    'kind=post用TA的口吻写帖子全文（40~90字）", '
    '"comments": [ { "name": "评论人网名", "text": "短评一句（15字内）" } ] } ], '
    '"videos": [ { "title": "视频标题", "caption": "视频文案（口语化，15字内）", '
    '"platform": "平台（bilibili/抖音/微博/小红书）", "dur": "时长（如 12:36）", "when": "时间", '
    '"nsfw": true或false, "text": "nsfw=false写视频里讲了什么（30~80字）；nsfw=true只写一句引导（20字内）", '
    '"comments": [ { "name": "评论人网名", "text": "网友短评（15字内）" } ] } ] }, '
    '"favorites": { "sites": [ 同history.sites结构（TA收藏夹的网页） ], '
    '"videos": [ 同history.videos结构（TA收藏的视频） ] } } '
    '—— history=3个网站+1个视频；favorites=2个网站+1个视频'
    '（收藏夹与机主有关的优先：偷偷收藏的约会攻略/给机主挑礼物的帖子）。'
    'history网站里必须1条kind=qa带1到2条评论、1条kind=post是TA自己发的带1到2条评论，search页不带评论。'
    'nsfw成人向虚构视频（角色均为成年人）可以出0到1条且只出在TA一个人看的平台（如微博/小红书），'
    '标题文案擦边不露骨、评论保持网友尺度；nsfw=false的视频必须有具体内容的text。'
    '硬性要求：本段全部内容控制在1200字以内，所有字段一律写短，保证一次完整输出、JSON 完整闭合绝不截断`,'
)

sub(OLD_BROWSER, NEW_BROWSER)

print('route.ts done')
