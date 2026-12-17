'use client';

/**
 * 退出网页后续复（服务端接力）的客户端接线：
 *
 * 一、上报（页面关闭时）：
 *   pagehide 时遍历「还在流式接收」的会话（chat-stream-store 活跃 payload）与「还在逐条投递」
 *   的会话（ai-delivery 未落盘尾部），用 sendBeacon 上报 /api/chat/bg：
 *   - 流没跑完（mode=generate）→ 服务端用同一套生成链路把回复生成出来；
 *   - 投递没落盘完（mode=deliver）→ 现成消息文本直接入服务端 pending 队列。
 *   beacon meta 携带 会话显示名 + 压缩后的角色头像（registerBgSession 时预压缩缓存，
 *   pagehide 同步读取）——服务端 Web Push 通知用它展示「谁发来的」。
 *   服务端完成后：① 尽力发 Web Push（每条消息一条系统通知，含头像）；
 *   ② 向 SSE 长连接广播 bg-pending 事件。
 *
 * 二、拉取（页面打开后）：
 *   - 聊天页挂载 / 回前台：pullBgPending(sessionKey) 拉取本会话待达消息（服务端即清除），
 *     由各 App 走原有投递管线（buildReplyMsgs → enqueueBatch → 逐条落盘+灵动岛弹窗+未读角标）；
 *   - 会话列表页挂载：peekBgBadgeCounts() 拉各会话待达条数 → 未读角标（同一批条目只提示一次，
 *     localStorage 去重；拉取投递后自动解除）；
 *   - 接力窗口内：旧实现是 2.5s 轮询，已废除 —— 改为常驻 SSE 长连接（/api/events），
 *     服务端 enqueue 时广播 bg-pending 事件，pullBgPending 收到事件立即拉取（零轮询、零延迟）；
 *     SSE 断线/多实例部署收不到广播时靠挂载/回前台首拉与 Web Push 保底，不丢消息。
 *   - v1.9.8 全局接力守望者（bg-relay-watcher.ts，PhoneShell 引入）：SSE 连接改为启动即常驻
 *     （startBgSse，原懒启动平时无连接、广播无人听），守望者常驻订阅 bg-pending 事件 +
 *     回前台/重连补拉 + 20s 兜底轮询 peekAll —— 服务端有待达消息时**不进 APP 直接弹灵动岛
 *     横幅**（正式落盘投递仍由聊天页挂载拉取完成，守望者弹过的会话做横幅抑制防重复弹）。
 *
 * 会话显示名/头像由聊天页挂载时 registerBgSession 注册（beacon 携带，Web Push 标题/头像用；
 * 未注册时服务端回退为 App 名、无头像）。
 */

import { getActiveStreamPayloads, handoffStreamsToBgRelay } from '../chat-stream-store';
import { getDeliveringSessionKeys, peekPendingMsgs, purgeDeliveryQueueExact } from './ai-delivery';

export interface BgSessionMeta {
  title: string;
  app: 'wechat' | 'qq' | 'chat';
  /** 角色头像（路径或 dataURL，原样传入）：挂载时预压缩成 ≤96px 圆形 JPEG 存缓存，pagehide 同步取用 */
  avatar?: string | null;
}

interface SessionMetaEntry {
  title: string;
  app: 'wechat' | 'qq' | 'chat';
  /** 压缩后的头像 dataURL（异步就绪后回填；pagehide 直接同步读） */
  avatarSmall?: string;
  /** 压缩时用的原头像（回填时校验会话没被重新注册） */
  avatarRaw?: string;
}

/** 待拉取的接力消息（服务端 pending 项） */
export interface BgPendingItem {
  id: string;
  /** 消息文本数组：single=true 时 texts[0] 是一次完整回复原文（可能含 &&& 分段/动作标记）；
   *  single=false 时每项就是一条独立消息文本 */
  texts: string[];
  single: boolean;
  createdAt: number;
  /** v2.4.48：错误占位项（生成全部失败的系统提示）——聊天页投递时跳过，绝不落成聊天消息 */
  error?: boolean;
}

// ---------------- 会话元数据（beacon 携带显示名+头像，Web Push 标题/通知头像用） ----------------

const sessionMetas = new Map<string, SessionMetaEntry>();

/**
 * v12 通知头像常驻登记（机主令「通知头像常显 AI 真实照片，不许掉回文字头像」）：
 * 压缩出真头像 dataURL 后 fire-and-forget 推给原生层登记（registerNotifyAvatar）——
 * 原生侧落盘 PNG + 登记簿记「会话键/联系人id/角色名 → 头像」，此后 WebView 冻结、
 * beacon 没带上头像、BgNotifyPoller 后台轮询发通知时，都能按登记簿兜底取真照片。
 * sessionKey（wx:xxx / qq:xxx / sms:c:xxx / assistant）解析出 contactId 一起登记。
 */
function pushAvatarRegistry(sessionKey: string, title: string, small: string | null): void {
  if (!small || !small.startsWith('data:image/')) return;
  try {
    const contactId =
      sessionKey.startsWith('wx:') || sessionKey.startsWith('qq:')
        ? sessionKey.slice(3)
        : sessionKey.startsWith('sms:c:')
          ? sessionKey.slice(5)
          : null;
    void import('./native-perception')
      .then((m) =>
        m.registerNotifyAvatar({
          key: sessionKey,
          contactId,
          title,
          avatar: small,
        }),
      )
      .catch(() => null);
  } catch {
    /* 登记失败静默（通知回落原有三级兜底） */
  }
}

