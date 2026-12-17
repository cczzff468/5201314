/**
 * v4.9.83 E2E 测试种子（临时文件——测试完删除）：
 * 注入查手机测试联系人「小漾」+ 真实情侣空间 state（couple-space:state）
 * + 一条活跃的一起听会话（music-together-active:guest）到本浏览器 IndexedDB。
 */
const now = Date.now();
const DAY = 86_400_000;
const d = new Date();
const todayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const yDate = new Date(now - DAY);
const yesterdayKey = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;
const CID = 'e2e-xy-4983';

const contact = {
  id: CID,
  kind: 'char',
  ownerId: null,
  name: '小漾',
  nickname: null,
  gender: '女',
  age: '23',
  height: null,
  weight: null,
  persona: '机主的女朋友：温柔粘人、爱吃火锅、爱追剧、偶尔小傲娇；说话轻声细语，喜欢用"机主"称呼对方',
  background: '杭州一家设计公司的插画师，和机主异地恋中，养了一只叫煤球的猫',
  expressStyle: '温柔轻声细语',
  customRules: null,
  occupation: '插画师',
  company: null,
  region: '杭州',
  birthday: '3月5日',
  relation: '女朋友',
  relationToUser: null,
  phone: null,
  wechatId: null,
  wechatPassword: null,
  qqId: null,
  qqPassword: null,
  avatar: null,
  avatars: null,
  isFriend: true,
  altOf: null,
  createdAt: now - 90 * DAY,
  updatedAt: now,
};

