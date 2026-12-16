/**
 * 「查手机」共享逻辑层（纯函数，前后端通用——同 contacts.ts 口径）。
 *
 * 产品形态（机主令）：
 * - 主屏新 App「查手机」：点开 → 选择要看谁的手机（AI 联系人列表）→
 *   进入「TA 的手机」——一套与机主手机同款风格的 iOS 界面（状态栏/主屏图标网格/各 App 内容页）；
 * - TA 手机里的内容（微信与亲友的聊天 / 朋友圈 / 相册 / 备忘录 / 日历 / 最近播放 / 短信 /
 *   通话记录 / 设置里藏着的小心思）由后端 LLM 按「TA 的人设 + 双方记忆 + 最近真实聊天」生成；
 * - TA 与机主在微信/信息里的聊天记录展示「机主手机里存的那份真实记录」（前端直读本地，
 *   不经 LLM），TA 侧其余内容由 LLM 生成；
 * - 生成的内容包按联系人缓存在 IndexedDB kv；每个 App 内容页支持「换一批」（按 section 重新生成，
 *   其余 section 保留）。
 *
 * 本文件只放：类型 / section 常量 / LLM JSON 提取与逐段归一化 / 内容包合并与空包兜底 /
 * 缓存键。不依赖 React，后端 route 与前端组件共用，保证两端字段口径永远一致。
 */

// ---------------- 类型 ----------------

export interface PeekDevice {
  /** 手机型号（按人设消费水平，如 iPhone 15 Pro / Redmi K70） */
  model: string;
  /** 壁纸画面描述（一句话） */
  wallpaper: string;
  /** 电量 0~100 */
  battery: number;
  /** 运营商 */
  carrier: string;
  /** 存储用量文案（如「128G 还剩 23G」） */
  storage: string;
}

export interface PeekChatLine {
  /** true = TA 自己发的（TA 手机里靠右） */
  me: boolean;
  text: string;
}

export interface PeekChat {
  /** 聊天对象名字（TA 现实中的亲友，按人设背景虚构：妈妈/闺蜜/同事…） */
  peer: string;
  /** 该对象与 TA 的关系（如 妈 / 大学室友 / 同事） */
  relation: string;
  lines: PeekChatLine[];
}

export interface PeekMomentComment {
  name: string;
  text: string;
}

export interface PeekMoment {
  text: string;
  when: string;
  likes: string[];
  comments: PeekMomentComment[];
}

export interface PeekPhoto {
  /** 照片名（相册标题） */
  title: string;
  /** 画面描述：TA 第一人称拍的照片（拍了什么/在哪/光线）——也用作生图提示词基底 */
  desc: string;
}

export interface PeekNote {
  title: string;
  text: string;
  when: string;
}

export interface PeekEvent {
  when: string;
  what: string;
  tag: string;
}

export interface PeekSong {
  song: string;
  artist: string;
}

export interface PeekSms {
  from: string;
  text: string;
  when: string;
}

export interface PeekCall {
  name: string;
  /** miss 未接 / in 打入 / out 打出 */
  kind: 'miss' | 'in' | 'out';
  when: string;
}

/**
 * 通用 App 内容卡片（v4.9.78 机主令「主界面有的 APP，AI 手机里面都要有」）：
 * TA 手机里每一个与机主同款的 App，点开都是这样一组由 LLM 按人设生成的卡片。
 */
export interface PeekAppCard {
  /** 卡片标题（短句，如商品名/闹钟时间/帖子标题） */
  title: string;
  /** 卡片正文 */
  text: string;
  /** 时间（可选） */
  when: string;
  /** 短标签（可选，如 分类/状态） */
  tag: string;
}

export interface PeekPack {
  v: number;
  createdAt: number;
  charName: string;
  device: PeekDevice;
  /** TA 给机主设的微信备注名（体现亲昵度） */
  remark: string;
  /** TA 藏在手机里没告诉机主的一段小心思（设置页彩蛋） */
  secret: string;
  wxChats: PeekChat[];
  moments: PeekMoment[];
  album: PeekPhoto[];
  notes: PeekNote[];
  events: PeekEvent[];
  songs: PeekSong[];
  sms: PeekSms[];
  calls: PeekCall[];
  /** 通用 App 内容（按需懒生成，key = AppId；只存生成过的 App） */
  apps: Record<string, PeekAppCard[]>;
}

/** 可单独「换一批」重新生成的内容段 */
export type PeekSection = keyof Omit<PeekPack, 'v' | 'createdAt' | 'charName'>;

export const PEEK_SECTIONS: PeekSection[] = [
  'device', 'remark', 'secret', 'wxChats', 'moments', 'album', 'notes', 'events', 'songs', 'sms', 'calls', 'apps',
];