export function registerBgSession(sessionKey: string, meta: BgSessionMeta): void {
  sessionMetas.set(sessionKey, { title: meta.title, app: meta.app, avatarRaw: meta.avatar ?? undefined });
  // v4.7.0 最近会话同步给原生（ChatRelayService 前台通知「你的宝宝正在回复」右侧头像
  // 按会话键从头像登记簿取真照片；旧壳无此桥时静默跳过）
  try {
    const N = (window as unknown as { AIPhoneNative?: { noteLastChatSession?: (json: string) => void } }).AIPhoneNative;
    if (N && typeof N.noteLastChatSession === 'function') {
      N.noteLastChatSession(JSON.stringify({ sessionKey, title: meta.title ?? '' }));
    }
  } catch {
    /* 旧壳无此桥：静默 */
  }
  // 头像预压缩（异步）：pagehide 是同步瞬间取不到异步结果，这里挂载时就压好缓存。
  // v4.7.0 预算根修：旧版用默认 2600 字符（Web Push 4KB payload 时代的限制），
  // 96px JPEG 真照片普遍 3~8K 字符——一律超限返回 null → beacon meta 不带头像 →
  // 服务端 sessionMetas/pollNative 无头像 → 原生登记簿也没登记 → BgNotifyPoller
  // 后台弹的回复通知右侧只剩 monogram 首字兑底图（机主令「回复通知不显示头像」
  // 直接根因；主动消息走 localNotify 200K 预算所以一直正常）。beacon 预算 55K，
  // 头像给 24K 上限：真照片绰绰有余，消息体仍留 ~30K 空间。
  const raw = meta.avatar;
  if (raw) {
    void compressAvatarForPush(raw, meta.title, 24_000).then((small) => {
      const cur = sessionMetas.get(sessionKey);
      // 会话期间头像没被重新注册/没被清掉才回填
      if (cur && cur.avatarRaw === raw && small) cur.avatarSmall = small;
      // v12：真头像压缩成功 → 原生登记簿常驻（通知头像断网/冻结也能拿到）
      if (cur && cur.avatarRaw === raw && small) pushAvatarRegistry(sessionKey, meta.title, small);
    });
  } else {
    // v2.4.34 头像永不缺席：会话没头像（没传/空串）→ 用标题首字画 monogram 兜底，
    // 通知/Web Push 右侧头像绝不空缺（原生侧另有同款 monogram 双保险）
    // v12：monogram 兜底不登记（登记簿只存真照片，monogram 留给原生三级兜底）
    void compressAvatarForPush('', meta.title).then((small) => {
      const cur = sessionMetas.get(sessionKey);
      if (cur && !cur.avatarSmall && small) cur.avatarSmall = small;
    });
  }
}

export function unregisterBgSession(sessionKey: string): void {
  sessionMetas.delete(sessionKey);
}

// ---------------- 头像压缩（Web Push 通知 icon 用；≤2600 字符，超出放弃） ----------------

/** Web Push payload 上限 4096 字节：头像 dataURL 预算 2600 字符（留余量给标题/正文/tag） */
const AVATAR_PUSH_MAX = 2600;

const avatarCompCache = new Map<string, string | null>();
const AVATAR_CACHE_MAX = 64;

/**
 * v11 通知头像统一出口（机主令「APP 系统通知右侧头像显示 AI 头像，不要只显文字头像」）：
 * 把联系人头像（App 槽位优先，回退全局默认）压成 96px 满铺 dataURL，供电/吃醋锁定/
 * 拉回/未接留言等 notifyIfHidden 调用点直接传 opts.avatar。相对路径/URL/dataURL 源都能压；
 * 无头像/压缩失败返回 undefined（原生侧再走 monogram/默认头像三级兜底）。
 */
