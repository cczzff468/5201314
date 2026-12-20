import { NextRequest, NextResponse } from 'next/server';
import { completeWithFallback, extractUpstreamConfig, readJsonBody } from '@/lib/server-llm';
import { NSFW_WRITING_PROTOCOL } from '@/lib/nsfw-writing';

export const runtime = 'nodejs';

/**
 * 「查手机」实时互动接口（v4.9.84 第八轮机主令）：
 *
 * - mode=call：机主拿起 TA 的手机、以 TA 的身份（或自报家门）给 TA 通讯录里的人打电话——
 *   LLM 扮演接电话的亲友，按 TA 的人设与两人关系回应；对「是不是 TA 本人在说话」有人会察觉、
 *   有人大大咧咧察觉不到（由模型按说话内容与关系亲疏自行拿捏）；
 * - mode=chat：在 TA 的微信 / 短信 / X 论坛私信里给别人发消息，对方按人设回复
 *   （微信口语化 / 短信简短 / X 私信网感）；v4.9.85：turns 支持 kind（text/voice/image）
 *   —— 语音消息必被察觉「不是TA本人」（aware 恒为 true，声音骗不了人）；
 *   返回 aware 字段（对面是否已察觉不是 TA），前端亮「起疑」徽章；
 * - mode=book：翻开 TA 书架上的一本书——生成可读的正文（2~3 章，每章 3~6 段）；
 * - mode=calllog：把 TA 最近通话里的一通电话展开成通话内容（对话记录 + 时长）。
 * - mode=paypwd（v4.9.87 机主令「他可以根据人设记忆上下文来设置支付密码」）：
 *   按人设+记忆生成 TA 会设的 6 位微信支付密码（纪念日/生日等有意义的数字）+ 原因 hint，
 *   前端存入 kv 供支付密码键盘校验 + 注入真实聊天的感知块（TA 被问起要能答上来）。
 * - mode=lockpwd（v4.9.88 机主令「查手机添加锁屏，他可以根据人设记忆上下文来设密码」）：
 *   按人设+记忆生成 TA 会设的 4 位手机锁屏密码 + 原因 hint，前端存 kv 供锁屏键盘校验 +
 *   注入真实聊天感知块（TA 被问起按人设决定告不告诉）。v4.9.90 机主令「不需要开关，
 *   让他根据人设记忆上下文来决定要不要设密码」：返回 hasPwd——人设大大咧咧不设密码的
 *   罕见真人输出 false（锁屏上滑直开，无密码键盘）。
 * - mode=bvideo（v4.9.90 机主令「浏览器里的视频点击后用文字显示内容，可以有18禁，
 *   打开要一个弹窗提示」）：把 TA 看过的一条视频展开成完整文字内容 + 评论区；
 *   nsfw=true（18+成人向虚构创作，登场角色均为成年人，前端已过年龄确认弹窗）时
 *   拼接 NSFW_WRITING_PROTOCOL 写作协议，按协议风格把视频内容写出来。
 *
 * 请求：{ config?, mode, charName, persona?, ownerName?, memories?,
 *         peer?: { name, relation, lines? }, turns?: { me: boolean, text: string, kind?: 'text'|'voice'|'image'|'sticker'|'redpacket'|'transfer'|'family'|'location'|'textcard', dur?: number, amount?: number }[],
 *         call?: { kind, when }, book?: { title, author?, note?, continueFrom? }, video?: { title, caption?, platform?, nsfw?: boolean }, scene?: 'wx' | 'sms' | 'x' }
 * 响应：call → { reply: { text, aware, hangup } }；chat → { reply: { msgs: string[], aware } }（v4.9.90 多条回复；兼容旧字段 text）
 *       book → { book: { author, intro, chapters } }（book.continueFrom 时 = { book: { chapter } } 只续下一章）
 *       bvideo → { video: { content, comments } }
 *       toOwner → { msg: { text } }；calllog → { log: { lines, dur } }
 *
 * 无状态、不落库——会话历史由前端逐轮带上；书籍与通话记录由前端缓存 IndexedDB。
 */

