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
 * 由 LLM 产出 TA 手机里的内容 JSON（设备/备注/小心思/与亲友的聊天/朋友圈/相册/
 * 备忘录/日历/最近播放/短信/通话记录 + apps 段各 App 卡片），前端归一化后按联系人缓存展示。
 *
 * 「换一批」：sections 只传要刷新的段——system 里只要求输出这些字段，其余由前端
 * 保留旧值（本接口无状态，天然支持分段刷新）。
 *
 * apps 段：请求带 appTargets（AppId 列表，≤6 个）——system 按 PEEK_APP_HINTS
 * 逐 App 拼内容要求，前端把生成结果按 key 并进 pack.apps。
 *
 * 请求：{ config?, charName, persona?, ownerName?, history?: string[], memories?,
 *         sections?: string[], appTargets?: string[] }
 * 响应：{ pack: Partial<PeekPack> } / { error }
 */

/** section → 输出要求描述（system prompt 里逐段拼接；只拼本次请求的段） */
const SECTION_SPECS: Record<PeekSection, string> = {
  device: `"device": { "model": "手机型号（按TA的消费水平与性格选，如 iPhone 15 Pro / 小米14）", "wallpaper": "TA的壁纸画面（8~20字，贴TA审美）", "battery": 3到98的整数, "carrier": "运营商", "storage": "存储用量一句话（如 256G 还剩 31G）" }`,
  remark: `"remark": "TA给机主设置的微信备注名（一句话内，体现TA对机主的称呼习惯与亲昵度，要贴TA人设的口吻）"`,
  secret: `"secret": "TA藏在手机里没告诉机主的一段小心思（50~90字，TA的第一人称口吻，温暖或俏皮，可以和机主最近聊的事呼应）"`,
  wxChats: `"wxChats": [ { "peer": "聊天对象名字", "relation": "对方与TA的关系（如 妈妈/大学室友/同事）", "lines": [ { "me": false, "text": "对方说的话" }, { "me": true, "text": "TA回的话" } ] } ] —— 2到3组对话，每组4到8条来回，me=true表示TA自己发的。对话要贴TA人设的口吻；亲友也按常识说话。至少一组要自然聊到机主或与机主有关的事（引用真实聊天/记忆里的细节最好）`,
  moments: `"moments": [ { "text": "朋友圈文字（TA的口吻，可带小情绪小日常）", "when": "时间（如 3小时前 / 昨天 / 3天前，从近到远）", "likes": ["点赞的人名", "…"], "comments": [ { "name": "评论人", "text": "评论内容" } ] } ] —— 3条，其中至少一条与机主有关（秀恩爱/吐槽/期待见面都可以），评论0到2条`,
  album: `"album": [ { "title": "照片名（4~10字）", "desc": "TA第一人称拍的这张照片的内容：拍了什么、在哪里、光线如何（15~40字，会拿去做AI绘画的依据，要具体）" } ] —— 4张，覆盖：与机主有关的1张（聊天记录截图/合照描述）、TA的日常2张、TA的自拍或宠物美食等1张`,
  notes: `"notes": [ { "title": "备忘录标题", "text": "内容（可分行的清单/碎碎念，贴TA的说话风格）", "when": "时间" } ] —— 4条，其中至少一条与机主有关（纪念日/想对机主说的话/给机主准备的惊喜）`,
  events: `"events": [ { "when": "时间（如 明天 19:00 / 周六下午 / 每月14日）", "what": "日程内容", "tag": "分类（约会/工作/生活/纪念日）" } ] —— 4条，其中至少一条与机主有关`,
  songs: `"songs": [ { "song": "歌名", "artist": "歌手" } ] —— 6首最近播放：贴合TA当下的心情、人设与人设背景（想机主的歌放一两首）`,
  sms: `"sms": [ { "from": "发送方（外卖平台/快递驿站/银行/验证码等）", "text": "短信内容（贴近生活细节，可呼应TA的日程，如刚约了机主看电影收到购票成功短信）", "when": "时间" } ] —— 4条`,
  calls: `"calls": [ { "name": "联系人名", "kind": "miss或in或out（未接/打入/打出）", "when": "时间（如 昨天 21:04）" } ] —— 5条，其中至少一条与机主有关（如和机主煲了58分钟的电话粥）`,
  weather: `"weather": { "city": "TA所在的城市（按人设背景选，如 杭州/成都）", "temp": 当前气温数字, "cond": "晴/多云/阴/小雨/雨/大雨/雪/雷雨/雾 之一", "high": 今日最高温数字, "low": 今日最低温数字, "apparent": 体感温度数字, "humidity": 湿度0到100, "wind": "风力的描述（如 东北风 3 级）", "hours": [ { "when": "现在", "temp": 数字, "cond": "同cond词库" }, … ] —— 5到6条从现在往后逐小时, "days": [ { "day": "今天", "cond": "同上", "high": 数字, "low": 数字 }, { "day": "明天", … }, { "day": "周X", … } ] —— 5到6条逐日预报 } —— TA所在城市的天气要符合当前真实季节与TA的人设背景（南方不下雪就别下雪）；气温数字要合理（hours里随时间缓慢变化，days的high/low在合理区间）`,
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
      '6. 亲友、快递、验证码等配角按生活常识说话，细节真实（具体的时间/金额/地点/歌名，不要含糊）；',
      '7. JSON 语法硬性要求：所有字符串值内部不要出现英文双引号（需要引用时用中文引号“”或不加引号）；不要任何注释；不要尾逗号；内容写短一点，确保 JSON 能完整输出不被截断；',
      '8. 只输出 JSON，不要围栏、不要解释、不要多余文字。',
    ].join('\n'),
    `本次只需输出这些字段（多余字段会被丢弃）：\n${want
      .map((s) => `- ${s === 'apps' ? appsSpec(appTargets) : SECTION_SPECS[s]}`)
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