export async function notifyAvatarOf(
  // v4.9.75 tsc 收口：ContactRecord.avatars 带 | null（无分身头像时置 null）——参数历史上
  // 只收 undefined，全项目 7 个调用点全被拦。运行时 contact.avatars?.[app] 对 null 天然安全。
  contact: { avatar?: string | null; avatars?: { wx?: string | null; qq?: string | null; sms?: string | null; phone?: string | null } | null } | null | undefined,
  app: 'wx' | 'qq' | 'sms' | 'phone',
  fallbackTitle = 'TA',
): Promise<string | undefined> {
  try {
    if (!contact) return undefined;
    const per = contact.avatars?.[app];
    const src = per || contact.avatar || null;
    if (!src) return undefined;
    return (await compressAvatarForPush(src, fallbackTitle, 200_000)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** 把任意头像（路径/dataURL）压成 96px dataURL；失败/超限返回 null（通知不带头像）。
 *  v4.6.0（机主令「右侧头像还是不显示」根修）：删掉 JS 侧 monogram 兑底——旧版
 *  src 空/加载失败时画灰底白字首字 dataURL 当「头像」上报，恰好把真照片从整条链上挤掉：
 *  beacon meta/原生登记簿（registerNotifyAvatar）拿到的是 monogram，此后所有通知都拿
 *  登记簿里的 monogram 兑底，真照片永远没机会落盘。现在加载失败一律返回 null，原生侧
 *  按自己的四级链（登记簿真照片 → monogram → 默认头像）兑底，首张真照片一旦压缩成功
 *  就会覆盖登记，不再被 monogram 影子登记永久遮蔽。
 *  v2.4.35 起导出：message-notifications（原生 localNotify 通道）与本模块共用——
 *  原生层无法下载 WebView 的 localhost URL，头像/图标必须先在 JS 侧转成 dataURL 再过桥。
 *  v2.4.46：① maxChars 参数化——Web Push 通道保持 2600（payload 4096B 上限），原生
 *  localNotify 通道放开到 200k（Capacitor 桥无 4KB 限制，旧版共用 2600 让头像频繁被
 *  丢弃 → 右侧只剩 monogram）。
 *  v11 白边根修（机主令「通知右侧头像剪裁不要有白边」）：旧版「白底方形画布 + 圆形
 *  clip 圆内画图」产出的是【圆形头像外露白色四角】的 JPEG——ROM 按方形/圆角渲染大
 *  图标时白角肉眼可见（看着就是一圈白边）。新版满铺口径：
 *  ① 先按满铺（center-crop 铺满整块方形画布）画一次；
 *  ② 探测画布四角透明度（源头像是圆形/圆角透明底 PNG 时四角是透明像素）；
 *  ③ 四角有透明 → 该头像本身是圆图：放大 √2 重画（圆的内接正方形恰好铺满画布——
 *     四角落在圆上，不再有透明区），白底只作兜底垫底色，正常路径绝无白角外露；
 *  ④ 四角不透明（普通方形照片）→ 满铺结果直接成立，无白边。
 *  monogram 兜底同步改为整块满铺灰底（不再是圆 clip 外露白角）。 */
export async function compressAvatarForPush(src: string, _title?: string, maxChars: number = AVATAR_PUSH_MAX): Promise<string | null> {
  const cacheKey = (src || '#empty') + (maxChars === AVATAR_PUSH_MAX ? '' : `#${maxChars}`);
  const cached = avatarCompCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const out = await new Promise<string | null>((resolve) => {
    try {
      const S = 96;
      const canvas = document.createElement('canvas');
      canvas.width = S;
      canvas.height = S;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      if (!src) {
        resolve(null); // v4.6.0：无头像源 → null（不再画 monogram；原生侧四级链兑底）
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => resolve(null), 4000);
      /** 满铺绘制：中心裁切放大到铺满整块方形画布（zoom=1 常规；zoom=√2 圆图去白角） */
      const drawFullBleed = (zoom: number) => {
        ctx.clearRect(0, 0, S, S);
        // 白底仅作兜底垫色（透明源头图放大后理论上全覆盖；真有露白也只是底色不是边）
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, S, S);
        const side = (Math.min(img.width, img.height) || S) / zoom;
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, S, S);
      };
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          // v11 满铺口径第一步：常规满铺（不再做圆形 clip——旧版就是白边根源）
          drawFullBleed(1);
          // 第二步：四角透明探测（圆头像 PNG 的四角是透明像素）
          let cornersTransparent = false;
          try {
            const inset = 2;
            const pts: [number, number][] = [
              [inset, inset],
              [S - 1 - inset, inset],
              [inset, S - 1 - inset],
              [S - 1 - inset, S - 1 - inset],
            ];
            for (const [px, py] of pts) {
              const d = ctx.getImageData(px, py, 1, 1).data;
              if (d[3] < 250) {
                cornersTransparent = true;
                break;
              }
            }
          } catch {
            /* getImageData 失败（跨域污染等）→ 当作不透明处理 */
          }
          // 第三步：圆图去白角——放大 √2 重画：圆的内接正方形恰好等于画布边长，
          // 四角刚好落在圆周上，透明区被完全裁掉（√2 放大只损失圆外空白，头像主体无损）
          if (cornersTransparent) drawFullBleed(Math.SQRT2);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        } catch {
          resolve(null); // 跨域污染画布等
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(null); // v4.6.0：头像加载失败 → null（不再画 monogram；原生侧四级链兑底）
      };
      img.src = src;
    } catch {
      resolve(null);
    }
  });
  const final = out && out.length <= maxChars ? out : null;
  avatarCompCache.set(cacheKey, final);
  if (avatarCompCache.size > AVATAR_CACHE_MAX) {
    const oldest = avatarCompCache.keys().next().value;
    if (oldest !== undefined) avatarCompCache.delete(oldest);
  }
  return final;
}

// ---------------- v6.0 APK 环境检测（根修「切后台 AI 不回复」） ----------------

/**
 * 是否运行在 APK 原生壳里（WebView 冻结风险环境）。
 *
 * v6.0 根修（机主令「发完消息马上切后台 AI 不回复」）：旧版检查 window.androidBridge——
 * 该对象【从未存在】！MainActivity 注入的桥名是 window.AIPhoneNative（见
 * android-shell/.../MainActivity.java:502 addJavascriptInterface(nativeBridge, "AIPhoneNative")），
 * 且 layout.tsx 预注入脚本会在 APK 里给 <html> 打 data-app-native="1" 标记。
 * 桥名对不上 → isApk 恒 false → 退后台交接（beacon 接力 + 本地流作废 + 原生轮询通知）
 * 在 APK 上【从未执行过】—— WebView 冻结后本地流静默死亡，既无服务端接力也无通知，
 * 机主回前台看不到任何回复（留在聊天页能回、切后台就不回的直接根因）。
 *
 * 现按三重信号判定（任一命中即 APK）：
 * ① data-app-native="1"（layout.tsx 首帧同步写入，最可靠且零时序风险）；
 * ② window.AIPhoneNative（MainActivity 注入的原生桥本体）；
 * ③ window.Capacitor 且 isNativePlatform()=true（Capacitor 壳内）；
 * 兼容旧变量名 window.androidBridge（若未来某壳真注入了它）。
 */