/**
 * 通用 App 内容提示词（route 组 apps 段的 system prompt 用）：
 * 主屏有专属内容页的 App（微信/照片/备忘录/日历/音乐/电话/信息/设置/联系人/相机→相册）
 * 之外，其余 App 点开时按这里的说明生成 4~6 张卡片。
 * 文案基调与主内容包一致：贴 TA 人设、引用与机主的真实记忆、温暖不出戏。
 */
export const PEEK_APP_HINTS: Record<string, string> = {
  taobao: '淘宝订单与购物车：title=商品名，text=订单状态/想买的理由（可带价格），tag=分类（服饰/数码/礼物）。至少一条是给机主买的东西',
  weather: 'TA 所在城市的近几天天气：title=城市+日期，text=天气+气温+适合穿什么，tag=晴/雨/多云',
  browser: 'TA 的浏览与搜索记录：title=网页标题或搜索词，text=TA 搜它的原因/看点（与机主相关的优先），when=时间',
  clock: 'TA 的闹钟列表：title=闹钟时间（如 07:30），text=闹钟标签与原因（叫醒自己给机主发早安/纪念日早起），tag=已开/已关',
  themes: 'TA 的主题与壁纸设置：title=主题或壁纸名，text=TA 选它的氛围与理由（比如配机主同款的情侣主题）',
  files: 'TA 的文件：title=文件名，text=文件内容（存着机主的照片/扫描的合照票根/录音），when=时间',
  reminders: 'TA 的提醒事项：title=事项，text=细节（给机主准备生日惊喜/纪念日订餐厅/取快递），when=时间，tag=已完成/进行中',
  calculator: 'TA 的计算器记录：title=算式，text=TA 在算什么（一起旅行的预算/给机主买礼物的钱/AA 账）',
  recorder: 'TA 的语音备忘录：title=录音名（带时长），text=录了什么（偷偷给机主练的生日歌/会议要点），when=时间',
  appstore: 'TA 最近更新与下载的应用：title=应用名，text=更新内容或 TA 用它干什么，when=时间',
  memory: 'TA 的记忆库——TA 也用记忆记下和机主的点滴：title=记忆标题，text=记忆内容（第一次见面/机主的小习惯/某个约定），when=时间',
  worldbook: 'TA 的世界书——TA 记录的小设定：title=条目名，text=设定内容（两人的暗号/TA 自己的小传/未来的计划）',
  meituan: 'TA 的美团订单：title=外卖/电影/酒店名，text=订单细节（和机主吃的那顿火锅/看的电影），when=时间，tag=分类',
  couple: 'TA 的情侣空间：title=板块（恋爱天数/小事记/待办），text=内容（和机主的点滴记录），when=时间',
  cottage: 'TA 的拾光小屋：title=房间或作物，text=布置与收成（刚换了新地毯，等机主来参观），when=时间',
  forum: 'TA 在 X 论坛的发帖与回帖：title=帖子标题，text=TA 的发言（按人设口吻，可以是求助/晒幸福/吐槽），when=时间，tag=发帖/回帖',
  reading: 'TA 的书架：title=书名，text=读到哪了/一句话感想（想推荐给机主的书优先），when=时间',
  mcp: 'TA 连接的工具服务：title=服务名，text=TA 用它做什么（查天气/订闹钟/写日记）',
  jumpjump: 'TA 的跳一跳战绩：title=最高分或对局，text=战况（和机主比谁跳得远），when=时间',
  ddz: 'TA 的斗地主战绩：title=对局，text=胜负与欢乐豆变化（被机主的炸弹炸哭），when=时间',
  gomoku: 'TA 的五子棋战绩：title=对局，text=和谁下/胜负（和机主下故意让了三子还是输了），when=时间',
  drawguess: 'TA 的你画我猜战绩：title=画过的词，text=名场面（机主把西瓜画成地雷/TA 一笔就猜中），when=时间',
  undercover: 'TA 的谁是卧底战绩：title=对局与身份，text=战况（TA 当卧底藏到最后一轮/被机主一眼看穿），when=时间',
  wishlist: 'TA 的愿望清单：title=愿望，text=想和机主一起做的事（想去看海/想养一只猫），tag=期待中/已实现',
  gamerecord: 'TA 的游戏战绩汇总：title=游戏名，text=总场次/胜率/最高分（哪个游戏总输给机主），tag=分数',
  phonepeek: '彩蛋——TA 也装了查手机：title=TA 查过的内容，text=TA 悄悄翻机主手机的记录（看了机主的相册/朋友圈/和朋友的聊天，还偷笑了），when=时间',
};

