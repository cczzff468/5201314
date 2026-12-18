import { NextRequest, NextResponse } from 'next/server';
import { completeWithFallback, extractUpstreamConfig, readJsonBody } from '@/lib/server-llm';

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
 *   注入真实聊天感知块（TA 被问起按人设决定告不告诉）。
 *
 * 请求：{ config?, mode, charName, persona?, ownerName?, memories?,
 *         peer?: { name, relation, lines? }, turns?: { me: boolean, text: string, kind?: 'text'|'voice'|'image'|'sticker'|'redpacket'|'transfer'|'family'|'location'|'textcard', dur?: number, amount?: number }[],
 *         call?: { kind, when }, book?: { title, author?, note?, continueFrom? }, scene?: 'wx' | 'sms' | 'x' }
 * 响应：call → { reply: { text, aware, hangup } }；chat → { reply: { text, aware } }
 *       book → { book: { author, intro, chapters } }（book.continueFrom 时 = { book: { chapter } } 只续下一章）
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
    // v4.9.86 机主令「不是每个人都是宝宝」：回复里对说话人的称呼必须符合你们的关系——
    // 妈妈/爸爸喊小名或名字、朋友直呼其名或外号、同事客气称呼；「宝宝/宝贝/亲亲」这类
    // 恋人称呼是 TA 对 TA 对象才用的，你作为亲友绝不这么说（除非你本来就有这习惯且关系极亲近）。
    `称呼红线：你对说话人的称呼必须符合「${peerRelation}」这个关系（家人喊小名/孩子、朋友喊名字或外号、同事客气些）；绝不用「宝宝」「宝贝」这类恋人称呼——那是${charName}对TA对象才用的，你不会这么叫。`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    // ---------------- mode=call：接电话 ----------------
    if (mode === 'call') {
      const script = turnsToScript(turns, peerName, '来电的人');
      const system = [
        `你正在接一通打给「${charName}」的电话，你扮演接电话方「${peerName}」（${peerRelation}）。`,
        roleBase,
        '通话设定：',
        `1. 现在拿起${charName}手机打电话的人不一定是${charName}本人——可能是TA自己，也可能是TA的对象${ownerName}，或是别人；说话内容由对方打字决定，你只按听到的内容反应；`,
        '2. 是否察觉「不是TA本人」由你拿捏：关系越亲近越容易察觉（妈妈/对象级别的亲友聊两句就能听出不对劲），不熟或大大咧咧的人则可能一直没发现；察觉后要有真实反应（疑惑、追问、打趣、试探都可以，但不要突然挂断除非对方明显冒犯）；',
        `3. 如果对方自报身份（比如「我是${ownerName}，TA的对象」），你认识这个人——按你们的关系自然回应（长辈会热情关心、朋友会调侃、同事会客气）；`,
        '4. 说话像真实通话：口语化、一句一答、每句不超过40字；不写动作旁白、不出戏、不提「AI」「系统」；',
        '5. 结尾自然，不要每句都问问题。',
        script
          ? `\n通话到目前为止（新的一句由你接）：\n${script}`
          : `\n电话刚接通，对面还没说话——请输出你接起电话的第一句（喂/称呼${charName}的小名/随口寒暄，贴你的人设语气）。`,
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
      const meLabel = `${charName}`;
      const lastTurn = turns[turns.length - 1];
      const lastKind = lastTurn && lastTurn.me && lastTurn.kind !== 'text' ? lastTurn.kind : 'text';
      const script = turns
        .map((t) =>
          t.kind === 'voice'
            ? `${t.me ? meLabel : peerName}：[发来一条语音消息${t.dur ? `，约${t.dur}秒` : ''}。语音内容：${t.text.trim() || '（听不清说了什么）'}]`
            : t.kind === 'image'
              ? `${t.me ? meLabel : peerName}：[发来一张照片：${t.text.trim()}]`
              : t.kind === 'sticker'
                ? `${t.me ? meLabel : peerName}：[发来一个表情包：${t.text.trim() || '一个表情'}]`
                : t.kind === 'redpacket'
                  ? `${t.me ? meLabel : peerName}：[发来一个微信红包，金额¥${t.amount.toFixed(2)}，祝福语：「${t.text.trim() || '恭喜发财，大吉大利'}」]`
                  : t.kind === 'transfer'
                    ? `${t.me ? meLabel : peerName}：[转账给你¥${t.amount.toFixed(2)}${t.text.trim() ? `，转账说明：${t.text.trim()}` : ''}]`
                    : t.kind === 'family'
                      ? `${t.me ? meLabel : peerName}：[给你送了一张亲属卡，每月消费上限¥${t.amount}，留言：${t.text.trim() || '你消费我买单'}]`
                      : t.kind === 'location'
                        ? `${t.me ? meLabel : peerName}：[发来一个位置：${t.text.trim()}]`
                        : t.kind === 'textcard'
                          ? `${t.me ? meLabel : peerName}：[发来一张文字图片，上面写着：${t.text.trim()}]`
                          : `${t.me ? meLabel : peerName}：「${t.text.trim()}」`,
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
      const system = [
        sceneLine,
        roleBase,
        '聊天设定：',
        `1. 现在替${charName}打字发消息的人不一定是TA本人——可能是TA的对象${ownerName}在用TA的手机，也可能是TA自己；只按消息内容反应，察觉与否由你按关系亲疏拿捏（亲近的人容易察觉口吻不对；但仅靠文字一般不会立刻确定，最多起疑）；`,
        `2. 对方若自报是${ownerName}（TA的对象），你认识——按你们的关系回应；`,
        '3. 每条回复不超过60字，像真人发消息；不出戏、不提「AI」；没有必须提的问题就自然收尾；',
        /* v4.9.89 机主令「微信语音和表情还有图片显示真实的」：对面可以像真人一样
         * 回表情包/语音——客户端把标记落成真媒体气泡，不再是文字 */
        '4. 偶尔（很自然的时候才用，别每次）可以回媒体消息：想发表情包就把整条输出成「[表情包：表情的意思]」（如「[表情包：开心小狗]」）；想发语音就输出「[语音]语音里要说的话」——其余情况正常打字；',
        '5. 按你们的相处自然呼应TA的人设与你们共同的记忆细节，不凭空编重大事件；',
        ...kindRules,
        script
          ? `\n聊天记录（最新一条在末尾，由你回复）：\n${script}`
          : `\n这是${charName}（或TA对象）发给你的第一条消息，请你回复。`,
        '只输出一个 JSON 对象：{ "text": "你的回复（60字内）", "aware": true或false（你是否已察觉对方可能不是TA本人——收到语音时必须true） }。字符串内不要出现英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson((await completeWithFallback(config, [{ role: 'system', content: system }, { role: 'user', content: script ? '对方刚发来最后一条消息，请你回复，只输出 JSON。' : '对方发来了第一条消息，请你回复，只输出 JSON。' }])).text);
      const text = str(raw?.text, 200);
      if (!text) return NextResponse.json({ error: '对方没有回消息，再试一次' }, { status: 502 });
      const aware = lastKind === 'voice' ? true : raw?.aware === true;
      return NextResponse.json({ reply: { text, aware } });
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
        '2. 可以呼应你们的记忆或最近聊天里的小事，但不要凭空编重大事件；',
        '3. 只输出一个 JSON 对象：{ "text": "消息正文" }。字符串内不要英文双引号。',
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
    if (mode === 'lockpwd') {
      const system = [
        `你正在扮演「${charName}」，在TA自己的 iPhone 上设置锁屏密码（4位数字）。`,
        persona ? `TA的人设：${persona}` : '',
        memories ? `【${charName}与${ownerName}的记忆库】\n${memories}` : '',
        '设置要求：',
        `1. 从${charName}的人生里挑一个对TA真正有意义的 4 位数字——TA自己的生日月日、与${ownerName}在一起的日子、初次见面的日子、TA的幸运数字组合等（记忆库里能找到真实日期就优先用它，像真人设密码那样好记又有意义）；`,
        '2. hint 用第一人称一句话说明为什么是这个数字（30字内，如「我们在一起那天呀」）；',
        '3. 只输出一个 JSON 对象：{ "pwd": "4位数字字符串", "hint": "原因" }。字符串内不要英文双引号。',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = looseJson(
        (await completeWithFallback(config, [
          { role: 'system', content: system },
          { role: 'user', content: '请生成TA会设置的锁屏密码，只输出 JSON。' },
        ])).text,
      );
      const pwd = str(raw?.pwd, 4);
      const hint = str(raw?.hint, 60);
      if (!/^\d{4}$/.test(pwd)) return NextResponse.json({ error: 'TA 没想好锁屏密码，再试一次' }, { status: 502 });
      return NextResponse.json({ lock: { pwd, hint } });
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