function isNativeApk(): boolean {
  try {
    if (document.documentElement.getAttribute('data-app-native') === '1') return true;
    const w = window as typeof window & {
      AIPhoneNative?: unknown;
      androidBridge?: unknown;
      Capacitor?: { isNativePlatform?: () => boolean };
    };
    if (w.AIPhoneNative) return true;
    if (w.androidBridge) return true;
    if (w.Capacitor && typeof w.Capacitor.isNativePlatform === 'function') {
      try {
        if (w.Capacitor.isNativePlatform()) return true;
      } catch {
        /* isNativePlatform 异常按非 APK 处理 */
      }
    }
    return false;
  } catch {
    return false;
  }
}

// ---------------- pagehide 上报（页面关闭瞬间的接力请求） ----------------

/** 未投递消息的文本（从 ai-delivery 的已调度未落盘队列里取正文） */
function undeliveredTexts(sessionKey: string): string[] {
  return peekPendingMsgs<{ content?: unknown }>(sessionKey)
    .map((m) => (m && typeof m === 'object' && typeof m.content === 'string' ? m.content : ''))
    .filter((t) => t.trim().length > 0);
}

// ---------------- 接力窗口登记（重开网页后知道服务端还有一批回复在路上） ----------------

/**
 * sendBeacon 发出后的短暂窗口内，服务端还在生成/入队接力回复；若用户比服务端先回到网页，
 * 首次拉取会是空 —— 不登记窗口的话用户得再切一次标签页才能收到。窗口存 sessionStorage：
 * pagehide 时写入、重开网页后读出，拉取时在窗口内轮询（见 pullBgPending）。
 */
const RELAY_KEY = 'bg-relay-until';
const RELAY_WINDOW_MS = 90_000;

function loadRelayWindows(): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const raw = window.sessionStorage.getItem(RELAY_KEY);
    const obj: unknown = raw ? JSON.parse(raw) : null;
    if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (typeof v === 'number' && v > Date.now()) out.set(k, v);
      }
    }
  } catch {
    // sessionStorage 不可用/损坏：无窗口登记（回页后首次拉不到就等下次回前台，行为同旧版）
  }
  return out;
}

function saveRelayWindows(windows: Map<string, number>): void {
  try {
    const obj: Record<string, number> = {};
    windows.forEach((v, k) => {
      obj[k] = v;
    });
    window.sessionStorage.setItem(RELAY_KEY, JSON.stringify(obj));
  } catch {
    // 写入失败不阻断接力
  }
}

/** pagehide 上报成功后登记窗口（本页 + sessionStorage 各记一份） */
function noteRelaySent(sessionKey: string): void {
  const windows = loadRelayWindows();
  windows.set(sessionKey, Date.now() + RELAY_WINDOW_MS);
  saveRelayWindows(windows);
}

/**
 * sendBeacon 单体上限 64KB：超出会静默丢弃，接力直接失效（长对话必然触发）。
 * 超限时裁剪上下文：保留首条（人设 system）+ 从尾部往前保留尽量多的消息，控制体在预算内。
 */
function fitBeaconPayload(body: Record<string, unknown>): string {
  const BUDGET = 55_000;
  const full = JSON.stringify(body);
  if (full.length <= BUDGET) return full;
  const payload = body.payload as { messages?: unknown[]; config?: unknown } | undefined;
  if (Array.isArray(payload?.messages) && payload.messages.length > 2) {
    const messages = payload.messages;
    const head = messages[0];
    const tail: unknown[] = [];
    let size = JSON.stringify({ ...body, payload: { ...payload, messages: [head] } }).length;
    for (let i = messages.length - 1; i > 0; i--) {
      const s = JSON.stringify(messages[i]).length;
      if (size + s > BUDGET - 256 || tail.length >= 30) break;
      tail.unshift(messages[i]);
      size += s;
    }
    return JSON.stringify({ ...body, payload: { ...payload, messages: [head, ...tail] } });
  }
  // 无法安全裁剪（只有一两条但单条巨大）：硬截字符串，保住接力能发出
  return full.slice(0, BUDGET);
}

function sendBgBeacon(body: Record<string, unknown>, sessionKey: string): void {
  try {
    const blob = new Blob([fitBeaconPayload(body)], { type: 'application/json' });
    if (navigator.sendBeacon('/api/chat/bg', blob)) noteRelaySent(sessionKey);
  } catch {
    // sendBeacon 不可用/被拦截 → 放弃接力（与旧行为一致：关页即丢）
  }
}

/** beacon meta：显示名 + 压缩头像（同步读取预压缩缓存，未就绪则不带头像） */
function beaconMeta(sessionKey: string): BgSessionMeta {
  const m = sessionMetas.get(sessionKey);
  return {
    title: m?.title ?? '',
    app: m?.app ?? 'chat',
    ...(m?.avatarSmall ? { avatar: m.avatarSmall } : {}),
  };
}

/**
 * 群聊会话（wx:group: / qq:group:）暂不接力：群页还没有拉取投递管线（说话人/动作标记
 * 依赖回合闭包），接力进服务端 pending 后永远没人拉，反而变成永远消不掉的幻影角标 ——
 * 群聊关页即丢（与旧版一致），单聊（wx: / qq: / sms:）全量接力。
 */