export const PEEK_V = 1;

// ---------------- 基础归一化小工具 ----------------

function str(v: unknown, max = 500, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : fallback;
}

/** 正文类字段：保留换行，压空行 */
function body(v: unknown, max = 600): string {
  if (typeof v !== 'string') return '';
  return v
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, max);
}

function arr<T>(v: unknown, max: number, map: (x: unknown, i: number) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (let i = 0; i < v.length && out.length < max; i++) {
    const r = map(v[i], i);
    if (r) out.push(r);
  }
  return out;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

// ---------------- 逐段归一化 ----------------

function normDevice(v: unknown): PeekDevice {
  const o = obj(v);
  const battery = Number(o.battery);
  return {
    model: str(o.model, 40, 'iPhone'),
    wallpaper: str(o.wallpaper, 80, '一张随手拍的晚霞'),
    battery: Number.isFinite(battery) ? Math.min(100, Math.max(3, Math.round(battery))) : 68,
    carrier: str(o.carrier, 20, '中国移动'),
    storage: str(o.storage, 30, '还剩不少空间'),
  };
}

function normWxChats(v: unknown): PeekChat[] {
  return arr<PeekChat>(v, 3, (item) => {
    const o = obj(item);
    const lines = arr<PeekChatLine>(o.lines, 10, (ln) => {
      const l = obj(ln);
      const text = str(l.text, 160);
      if (!text) return null;
      return { me: l.me === true, text };
    });
    if (!lines.length) return null;
    return { peer: str(o.peer, 24, '好友'), relation: str(o.relation, 24, '朋友'), lines };
  });
}

function normMoments(v: unknown): PeekMoment[] {
  return arr<PeekMoment>(v, 4, (item) => {
    const o = obj(item);
    const text = body(o.text, 300);
    if (!text) return null;
    const likes = Array.isArray(o.likes) ? o.likes.map((x) => str(x, 16)).filter(Boolean).slice(0, 8) : [];
    const comments = arr<PeekMomentComment>(o.comments, 3, (c) => {
      const oc = obj(c);
      const t = str(oc.text, 80);
      if (!t) return null;
      return { name: str(oc.name, 16, '朋友'), text: t };
    });
    return { text, when: str(o.when, 16, '最近'), likes, comments };
  });
}

function normAlbum(v: unknown): PeekPhoto[] {
  return arr<PeekPhoto>(v, 4, (item) => {
    const o = obj(item);
    const desc = body(o.desc, 200);
    if (!desc) return null;
    return { title: str(o.title, 24, '随手拍'), desc };
  });
}

function normNotes(v: unknown): PeekNote[] {
  return arr<PeekNote>(v, 5, (item) => {
    const o = obj(item);
    const text = body(o.text, 260);
    if (!text) return null;
    return { title: str(o.title, 24, '备忘'), text, when: str(o.when, 16, '') };
  });
}

function normEvents(v: unknown): PeekEvent[] {
  return arr<PeekEvent>(v, 5, (item) => {
    const o = obj(item);
    const what = str(o.what, 60);
    if (!what) return null;
    return { when: str(o.when, 24, '近期'), what, tag: str(o.tag, 12, '生活') };
  });
}

function normSongs(v: unknown): PeekSong[] {
  return arr<PeekSong>(v, 8, (item) => {
    const o = obj(item);
    const song = str(o.song, 40);
    if (!song) return null;
    return { song, artist: str(o.artist, 30, '未知歌手') };
  });
}

function normSms(v: unknown): PeekSms[] {
  return arr<PeekSms>(v, 5, (item) => {
    const o = obj(item);
    const text = str(o.text, 140);
    if (!text) return null;
    return { from: str(o.from, 24, '通知'), text, when: str(o.when, 16, '') };
  });
}

function normCalls(v: unknown): PeekCall[] {
  return arr<PeekCall>(v, 6, (item) => {
    const o = obj(item);
    const name = str(o.name, 24);
    if (!name) return null;
    const k = o.kind === 'miss' || o.kind === 'in' || o.kind === 'out' ? o.kind : 'in';
    return { name, kind: k, when: str(o.when, 20, '最近') };
  });
}

/** 通用 App 卡片归一化（最多 6 张，title/text 至少有一样） */
function normAppCards(v: unknown): PeekAppCard[] {
  return arr<PeekAppCard>(v, 6, (item) => {
    const o = obj(item);
    const title = str(o.title, 24, '');
    const text = body(o.text, 150);
    if (!title && !text) return null;
    return { title, text, when: str(o.when, 16, ''), tag: str(o.tag, 10, '') };
  });
}

/**
 * apps 段归一化：targets 传本次要生成的 AppId 列表（只保留这些 key，LLM 幻觉的其余 key 丢弃）；
 * targets 缺省 = 全量读取（缓存整包回读用），仅保留已知 App 的 key。
 */
function normApps(v: unknown, targets?: string[]): Record<string, PeekAppCard[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const src = v as Record<string, unknown>;
  const keys = targets ?? Object.keys(src).filter((k) => typeof PEEK_APP_HINTS[k] === 'string');
  const out: Record<string, PeekAppCard[]> = {};
  for (const k of keys) {
    const cards = normAppCards(src[k]);
    if (cards.length > 0) out[k] = cards;
  }
  return out;
}

// ---------------- LLM JSON 提取 ----------------

/** 智能闭合被截断的 JSON（maxTokens 截断场景）：丢掉最后一个不完整元素，按嵌套栈补闭合括号 */
function closeTruncatedJson(s: string): string | null {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  let lastSafe = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (esc) { esc = false; continue; }
    if (inStr && c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '{' || c === '[') stack.push(c);
    else if (c === '}' || c === ']') stack.pop();
    // 值分隔逗号处 = 前一个元素已完整结束，可安全作为截断点
    if (c === ',' && stack.length > 0) lastSafe = i;
  }
  if (stack.length === 0) return null; // 不缺闭合：不是截断问题，别硬修
  const base = lastSafe >= 0 ? s.slice(0, lastSafe) : s;
  // 重扫 base 的嵌套栈（lastSafe 之后的残骸已丢弃）
  const st2: string[] = [];
  let in2 = false;
  let e2 = false;
  for (let i = 0; i < base.length; i++) {
    const c = base[i];
    if (e2) { e2 = false; continue; }
    if (in2 && c === '\\') { e2 = true; continue; }
    if (c === '"') { in2 = !in2; continue; }
    if (in2) continue;
    if (c === '{' || c === '[') st2.push(c);
    else if (c === '}' || c === ']') st2.pop();
  }
  if (in2 || st2.length === 0) return null;
  return base + st2.reverse().map((c) => (c === '{' ? '}' : ']')).join('');
}