const coupleState = {
  meName: '20060620',
  taName: '小漾',
  signature: '慢慢来，比较快',
  coupleNo: 'CP4983210',
  anniversary: '2024-08-17',
  annivExtra: [{ key: 'ta-birthday', label: '小漾的生日', date: '3月5日' }],
  married: false,
  marriedAt: null,
  invite: { partnerContactId: CID, partnerApp: null, pendingInvite: null, invitedOnce: true },
  missYou: 23,
  missYouByDay: { [todayKey]: 1 },
  missSince: '2024-08-17',
  missMadeUp: [],
  missCards: 0,
  taMissYou: 18,
  taMissYouByDay: {},
  boardNotes: [
    { id: 'b1', from: 'ta', text: '今天降温了，记得穿那件我给你买的卫衣，不许逞强。', at: now - 3600e3, pinned: true, comments: [] },
    { id: 'b2', from: 'me', text: '周末去看那部你想看的电影吧，票我已经收藏好了。', at: now - DAY, comments: [] },
  ],
  boardBg: null,
  trailFeed: [
    { id: 't1', dateKey: todayKey, t: '21:14', kind: 'unlock', text: '小漾 21:14 解锁了手机，第一条消息就是发给机主的', detail: '锁屏壁纸还是上个月你们的合照', at: now - 1800e3 },
    { id: 't2', dateKey: yesterdayKey, t: '08:02', kind: 'music', text: '小漾早上通勤单曲循环了一路《小幸运》', at: now - DAY - 3600e3 },
    { id: 't3', dateKey: yesterdayKey, t: '19:40', kind: 'app', text: '小漾睡前在备忘录里写了明天的约会清单', at: now - DAY },
  ],
  quiz: [{ id: 'q1', q: '机主最像哪种动物？', a: '树袋熊——挂在 TA 身上就睡着了', at: now - 3 * DAY }],
  quizTa: [
    { q: '你最喜欢机主哪一点？', a: '做什么都把我放在第一位，藏着掖着的那种', at: now - 2 * DAY, withMe: true },
  ],
  letters: [{ id: 'l1', text: '见字如面。杭州今晚又下雨了，我撑伞回家的时候，突然特别特别想你。等下个月见面，想和你把西湖边那条路再走一遍。——你的人', at: now - 5 * DAY, openAfterDays: 0 }],
  aiLetters: [
    { id: 'al1', text: '机主亲启：今天画图画到一半，突然很想你。想把每一种温柔的颜色都留给我们的以后。煤球在旁边打呼噜，它也想你了。', at: now - 10 * 3600e3 },
  ],
  moods: [
    { id: 'm1', emoji: '🥰', text: '机主中午打电话哄我午睡，嘴角一直没下来', at: now - 7200e3, from: 'ta' },
    { id: 'm2', emoji: '😢', text: '方案被甲方打回第三次了，委屈。想机主。', at: now - 2 * DAY, from: 'ta' },
    { id: 'm3', emoji: '😊', text: '今天给机主点了他最爱的糖醋排骨外卖', at: now - 3 * DAY, from: 'me' },
  ],
  tarotReadings: {
    [CID]: [
      {
        id: 'tr1',
        at: now - 4 * DAY,
        themeKey: 'love',
        themeLabel: '恋爱运势',
        question: '',
        spreadKey: 'three',
        spreadName: '时间之流',
        spread: ['过去', '现在', '未来'],
        cards: [
          { defId: 'major-06', reversed: false },
          { defId: 'cups-06', reversed: false },
          { defId: 'major-08', reversed: false },
        ],
        per: [
          '你们的过去：恋人牌——一开始就是双向奔赴，谁也没犹豫过',
          '你们的现在：圣杯六——像回到小孩子一样互相宠着，简单又踏实',
          '你们的未来：力量牌——异地的距离被你们一点点驯服，会越走越近',
        ],
        overall: '你们的关系正处在被认真呵护的阶段：TA 看起来软软的，其实一直在主动维系这段感情。多打电话、多说想 TA，牌面会更好看。',
        aiUsed: true,
      },
    ],
  },
  hundred: [0, 3, 7],
  hundredItems: {
    '0': { img: null, desc: '在西湖边一起喂了鸽子', date: '9月20日', place: '杭州西湖', byTa: false },
    '3': { img: null, desc: '一起吃了鸳鸯锅（红汤归TA）', date: '10月2日', place: '海底捞', byTa: true },
    '7': { img: null, desc: '视频连线一起看了日出', date: '10月18日', place: '各自的天台', byTa: false },
  },
  pactAt: now - 10 * DAY,
  pactTitle: '吵架不过夜协议',
  pactPreamble: '我们是彼此最重要的人，所以认真约定：',
  pactClauses: ['吵架不许提分手', '冷战不许超过两小时', '睡前必须和好，和好要抱抱'],
  pactSignMe: '20060620',
  pactSignTa: '小漾',
  pactMeAt: now - 10 * DAY,
  pactTaAt: now - 10 * DAY + 3600e3,
  pacts: [{ id: 'p1', title: '吵架不过夜协议', preamble: '', clauses: ['吵架不许提分手', '冷战不许超过两小时'], signMe: '20060620', signTa: '小漾', meAt: now - 10 * DAY, taAt: now - 10 * DAY + 3600e3, at: now - 10 * DAY, status: 'signed' }],
  examResult: { title: '恋爱默契大考', score: 92, comment: '机主对小漾的了解已经可以出题考别人了——但第 7 题选错了，罚你周末多打一小时电话', answers: {}, byTa: true, at: now - 4 * DAY },
  examHistory: [{ id: 'eh1', title: '恋爱默契大考', score: 92, comment: '很棒', answers: {}, byTa: true, questions: [], at: now - 4 * DAY }],
  zodiac: { me: '双鱼座', ta: '巨蟹座' },
  zodiacReading: { me: '双鱼座', ta: '巨蟹座', score: 93, text: '你们是彼此的情绪港湾：一个负责浪漫，一个负责把浪漫过成日子。', glow: 'TA 总能第一时间察觉机主的低落，然后什么都不问地陪着', advice: '少一点"我猜你想说"，多直接开口问', watch: '巨蟹敏感，别拿玩笑试探底线', at: now - 6 * DAY },
  chronicle: [
    { id: 'c1', text: '你们在西湖边正式在一起，那天 TA 穿了白裙子', at: new Date('2024-08-17T16:00:00').getTime() },
    { id: 'c2', text: 'TA 第一次坐高铁来看机主，站台上跑着扑过来', at: now - 60 * DAY },
  ],
  chronicleMonths: [
    { ym: '2024-08', status: '在一起' },
    { ym: '2024-09', status: '第一次异地见面' },
    { ym: '2025-05', status: '异地但很甜' },
  ],
  stoneEngraved: true,
  status: '双向奔赴的异地恋，一天比一天近',
  statusExam: { my: {}, ta: {}, at: now - 6 * DAY },
  impressionsMe: ['温柔', '可靠', '画画超棒', '有点小馋'],
  impressionsTa: ['踏实', '嘴硬心软', '糖醋排骨一绝'],
  replies: [{ id: 'r1', prompt: 'TA 说"我没事"', reply: '"没事"就是最大的事，先抱再说', at: now - 9 * DAY }],
  replyBest: 8,
  replyTa: null,
  replyRun: [],
  albums: [
    {
      id: 'a1',
      name: '我们的日常',
      photos: [
        { kind: 'textcard', desc: '雨天的西湖', text: '你撑着伞回头看我的那张', byTa: false, at: now - 20 * DAY },
        { kind: 'textcard', desc: '深夜的火锅', text: '鸳鸯锅红汤那半永远归我', byTa: true, at: now - 12 * DAY },
        { kind: 'textcard', desc: '煤球打呼噜', text: '你的猫比你还先睡着', byTa: true, at: now - 2 * DAY },
      ],
    },
  ],
};

const togetherSession = {
  contactId: CID,
  name: '小漾',
  avatar: null,
  distanceKm: 3.2,
  since: now - 22 * 60e3,
  segStart: now - 22 * 60e3,
};

export async function seed() {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('ios-phone-db');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  await new Promise((res, rej) => {
    const tx = db.transaction(['kv', 'contacts'], 'readwrite');
    const kv = tx.objectStore('kv');
    kv.put({ key: 'couple-space:state', value: coupleState });
    kv.put({ key: 'music-together-active:guest', value: togetherSession });
    const ct = tx.objectStore('contacts');
    ct.put(contact);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
  return { ok: true, cid: CID };
}

export const contactId = CID;