function isGroupSession(sessionKey: string): boolean {
  return sessionKey.startsWith('wx:group:') || sessionKey.startsWith('qq:group:');
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    try {
      const streams = getActiveStreamPayloads();
      // ① 流没跑完：上报 payload 让服务端接管生成（现成消息不重复上报，由新回复整体替代）
      for (const s of streams) {
        if (isGroupSession(s.sessionKey)) continue;
        sendBgBeacon(
          {
            mode: 'generate',
            sessionKey: s.sessionKey,
            payload: { messages: s.messages, config: s.config },
            meta: beaconMeta(s.sessionKey),
          },
          s.sessionKey,
        );
      }
      // ② 流已结束但逐条投递没落盘完：现成消息文本直接入队（重开后原样送达）
      for (const key of getDeliveringSessionKeys()) {
        if (isGroupSession(key)) continue;
        if (streams.some((s) => s.sessionKey === key)) continue;
        const texts = undeliveredTexts(key);
        if (texts.length === 0) continue;
        sendBgBeacon({ mode: 'deliver', sessionKey: key, texts, meta: beaconMeta(key) }, key);
      }
    } catch {
      // pagehide 里任何异常都吞掉（不影响卸载）
    }
  });

  // v2.4.27（第四十六轮·后台通知根修）+ v6.0 桥名根修：APK 退后台交接——与 pagehide 接力
  // 同一套 beacon，但触发点是 visibilitychange→hidden（切后台/锁屏 WebView JS 即将冻结，
  // pagehide 不触发，机主反馈「点进 APP 通知和悬浮通知才出现」的直接根因）。
  // ① 在流会话 → beacon(mode=generate, payload) 让服务端接管生成，随后本地流作废
  //   （冻结期间网络虽续但回调全挂；回前台本地续流 + 服务端接力会双回复——直接作废本地，
  //   回复完全走服务端 pending，原生 BgNotifyPoller 轮询弹 heads-up 通知）；
  // ② 已收完但没投完的会话 → beacon(mode=deliver, texts)，随后本地投递队列清空
  //   （purgeDeliveryQueueExact：回前台聊天页 pullBgPending 统一投递，不双投）。
  // 仅 APK 生效：浏览器标签退后台 JS 继续跑（节流但流不冻结），无需交接。
  // 仅单聊生效：群聊不走接力（与 pagehide 口径一致），群聊流保持原样回前台续上。
  const handoffApkStreamsToBgRelay = () => {
    try {
      const streams = getActiveStreamPayloads().filter((s) => !isGroupSession(s.sessionKey));
      for (const s of streams) {
        sendBgBeacon(
          {
            mode: 'generate',
            sessionKey: s.sessionKey,
            payload: { messages: s.messages, config: s.config },
            meta: beaconMeta(s.sessionKey),
          },
          s.sessionKey,
        );
      }
      const deliverKeys: string[] = [];
      for (const key of getDeliveringSessionKeys()) {
        if (isGroupSession(key)) continue;
        if (streams.some((s) => s.sessionKey === key)) continue;
        const texts = undeliveredTexts(key);
        if (texts.length === 0) continue;
        sendBgBeacon({ mode: 'deliver', sessionKey: key, texts, meta: beaconMeta(key) }, key);
        deliverKeys.push(key);
      }
      // 交接后作废本地流/清本地队列（防回前台双回复/双投递）
      if (streams.length > 0) handoffStreamsToBgRelay(streams.map((s) => s.sessionKey));
      for (const key of deliverKeys) purgeDeliveryQueueExact(key);
    } catch {
      // 交接失败静默（与 pagehide 同口径）
    }
  };
  document.addEventListener('visibilitychange', () => {
    try {
      if (document.visibilityState !== 'hidden') return;
      if (!isNativeApk()) return;
      handoffApkStreamsToBgRelay();
    } catch {
      // 交接失败静默（与 pagehide 同口径）
    }
  });

  // v2.5.13（机主令「切后台后 AI 不回复」双保险）：Page Lifecycle 的 freeze 事件——
  // WebView 即将被冻结前的最后一拍。正常时序上 visibilitychange→hidden 已交接并作废
  // 本地流（freeze 到来时 getActiveStreamPayloads 为空，天然幂等零重复）；极端 ROM 上
  // visibilitychange 不触发而 freeze 触发时，这里是流式回复不丢命的最后一道闸。
  document.addEventListener('freeze', () => {
    try {
      if (!isNativeApk()) return;
      handoffApkStreamsToBgRelay();
    } catch {
      // 交接失败静默
    }
  });
}

// ---------------- v4.6.0 原生聊天流交接（ChatStreamRelay 配套） ----------------

/**
 * 构造与 pagehide/visibilitychange beacon 完全同构的接力请求体（mode:'generate'）。
 * 流不在（已结束/已交接）返回 null。
 */
export function buildBgRelayBody(sessionKey: string): Record<string, unknown> | null {
  try {
    if (typeof window === 'undefined') return null;
    const s = getActiveStreamPayloads().find((x) => x.sessionKey === sessionKey);
    if (!s) return null;
    return {
      mode: 'generate',
      sessionKey: s.sessionKey,
      payload: { messages: s.messages, config: s.config },
      meta: beaconMeta(s.sessionKey),
    };
  } catch {
    return null;
  }
}

/**
 * v4.6.0（机主令「App 切后台 AI 不回复」根修·原生交接链）：
 * 流开始/进行中时把【接力请求体】登记给原生 ChatStreamRelay——
 * Activity onStop（原生生命周期回调，不依赖 WebView JS 存活）时由原生直接
 * POST /api/chat/bg {mode:'generate'}：WebView 被秒冻结、visibilitychange/
 * pagehide/freeze 三个 JS 交接闸都没来得及跑的场景，原生侧照样交接成功
 * （服务端接管生成 → pending 队列 → BgNotifyPoller 轮询弹通知 → 回前台
 * pullBgPending 统一投递）。与 JS beacon 同构，先到者生效（服务端 generating
 * 集合去重），双发幂等。旧 APK 无 noteChatStreamActive 方法时静默失败（行为同旧版）。
 */