/** 从 LLM 回复里提取 JSON 对象：去代码围栏 → 取首个「{」到末个「}」→ 解析；失败返回 null */
export function extractPeekJson(text: string): Record<string, unknown> | null {
  if (!text) return null;
  let t = text.trim();
  t = t.replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```\s*$/, '');
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first < 0) return null;
  // 正常完整输出：first { 到 last }
  if (last > first) {
    const slice = t.slice(first, last + 1);
    try {
      return obj(JSON.parse(slice));
    } catch {
      try {
        return obj(JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')));
      } catch { /* 落到截断修复 */ }
    }
  }
  // 截断（maxTokens）/ 尾逗号都救不回：智能闭合兜底（丢残段保完整段）
  const candidates = [t.slice(first), last > first ? t.slice(first, last + 1).replace(/,\s*([}\]])/g, '$1') : ''];
  for (const cand of candidates) {
    if (!cand) continue;
    const closed = closeTruncatedJson(cand);
    if (!closed) continue;
    try {
      return obj(JSON.parse(closed));
    } catch { /* 下一候选 */ }
  }
  return null;
}

/**
 * 把 LLM 输出归一化成「只含请求 sections 的部分包」。
 * 每段独立归一化，LLM 漏输出/输出形态不对的段直接缺省（调用方保留旧值兜底），绝不整包失败。
 * appTargets：apps 段本次要生成的 AppId 列表（只在这些 key 上归一化，幻觉的其余 key 丢弃）。
 */
export function normalizePeekPartial(
  raw: Record<string, unknown>,
  sections: PeekSection[],
  appTargets?: string[],
): Partial<PeekPack> {
  const want = new Set<PeekSection>(sections);
  const out: Partial<PeekPack> = {};
  if (want.has('device')) out.device = normDevice(raw.device);
  if (want.has('remark')) out.remark = str(raw.remark, 30, '');
  if (want.has('secret')) out.secret = body(raw.secret, 240);
  if (want.has('wxChats')) out.wxChats = normWxChats(raw.wxChats);
  if (want.has('moments')) out.moments = normMoments(raw.moments);
  if (want.has('album')) out.album = normAlbum(raw.album);
  if (want.has('notes')) out.notes = normNotes(raw.notes);
  if (want.has('events')) out.events = normEvents(raw.events);
  if (want.has('songs')) out.songs = normSongs(raw.songs);
  if (want.has('sms')) out.sms = normSms(raw.sms);
  if (want.has('calls')) out.calls = normCalls(raw.calls);
  if (want.has('apps')) out.apps = normApps(raw.apps, appTargets);
  return out;
}

/** 归一化后的部分包里实际有内容的 sections（空段不覆盖旧内容） */
export function sectionsOfPartial(p: Partial<PeekPack>): PeekSection[] {
  const out: PeekSection[] = [];
  if (p.device) out.push('device');
  if (p.remark !== undefined && p.remark) out.push('remark');
  if (p.secret) out.push('secret');
  if (p.wxChats?.length) out.push('wxChats');
  if (p.moments?.length) out.push('moments');
  if (p.album?.length) out.push('album');
  if (p.notes?.length) out.push('notes');
  if (p.events?.length) out.push('events');
  if (p.songs?.length) out.push('songs');
  if (p.sms?.length) out.push('sms');
  if (p.calls?.length) out.push('calls');
  if (p.apps && Object.keys(p.apps).length > 0) out.push('apps');
  return out;
}

/** 部分包并入整包（新段覆盖旧段，缺省保留；apps 按 key 合并——只覆盖本次生成过的 App） */
export function mergePeekPack(
  base: PeekPack | null,
  partial: Partial<PeekPack>,
  charName: string,
): PeekPack {
  const b: PeekPack = base ?? emptyPeekPack(charName);
  return {
    v: PEEK_V,
    createdAt: Date.now(),
    charName,
    device: partial.device ?? b.device,
    remark: partial.remark !== undefined ? partial.remark : b.remark,
    secret: partial.secret ?? b.secret,
    wxChats: partial.wxChats ?? b.wxChats,
    moments: partial.moments ?? b.moments,
    album: partial.album ?? b.album,
    notes: partial.notes ?? b.notes,
    events: partial.events ?? b.events,
    songs: partial.songs ?? b.songs,
    sms: partial.sms ?? b.sms,
    calls: partial.calls ?? b.calls,
    apps: { ...(b.apps ?? {}), ...(partial.apps ?? {}) },
  };
}

/** 空内容包兜底（LLM 全链失败时前端仍能进 TA 的手机——只读真实聊天那一页） */
export function emptyPeekPack(charName: string): PeekPack {
  return {
    v: PEEK_V,
    createdAt: 0,
    charName,
    device: { model: 'iPhone', wallpaper: '一张安静的晚霞', battery: 68, carrier: '中国移动', storage: '' },
    remark: '',
    secret: '',
    wxChats: [],
    moments: [],
    album: [],
    notes: [],
    events: [],
    songs: [],
    sms: [],
    calls: [],
    apps: {},
  };
}

/** 缓存读取的整包归一化（坏档兜底空包，字段缺失容错） */
export function normalizePeekPack(raw: unknown, charName: string): PeekPack | null {
  const o = obj(raw);
  if (!o || typeof o.createdAt !== 'number') return null;
  const pack = mergePeekPack(
    null,
    {
      device: o.device ? normDevice(o.device) : undefined,
      remark: typeof o.remark === 'string' ? o.remark.slice(0, 30) : undefined,
      secret: typeof o.secret === 'string' ? o.secret.slice(0, 240) : undefined,
      wxChats: Array.isArray(o.wxChats) ? normWxChats(o.wxChats) : undefined,
      moments: Array.isArray(o.moments) ? normMoments(o.moments) : undefined,
      album: Array.isArray(o.album) ? normAlbum(o.album) : undefined,
      notes: Array.isArray(o.notes) ? normNotes(o.notes) : undefined,
      events: Array.isArray(o.events) ? normEvents(o.events) : undefined,
      songs: Array.isArray(o.songs) ? normSongs(o.songs) : undefined,
      sms: Array.isArray(o.sms) ? normSms(o.sms) : undefined,
      calls: Array.isArray(o.calls) ? normCalls(o.calls) : undefined,
      apps: o.apps ? normApps(o.apps) : undefined,
    },
    charName,
  );
  pack.createdAt = o.createdAt;
  return pack;
}

// ---------------- 缓存键（IndexedDB kv） ----------------

/** 内容包缓存键（按联系人隔离） */
export const peekPackKey = (contactId: string) => `phone-peek-pack-v${PEEK_V}:${contactId}`;
/** 相册已生成照片（dataURL 数组，与 album 项一一对应；null = 该张还没生成/生成失败） */
export const peekAlbumKey = (contactId: string) => `phone-peek-album-v${PEEK_V}:${contactId}`;
/** TA 的手机壁纸（dataURL） */
export const peekWallKey = (contactId: string) => `phone-peek-wall-v${PEEK_V}:${contactId}`;
