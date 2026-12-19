#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v4.9.95 十九轮编辑脚本（一）：phone-peek.ts 头像池 + server-llm.ts 超时 + route.ts 浏览器第四刀"""
import io

def edit(path, old, new, label):
    with io.open(path, 'r', encoding='utf-8') as f:
        s = f.read()
    assert old in s, f'NOT FOUND [{label}]: {old[:60]!r}'
    assert s.count(old) == 1, f'MULTI [{label}]: {s.count(old)}'
    s = s.replace(old, new)
    with io.open(path, 'w', encoding='utf-8') as f:
        f.write(s)
    print(f'ok [{label}]')

# ---------- 1) phone-peek.ts：头像池换血（avatar-library 195 张） ----------
edit(
    'src/lib/phone-peek.ts',
    '''// ---------------- v4.9.94 陌生人头像池（机主令「像 X 论坛发帖人那样的头像」） ----------------

/** AI 预生成的头像池（public/peek-avatars/*.jpg：真人随手拍风为主，
 *  掺猫/狗/动漫/风景/物件——X 论坛发帖人头像的真实构成）。 */
export const PEEK_AVATAR_POOL: string[] = Array.from({ length: 18 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return `/peek-avatars/a${n}.jpg`;
});''',
    '''// ---------------- v4.9.95 陌生人头像池（机主令「查手机里面的所有头像都要让它在
//  https://github.com/cczzff468/avatar-library 这里拿」） ----------------

/** 头像库来源：github.com/cczzff468/avatar-library（社交头像库 6 类 × 100 张，
 *  经 jsdelivr 下载居中裁 256×256 落到 public/peek-avatars/{类}/{类}_NNN.jpg——本地服务，
 *  不依赖外网图床、加载稳定；下列编号为每类实际入库的精确清单，个别 CDN 缺失的编号用
 *  同类后段编号补齐，共 195 张）。
 *  池子构成贴 X 论坛发帖人头像的真实构成：真人随手拍为主（female/male/real），
 *  掺动漫/猫狗/抽象——同名恒同图，刷新/重进/换批不乱跳。 */
const AV_FILES: Record<string, string[]> = {
  female: ['001', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '017', '018', '019', '020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '030', '031', '032', '033', '034', '035', '036', '037', '038', '039', '040', '043', '045'],
  male: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '031', '032', '033', '034', '035', '036', '037', '038', '039', '040', '052'],
  real: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '030', '031', '032', '033', '034', '035', '036', '037', '038', '039', '052'],
  anime: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025'],
  catdog: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020', '021', '022', '023', '024', '025'],
  abstract: ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015', '016', '017', '018', '019', '020'],
};

export const PEEK_AVATAR_POOL: string[] = Object.entries(AV_FILES).flatMap(([cat, ids]) =>
  ids.map((n) => `/peek-avatars/${cat}/${cat}_${n}.jpg`),
);''',
    'pool',
)

# ---------- 2) server-llm.ts：上游超时 60s → 150s（异步管线后网关不再约束，上游慢不再被掐） ----------
edit(
    'src/lib/server-llm.ts',
    "        res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(60_000) });",
    "        res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(150_000) });",
    'llm-timeout',
)
edit(
    'src/lib/server-llm.ts',
    "        lastErr = /timeout|timed?\\s*out|aborted?/i.test(raw)\n          ? '上游响应超时（60 秒没生成完），稍等半分钟再点一次'",
    "        lastErr = /timeout|timed?\\s*out|aborted?/i.test(raw)\n          ? '上游响应超时（150 秒没生成完），稍等半分钟再点一次'",
    'llm-timeout-msg',
)