export function noteNativeStreamActive(sessionKey: string): void {
  try {
    if (typeof window === 'undefined') return;
    const body = buildBgRelayBody(sessionKey);
    if (!body) return;
    const bodyJson = fitBeaconPayload(body);
    void import('./native-perception')
      .then((m) =>
        m.nativeCall<{ ok?: boolean }>('noteChatStreamActive', { sessionKey, body: bodyJson }, 8000),
      )
      .catch(() => null);
  } catch {
    /* 静默（旧 APK 无此方法） */
  }
}

/**
 * 流结束（finalize/error/中止/JS 侧已交接）：撤销原生登记——
 * Activity onStop 时不再原生 POST（服务端可能已在生成中，防无谓双发；
 * 本地流已结束也无接力意义）。fire-and-forget，旧 APK 静默失败。
 */
export function noteNativeStreamDone(sessionKey: string): void {
  try {
    if (typeof window === 'undefined') return;
    void import('./native-perception')
      .then((m) => m.nativeCall<{ ok?: boolean }>('noteChatStreamDone', { sessionKey }, 5000))
      .catch(() => null);
  } catch {
    /* 静默 */
  }
}

/**
 * 原生交接回调（ChatStreamRelay 原生 POST 成功后经 evaluateJavascript 调入；
 * WebView 冻结期间注入的脚本排队，解冻时执行）：
 * 本地流作废（不再喂分段/不 finalize 落盘）——回复完全走服务端 pending 队列 →
 * 原生 BgNotifyPoller 轮询弹通知 + 回前台聊天页 pullBgPending 统一投递（防双回复）。
 * 与 JS 侧 visibilitychange 交接（handoffApkStreamsToBgRelay）同一作废口径，幂等。
 */
if (typeof window !== 'undefined') {
  const w = window as typeof window & { onNativeChatHandoff?: (sessionKey: string) => void };
  if (!w.onNativeChatHandoff) {
    w.onNativeChatHandoff = (sessionKey: string) => {
      try {
        handoffStreamsToBgRelay([sessionKey]);
      } catch {
        /* 冻结解冻边缘异常吞掉（服务端队列已是唯一事实源） */
      }
    };
  }
}

// ---------------- SSE 长连接（/api/events；废除接力窗口轮询） ----------------

/**
 * 常驻 EventSource 单例：服务端 enqueue 接力回复时广播 bg-pending { sessionKey }，
 * 这里分发给等待中的 pullBgPending。断线由 EventSource 原生自动重连；
 * 事件只承载「哪个会话有新消息」，不承载消息本体 —— 丢事件不丢消息
 * （挂载/回前台首拉 + Web Push 保底）。
 */
type BgSseWaiter = (sessionKey: string) => void;
const sseWaiters = new Set<BgSseWaiter>();
/** v1.9.8 常驻订阅（全局接力守望者 bg-relay-watcher）：不随单次等待窗口注销 */
const ssePermanentListeners = new Set<BgSseWaiter>();
/** v1.9.8 SSE 连接建立/重连成功回调（守望者重连后补拉一次 pending 兜底） */
const sseOpenListeners = new Set<() => void>();
let sseStarted = false;

/** v1.9.8 注册常驻 bg-pending 订阅（返回退订函数）：守望者用它事件驱动即时拉取 */
export function onBgPendingEvent(cb: (sessionKey: string) => void): () => void {
  ssePermanentListeners.add(cb);
  return () => {
    ssePermanentListeners.delete(cb);
  };
}

/** v1.9.8 注册 SSE 连接建立/重连回调（返回退订函数） */
export function onBgSseOpen(cb: () => void): () => void {
  sseOpenListeners.add(cb);
  return () => {
    sseOpenListeners.delete(cb);
  };
}

/**
 * v1.9.8 启动常驻 SSE 连接（原为懒启动：只在接力窗口等待期间才有连接——平时广播无人听，
 * 是「接力消息要点进 APP 才出现」的根因之一）。守望者启动时调用一次让连接常驻，
 * waitForBgSseEvent 复用同一条连接（幂等）。
 */
export function startBgSse(): void {
  ensureBgSse();
}

declare global {
  interface Window {
    /** v4.9.2 HMR 防泄漏守卫：挂在 window 上的接力长连接（热更换新不累积） */
    __bgSseES?: EventSource | null;
  }
}