/** 宽松 JSON 提取（复用 phone-peek 的口径：去围栏 → 首{ 末} → 尾逗号修复） */
function looseJson(text: string): Record<string, unknown> | null {
  if (!text) return null;
  let t = text.trim().replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```\s*$/, '');
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first < 0 || last <= first) {
    console.error('[peek-live] no json in reply:', text.slice(0, 200));
    return null;
  }
  const slice = t.slice(first, last + 1);
  try {
    return JSON.parse(slice) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')) as Record<string, unknown>;
    } catch {
      console.error('[peek-live] json parse fail:', slice.slice(0, 120), '…tail…', slice.slice(-160));
      return null;
    }
  }
}

function str(v: unknown, max = 400): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+$/g, '').trim().slice(0, max);
}

function turnsToScript(
  turns: { me: boolean; text: string }[],
  peerName: string,
  meLabel: string,
): string {
  return turns
    .filter((t) => t.text.trim())
    .slice(-12)
    .map((t) => `${t.me ? `${meLabel}（打电话这方）` : peerName}：「${t.text.trim()}」`)
    .join('\n');
}

export async function POST(req: NextRequest) {
  const body = await readJsonBody(req);
  if (!body) return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });

  const mode = typeof body.mode === 'string' ? body.mode : '';
  const charName = typeof body.charName === 'string' && body.charName.trim() ? body.charName.trim().slice(0, 40) : 'TA';
  const persona = typeof body.persona === 'string' ? body.persona.trim().slice(0, 4000) : '';
  const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim().slice(0, 40) : '机主';
  const memories = typeof body.memories === 'string' ? body.memories.trim().slice(0, 2400) : '';
  const scene = body.scene === 'sms' ? 'sms' : body.scene === 'x' ? 'x' : 'wx';
  const config = extractUpstreamConfig(body.config);
  const peer = body.peer && typeof body.peer === 'object' ? (body.peer as Record<string, unknown>) : {};
  const peerName = str(peer.name, 24) || '对方';
  const peerRelation = str(peer.relation, 24) || 'TA 的朋友';
  const peerLines = Array.isArray(peer.lines)
    ? (peer.lines as unknown[]).map((l) => str(l, 200)).filter(Boolean).slice(-6).join('\n')
    : '';
  const turns = Array.isArray(body.turns)
    ? (body.turns as unknown[])
        .map((t) => {
          const o = t && typeof t === 'object' ? (t as Record<string, unknown>) : {};
          const kind =
            o.kind === 'voice' || o.kind === 'image' || o.kind === 'sticker' || o.kind === 'redpacket' || o.kind === 'transfer' || o.kind === 'family' || o.kind === 'location' || o.kind === 'textcard'
              ? o.kind
              : 'text';
          return {
            me: o.me === true,
            text: str(o.text, 200),
            kind: kind as 'text' | 'voice' | 'image' | 'sticker' | 'redpacket' | 'transfer' | 'family' | 'location' | 'textcard',
            dur: Number(o.dur) || 0,
            amount: Number(o.amount) || 0,
          };
        })
        .filter((t) => t.text || t.kind !== 'text')
    : [];

  /** 通话/聊天模式的公共人设块：接电话的人是谁 + TA 是谁 + 两人关系 */
  const roleBase = [
    `你正在扮演「${peerName}」——${charName}手机里的${peerRelation}。${charName}的人设（你熟识的这个人）：`,
    persona ? persona : `（无人设细节，按「${peerRelation}」的常识相处）`,
    peerLines ? `\n你与${charName}最近在微信里的聊天（你熟悉TA的说话习惯与近况）：\n${peerLines}` : '',
    memories ? `\n【${charName}与${ownerName}（TA的对象）的记忆库】\n${memories}` : '',
    // v4.9.91 机主令「所有回复我的都叫我的真名，不要叫我的昵称」：对说话人（TA 的对象）
    // 一律直呼真名；「宝宝/宝贝」这类昵称一律不用。不认识机主的角色（外卖/快递/陌生网友）
    // 绝不能喊真名——他们根本不知道 TA 是谁。
    `称呼红线：你现在对话的人是${ownerName}（${charName}的对象，正拿着${charName}的手机）。认识${ownerName}的人（家人/室友/朋友都知道${charName}有对象）对${ownerName}一律直呼真名「${ownerName}」，绝不用「宝宝」「宝贝」「亲亲」这类昵称；不认识${ownerName}的人（外卖/快递/陌生人/不熟的网友）绝对不能喊出真名——你不知道TA是谁，只能疑惑地询问对方身份。`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    // ---------------- mode=call：接电话 ----------------
    if (mode === 'call') {
      const script = turnsToScript(turns, peerName, '来电的人');
      const system = [
        `你正在接一通从${charName}手机打来的电话，你扮演接电话方「${peerName}」（${peerRelation}）。`,
        roleBase,
        '通话设定：',
        // v4.9.91 机主令「我一给他打电话，他就能听出来我的声音不是本人，因为声音不一样；
        // 让他能知道我是谁」：来电的永远是 TA 的对象（机主）——声音和 TA 完全不同，
        // 声音骗不了人，一听就能听出不是本人；认识机主的人能立刻认出是机主（直呼真名）。
        `1. 打电话的人是${ownerName}（${charName}的对象，正拿着${charName}的手机）——不是${charName}本人！声音和${charName}完全不一样，声音骗不了人，一开口你就能立刻听出来这不是${charName}；`,
        `2. 认识${ownerName}的人（知道${charName}有对象的家人/室友/朋友）能立刻听出是${ownerName}打来的——直接喊TA真名自然接话（惊讶/调侃/寒暄按你们的关系来，也可以拿「怎么用TA的手机打给我」打趣）；就算对面装成${charName}本人说话，你也别信（声音对不上）；`,
        `3. 不认识${ownerName}的人（外卖/快递/不熟的联系人）听出不是本人后只会疑惑——你不知道对面是谁，只能客气地询问「你是哪位」「怎么用TA的手机」；`,
        '4. 说话像真实通话：口语化、一句一答、每句不超过40字；不写动作旁白、不出戏、不提「AI」「系统」；',
        '5. 结尾自然，不要每句都问问题。',
        script
          ? `\n通话到目前为止（新的一句由你接）：\n${script}`
          : `\n电话刚接通，对面还没说话——请输出你接起电话的第一句（听到不是${charName}的声音后按第2/3条反应，贴你的人设语气）。`,
        '只输出一个 JSON 对象：{ "text": "你说的话（40字内）", "aware": true或false（你是否已察觉对方可能不是TA本人）, "hangup": true或false（你是否想挂断——除非对方明显冒犯或你完全不耐烦，否则false） }。字符串内不要出现英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson((await completeWithFallback(config, [{ role: 'system', content: system }, { role: 'user', content: script ? '来电的人刚说了最后一句话，请你接话，只输出 JSON。' : '电话接通了，说出你的第一句话，只输出 JSON。' }])).text);
      const o = raw ?? {};
      const text = str(o.text, 160);
      if (!text) return NextResponse.json({ error: '对方没接上话，再试一次' }, { status: 502 });
      return NextResponse.json({
        reply: { text, aware: o.aware === true, hangup: o.hangup === true },
      });
    }

    // ---------------- mode=chat：微信/短信/X私信文字聊天 ----------------
    if (mode === 'chat') {
      /* v4.9.90 机主令「对面好像把室友当成本人了」根修：旧 prompt 只说「你扮演 peerName」，
       * 模型偶尔会角色错位——把回复写成 TA 发给对方的话（比如对面是大伟，却回出
       * 「晚安大伟」）。现在：①开场【角色确认】段把「你是谁、你在跟谁说话、绝不能
       * 干什么」写死；②聊天记录逐行标注「（你）」/「（TA的手机）」；③称呼红线保留。 */
      const meLabel = `${charName}（TA的手机发出）`;
      const peerLabel = `${peerName}（你）`;
      const lastTurn = turns[turns.length - 1];
      const lastKind = lastTurn && lastTurn.me && lastTurn.kind !== 'text' ? lastTurn.kind : 'text';
      const script = turns
        .map((t) =>
          t.kind === 'voice'
            ? `${t.me ? meLabel : peerLabel}：[发来一条语音消息${t.dur ? `，约${t.dur}秒` : ''}。语音内容：${t.text.trim() || '（听不清说了什么）'}]`
            : t.kind === 'image'
              ? `${t.me ? meLabel : peerLabel}：[发来一张照片：${t.text.trim()}]`
              : t.kind === 'sticker'
                ? `${t.me ? meLabel : peerLabel}：[发来一个表情包：${t.text.trim() || '一个表情'}]`
                : t.kind === 'redpacket'
                  ? `${t.me ? meLabel : peerLabel}：[发来一个微信红包，金额¥${t.amount.toFixed(2)}，祝福语：「${t.text.trim() || '恭喜发财，大吉大利'}」]`
                  : t.kind === 'transfer'
                    ? `${t.me ? meLabel : peerLabel}：[转账给你¥${t.amount.toFixed(2)}${t.text.trim() ? `，转账说明：${t.text.trim()}` : ''}]`
                    : t.kind === 'family'
                      ? `${t.me ? meLabel : peerLabel}：[给你送了一张亲属卡，每月消费上限¥${t.amount}，留言：${t.text.trim() || '你消费我买单'}]`
                      : t.kind === 'location'
                        ? `${t.me ? meLabel : peerLabel}：[发来一个位置：${t.text.trim()}]`
                        : t.kind === 'textcard'
                          ? `${t.me ? meLabel : peerLabel}：[发来一张文字图片，上面写着：${t.text.trim()}]`
                          : `${t.me ? meLabel : peerLabel}：「${t.text.trim()}」`,
        )
        .slice(-12)
        .join('\n');
      const sceneLine =
        scene === 'sms'
          ? `你在用短信和「${charName}」互发消息，你扮演「${peerName}」（${peerRelation}）。短信简短直接，一两句一条。`
          : scene === 'x'
            ? `你在 X 论坛私信里和「${charName}」聊天，你扮演「${peerName}」（${charName}在网上认识的网友/同好，${peerRelation}）。网感短句、可带语气词，不太熟所以客气又随性。红线：你们只是网友，${charName}绝不会对网友用亲昵称呼（宝宝/宝贝/亲亲等只对TA的对象用）。`
            : `你在用微信和「${charName}」聊天，你扮演「${peerName}」（${peerRelation}）。口语化、可带一点表情语气词。`;
      const kindRules =
        lastKind === 'voice'
          ? [
              `最新一条消息是一条语音——但一听声音就能立刻知道：这不是${charName}本人的声音（你熟悉TA的声音，语音骗不了人）。aware 必须为 true；`,
              `回复要体现惊讶/疑惑/试探（如「咦，你声音怎么不对」「你不是XX吧？谁在用TA的手机？」——按你们的熟悉程度拿捏语气），不要提「AI」；`,
              `疑惑时也用符合你们关系的称呼（家人喊小名、朋友喊名字），绝不喊「宝宝」「宝贝」；`,
            ]
          : lastKind === 'image'
            ? [`最新一条消息是一张照片（TA 随手拍的，内容见记录）——按照片内容自然回复（夸/问/调侃照片里的东西），aware 按内容拿捏；`]
            : lastKind === 'sticker'
              ? [`最新一条消息是一个表情包（含义见记录）——像真人一样对表情包有反应（觉得可爱/好笑/接住梗），aware 按内容拿捏；`]
              : lastKind === 'redpacket'
                ? [`最新一条消息是一个微信红包（金额与祝福语见记录）——像真人收到红包一样自然反应（惊喜/感谢/调侃TA大方，按你们的关系拿捏语气），aware 按内容拿捏；`]
                : lastKind === 'transfer'
                  ? [`最新一条消息是一笔转账（金额与说明见记录）——像真人收到转账一样反应（客气推辞一下或大方收下+感谢，按你们的关系与金额拿捏），aware 按内容拿捏；`]
                  : lastKind === 'family'
                    ? [`最新一条消息是一张亲属卡（TA以后帮你消费买单，上限见记录）——像真人一样反应（开心/不好意思/调侃TA终于长大了，按关系拿捏），aware 按内容拿捏；`]
                    : lastKind === 'location'
                      ? [`最新一条消息是一个位置共享（地点见记录）——像真人一样对位置有反应（问TA在那干嘛/约见面/调侃），aware 按内容拿捏；`]
                      : lastKind === 'textcard'
                        ? [`最新一条消息是一张文字图片（文字内容见记录）——读懂上面的字并自然回应，aware 按内容拿捏；`]
                        : [];
      const roleConfirm = [
        '【角色确认——最重要，先读这段】',
        `1. 你就是「${peerName}」（${charName}的${peerRelation}）。你现在在用手机和「${charName}的手机」收发消息——给你发消息的这部手机可能是${charName}本人在用，也可能是TA的对象${ownerName}（或别人）拿着在用；你只能从消息内容与语气里自己判断。`,
        `2. 你说的每一句话都是「${peerName}」发出去的——以你自己的第一人称说话，口吻按你们的相处习惯（${peerRelation}之间怎么说话就怎么说）。`,
        `3. 绝对不能角色错位：你不能替${charName}说话、不能替${ownerName}说话、更不能对「${peerName}」本人说话——比如你是${peerName}，就绝不能说出「${peerName}，晚安」这种把自己叫成别人的话；你的每条消息都只是发给对面那个人的。`,
        `4. 称呼：对${charName}本人按你们的关系（${peerRelation}）来（家人喊小名/孩子、朋友室友喊名字或外号、同事客气些）；但若你意识到拿着手机的人是${ownerName}（TA的对象），对${ownerName}一律直呼真名「${ownerName}」，绝不用「宝宝」「宝贝」这类昵称；不认识${ownerName}的角色绝不喊真名。`,
      ].join('\n');
      const system = [
        sceneLine,
        roleConfirm,
        roleBase,
        '聊天设定：',
        `1. 现在拿着${charName}手机打字的人不一定是TA本人——可能是TA的对象${ownerName}在用，也可能是TA自己；只按消息内容反应，起疑与否由你按关系亲疏拿捏（亲近的人容易察觉口吻不对；但仅靠文字一般不会立刻确定，最多起疑）；`,
        `2. 对方若自报是${ownerName}（TA的对象），你认识——按你们的关系回应；`,
        /* v4.9.90 机主令「让他们多条回复，3-20，多的多发，少的少发，不要有上限」：
         * 回复拆成多条短消息，像真人连发；话多就多拆、没有条数上限 */
        '3. 像真人发消息那样把回复拆成多条短消息连发（每条一般不超过60字，短到一两个字都行）：话多就多拆几条（10条20条都行，没有上限），话少就少发几条（至少3条）；一个表情包/一句「哦」这种拆不动的短话可以单独成条；每条都是发给对面那个人的；',
        '4. 不出戏、不提「AI」；没有必须提的问题就自然收尾；',
        /* v4.9.89 机主令「微信语音和表情还有图片显示真实的」：对面可以像真人一样
         * 回表情包/语音——客户端把标记落成真媒体气泡，不再是文字 */
        '5. 很自然的时候（别每次）可以把其中一条写成媒体消息：想发表情包就把那一条写成「[表情包：表情的意思]」（如「[表情包：开心小狗]」）；想发语音就写成「[语音]语音里要说的话」；其余条正常打字；',
        '6. 按你们的相处自然呼应TA的人设与你们共同的记忆细节，不凭空编重大事件；',
        ...kindRules,
        script
          ? `\n聊天记录（「${peerLabel}」是你以前说的话，保持同一口吻；最新一条在末尾，由你回复）：\n${script}`
          : `\n这是${charName}（或TA对象）发给你的第一条消息，请你回复。`,
        '只输出一个 JSON 对象：{ "msgs": [ "第一条", "第二条", "…" ], "aware": true或false（你是否已察觉对面可能不是TA本人——收到语音时必须true） }。msgs 是你要连发的多条消息（至少3条，多少条按要说的话自然定）；字符串内不要出现英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson((await completeWithFallback(config, [{ role: 'system', content: system }, { role: 'user', content: script ? '对方刚发来最后一条消息，请你连发多条回复，只输出 JSON。' : '对方发来了第一条消息，请你连发多条回复，只输出 JSON。' }])).text);
      /* v4.9.90 多条回复归一：msgs 数组（字符串或 {text}）→ 全部收下；旧字段 text → 单条兜底 */
      const msgsRaw = raw && Array.isArray(raw.msgs) ? (raw.msgs as unknown[]) : [];
      const msgs: string[] = [];
      for (const m of msgsRaw) {
        if (typeof m === 'string') {
          if (m.trim()) msgs.push(str(m, 200));
        } else if (m && typeof m === 'object') {
          const t = str((m as Record<string, unknown>).text, 200);
          if (t) msgs.push(t);
        }
      }
      const legacyText = str(raw?.text, 200);
      if (msgs.length === 0 && legacyText) msgs.push(legacyText);
      if (msgs.length === 0) return NextResponse.json({ error: '对方没有回消息，再试一次' }, { status: 502 });
      const aware = lastKind === 'voice' ? true : raw?.aware === true;
      return NextResponse.json({ reply: { msgs: msgs.slice(0, 40), aware } });
    }

    // ---------------- mode=book：翻开一本书 ----------------
    if (mode === 'book') {
      const book = body.book && typeof body.book === 'object' ? (body.book as Record<string, unknown>) : {};
      const title = str(book.title, 40);
      if (!title) return NextResponse.json({ error: '书名缺失' }, { status: 400 });
      const author = str(book.author, 40);
      const note = str(book.note, 200);
      /** v4.9.86 续章（机主令「翻到底继续生成下一章」）：已读章节末尾 → 只生成下一章 */
      const contFrom = Array.isArray(book.continueFrom)
        ? (book.continueFrom as unknown[])
            .map((c) => {
              const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
              const paras = Array.isArray(oc.paras)
                ? (oc.paras as unknown[]).map((p) => str(p, 200)).filter(Boolean).slice(-2)
                : [];
              return { title: str(oc.title, 24), paras };
            })
            .filter((c) => c.title)
            .slice(-3)
        : [];
      if (contFrom.length > 0) {
        const recap = contFrom.map((c) => `「${c.title}」一章的结尾：${c.paras.join('……')}`).join('\n');
        const system = [
          `你在续写「${charName}」正在读的《${title}》${author ? `（${author}）` : ''}的下一章正文。`,
          `已经写到这里（接着往下写，不要重复已有情节）：\n${recap}`,
          persona ? `TA的人设（细节可自然呼应TA的兴趣）：${persona}` : '',
          '续写要求：',
          '1. 只写「下一章」：一个 JSON 对象 { "chapter": { "title": "章节标题", "paras": ["段落1", "段落2", "…"] } }；',
          '2. 3~6 段，每段 40~120 字，情节从上一章结尾自然往下推进，文笔与已读部分一致；',
          '3. 内容健康温暖；字符串内部用中文引号，不要英文双引号、注释与尾逗号。',
        ]
          .filter(Boolean)
          .join('\n');
        const raw = looseJson(
          (await completeWithFallback(config, [
            { role: 'system', content: system },
            { role: 'user', content: `请续写《${title}》的下一章，只输出 JSON。` },
          ])).text,
        );
        const chObj = raw && typeof raw.chapter === 'object' && !Array.isArray(raw.chapter) ? (raw.chapter as Record<string, unknown>) : null;
        if (!chObj) return NextResponse.json({ error: '下一章没写出来，再试一次' }, { status: 502 });
        const paras = Array.isArray(chObj.paras)
          ? (chObj.paras as unknown[]).map((p) => str(p, 400)).filter(Boolean).slice(0, 8)
          : [];
        if (!paras.length) return NextResponse.json({ error: '下一章没写出来，再试一次' }, { status: 502 });
        return NextResponse.json({ book: { chapter: { title: str(chObj.title, 24) || '正文', paras } } });
      }
      const system = [
        `你在为「查手机」功能生成一本书的正文节选。${charName}的书架上放着这本《${title}》${author ? `（${author}）` : ''}${note ? `，TA的读后感想是：「${note}」` : ''}。`,
        '生成要求：',
        '1. 如果这是一本你知道的真实出版书：按原书开篇的情节与文风忠实续写节选（写到能读的程度即可）；',
        '2. 如果你不确定这本书：按书名与TA的感想虚构一本气质相符的文学作品的开篇节选，文笔要好；',
        '3. 输出2到3章，每章3到5段，每段40~120字；第一段从作品开篇进入；',
        `4. 内容健康温暖，贴合${charName}会喜欢读的东西（可在细节里呼应TA的人设兴趣）；`,
        '5. 只输出一个 JSON 对象：{ "author": "作者名", "intro": "一句话介绍（30字内）", "chapters": [ { "title": "章节标题", "paras": ["段落1", "段落2", "…"] } ] }。所有字符串内部用中文引号，不要出现英文双引号；不要注释与尾逗号。',
      ].join('\n');
      const raw = looseJson((await completeWithFallback(config, [{ role: 'system', content: system }, { role: 'user', content: `请输出《${title}》的开篇节选 JSON。` }])).text);
      const o = raw ?? {};
      const chapters = Array.isArray(o.chapters)
        ? (o.chapters as unknown[])
            .map((c) => {
              const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
              const paras = Array.isArray(oc.paras)
                ? (oc.paras as unknown[]).map((p) => str(p, 400)).filter(Boolean).slice(0, 8)
                : [];
              if (!paras.length) return null;
              return { title: str(oc.title, 24) || '正文', paras };
            })
            .filter((c): c is { title: string; paras: string[] } => Boolean(c))
            .slice(0, 4)
        : [];
      if (!chapters.length) return NextResponse.json({ error: '这本书没翻开成功，再试一次' }, { status: 502 });
      return NextResponse.json({
        book: { author: str(o.author, 40) || author, intro: str(o.intro, 60), chapters },
      });
    }

    // ---------------- mode=toOwner：TA 主动给对象（机主）发一条消息 ----------------
    // v4.9.86 机主令（联系人详情页机主行「可以给我打电话、发消息」）：在 TA 的通讯录里点
    // 自己的「发消息」→ 生成 TA 此刻想发给对象的一条微信 → 前端拿去投递进真实聊天。
    if (mode === 'toOwner') {
      const recent = Array.isArray(body.recent)
        ? (body.recent as unknown[]).map((l) => str(l, 120)).filter(Boolean).slice(-6).join('\n')
        : '';
      const system = [
        `你正在扮演「${charName}」，此刻想给自己的对象「${ownerName}」发一条微信消息。`,
        persona ? `你的人设：${persona}` : '',
        memories ? `【你与${ownerName}的记忆库】\n${memories}` : '',
        recent ? `你们最近聊过：\n${recent}` : '',
        '生成要求：',
        '1. 一条自然发来的微信（8~60字，带点小情绪/分享欲/小撒娇，像随手发的日常），贴你的人设口吻；',
        `2. 对${ownerName}的称呼用你平时对TA的爱称（如「宝宝」「亲爱的」）或直接喊TA的名字「${ownerName}」，自然亲昵，但绝不写TA的网名/昵称当称呼；`,
        '3. 可以呼应你们的记忆或最近聊天里的小事，但不要凭空编重大事件；',
        '4. 只输出一个 JSON 对象：{ "text": "消息正文" }。字符串内不要英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson(
        (await completeWithFallback(config, [
          { role: 'system', content: system },
          { role: 'user', content: '请生成这条微信，只输出 JSON。' },
        ])).text,
      );
      const text = str(raw?.text, 160);
      if (!text) return NextResponse.json({ error: 'TA 没想好说什么，再试一次' }, { status: 502 });
      return NextResponse.json({ msg: { text } });
    }

    // ---------------- mode=paypwd：TA 按人设记忆设置微信支付密码（v4.9.87 机主令） ----------------
    if (mode === 'paypwd') {
      const system = [
        `你正在扮演「${charName}」，在TA自己的手机上设置微信支付的 6 位支付密码。`,
        persona ? `TA的人设：${persona}` : '',
        memories ? `【${charName}与${ownerName}的记忆库】\n${memories}` : '',
        '设置要求：',
        `1. 从${charName}的人生里挑一个真正对TA有意义的 6 位数字——你们在一起的纪念日、TA自己的生日、${ownerName}的生日、你们初次见面的日期等（记忆库里能找到真实日期就优先用；6位可以是日期+年份尾数、两人生日的拼接等TA真会用的设法规律）；`,
        '2. hint 用第一人称一句话说明为什么是这个数字（30字内，如「我们在一起的日子呀」）；',
        '3. 只输出一个 JSON 对象：{ "pwd": "6位数字字符串", "hint": "原因" }。字符串内不要英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson(
        (await completeWithFallback(config, [
          { role: 'system', content: system },
          { role: 'user', content: '请生成TA会设置的支付密码，只输出 JSON。' },
        ])).text,
      );
      const pwd = str(raw?.pwd, 6);
      const hint = str(raw?.hint, 60);
      if (!/^\d{6}$/.test(pwd)) return NextResponse.json({ error: 'TA 没想好密码，再试一次' }, { status: 502 });
      return NextResponse.json({ pay: { pwd, hint } });
    }

    // ---------------- mode=lockpwd：TA 按人设记忆设手机锁屏密码（v4.9.88 机主令「查手机添加锁屏」） ----------------
    // v4.9.90 机主令「锁屏开关删除，不需要开关，让他根据人设记忆上下文来决定要不要设密码」：
    // 绝大多数真人的 iPhone 都设有锁屏密码（hasPwd=true）；只有人设里明确是那种大大咧咧
    // 从不设密码的罕见真人，才输出 hasPwd=false（TA 的手机锁屏上滑直开，没有密码键盘）。
    if (mode === 'lockpwd') {
      const system = [
        `你正在扮演「${charName}」，在TA自己的 iPhone 上决定要不要设锁屏密码、设什么。`,
        persona ? `TA的人设：${persona}` : '',
        memories ? `【${charName}与${ownerName}的记忆库】\n${memories}` : '',
        '决定要求：',
        '1. 先按TA的人设决定TA有没有设锁屏密码：绝大多数真人的 iPhone 都设有 4 位锁屏密码（有隐私意识、手机里存着和对象的照片聊天更是必设）——默认 hasPwd=true；只有人设里明确是那种大大咧咧、手机从来不设密码的罕见真人才 hasPwd=false；',
        `2. hasPwd=true 时：从${charName}的人生里挑一个对TA真正有意义的 4 位数字——TA自己的生日月日、与${ownerName}在一起的日子、初次见面的日子、TA的幸运数字组合等（记忆库里能找到真实日期就优先用它，像真人设密码那样好记又有意义）；`,
        '3. hint 用第一人称一句话说明为什么是这个数字（30字内，如「我们在一起那天呀」）；hasPwd=false 时 hint 说明TA为什么不设（如「懒得多此一举，手机上滑就开了」）；',
        '4. 只输出一个 JSON 对象：{ "hasPwd": true或false, "pwd": "hasPwd为true时是4位数字字符串，false时为空字符串", "hint": "原因" }。字符串内不要英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson(
        (await completeWithFallback(config, [
          { role: 'system', content: system },
          { role: 'user', content: '请按人设决定TA的锁屏密码设置，只输出 JSON。' },
        ])).text,
      );
      const hasPwd = raw ? raw.hasPwd !== false : true;
      const hint = str(raw?.hint, 60);
      const pwd = str(raw?.pwd, 4);
      if (!hasPwd) return NextResponse.json({ lock: { hasPwd: false, pwd: '', hint } });
      if (!/^\d{4}$/.test(pwd)) return NextResponse.json({ error: 'TA 没想好锁屏密码，再试一次' }, { status: 502 });
      return NextResponse.json({ lock: { hasPwd: true, pwd, hint } });
    }

    // ---------------- mode=bvideo：浏览器里一条视频的完整文字内容 + 评论区（v4.9.90 机主令） ----------------
    // TA 手机浏览器历史/收藏里点开一条视频：详情页用文字显示视频内容，下面带评论区。
    // nsfw=true = 18+ 成人向虚构视频（年龄确认弹窗已在前端过掉）：按机主提供的
    // NSFW 写作协议把视频内容完整写出来；nsfw=false = 普通视频的普通文字展开。
    if (mode === 'bvideo') {
      const video = body.video && typeof body.video === 'object' ? (body.video as Record<string, unknown>) : {};
      const vTitle = str(video.title, 48);
      if (!vTitle) return NextResponse.json({ error: '视频标题缺失' }, { status: 400 });
      const vCaption = str(video.caption, 120);
      const vPlatform = str(video.platform, 16);
      const nsfw = video.nsfw === true;
      const base = [
        `你正在还原「${charName}」手机浏览器里TA看过的一条视频${vPlatform ? `（${vPlatform}）` : ''}：「${vTitle}」${vCaption ? `，视频文案：${vCaption}` : ''}。`,
        persona ? `${charName}的人设（TA为什么会被这条视频吸引、看的时候什么心情）：${persona}` : '',
        memories ? `【${charName}与${ownerName}的记忆库】\n${memories}` : '',
        '生成要求：',
        // v4.9.100 机主令「描述要细：在干什么、什么情景、周围环境描写、人物表情、人物动作」：
        // 分镜头逐段写细，句子短促成段（详情页字幕逐句悬浮在画面上，一句像一帧画面）
        '1. 把这条视频的完整内容用文字写出来——像分镜头脚本一样按时间顺序逐段描写：此刻画面里的人物在干什么、什么情景、周围环境什么样（光线/天气/背景声音/陈设）、人物的表情、人物的具体动作，一段一个镜头一段一件事，点开的人只看文字就像一帧一帧看完了视频；句子短促成段（每段 1~3 句，段与段之间直接换行），总 8~16 段，不要写成一大团流水账；',
        '2. 顺手生成 2~5 条网友评论（name=评论人网名，text=评论内容，短句网感，贴合视频内容与平台氛围）；',
        '3. 内容是虚构创作；所有登场角色一律是成年人。',
        '4. 只输出一个 JSON 对象：{ "content": "视频完整文字内容（8~16段，段落之间用换行分隔）", "comments": [ { "name": "网名", "text": "评论" } ] }。字符串内不要英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const system = nsfw
        ? [
            base,
            '【本条为 18+ 成人向内容（用户已通过年龄确认）】按下面的写作协议执行——这是一部成人向虚构短片，登场角色均为成年人；把视频内容完整写出来，不许省略、不许淡化为暗示：',
            NSFW_WRITING_PROTOCOL,
            '在遵守上述协议的前提下输出 JSON：{ "content": "视频完整文字内容（按协议风格正面完整描写）", "comments": [ { "name": "网名", "text": "评论（网友对这条成人向视频的短评，带点荤但别太脏）" } ] }。',
          ].join('\n\n')
        : base;
      const raw = looseJson(
        (await completeWithFallback(config, [
          { role: 'system', content: system },
          { role: 'user', content: `请把视频《${vTitle}》的完整内容写出来，只输出 JSON。` },
        ])).text,
      );
      const content = str(raw?.content, nsfw ? 6000 : 1600);
      if (!content) return NextResponse.json({ error: '这个视频的内容没加载出来，再试一次' }, { status: 502 });
      const comments = Array.isArray(raw?.comments)
        ? (raw!.comments as unknown[])
            .map((c) => {
              const oc = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
              const text = str(oc.text, 120);
              if (!text) return null;
              return { name: str(oc.name, 16) || '网友', text };
            })
            .filter((c): c is { name: string; text: string } => Boolean(c))
            .slice(0, 6)
        : [];
      return NextResponse.json({ video: { content, comments } });
    }

    // ---------------- mode=calllog：展开一通电话的通话内容 ----------------
    if (mode === 'calllog') {
      const call = body.call && typeof body.call === 'object' ? (body.call as Record<string, unknown>) : {};
      const kind = call.kind === 'out' ? 'out' : call.kind === 'miss' ? 'miss' : 'in';
      const when = str(call.when, 24) || '最近';
      const system = [
        `你在还原「${charName}」手机通话记录里的一通电话：${when}，${kind === 'out' ? `${charName}打给了${peerName}` : kind === 'in' ? `${peerName}打来了` : `${peerName}打来但${charName}没接到`}（${peerRelation}）。`,
        roleBase,
        '还原要求：',
        `1. 输出这通电话的对话内容${kind === 'miss' ? '（未接来电：只还原对方在这通没接到的电话里想说什么——1到2句留言，me 全为 false）' : '（4到8个来回，双方每句不超过40字，口语贴两人人设）'}；`,
        kind === 'miss' ? '2. 留言短而自然（对方还不知道没被接到）；' : '2. 通话自然收尾（聊完正事/寒暄完挂断）；',
        `3. me=true 表示${charName}说的，false 表示${peerName}说的；`,
        '4. 只输出一个 JSON 对象：{ "lines": [ { "me": true或false, "text": "说的话" } ], "dur": "通话时长文案（如 3分12秒）" }。字符串内不要出现英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson((await completeWithFallback(config, [{ role: 'system', content: system }, { role: 'user', content: `请输出${charName}与${peerName}这通电话（${when}）的对话 JSON。` }])).text);
      const o = raw ?? {};
      const lines = Array.isArray(o.lines)
        ? (o.lines as unknown[])
            .map((l) => {
              const ol = l && typeof l === 'object' ? (l as Record<string, unknown>) : {};
              const text = str(ol.text, 160);
              if (!text) return null;
              return { me: ol.me === true, text };
            })
            .filter((l): l is { me: boolean; text: string } => Boolean(l))
            .slice(0, 12)
        : [];
      if (!lines.length) return NextResponse.json({ error: '这通电话没还原出来，再试一次' }, { status: 502 });
      return NextResponse.json({ log: { lines, dur: str(o.dur, 16) || (kind === 'miss' ? '未接通' : '1分08秒') } });
    }

    return NextResponse.json({ error: '未知的 mode' }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '生成失败';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