# ---------- 3) route.ts：browser 段体量回收到 1300 字内（上游生成时间砍半，远离超时线） ----------
edit(
    'src/app/api/phone-peek/route.ts',
    '''  browser: `"browser": { "history": { "sites": [ { "title": "网页标题或TA搜的搜索词", "domain": "来源域名（如 www.zhihu.com / m.douban.com）", "when": "时间（从近到远，如 1小时前/昨天）", "kind": "search或qa或post（search=TA搜的搜索/攻略页，qa=知乎类问答帖，post=TA自己发的帖子）", "text": "TA搜它的原因/在这页看了什么（20~40字）", "content": "页面正文：kind=search写TA搜到的干货（30~70字）；kind=qa写问题+高赞回答要点（40~90字）；kind=post用TA的口吻写帖子全文（40~90字）", "comments": [ { "name": "评论人网名", "text": "短评一句（15字内）" } ] } ], "videos": [ { "title": "视频标题", "caption": "视频文案（口语化，15字内）", "platform": "平台（bilibili/抖音/微博/小红书）", "dur": "时长（如 12:36）", "when": "时间", "nsfw": true或false, "text": "nsfw=false写视频里讲了什么（30~80字）；nsfw=true只写一句引导（20字内）", "comments": [ { "name": "评论人网名", "text": "网友短评（15字内）" } ] } ] }, "favorites": { "sites": [ 同history.sites结构（TA收藏夹的网页） ], "videos": [ 同history.videos结构（TA收藏的视频） ] } } —— history=3到4个网站+1到2个视频；favorites=2到3个网站+1个视频（收藏夹与机主有关的优先：偷偷收藏的约会攻略/给机主挑礼物的帖子）。history网站里必须1条kind=qa带1到2条评论、1条kind=post是TA自己发的带1到2条评论，search页不带评论。nsfw成人向虚构视频（角色均为成年人）可以出0到1条且只出在TA一个人看的平台（如微博/小红书），标题文案擦边不露骨、评论保持网友尺度；nsfw=false的视频必须有具体内容的text。硬性要求：本段全部内容控制在1800字以内，所有字段一律写短，保证一次完整输出、JSON 完整闭合绝不截断`, ''',
    '''  browser: `"browser": { "history": { "sites": [ { "title": "网页标题或TA搜的搜索词", "domain": "来源域名（如 www.zhihu.com / m.douban.com）", "when": "时间（从近到远，如 1小时前/昨天）", "kind": "search或qa或post（search=TA搜的搜索/攻略页，qa=知乎类问答帖，post=TA自己发的帖子）", "text": "TA搜它的原因（10~25字）", "content": "页面正文：kind=search写TA搜到的干货（25~50字）；kind=qa写问题+高赞回答要点（35~70字）；kind=post用TA的口吻写帖子全文（35~70字）", "comments": [ { "name": "评论人网名", "text": "短评一句（12字内）" } ] } ], "videos": [ { "title": "视频标题", "caption": "视频文案（口语化，12字内）", "platform": "平台（bilibili/抖音/微博/小红书）", "dur": "时长（如 12:36）", "when": "时间", "nsfw": true或false, "text": "nsfw=false写视频里讲了什么（25~60字）；nsfw=true只写一句引导（15字内）", "comments": [ { "name": "评论人网名", "text": "网友短评（12字内）" } ] } ] }, "favorites": { "sites": [ 同history.sites结构（TA收藏夹的网页） ], "videos": [ 同history.videos结构（TA收藏的视频） ] } } —— history=3个网站+1到2个视频；favorites=2到3个网站+1个视频（收藏夹与机主有关的优先：偷偷收藏的约会攻略/给机主挑礼物的帖子）。history网站里必须1条kind=qa带1到2条评论、1条kind=post是TA自己发的带1到2条评论，search页不带评论。nsfw成人向虚构视频（角色均为成年人）可以出0到1条且只出在TA一个人看的平台（如微博/小红书），标题文案擦边不露骨、评论保持网友尺度；nsfw=false的视频必须有具体内容的text。硬性要求：本段全部内容控制在1300字以内，所有字段一律写短，保证一次完整输出、JSON 完整闭合绝不截断`, ''',
    'browser-spec',
)

# v4.9.93 教训注释同步（1800→1300）
edit(
    'src/app/api/phone-peek/route.ts',
    '''  // v4.9.94 机主令「浏览器至少生成5-10」：history 3-4站+1-2视频 / favorites 2-3站+1视频，
  // 合计 7-10 条；异步任务化后不再需要把全段硬压进 1200 字——放宽到 1800 字内
  //（仍要求一次完整输出防截断，单批 maxTokens 3400 托底）。''',
    '''  // v4.9.94 机主令「浏览器至少生成5-10」：history 3-4站+1-2视频 / favorites 2-3站+1视频，
  // 合计 7-10 条。v4.9.95 机主令「浏览器还是生成不成功」第四刀：上游单次调用超时才是新病根
  //（异步化拆了网关 504，但 server-llm 的 60s 超时把慢上游掐死在半路）——超时抬到 150s 的
  // 同时段体量回收到 1300 字内（上游生成时间砍半，20~40s 完成，远离超时线；
  // 上限 7-10 条不变，单批 maxTokens 3400 托底不变）。''',
    'browser-comment',
)

# ---------- 4) route.ts：generateBatch 上游网络级失败也重试一次（此前只重试 JSON 解析失败） ----------
edit(
    'src/app/api/phone-peek/route.ts',
    '''  // 两次机会：首次解析失败（字符串内裸引号/截断/尾逗号等 LLM 常见 JSON 毛病）时，
  // 附加修复指令重试一次——重试成本远低于整批失败
  let raw = extractPeekJson((await completeWithFallback(batchConfig, messages)).text);
  if (!raw) {''',
    '''  // 两次机会（v4.9.95 双覆盖）：上游网络级失败（超时/断连——慢上游在 150s 超时线上挣扎）
  // 先等 3 秒原样重试一次；解析失败（字符串内裸引号/截断/尾逗号等 LLM 常见 JSON 毛病）
  // 附加修复指令重试一次——重试成本远低于整批失败（机主令「浏览器还是生成不成功」）
  let raw = '';
  try {
    raw = extractPeekJson((await completeWithFallback(batchConfig, messages)).text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await new Promise((r) => setTimeout(r, 3000));
    try {
      raw = extractPeekJson((await completeWithFallback(batchConfig, messages)).text);
    } catch {
      throw new Error(msg);
    }
  }
  if (!raw) {''',
    'batch-retry',
)

print('ALL OK')