function ensureBgSse(): void {
  if (sseStarted || typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  sseStarted = true;
  // v4.9.2 HMR 防泄漏：开发环境热更后本模块重评估（sseStarted 复位）——先关掉 window
  // 上挂的旧连接再开新的，每次热更 = 换一条连接，不再多条累积占满浏览器对同源 6 条
  // 连接池（多标签/多次热更后页面卡死的根因）。生产单次加载无影响。
  try {
    window.__bgSseES?.close();
  } catch {
    /* 旧连接已失效：忽略 */
  }
  try {
    const es = new EventSource('/api/events');
    window.__bgSseES = es;
    es.addEventListener('bg-pending', (ev) => {
      let key = '';
      try {
        const d = JSON.parse((ev as MessageEvent).data) as { sessionKey?: unknown };
        if (typeof d.sessionKey === 'string') key = d.sessionKey;
      } catch {
        return;
      }
      if (!key) return;
      for (const w of [...ssePermanentListeners]) {
        try {
          w(key);
        } catch {
          // 单个订阅者异常不影响其它
        }
      }
      for (const w of [...sseWaiters]) {
        try {
          w(key);
        } catch {
          // 单个 waiter 异常不影响其它
        }
      }
    });
    es.onopen = () => {
      for (const cb of [...sseOpenListeners]) {
        try {
          cb();
        } catch {
          // 单个回调异常不影响其它
        }
      }
    };
    es.onerror = () => {
      // 浏览器自动重连；不手动 close（close 后接力窗口只能靠超时兜底）
    };
  } catch {
    sseStarted = false; // 构造失败（如 CSP）：下次再试
  }
}

/**
 * 等待指定会话的 bg-pending 事件（或超时）。
 * 返回 true = 收到该会话的事件（调用方应立即拉取）；false = 截止时间到仍未收到。
 */
function waitForBgSseEvent(sessionKey: string, deadline: number): Promise<boolean> {
  ensureBgSse();
  return new Promise((resolve) => {
    if (Date.now() >= deadline) {
      resolve(false);
      return;
    }
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      sseWaiters.delete(waiter);
      window.clearTimeout(timer);
      resolve(v);
    };
    const waiter: BgSseWaiter = (key) => {
      if (key === sessionKey) finish(true);
    };
    sseWaiters.add(waiter);
    const timer = window.setTimeout(() => finish(false), Math.max(250, deadline - Date.now()));
  });
}

// ---------------- 拉取 ----------------

/** 同一会话进行中的拉取（挂载 + 回前台可能同时触发；共用同一 Promise 防重复轮询） */
const inflightPulls = new Map<string, Promise<BgPendingItem[]>>();

