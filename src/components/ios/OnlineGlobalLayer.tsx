'use client';

import { useEffect, useRef } from 'react';

/**
 * 联机全局层（PhoneShell 挂载，登录后常驻）：
 * - 拉起同步引擎（SSE + 轮询）：好友申请 / 一起听邀请 / 新消息未读在任意界面都能收到；
 * - 注册 AI 回合执行器：AI 归属人浏览器在任何界面都能响应联机群的消息（AI「在线」）；
 * - 顶部胶囊弹窗：好友申请（点击跳微信 › 通讯录 › 联机朋友）、一起听邀请（接受/婉拒）；
 * - 会话未读 → 微信/QQ 图标角标并入（v134 联机并入 IM 后单一数据源 useOnline.unread）。
 */
import { useAuth } from '@/lib/auth/store';
import { reconcileOnlineSnapshot, useOnline } from '@/lib/online/store';
import { onlineApi } from '@/lib/online/api';
import { installOnlineAiRunner } from '@/lib/online/ai-runner';
import { installOnlineMomentAiRunner } from '@/lib/online/moment-ai';
import { installNowPlayingWatcher } from '@/lib/online/now-playing';
// v140 一起听统一：同步引擎全局常驻（不依赖一起听房间页在场），房间活跃期间 host 心跳补报
import { installListenSync, startListenHeartbeat, stopListenHeartbeat } from '@/lib/online/listen-sync';
// v4.9.37 一起听桥接：listenRoom → 播放器 together 会话（邀请/接受即进音乐 App 一起听界面）
import { installOnlineTogetherBridge } from '@/lib/ios/together-online';
import { useUI } from '@/lib/ios/store';
import { navigateToOnlineConv } from '@/lib/online/nav';
// v144 联机弹窗统一灵动岛（机主令）：本层不再渲染自制白卡横幅——好友申请/一起听/
// 新消息/被@ 由 store.pushPopup 推 useIslandNotify（AI 联系人同款形变卡）；
// 群语音邀请同样走灵动岛，点击跳微信群里（群聊里有邀请卡可加入）
import { pushOnlineIslandCard } from '@/lib/ios/island-notify';
// v140 头像跟随平台：本机各 App 账号头像自动同步到联机档案（对方在微信里看你的微信头像…）
import { listContacts } from '@/lib/ios/contacts-store';
import { avatarFor, socialNameOf } from '@/lib/contacts';
import { currentMusicAvatar, useMusic } from '@/lib/ios/music-store';
// v143 断线横幅退役（机主令删除「网络不稳定，正在重连…」提示）：SSE 掉线改为静默——
// store 引擎自动切 3.5s 快轮询 + 重连成功立即补拉，消息/来电照常到达，不再打扰用户
// v141 息屏推送：登录后重跑订阅（打上 userId 标记，浏览器关闭后可定向推送）
import { setupPushSubscription } from '@/lib/ios/push-client';
// v4.9.40 群语音邀请接入系统通知：页面后台时灵动岛卡看不见——补系统级提醒
import { notifyIfHidden } from '@/lib/ios/local-notify';
// v141 群语音通话：身份绑定 + 邀请弹窗按钮（加入/忽略）
import { useGroupCall, bindGCallIdentity } from '@/lib/online/gcall';

/** v138 横幅点击 → 打开微信里对应的联机会话（nav.ts 统一转交：微信已开走事件，没开存 pending） */
function openConvFromBanner(convKey: string, jumpToWechat: () => void): void {
  const [t, a, b] = convKey.split(':');
  let detail: { convType: 'direct' | 'group' | 'listen'; targetId: string } | null = null;
  const me = useOnline.getState().me;
  if (t === 'd' && me) detail = { convType: 'direct', targetId: a === me.userId ? b : a };
  else if (t === 'g') detail = { convType: 'group', targetId: a };
  else if (t === 'l') detail = { convType: 'listen', targetId: a };
  jumpToWechat();
  if (detail) navigateToOnlineConv(detail);
}