/** 单次拉取（不清除）：GET 服务端 pending 并解析 */
async function fetchPendingOnce(sessionKey: string): Promise<BgPendingItem[]> {
  const res = await fetch(`/api/chat/bg?sessionKey=${encodeURIComponent(sessionKey)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { items?: unknown };
  if (!Array.isArray(data.items)) return [];
  const items: BgPendingItem[] = [];
  for (const raw of data.items) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as { id?: unknown; texts?: unknown; single?: unknown; createdAt?: unknown; error?: unknown };
    const texts = Array.isArray(rec.texts)
      ? rec.texts.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [];
    if (texts.length === 0) continue;
    items.push({
      id: typeof rec.id === 'string' ? rec.id : `bg-${Math.random().toString(36).slice(2)}`,
      texts,
      single: rec.single === true,
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
      ...(rec.error === true ? { error: true } : {}),
    });
  }
  markPeekedConsumed(sessionKey);
  return items;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * v4.8.1 时间线根修（机主令「他回复我的信息在下面，他主动发来的消息在上面，弄反了」）：
 * 后台接力回复的落库时间戳必须用它【真实到达时刻】（服务端入队 createdAt），不能拿
 * 「重开 APP 后拉取投递的时刻」（Date.now()）——否则先到的回复 A（createdAt 早）反而在
 * 重开 APP 时拿到更晚的投递时间戳，被排到后到但先落库的主动消息 B 下面（时间线倒挂）。
 * 三端 deliverBgItems 统一取本函数返回值作 buildReplyMsgs 的 baseTime：
 * - 正常：item.createdAt（服务端入队时刻 = 回复真实到达时间）；
 * - 上钳 Date.now()：服务端时钟超前时不落未来时间戳（后来的真实消息不会倒插到它前面）；
 * - 下钳 floorMs（本会话最后一条「我」的消息 time + 1）：回复不得早于它回答的提问
 *   （服务端时钟滞后时防倒挂到提问上面；floorMs 超过 now 时按 now 收口防未来时间戳）；
 * - createdAt 缺失/异常：回落 Date.now()（与旧行为一致）。
 * 批内单调（多条拆分逐条 +1ms）仍由 buildReplyMsgs 的 t += 1 与调用方批哨兵保证；
 * 跨批单调由调用方 `Math.max(本值, 批上次末条 time + 1)` 兜底。
 */
export function relayArriveBaseMs(item: Pick<BgPendingItem, 'createdAt'>, floorMs: number): number {
  const now = Date.now();
  const arrived = typeof item.createdAt === 'number' && item.createdAt > 0 ? item.createdAt : now;
  const floor = Math.min(floorMs, now); // 下钳自身不超 now（防「我的消息」时间戳异常超前把回复顶到未来）
  return Math.max(Math.min(arrived, now), floor);
}

/**
 * 拉取本会话的接力消息（只读，不清除；调用方确认接手投递后需调 consumeBgPending 清除服务端队列）。
 * 聊天页挂载与回前台时调用；会话正有活跃流/投递时跳过（等下一轮回前台再拉，避免与新回复交错）。
 *
 * 关页接力窗口内（pagehide 上报后服务端还在生成，见 noteRelaySent）：首次拉空后挂起等待
 * SSE bg-pending 事件（旧版 2.5s 轮询已废除）—— 服务端 enqueue 时广播，这里收到立即拉取；
 * SSE 不可用（多实例部署/连接断开）时事件等不到 → 窗口过期后自然返回，回前台首拉与
 * Web Push 保底，消息不丢。用户在等待期间自己发了新消息（出现活跃流）→ 停止等待：
 * 流开始时已上报 cancel，服务端会丢弃接力回复。
 *
 * 读拉/写清分离：拉到不消费，避免 StrictMode 双挂载/快速切会话时「先拉到的实例被卸载丢弃、
 * pending 已清空」的竞态丢消息（调用方 alive 校验通过后再 consume）。
 */
export async function pullBgPending(sessionKey: string): Promise<BgPendingItem[]> {
  const existing = inflightPulls.get(sessionKey);
  if (existing) return existing;
  const task = (async (): Promise<BgPendingItem[]> => {
    try {
      const { isChatStreaming } = await import('../chat-stream-store');
      const { isAiDelivering } = await import('./ai-delivery');
      if (isChatStreaming(sessionKey) || isAiDelivering(sessionKey)) return [];
      const first = await fetchPendingOnce(sessionKey);
      if (first.length > 0) {
        clearRelayWindow(sessionKey);
        return first;
      }
      // 接力窗口内等待 SSE 事件（窗口来自本页上报或重开网页前上一页的 sessionStorage 登记）
      const deadline = loadRelayWindows().get(sessionKey);
      if (!deadline) return [];
      while (Date.now() < deadline) {
        if (isChatStreaming(sessionKey) || isAiDelivering(sessionKey)) return [];
        const got = await waitForBgSseEvent(sessionKey, deadline);
        if (!got) break; // 窗口过期（SSE 不可用或服务端一直没入队）
        if (isChatStreaming(sessionKey) || isAiDelivering(sessionKey)) return [];
        const items = await fetchPendingOnce(sessionKey);
        if (items.length > 0) {
          clearRelayWindow(sessionKey);
          return items;
        }
        // 极小概率：事件比 enqueue 早到/事件被另一实例处理 → 继续等下一条事件直到窗口结束
        await sleep(150);
      }
      clearRelayWindow(sessionKey);
      return [];
    } catch {
      return [];
    } finally {
      inflightPulls.delete(sessionKey);
    }
  })();
  inflightPulls.set(sessionKey, task);
  return task;
}

/** 拉到接力消息（或窗口过期）后解除登记 */
function clearRelayWindow(sessionKey: string): void {
  const windows = loadRelayWindows();
  if (!windows.has(sessionKey)) return;
  windows.delete(sessionKey);
  saveRelayWindows(windows);
}

/**
 * 确认消费：调用方已通过 alive/挂载校验并把接力消息交给投递管线后调用，
 * 服务端清除该会话待拉取队列（未消费前重复拉取返回同一批，由投递幂等兜底）。
 */
export function consumeBgPending(sessionKey: string): void {
  try {
    void fetch('/api/chat/bg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'consume', sessionKey }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // 尽力而为：消费失败最多让消息被重复投递一次（拉取幂等），不会丢
  }
}

/** 回前台/重新聚焦时回调（聊天页用它再次 pullBgPending） */
export function onBgPageVisible(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => {
    if (document.visibilityState === 'visible') cb();
  };
  document.addEventListener('visibilitychange', handler);
  window.addEventListener('focus', handler);
  return () => {
    document.removeEventListener('visibilitychange', handler);
    window.removeEventListener('focus', handler);
  };
}

// ---------------- 会话列表角标（peek + localStorage 去重，同一批条目只提示一次） ----------------

const PEEKED_KEY = 'bg-peeked-ids';

function loadPeeked(): Set<string> {
  try {
    const raw = window.localStorage.getItem(PEEKED_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function savePeeked(set: Set<string>): void {
  try {
    const arr = [...set].slice(-200);
    window.localStorage.setItem(PEEKED_KEY, JSON.stringify(arr));
  } catch {
    // 持久化失败忽略（内存态去重仍生效）
  }
}

function markPeeked(ids: string[]): void {
  const set = loadPeeked();
  for (const id of ids) set.add(id);
  savePeeked(set);
}

/** 拉取后解除该会话的「已提示」标记（已正式送达，之后新的接力到达才会再次提示） */
function markPeekedConsumed(sessionKey: string): void {
  const set = loadPeeked();
  const prefix = `${sessionKey}#`;
  const next = [...set].filter((k) => !k.startsWith(prefix));
  if (next.length === set.size) return;
  savePeeked(new Set(next));
}

/**
 * 各会话「接力消息待达条数」（仅返回新出现的：同一批条目只在第一次查询时返回，
 * 正式拉取投递后解除标记；会话列表挂载时调用 → 未读角标）。
 * 返回 { sessionKey: 条数 }，只含有待达消息的会话。
 */
export async function peekBgBadgeCounts(): Promise<Record<string, number>> {
  try {
    const res = await fetch('/api/chat/bg?peekAll=1');
    if (!res.ok) return {};
    const data = (await res.json()) as { counts?: Record<string, unknown> };
    if (!data.counts || typeof data.counts !== 'object') return {};
    const peeked = loadPeeked();
    const out: Record<string, number> = {};
    const newIds: string[] = [];
    for (const [key, n] of Object.entries(data.counts)) {
      const count = typeof n === 'number' && n > 0 ? Math.floor(n) : 0;
      if (count <= 0) continue;
      // 服务端 pending 里没有逐条 id（peekAll 不清除），以「会话+数量」作为提示批次键去重：
      // 数量变化（新接力到达）才会再次提示
      const batchKey = `${key}#${count}`;
      if (peeked.has(batchKey)) continue;
      peeked.add(batchKey);
      newIds.push(batchKey);
      out[key] = count;
    }
    if (newIds.length > 0) savePeeked(peeked);
    return out;
  } catch {
    return {};
  }
}