export default function OnlineGlobalLayer() {
  const phase = useAuth((s) => s.phase);
  const authUser = useAuth((s) => s.user);
  /* v148 快照对账：登录用户与快照不一致（换账号）→ 丢弃快照数据；登出 → 清快照。
   *  首帧渲染前执行，避免换账号后闪现上一个账号的好友列表 */
  const authUserId = phase === 'authed' ? authUser?.id ?? null : null;
  useEffect(() => {
    reconcileOnlineSnapshot(authUserId);
  }, [authUserId]);
  const popups = useOnline((s) => s.popups);
  const clearPopup = useOnline((s) => s.clearPopup);
  const switchToApp = useUI((s) => s.switchToApp);
  // v143 断线横幅已删除：SSE 掉线静默处理（store 引擎 3.5s 快轮询兜底 + 重连即补拉），

  // v142 联机零钱退役 → 微信零钱（AI 联系人钱包）统一：登录后一次性把本地微信零钱余额
  // 并入服务端统一账户（此后联机红包/转账/亲属卡与微信零钱是同一笔钱，跨设备同步；
  // localStorage flag 防重复并入；服务端失败也不重试——本地余额保留未丢，仅少记一笔）
  useEffect(() => {
    if (phase !== 'authed') return undefined;
    if (typeof window === 'undefined') return undefined;
    const FLAG = 'wx-wallet-online-merge-v142';
    const timer = setTimeout(() => {
      try {
        if (localStorage.getItem(FLAG)) return;
        const local = Number((JSON.parse(localStorage.getItem('wx-wallet') ?? '{}') as { balance?: number }).balance);
        localStorage.setItem(FLAG, '1');
        if (Number.isFinite(local) && local > 0.005) {
          void onlineApi.walletAdjust(local, '充值', '微信零钱并入').catch(() => undefined);
        }
      } catch {
        /* 本地零钱存储损坏：跳过迁移 */
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [phase]);

  // v141 群语音：我的 userId 绑进 mesh 引擎（登录即绑；各处建连规则用它）
  const myUserId = useOnline((s) => s.me?.userId ?? '');
  useEffect(() => {
    if (myUserId) bindGCallIdentity(myUserId);
  }, [myUserId]);
  // v144 群语音邀请走灵动岛（机主令「联机弹窗用 AI 联系人弹窗 UI」）：从灵动岛原位
  // 弹出形变卡，点击跳微信群里（群聊里的邀请卡有「加入」入口）；同一通邀请只弹一次
  const gcall = useGroupCall((s) => s.call);
  const gcallInRoom = useGroupCall((s) => s.inRoom);
  const notifiedGcallIdRef = useRef<string>('');
  useEffect(() => {
    if (phase !== 'authed' || !gcall || gcallInRoom) return;
    if (notifiedGcallIdRef.current === gcall.id) return;
    notifiedGcallIdRef.current = gcall.id;
    pushOnlineIslandCard({
      title: `${gcall.groupName} · 群语音`,
      body: `${gcall.members.length} 人在通话中，点击进群加入`,
      onActivate: () => {
        useUI.getState().switchToApp('wechat');
        navigateToOnlineConv({ convType: 'group', targetId: gcall.id.startsWith('g:') ? gcall.id.slice(2) : gcall.id });
      },
    });
    // v4.9.40 系统级提醒（前台静默）：切窗口/最小化时从系统通知栏知道群里开语音了
    try {
      void notifyIfHidden('群语音', `${gcall.groupName} 的群语音已开始，${gcall.members.length} 人在通话中`, {
        tag: `gcall-${gcall.id}`,
        url: '/',
      });
    } catch {
      /* 通知失败不影响邀请本体 */
    }
  }, [gcall, gcallInRoom, phase]);
  // 语音球避让：群通话进行中也隐藏（与 1v1 通话同款）——切回设置层会在 PhoneShell 处理

  // 引擎生命周期：登录（approved）启动；登出/待审停止
  useEffect(() => {
    if (phase === 'authed') {
      const s = useOnline.getState();
      if (!s.started) s.start();
      else void s.refreshAll();
      // v141 息屏推送：登录后重跑一次订阅（带会话 cookie → 服务端给订阅打上 userId，
      // 浏览器关掉后联机消息/来电也能定向推到这台设备）；未授权/不支持时静默跳过
      void setupPushSubscription({ force: true });
    } else {
      useOnline.getState().stop();
    }
  }, [phase]);

  // AI 回合执行器 + v136 批次五朋友圈 AI 互动执行器（登录后常驻）
  useEffect(() => {
    if (phase !== 'authed') return undefined;
    const un1 = installOnlineAiRunner();
    const un2 = installOnlineMomentAiRunner();
    return () => {
      un1();
      un2();
    };
  }, [phase]);

  // v136 批次四：正在听的歌上报（好友列表/聊天页「正在听《xx》」）
  useEffect(() => {
    if (phase !== 'authed') return undefined;
    return installNowPlayingWatcher();
  }, [phase]);

  // v140 一起听统一（跟联系人 AI 一样在音乐 App 里听）：同步引擎登录后常驻，
  // 房间活跃期间 host 每 8s 心跳补报；房间结束/无房间不跑（listen-page 退役后由这里接管）
  useEffect(() => {
    if (phase !== 'authed') return undefined;
    const off = installListenSync();
    // v4.9.37 一起听桥接：房间驱动播放器会话（主叫邀请/被邀接受即自动进一起听界面）
    const offBridge = installOnlineTogetherBridge();
    let hbOn = false;
    const check = (room: { status?: string } | null): void => {
      const me = useOnline.getState().me?.userId;
      const need = room?.status === 'active' && me && room && (room as { hostId?: string }).hostId === me;
      if (need && !hbOn) {
        hbOn = true;
        startListenHeartbeat(String((room as { id?: string }).id ?? ''));
      } else if (!need && hbOn) {
        hbOn = false;
        stopListenHeartbeat();
      }
    };
    const unsub = useOnline.subscribe((s, prev) => {
      if (s.listenRoom !== prev.listenRoom) check(s.listenRoom);
    });
    check(useOnline.getState().listenRoom);
    return () => {
      unsub();
      off();
      offBridge();
      stopListenHeartbeat();
    };
  }, [phase]);

  // v140 头像跟随平台：本机各 App 账号头像（微信/qq/信息槽位 + 音乐 App 头像）自动同步到
  // 联机档案——对方设备在任何 App 里都看到你在该 App 的头像（机主令「在微信就跟随微信头像…」）。
  // v4.9.40 音乐槽位改用统一口径 currentMusicAvatar（「我的」页同款完整链：编辑资料覆盖 >
  // QQ/酷狗平台登录头像 > 本机上传（LoginAvatarPref local）> 网易云账号头像 > 游客链（自定义 >
  // 机主全局头像））——之前只同步 loginAvatar，用本机上传/多平台头像/机主头像的用户，一起听
  // 邀请弹窗/会话头像全部不跟随（弹窗显示微信头像或空）的根因。
  // v146 名字跟随平台：本机微信/QQ 显示名（socialNameOf：昵称 ?? 真名）同样自动同步——
  // 对方在微信里看你的微信名，改了名 60s 对账/事件即时跟随。
  // 触发：登录时 + 联系人头像/账号切换事件（换头像/改名即时同步）+ 60s 周期对账（音乐登录等无事件场景）
  useEffect(() => {
    if (phase !== 'authed') return undefined;
    let busy = false;
    const sync = async (): Promise<void> => {
      if (busy) return;
      busy = true;
      try {
        const me = useOnline.getState().me;
        if (!me) return;
        const owner = (await listContacts()).find((c) => c.kind === 'user' && !c.altOf) ?? null;
        const wx = owner ? (avatarFor(owner, 'wx') ?? '') : '';
        const qq = owner ? (avatarFor(owner, 'qq') ?? '') : '';
        const info = owner ? (avatarFor(owner, 'sms') ?? '') : '';
        const music = currentMusicAvatar();
        const patch: { wxAvatar?: string; qqAvatar?: string; infoAvatar?: string; musicAvatar?: string; wxNickname?: string; qqNickname?: string } = {};
        if (wx !== (me.wxAvatar ?? '')) patch.wxAvatar = wx;
        if (qq !== (me.qqAvatar ?? '')) patch.qqAvatar = qq;
        if (info !== (me.infoAvatar ?? '')) patch.infoAvatar = info;
        if (music !== (me.musicAvatar ?? '')) patch.musicAvatar = music;
        // v146 名字跟随平台：微信/QQ 显示名（同一来源，改名后跟随）
        const wxName = owner ? (socialNameOf(owner) || '') : '';
        if (wxName !== (me.wxNickname ?? '')) patch.wxNickname = wxName;
        if (wxName !== (me.qqNickname ?? '')) patch.qqNickname = wxName;
        if (Object.keys(patch).length === 0) return;
        await onlineApi.updateProfile(patch);
      } catch {
        /* 静默：下个周期重试 */
      } finally {
        busy = false;
      }
    };
    void sync();
    const fn = (): void => void sync();
    window.addEventListener('contact-avatar-changed', fn);
    window.addEventListener('contact-updated', fn);
    window.addEventListener('ios-phone-account-changed', fn);
    const timer = window.setInterval(fn, 60_000);
    return () => {
      window.removeEventListener('contact-avatar-changed', fn);
      window.removeEventListener('contact-updated', fn);
      window.removeEventListener('ios-phone-account-changed', fn);
      window.clearInterval(timer);
    };
  }, [phase]);

  if (phase !== 'authed') return null;

  // v144 联机弹窗统一灵动岛：本层不再渲染任何横幅（好友申请/一起听/群邀请/新消息/
  // 被@/群语音邀请全部由 useIslandNotify 从灵动岛原位弹出，与 AI 联系人通知同款）；
  // 引擎与同步逻辑在上方 hooks 常驻。
  return null;
}
