'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence } from 'framer-motion';
import { selectResolvedTheme, useSettings, useSystemDark, useUI, useWallpaperStyle, type AppId } from '@/lib/ios/store';
// v4.5.0 虚拟返回栈：通道初始化（APK 壳=onVirtualBack / 纯网页=pushState+popstate 防甩出哨兵）
import { initVirtualBack } from '@/lib/ios/virtual-back';
import { useIslandNotify } from '@/lib/ios/island-notify';
import { useImmersive } from '@/lib/ios/immersive-store';
import { useIncomingCall } from '@/lib/ios/incoming-call';
import { GLOBAL_CSS_SCOPE, scopeCss } from '@/lib/ios/custom-css';
import { isVoiceHoldActive } from '@/lib/ios/voice-hold-flag';
import { useLightForeground } from '@/lib/ios/foreground';
import { setNativeSystemBarStyles, setNativeStatusBarMode } from '@/lib/ios/native-shell';
import { ensureAccountOwnerContacts, migrateFromServer } from '@/lib/ios/contacts-store';
import { startOwnerProfileSync } from '@/lib/ios/owner-profile-sync';
import { ensureAppFontApplied } from '@/lib/ios/fonts';
import { ensureKvReady } from '@/lib/ios/idb-kv';
import { ensurePayPwdBoxesHydrated } from '@/lib/ios/pay-pwd-box';
import { ensurePromptEntriesClientReady } from '@/lib/ios/prompt-entries-client';
import { migrateLegacyAccounts } from '@/lib/ios/accounts';
import { useToast } from '@/hooks/use-toast';
// v1.9.8 全局接力守望者：SSE 常驻 + 事件/轮询驱动 peek —— 服务端待达接力消息不进 APP 直接弹横幅
// （副作用引入即启动，模块级单例与页面存活解耦）
import '@/lib/ios/bg-relay-watcher';
// v10 云端聊天记录全局自动同步：微信/QQ 云端与秒回加速的对话自动合入各自聊天界面、
// 网关常驻自拉起、QQ 凭证缺失自愈重推（副作用引入即启动，12s 状态轮询 + 60s 全量拉取）
import '@/lib/ios/cloud-history-sync';
// v2.5.1 MCP 三通道聊天记录单向同步（机主定调单向规则）：真机微信/企微的聊天记录 →
// 网站微信聊天界面、真机 QQ 的聊天记录 → 网站 QQ 聊天界面；网站上聊的只留网站不外发。
// 副作用引入即启动（15s 轮询三通道历史 + 回前台补拉 + chat-stream-sysline 实时上屏）
import '@/lib/ios/im-channel-sync';
// v2.5.9 微信登录过期自动提醒（机主令「加一个『登录过期自动提醒』」）：MCP 微信通道与
// 内置网关微信侧报登录态失效类错且都没在跑 → 系统通知 + 灵动岛横幅提醒重扫
// （60s 轮询；同一轮过期 6h 内不重复；恢复在线自动清账；副作用引入即启动，模块级单例）
import '@/lib/ios/wx-rescan-reminder';
import '@/lib/ios/mcp-morning-brief';
import { KgConfirmSheet } from '@/components/apps/kg-confirm-sheet';
import '@/lib/ios/mcp-gateway-sync';
import { shellScale } from '@/lib/ios/shell-scale';
import StatusBar from './StatusBar';
import HomeScreen from './HomeScreen';
import AuthScreen, { PendingReviewScreen } from './auth/AuthScreens';
import { useAuth, useAuthBoot } from '@/lib/auth/store';
import { APP_MAP, preloadApp, preloadHeavyApps } from '@/components/apps/registry';
import { CustomWallpaperLayers } from './WallpaperLayers';
import AppWindow from './AppWindow';
import LockScreen from './LockScreen';
import IslandNotificationLayer from './IslandNotification';

// 通知权限友好申请卡（首次使用时应用内说明卡，代替裸浏览器授权框）：常驻挂载，不弹时不渲染内容
const NotifyPermissionCard = dynamic(() => import('./NotifyPermissionCard'), { ssr: false });
// v1.4.2 APP 更新弹窗（开机后自动检查，有新版弹窗提示；锁屏时不出场，解锁后再弹）
const AppUpdateDialog = dynamic(() => import('./AppUpdateDialog'), { ssr: false });

// 闹钟监听懒加载：避免为一个小组件把整个时钟 App 拖进首屏包
const AlarmWatcher = dynamic(() => import('@/components/apps/clock').then((m) => m.AlarmWatcher), { ssr: false });

// 提醒事项/日历到期全局监听：轮询 IndexedDB，到期弹横幅+系统通知+提示音（App 不打开也生效）
const ReminderWatcher = dynamic(() => import('./ReminderWatcher'), { ssr: false });

// 朋友圈全局调度（AI 互动结算 + 自动发布；QQ动态已随 QQ App 下线）：同样懒加载，挂载即后台运行
const MomentsScheduler = dynamic(() => import('./MomentsScheduler'), { ssr: false });

// v33【AI 真人社交】X论坛全局调度（角色主动发帖/互动/神回复的延迟任务结算）：同样懒加载，挂载即后台运行
const ForumScheduler = dynamic(() => import('./ForumScheduler'), { ssr: false });

// 退群挽留全局调度（退群后 1 分钟内 AI 主动私信 + 私聊里拉回群）：同样懒加载，挂载即后台运行
const QuitFlowScheduler = dynamic(() => import('./QuitFlowScheduler'), { ssr: false });

// AI 主动来电全局调度（根据人设/聊天/时间自主决策并真正拨打电话）：同样懒加载，挂载即后台运行
const ProactiveCallWatcher = dynamic(() => import('./ProactiveCallWatcher'), { ssr: false });

// AI 主动发消息全局调度（定时/事件/自主/自然语言提醒四类触发，App 不打开也生效）：同样懒加载，挂载即后台运行
const ProactiveMsgWatcher = dynamic(() => import('./ProactiveMsgWatcher'), { ssr: false });
// v1.9.19 吃醋锁：全局守望（前台探测→触发→AI 决策→pm suspend 锁定）+ 全屏锁定弹窗
const JealousyWatcher = dynamic(() => import('./JealousyWatcher'), { ssr: false });
const JealousyLockOverlay = dynamic(() => import('./JealousyLockOverlay'), { ssr: false });
const MeituanOrderWatcher = dynamic(() => import('./MeituanOrderWatcher'), { ssr: false });
// v2.2 需求四：真机 App 冻结到期守护（freezeRealApp 的 AI 自定义时长到点自动 pm unsuspend）
const RealFreezeWatcher = dynamic(() => import('./RealFreezeWatcher'), { ssr: false });

// 情侣空间 AI 常驻调度（第十四轮：自主决策链开机即起，刷新自动续链，不用先打开情侣空间）
const CoupleResidentWatcher = dynamic(() => import('./CoupleResidentWatcher'), { ssr: false });

// Task 68 音乐 App × AI 深度互动：AI 邀请一起听全局卡（任何 App/主屏幕都能弹出）+ 全局调度器
const TogetherInviteLayer = dynamic(() => import('./TogetherInviteLayer'), { ssr: false });
// v132 联机全局层（同步引擎 + AI 回合执行器 + 好友/一起听弹窗）
const OnlineGlobalLayer = dynamic(() => import('./OnlineGlobalLayer'), { ssr: false });
// v138 真人通话全屏层（来电/呼出/接通/对讲降级；登录后常驻）
const OnlineCallLayer = dynamic(() => import('../apps/online/call-layer'), { ssr: false });
// v141 群语音通话全屏层：群聊 mesh 多人语音（在房期间常驻展示）
const GroupCallLayer = dynamic(() => import('../apps/online/gcall-layer'), { ssr: false });
const TogetherInviteWatcher = dynamic(() => import('./TogetherInviteWatcher'), { ssr: false });

// 全局迷你播放器（第十六轮反馈）：音乐在播时主屏幕/其他 App 的悬浮播放控件
// （底部迷你条 / 悬浮旋转唱片 / 隐藏 三形态，形态持久化）
const MusicGlobalMini = dynamic(() => import('./MusicGlobalMini'), { ssr: false });

/** 全局悬浮工具（v72 提示词查看器/快捷操作）：设置 › 悬浮工具 开关开启后显示
 *  （两开关全关时组件自身渲染 null，零开销） */
const AssistiveTools = dynamic(() => import('./AssistiveTools'), { ssr: false });

/** v73 AI 聊天悬浮小窗：聊天页「小窗模式」开启后常驻悬浮（z-58，高于悬浮球/迷你播放器、
 *  低于多任务切换器）——切底部 App 不卸载，与全屏聊天实时互通；组件未开启时渲染 null 零开销 */
const ChatFloatWindow = dynamic(() => import('./ChatFloatWindow'), { ssr: false });
const AIBrowserSheet = dynamic(() => import('./AIBrowserSheet'), { ssr: false });
const AIBrowserBall = dynamic(() => import('./AIBrowserBall'), { ssr: false });

// 音乐灵动岛（第十六轮反馈）：音乐在播时占据灵动岛锚位的常驻音乐弹窗，所有界面都显示
// （小弹窗常驻 / 大弹窗 5 秒 / 点小弹窗展开 / 点大弹窗跳听歌 / 点别处收回；消息通知展示期间隐身）
const MusicIsland = dynamic(() => import('./MusicIsland'), { ssr: false });
// v4.9.40 系统级听歌卡片（MediaSession 接入操作系统媒体中心 + 后台换歌系统通知）
const MediaSessionWatcher = dynamic(() => import('./MediaSessionWatcher'), { ssr: false });
// v4.9.40 通话中灵动岛胶囊：接通后离开通话界面，岛内绿色声纹+时长，点击回通话页
const InCallIsland = dynamic(() => import('./InCallIsland'), { ssr: false });

// 美团外卖灵动岛（用户本轮需求）：有进行中外卖单时常驻小窗（骑手形象+送货中+剩余分钟送达），
// 状态变化自动展开大窗 5 秒（商家图+预计送达+三节点进度），点小窗展开 / 点大窗进订单详情
const MeituanIsland = dynamic(() => import('./MeituanIsland'), { ssr: false });
const TaobaoIsland = dynamic(() => import('./TaobaoIsland'), { ssr: false });

// v4.9.104 反向查手机：机主主动请求查看凡凡手机（请求弹窗 z-[92] + 远程操控灵动岛 z-[82]
// （TA 头像+正在远程操控+绿点，点击展开大窗可随时夺回）+ 全局调度 Watcher
// v4.9.105 实时点评：操控中 TA 边做边说的点评弹在岛下方（同时落进微信聊天记录）
const ReversePeekRequestLayer = dynamic(() => import('./ReversePeekRequestLayer'), { ssr: false });
const RemoteControlIsland = dynamic(() => import('./RemoteControlIsland'), { ssr: false });
const ReverseCommentLayer = dynamic(() => import('./ReverseCommentLayer'), { ssr: false });
const ReversePeekWatcher = dynamic(() => import('./ReversePeekWatcher'), { ssr: false });

// 全局语音通话层（全屏通话页 + 悬浮小窗）：懒加载，仅在通话会话存在时渲染内容
const GlobalCallLayer = dynamic(() => import('./GlobalCallLayer'), { ssr: false });

// 全局来电层（AI 来电弹窗胶囊/微信大窗 + iOS 全屏来电界面）：懒加载，仅在有来电时渲染内容
const IncomingCallLayer = dynamic(() => import('./IncomingCallLayer'), { ssr: false });

// v18 全局错误中心（极简「错误」指示器 + 点击弹窗看详情）：App 窗口之上
const ErrorCenter = dynamic(() => import('@/components/apps/error-center'), { ssr: false });

// v1.5 Mobile Agent 全局层（运行进度条含紧急停止 + 敏感操作确认卡）：懒加载，
// 仅在 Agent 运行中/刚结束/待确认时渲染内容，闲置零开销
const AgentGlobalLayers = dynamic(() => import('@/components/apps/agent-ui').then((m) => m.AgentGlobalLayers), {
  ssr: false,
});

// C1 语音唤起智能体（悬浮球 + 语音面板）：懒加载，仅 APP 原生壳 + 解锁 + 能力开关全满足时显示；
// 组件内部含门槛 gate，浏览器网页预览恒不渲染
const AgentVoiceBall = dynamic(() => import('@/components/apps/agent-voice-ball'), { ssr: false });

/** 底部边缘识别带高度：比 28px 可视横杠更高，按下点在屏幕最底部一段内即开始识别（真机好滑起见给了 72px） */
const EDGE_ZONE = 72;
/** 上滑超过该距离即打开多任务切换器（真机好滑：短距离即触发） */
const OPEN_DELTA = 18;
/** 桌面端机身逻辑尺寸（border-box，含 12px 边框；内部布局全部按此尺寸计算） */
const FRAME_W = 390;
const FRAME_H = 844;
/** 桌面端机身四周留白（sm:p-8 = 32px） */
const SHELL_PAD = 32;
/** 缩放下限：窗口再矮也不缩得没法看（拖拽/文字仍可用） */
const MIN_SCALE = 0.4;

/**
 * v4.9.54 手机横持「竖屏机身反向旋转铺满视口」容器（机主令「手机横他不跟横屏」根修）：
 * 视口横屏时把竖屏机身盒（宽=视口高、高=视口宽）绕中心旋转 ±90° 恰好铺满——
 * App 恒竖屏、内容几何零变化（斗地主牌桌恒横屏不再跳变）；指针事件由浏览器按
 * transform 自动映射。旋转盒占满视口（fixed inset-0 overflow-hidden）防高盒撑出滚动条。
 * v4.9.55 黑屏根修：旋转盒有确定像素高（rot.h），但旧版外层用 min-h-full（height:auto）——
 * 百分比高度链在 min-height 上断裂，壳内 h-full 全部塌成 0（壳内容几乎全是 absolute 定位
 * 不撑高）→ 手机一转横屏整屏纯黑。外层改 h-full（100% × 旋转盒确定高）链条全部解析。
 */
function PhoneRotBox({ rot, children }: { rot: { deg: number; w: number; h: number } | null; children: ReactNode }) {
  if (!rot) return <>{children}</>;
  return (
    <div data-pwa-wrap="" className="fixed inset-0 overflow-hidden bg-black">
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: rot.w,
          height: rot.h,
          transform: `translate(-50%, -50%) rotate(${rot.deg}deg)`,
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * 手机壳：桌面端显示 iPhone 机身外框（含电源键），移动端全屏。
 * 内部依次为 壁纸层 → 主屏幕 → App 窗口 → 锁屏 → 熄屏遮罩 → 状态栏 → 灵动岛。
 * （第三十七轮：多任务切换器整件删除——Android WebView 上卡片渲染始终不稳，
 * 底部上滑手势改为 iOS 同语义「回主屏幕」，最近使用清单仅供 AI 感知上报。）
 */
export default function PhoneShell() {
  const theme = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  const load = useSettings((s) => s.load);
  const locked = useUI((s) => s.locked);
  const screenOff = useUI((s) => s.screenOff);
  const pressPower = useUI((s) => s.pressPower);
  const loaded = useSettings((s) => s.loaded);
  const customWallpaperUrl = useSettings((s) => s.customWallpaperUrl);
  const wallpaperStyle = useWallpaperStyle();
  // 账号门禁（第一层）：挂载即拉取会话（/api/auth/me）；
  // guest→登录/注册页，pending→强制审核等待页，authed→正常手机体验
  useAuthBoot();
  const authPhase = useAuth((s) => s.phase);
  // 全局字体大小倍率（Task 36 修订）：不再在 PhoneShell 缩放容器（旧 transform scale 会连界面一起缩小/放大），
  // 改由 globals.css 的 text-[Npx]/leading-[Npx] calc 规则只缩放文字；倍率存在 :root --app-font-scale，此处无需感知
  // 横杠颜色与状态栏同一套判定（但按壁纸底部区域实测，上亮下暗壁纸横杠可独立选色）：身后背景深→白杠、浅→黑杠
  const barLight = useLightForeground('bottom');
  // v2.4.6 APK 原生：顶部区域前景明暗（与自绘状态栏同一套判定——App 前台/锁屏壁纸/主屏壁纸实测）
  // 推给原生桥同步系统状态栏/导航栏图标颜色，系统条浮在壁纸上时深浅匹配、真正融合
  const topLight = useLightForeground('top');
  // 状态栏显示开关（Task 36）：设置页可关闭顶部时间/信号/电量状态栏
  const statusBarVisible = useSettings((s) => s.statusBarVisible);
  // 状态栏外观模式（第四十轮收敛：机主定调「不管透明融合/完全隐藏都让网页里的
  // 状态栏显示出来」）——两模式下自绘状态栏一律常驻渲染（透明浮层融入顶部，保留
  // 时间/电量/WiFi）；模式值仍持久化并同步原生桥（v2.4.23 起两模式物理系统条均
  // 隐藏，自绘状态栏是唯一状态栏）；旧 APK 壳（< v2.4.9）物理条仍在显示，由
  // globals.css 旧壳规则继续隐藏自绘状态栏防双条
  const statusBarMode = useSettings((s) => s.statusBarMode);
  // 沉浸式全屏（阅读器打开期间）：状态栏与静态灵动岛一起隐藏，退出阅读器自动恢复
  const immersive = useImmersive();
  const showStatusBar = statusBarVisible && !immersive;
  // 灵动岛常驻开关（用户需求）：关闭后隐藏顶部黑色胶囊基础灵动岛，
  // 只显示 APP 灵动岛（音乐岛大/小窗、美团/淘宝配送岛、灵动岛通知卡、来电胶囊等均不受影响）
  const islandPersistent = useSettings((s) => s.islandPersistent);
  // 灵动岛通知展示中（含收起动画）：灵动岛隐藏，通知卡在同一几何位无缝形变，收起后灵动岛恢复
  const islandCovered = useIslandNotify((s) => s.current !== null);
  // 自定义 CSS（第六十五轮）：全局作用域 —— 作用于整个手机的所有界面（含线下模式）；
  // 选择器经 scopeCss 自动限定在 [data-phone-shell] 内，不会泄漏到手机外
  const globalCustomCss = useSettings((s) => s.customCss.global);
  const shellRef = useRef<HTMLDivElement | null>(null);
  /** 底部边缘上滑手势进行中状态（fired 防止同一次滑动重复触发） */
  const edgeGesture = useRef<{ x: number; y: number; fired: boolean } | null>(null);
  /** 桌面端机身等比缩放（按当前视口把 390×844 机身缩到正好放得下；移动端恒 1/非 desktop）。
   *  矮窗口（预览面板/小笔记本）里固定 844px 高的机身底部会被裁掉——最下面一两行网格和
   *  Dock 看不见也摸不着，App 就「不能往下放了」；缩放后整个机身始终完整可见可达。
   *  壳 transform 后成为 fixed 后代的包含块，HomeScreen 渲染拖拽副本/飞入动画时用
   *  shellScale.value 把视口坐标换算回壳本地坐标（见 shell-scale.ts）。
   *  landscape（横屏全屏，第十八轮用户定调）：视口宽>高时不再旋转机身——直接去掉手机壳
   *  （无圆角/边框/阴影/transform）铺满整个视口，手势与命中检测全部走天然轴向（此前的
   *  旋转 90° 方案翻页/下拉/点击都要换轴映射，实测横屏滑动不跟手）；scale 恒 1。 */
  const [fit, setFit] = useState<{ desktop: boolean; scale: number; landscape: boolean; rot: { deg: number; w: number; h: number } | null }>({
    desktop: false,
    scale: 1,
    landscape: false,
    rot: null,
  });
  useEffect(() => {
    const compute = () => {
      // v4.9.123 机主令「登录界面点输入框屏幕会旋转、输入不上」根修：
      // 键盘弹出让布局视口变矮（interactive-widget=resizes-content 的浏览器：安卓 Chrome / 部分 WebView），
      // innerWidth > innerHeight 不等于真的横屏——原先据此把竖屏机身旋转 90°，输入框错位打不了字。
      // 对策：① 有输入框聚焦时不重算（键盘收起后 resize 再按真实方向算）；② 手机上横竖屏看屏幕方向
      //（screen.orientation.angle / window.orientation / screen 宽高），不看被键盘压扁的视口。桌面宽窗口逻辑不变。
      const ae = document.activeElement as (HTMLElement | null);
      const typing = !!ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable === true);
      const angle = typeof screen.orientation?.angle === 'number' ? screen.orientation.angle : typeof (window as unknown as { orientation?: number }).orientation === 'number' ? (window as unknown as { orientation?: number }).orientation : 0;
      const screenLandscape = angle === 90 || angle === 270 || angle === -90 || (angle === 0 && screen.width > screen.height && window.innerWidth < 1000);
      const phone = window.matchMedia('(pointer: coarse)').matches && Math.max(window.innerWidth, window.innerHeight) < 1000;
      if (phone && typing && !screenLandscape) return;
      const landscape = phone ? screenLandscape || (window.innerWidth > window.innerHeight && !typing) : window.innerWidth > window.innerHeight;
      if (landscape) {
        // v4.9.54 机主令「手机横他不跟横屏」根修：手机（粗指针 + 视口 <1000px）横持时
        // 不再「去壳铺满横屏布局」——竖屏机身反向旋转 ±90° 铺满视口，App 恒竖屏、
        // 内容不重排（跟 iOS 竖屏锁定 App 一个行为；斗地主牌桌恒横屏不再反复横竖跳变）。
        // 旋转方向按 screen.orientation.angle / window.orientation 判（顶朝左→-90，
        // 顶朝右→+90），转手机机身内容物理位置不变。桌面宽窗口（细指针）保持旧去壳铺满。
        const phone = window.matchMedia('(pointer: coarse)').matches && Math.max(window.innerWidth, window.innerHeight) < 1000;
        if (phone) {
          const angle = typeof screen.orientation?.angle === 'number' && screen.orientation.angle !== 0
            ? screen.orientation.angle
            : typeof window.orientation === 'number' && window.orientation !== 0
              ? window.orientation
              : 90;
          const deg = angle === 270 || angle === -90 ? 90 : -90;
          setFit({ desktop: false, scale: 1, landscape: true, rot: { deg, w: window.innerHeight, h: window.innerWidth } });
          shellScale.value = 1;
          return;
        }
        // 桌面宽窗口：去壳铺满视口，无缩放无旋转
        setFit({ desktop: false, scale: 1, landscape: true, rot: null });
        shellScale.value = 1;
        return;
      }
      const isDesktop = window.matchMedia('(min-width: 640px)').matches;
      if (!isDesktop) {
        setFit({ desktop: false, scale: 1, landscape: false, rot: null });
        shellScale.value = 1;
        return;
      }
      const availW = window.innerWidth - SHELL_PAD * 2;
      const availH = window.innerHeight - SHELL_PAD * 2;
      const s = Math.max(MIN_SCALE, Math.min(1, availW / FRAME_W, availH / FRAME_H));
      setFit({ desktop: true, scale: s, landscape: false, rot: null });
      shellScale.value = s;
    };
    compute();
    window.addEventListener('resize', compute);
    window.addEventListener('orientationchange', compute);
    return () => {
      window.removeEventListener('resize', compute);
      window.removeEventListener('orientationchange', compute);
    };
  }, []);

  // v4.9.61 安全区转置 effect（APK 横持 PhoneRotBox 模式）：
  // 局部竖屏机身盒的边 ↔ 物理边的映射（deg=-90（顶朝左）：局部顶=物理左、局部底=物理右、
  // 局部左=物理底、局部右=物理顶；deg=+90（顶朝右）：局部顶=物理右、局部底=物理左、
  // 局部左=物理顶、局部右=物理底）。把原生报的物理四边值搬进对应的局部变量；
  // 退出旋转模式时把原始值还原。网页端四值全 0，转置零影响。
  // 触发时机：fit.rot 变化（横竖切换重算）+ 原生旋转回调（__aiphoneApplySafeArea 包装发事件）。
  // 机主令「把手机横过来下面会多出来一块」根修：旧版把物理横屏的四边值直接套在局部竖屏坐标上，
  // 挖孔/手势条内缩错位到别的边 → 游戏桌下凭空多出一条 App 底色带（详见下方 contentInsetStyle 注释）。
  const rotDeg = fit.rot?.deg;
  useEffect(() => {
    const root = document.documentElement;
    const readRaw = (k: 'sat' | 'sar' | 'sab' | 'sal'): number => {
      const v = parseFloat(root.style.getPropertyValue(`--app-raw-${k}`));
      return Number.isFinite(v) ? v : 0;
    };
    const setVar = (k: 'sat' | 'sar' | 'sab' | 'sal', v: number): void => {
      root.style.setProperty(`--app-${k}`, `${v}px`);
    };
    const applyTranspose = (): void => {
      if (!rotDeg) {
        // 竖屏/去壳横屏：原值直用；局部顶回到「物理顶」语义：sat-eff 交还 CSS 计算
        setVar('sat', readRaw('sat'));
        setVar('sar', readRaw('sar'));
        setVar('sab', readRaw('sab'));
        setVar('sal', readRaw('sal'));
        root.style.removeProperty('--app-sat-eff');
        return;
      }
      const raw = { sat: readRaw('sat'), sar: readRaw('sar'), sab: readRaw('sab'), sal: readRaw('sal') };
      if (rotDeg === -90) {
        // 顶朝左：局部顶=物理左(sal)、局部底=物理右(sar)、局部左=物理底(sab)、局部右=物理顶(sat)
        setVar('sat', raw.sal);
        setVar('sab', raw.sar);
        setVar('sal', raw.sab);
        setVar('sar', raw.sat);
      } else {
        // 顶朝右：局部顶=物理右(sar)、局部底=物理左(sal)、局部左=物理顶(sat)、局部右=物理底(sab)
        setVar('sat', raw.sar);
        setVar('sab', raw.sal);
        setVar('sal', raw.sat);
        setVar('sar', raw.sab);
      }
      // 局部顶现在承载的是物理侧挖孔值（无「新壳 45% 挖孔上提」折减语义）→ sat-eff 直通原值
      root.style.setProperty('--app-sat-eff', `${readRaw(rotDeg === -90 ? 'sal' : 'sar')}px`);
    };
    applyTranspose();
    window.addEventListener('app-safearea-raw', applyTranspose);
    return () => {
      window.removeEventListener('app-safearea-raw', applyTranspose);
      root.style.removeProperty('--app-sat-eff');
      setVar('sat', readRaw('sat'));
      setVar('sar', readRaw('sar'));
      setVar('sab', readRaw('sab'));
      setVar('sal', readRaw('sal'));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotDeg]);

  // v4.5.0 虚拟返回栈初始化（机主令：模拟页面跟随系统返回键逐级后退）：
  // 定通道（APK 壳=onVirtualBack / 纯网页=pushState+popstate）+ web 哨兵 + 挂 window.onVirtualBack
  useEffect(() => {
    initVirtualBack();
  }, []);

  // 壳容器零滚动守卫（第五轮「刀切边」根治）：
  // 壳是 overflow:hidden，但 overflow:hidden 仍可被触摸惯性 / scrollIntoView 滚动——
  // 任何子层（历史遗留的横向轨道等）一旦有溢出内容，用户横滑就可能把整个壳（连
  // App 窗口一起）滚出屏幕，界面左右出现「被刀切」的空白且永不回位。
  // 捕获 scroll 事件（scroll 不冒泡，必须捕获）立即复位到 0。
  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const onScroll = () => {
      if (el.scrollLeft !== 0 || el.scrollTop !== 0) el.scrollTo(0, 0);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // v4.0 键盘避让（机主令「输入的时候输入框在底下会被键盘挡住，看不见字」根修）：
  // iOS Safari 键盘弹出时布局视口不收缩（interactive-widget=resizes-content 只对
  // Android Chrome 生效），壳恒为 100svh → 底部输入条留在键盘后面；且上面的零滚动
  // 守卫会把 iOS 为聚焦输入框做的自动滚动补偿复位，双重遮挡。此处监听
  // visualViewport：视口高度相对「历史最高」骤降 >120px 判定为键盘弹出 → 壳高度
  // 钉到当前可视高度（输入条随壳底抬到键盘上沿），并 scrollTo(0,0) 保持文档顶格
  // （壳已缩进可视区，无需依赖浏览器自动滚动）；键盘收起（高度回满）移除内联高度
  // 回落 100svh 类。窗口尺寸变化（转屏/浏览器栏收放）时重置基准高度。
  useEffect(() => {
    const el = shellRef.current;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!el || !vv) return;
    let fullH = vv.height;
    let raf = 0;
    const apply = () => {
      const kb = fullH - vv.height;
      if (kb > 120) {
        const h = Math.round(vv.height);
        if (el.style.height !== `${h}px`) el.style.height = `${h}px`;
        window.scrollTo(0, 0);
      } else if (el.style.height) {
        el.style.height = '';
      }
    };
    const onVVResize = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        apply();
      });
    };
    const onWinResize = () => {
      // 转屏/浏览器 UI 收起：重置基准（下一帧重测），避免把短暂变化当键盘收起基准
      window.requestAnimationFrame(() => {
        fullH = vv.height;
        apply();
      });
    };
    vv.addEventListener('resize', onVVResize);
    window.addEventListener('resize', onWinResize);
    return () => {
      vv.removeEventListener('resize', onVVResize);
      window.removeEventListener('resize', onWinResize);
      if (raf) window.cancelAnimationFrame(raf);
      el.style.height = '';
    };
  }, []);

  // 启动时一次性迁移：旧版存服务端的联系人/微信背景图 → 本地 IndexedDB（先搬后删，详见 contacts-store.ts）
  useEffect(() => {
    void migrateFromServer();
  }, []);

  // v2.4.9 APK 原生：系统状态栏已隐藏（临时呼出时浮在顶部背景上）、导航栏常驻底部——
  // 图标明暗拆分同步：状态栏按顶部背景、导航栏按底部背景（上下双色壁纸不再互相错色）。
  // 网页端无桥静默。此 effect 在水合后建立同步；启动首帧由原生侧默认（随系统主题）先行。
  useEffect(() => {
    setNativeSystemBarStyles(topLight ? 'DARK' : 'LIGHT', barLight ? 'DARK' : 'LIGHT');
  }, [topLight, barLight]);

  // 第三十九轮状态栏外观模式：store 权威值 → html[data-sb-mode]（CSS 渲染分支；
  // 首帧已由 layout 内联脚本的 localStorage 镜像预置，此处装载/切换后权威覆盖）+
  // 原生桥切换物理系统条（仅 v2.4.22+ 壳；装载完成后才送——防 load 前默认值把
  // hidden 用户瞬时错切成 transparent）
  useEffect(() => {
    document.documentElement.dataset.sbMode = statusBarMode;
    if (loaded) setNativeStatusBarMode(statusBarMode);
  }, [statusBarMode, loaded]);

  // 第四十五轮：桌面图标开机自愈——覆盖安装 APK 后原生别名启用态被重置回默认 3 号
  // （情书字标），与机主在网页里选的图标漂移；装载完成后按 IndexedDB 权威值静默切回
  // （不弹 HOME、不退进程，启动器自行刷新）。
  useEffect(() => {
    if (!loaded) return;
    void import('@/lib/ios/app-icon-sync')
      .then((m) => m.syncChosenAppIcon())
      .catch(() => undefined);
  }, [loaded]);

  // 第四十二轮云端能力开机挂载（装载完成后一次性）：
  // ① 离线消息推送：Supabase Realtime 监听 messages 表（App 后台时经系统通知弹横幅；
  //    动态 import 不拖首屏 bundle；云端未部署/通知闸关 = 静默跳过）
  // ② 云备份自动备份监听：visibilitychange（App 退后台）+ 30 分钟兜底轮询（超期静默执行）
  // ③ v2.4.45 本地静默快照（数据绝对安全保底层）：零云端依赖，核心仓每 10 分钟 +
  //    退后台快照进独立 IndexedDB 库——App 无论怎么更新/主库意外损坏，最近数据永在
  useEffect(() => {
    if (!loaded) return;
    void import('@/lib/ios/cloud-notify').then((m) => m.ensureCloudNotify());
    void import('@/lib/ios/cloud-backup').then((m) => m.startAutoBackupWatcher());
    void import('@/lib/ios/auto-snapshot').then((m) => m.startAutoSnapshotWatcher());
  }, [loaded]);

  // （第四十轮收敛：隐藏模式·顶边下拉呼出与 sbReveal 自动收回整段删除——机主定调
  //   两模式自绘状态栏一律常驻渲染，状态栏永远在场，无「呼出/收回」语义可言）

  // 全局滚动条显隐（Task 40）：滚动时给滚动容器打 data-scrolling=true，停止 ~0.9s 后回 false；
  // 配合 globals.css 的滚动条规则实现「滚动时才显示滚动条」（此前一打开就常驻显丑）。
  // capture 捕获阶段监听 → 手机壳内任意嵌套滚动容器（各 App 页面/弹层）都能覆盖，组件无需各自接入。
  useEffect(() => {
    const timers = new WeakMap<Element, number>();
    const onScroll = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      if (el === document.documentElement || el === document.body) return;
      el.dataset.scrolling = 'true';
      const prev = timers.get(el);
      if (prev) window.clearTimeout(prev);
      timers.set(
        el,
        window.setTimeout(() => {
          el.dataset.scrolling = 'false';
        }, 900)
      );
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  // 解锁后才预热高频 App：锁屏期间零后台拉取（修「锁屏加载/手势卡」——此前挂载 2.5s
  // 就全量预热 29 个 App，190+ chunk / 6.6MB JS 把网络与主线程打满，锁屏动画发卡）。
  // 解锁进主屏、首帧稳定 ~2.5s 后再预热高频 5 个（preloadHeavyApps 幂等，失败静默）；
  // 重新锁屏会自动取消挂起的预热（locked 翻转时 effect 清理）。
  useEffect(() => {
    if (locked) return;
    const t = window.setTimeout(() => preloadHeavyApps(), 2500);
    return () => window.clearTimeout(t);
  }, [locked]);

  // 按下即预载 App chunk（修「点击打开界面显示太慢」的抢跑层）：
  // 图标 pointerdown（触屏比 click 早 ~100-300ms）与桌面 hover（早几百 ms）就
  // 开始拉对应 App 的 chunk，等 click 真正触发打开时 chunk 大概率已在下载中/
  // 已就绪——外网首开的干等时间被这段抢跑与打开缩放动画重叠吃掉。
  // 捕获阶段监听 + closest 匹配，覆盖主屏网格/Dock [data-id]、文件夹单元格
  // [data-testid^="folder-app-"]、Spotlight 搜索结果 button[aria-label^="打开"]；
  // preloadApp 幂等（模块缓存命中零成本），非 App 目标自然 no-op。
  useEffect(() => {
    const idFromTarget = (target: EventTarget | null): string | null => {
      const el = (target as HTMLElement | null)?.closest?.(
        '[data-id],[data-testid^="folder-app-"],button[aria-label^="打开"]',
      ) as HTMLElement | null;
      if (!el) return null;
      const dataId = el.getAttribute('data-id');
      if (dataId) return dataId;
      const testId = el.getAttribute('data-testid');
      if (testId?.startsWith('folder-app-')) return testId.slice('folder-app-'.length);
      const label = el.getAttribute('aria-label') ?? '';
      if (label.startsWith('打开')) {
        const name = label.slice(2).replace(/应用$/, '');
        const hit = Object.values(APP_MAP).find((a) => a.name === name);
        if (hit) return hit.id;
      }
      return null;
    };
    const onDown = (e: PointerEvent) => {
      const id = idFromTarget(e.target);
      if (id) preloadApp(id as AppId);
    };
    // 悬停预载仅限鼠标（触屏 pointerover 与 pointerdown 几乎同时，无额外收益）
    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const id = idFromTarget(e.target);
      if (id) preloadApp(id as AppId);
    };
    window.addEventListener('pointerdown', onDown, { capture: true });
    window.addEventListener('pointerover', onOver, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', onDown, { capture: true });
      window.removeEventListener('pointerover', onOver, { capture: true });
    };
  }, []);

  // v70 开机提速 → v78 收敛：全局调度器/监听器延迟挂载——它们各自 dynamic import 的重模块
  // （forum / memory / couple-ai / moments 等，合计数百 KB）不再挤进首屏关键路径。
  // v78 修正：旧方案从页面加载起固定 8s —— 冷启动停在锁屏时 8s 后照样拉 chunk 抢锁屏带宽；
  // 现改为「解锁过一次 + 空闲时机」才挂载，锁屏期间零后台拉取（与 preloadHeavyApps 同期，
  // 解锁 ≈ 即将用 App，此时预热正当其时）。armed 单向：解锁后重新锁屏不卸载（不丢调度状态）。
  const [unlockedOnce, setUnlockedOnce] = useState(() => !useUI.getState().locked);
  useEffect(
    () =>
      useUI.subscribe((s) => {
        if (!s.locked) setUnlockedOnce(true);
      }),
    [],
  );

  const [watchersReady, setWatchersReady] = useState(false);

  // v1.9.22 PWA 轻提示（useToast 取一次；effect 内只做事件监听，不参与渲染）
  const { toast } = useToast();
  useEffect(() => {
    if (!unlockedOnce) return;
    const t = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => setWatchersReady(true), { timeout: 2500 });
      } else {
        window.setTimeout(() => setWatchersReady(true), 300);
      }
    }, 2500);
    return () => window.clearTimeout(t);
  }, [unlockedOnce]);

  // v78 首屏提速（修「锁屏/界面打开慢」）：这些全局层组件虽是 dynamic，但旧代码无条件挂载
  // ——dynamic 组件一挂载就开始拉 chunk（与是否渲染内容无关）：ChatFloatWindow 静态引入整个
  // wechat.tsx(306KB)，叠加 MusicIsland/MeituanIsland/TaobaoIsland/MusicGlobalMini 等，实测冷启动
  // 首屏拉 99 个资源 / 5.4MB JS（含 2.1MB 共享 chunk），把网络与主线程打满——锁屏秒开变十几秒。
  // 现统一改「解锁 + 空闲后」挂载：锁屏阶段只保留核心（主屏/App 窗口/锁屏/状态栏/灵动岛/来电层）。
  // IncomingCallLayer 例外保持立即——锁屏也要显示来电（iOS 行为）。armed 同样单向，挂载后不卸载。
  const [layersReady, setLayersReady] = useState(false);
  useEffect(() => {
    if (!unlockedOnce) return;
    const t = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => setLayersReady(true), { timeout: 2000 });
      } else {
        window.setTimeout(() => setLayersReady(true), 200);
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [unlockedOnce]);

  // 底部边缘上滑手势（全局）：从屏幕最底下往上滑 → 回主屏幕（第三十七轮：多任务切换器已删，
  // 上滑改为 iOS 同语义「退出当前 App 回主屏」；主屏上滑无动作）。
  // 用 window 捕获阶段原生 Pointer 监听而非组件 onTouch 事件：
  // ① 鼠标/触摸/触控笔统一支持（旧实现仅 touch 事件，桌面鼠标永远无法触发，时钟等界面看起来“不能多任务”）；
  // ② 捕获阶段先于一切子组件，不会被任何 stopPropagation 拦截；
  // ③ move/up 挂在 window，快速上滑滑出横杠也不丢事件，第一下就能触发；
  // ④ 只识别“按下点在底部边缘带内 + 上滑超阈值”，轻点（点 dock 图标/tab 按钮）完全不受影响。
  // 真机难点：App 内列表都可滚动，上滑会被浏览器认领为滚动并回 pointercancel 掐死手势——
  // 所以边缘带内起手且已明确竖直上滑意图时，touchmove preventDefault 阻止浏览器接管
  // （横向滑动第一个像素就方向不符、不拦，主屏翻页等不受影响）；同时放宽判定：
  // 识别带 72px / 触发仅需 18px / 允许略斜（竖直 > 水平×0.85），滑动轻松得多。
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const g = edgeGesture.current;
      if (!g || g.fired) return;
      // 语音「按住说话」进行中：本次边缘手势作废（按住胶囊就在边缘带内，
      // 录音上滑取消不能误触回主屏）
      if (isVoiceHoldActive()) {
        finish();
        return;
      }
      const forward = g.y - e.clientY;
      const lateral = Math.abs(e.clientX - g.x);
      if (forward > OPEN_DELTA && forward > lateral * 0.85) {
        g.fired = true;
        const ui = useUI.getState();
        // 来电响铃中守卫（#1）：来电界面挂 z-94，手势不抢层级——直接不触发。
        if (!ui.locked && !ui.screenOff && !ui.alarmRinging && !ui.homeEdit && !ui.callActive && !useIncomingCall.getState().call) {
          try {
            navigator.vibrate?.(8);
          } catch {
            /* 震动不可用 */
          }
          // 第三十七轮：上滑=回主屏幕（App 前台时退出；主屏上无动作）
          if (ui.activeApp) ui.exitForegroundApp();
        }
      }
    };
    // 浏览器滚动接管防御：只在「边缘带内起手 + 已明确竖直上滑」时才拦截
    const onTouchMove = (e: TouchEvent) => {
      const g = edgeGesture.current;
      if (!g || g.fired) return;
      // 语音按住录音期间：不拦截也不认领（按住胶囊已 touch-none，浏览器不会接手滚动）
      if (isVoiceHoldActive()) return;
      const t = e.touches[0];
      if (!t) return;
      const forward = g.y - t.clientY;
      const lateral = Math.abs(t.clientX - g.x);
      if (forward > 6 && forward > lateral) e.preventDefault();
    };
    const finish = () => {
      edgeGesture.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    const onDown = (e: PointerEvent) => {
      edgeGesture.current = null; // 上一次未正常收尾的手势作废
      const ui = useUI.getState();
      // 来电响铃中守卫（#1）：onDown 直接不认领手势，避免后续 onMove/finish 绑定 window。
      // ui.callActive=电话 App 通话全屏层显示中（接听后），同样不应被边缘手势打断。
      if (ui.locked || ui.screenOff || ui.alarmRinging || ui.callActive || useIncomingCall.getState().call) return;
      // 录音按住进行中（如另一根手指按下）：不启动边缘手势
      if (isVoiceHoldActive()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // 悬浮拖拽控件（全局迷你播放器等，data-suppress-edge-gesture 标记）起手：
      // 不认领边缘手势——否则拖动贴底悬浮的迷你条会误开多任务切换器
      const tgt = e.target as Element | null;
      if (tgt && typeof tgt.closest === 'function' && tgt.closest('[data-suppress-edge-gesture]')) return;
      const rect = shellRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (e.clientX < rect.left || e.clientX > rect.right) return;
      if (e.clientY < rect.top || e.clientY > rect.bottom) return;
      // 起手带 = 屏底边缘（横屏去壳全屏后壳底边就是屏幕底边，天然轴向）
      const inEdgeZone = rect.bottom - e.clientY <= EDGE_ZONE;
      if (!inEdgeZone) return; // 按下点不在底部边缘带内
      edgeGesture.current = { x: e.clientX, y: e.clientY, fired: false };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, []);

  // 从 IndexedDB 加载持久化配置（主题/壁纸/API/锁屏密码）。
  // 先完成 localStorage → IndexedDB 迁移与注水（聊天/记忆/表情包等模块的同步读写
  // 都依赖内存缓存就位），再读设置 —— 两者都完成后才结束开机门控。
  useEffect(() => {
    void (async () => {
      // 多账号（Task 40 v2）：v1 每账号独立库 → 单库+键作用域迁移（幂等，无旧库时零开销）；
      // 必须在 ensureKvReady 注水之前——迁移产生的后缀键要进同一份内存
      await migrateLegacyAccounts();
      await ensureKvReady();
      // 支付密码密文注水（v1.9.2）：wx/qq/美团支付密码 kv 里落的是 enc:v1 密文串，同步读靠内存明文
      // 缓存 —— 必须在开机门控结束前解密进缓存，否则设了密码的用户会短暂读到「未设置」（升级后无需重设）
      await ensurePayPwdBoxesHydrated();
      // v63 全局预设管理器：注册提示词状态同步读取源（kvGet 内存缓存）并同步服务端内存镜像
      //（phone/memory/moments/forum 等服务端组装提示词的路由此后读到用户设置）
      ensurePromptEntriesClientReady();
      // v4.3 工具清单单一事实源：注册表版本升级（删/加 MCP 的代码变更）后首次开机
      // 自动跑三同步点（清 Memory 毒记忆 + 教学清单/校验器按新名单生效）；幂等
      //（版本一致零开销，清理失败下次开机重试）
      const { runMcpTruthSyncOnce } = await import('@/lib/ios/mcp-truth');
      runMcpTruthSyncOnce();
      // 多账号（Task 40）：为缺档案联系人的小号/匿名号自动建 user 档案（altOf 关联）——
      // 只读写 contacts store 与 kv，与 load()（只读 settings store）无依赖，并行省黑屏时间
      await Promise.all([ensureAccountOwnerContacts(), load()]);
      // 机主身份双向同步（联系人↔设置›个人信息）：设置读出后再启动，
      // 名字/头像任一侧编辑全端即时同步（锁屏/通话/微信/QQ/信息等）
      startOwnerProfileSync();
      // 深链接：?open=<appId> 开机直达某 App（预览/E2E 便利入口，锁屏时不抢开）
      const openParam = new URLSearchParams(window.location.search).get('open');
      if (openParam && !useUI.getState().locked) {
        useUI.getState().openApp(openParam as never);
      }
      // v10 聊天记录存储：只存本机 IndexedDB（机主令：ChatMirror 云端镜像删除，
      // 保存到 IndexedDB 就好）——kv 写穿链路不变，无云端上行/回填。
      // 全局字体恢复（Task 33-d）：读持久化的 appFontId 写入 CSS 变量；内部全兜底，失败不阻塞开机。
      // 性能：不 await——默认系统字体是纯 CSS 零开销，自定义字体（FontFace 注册）极少数用户才有，
      // 少一拍黑屏；字体晚一瞬挂上只是首帧字体微闪，可接受
      void ensureAppFontApplied();
    })();
  }, [load]);

  const dark = selectResolvedTheme(theme, systemDark) === 'dark';

  // 同步到 html 根节点（第六十八轮）：body 的 bg-background 跟随翻转——
  // 修移动端浏览器视口比 100svh 高一截时，淘宝/美团底部 tab 下方露出 body 白底的问题
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    return () => document.documentElement.classList.remove('dark');
  }, [dark]);

  // v1.9.22 PWA：安装引导 + 断网/恢复轻提示——
  // ① Chrome 判定可安装（beforeinstallprompt 已被 layout 内联脚本捕获并广播
  //    'pwa-installable'）时，每会话最多一次 toast 引导去「设置 › 添加到主屏幕」；
  // ② 真实断网 toast 说明离线壳仍可用（AI 聊天/在线音乐等需联网的功能暂停），恢复时轻提示。
  //    已安装（standalone）/嵌入 iframe 预览不引导。挂载即生效（无需解锁）。  
  useEffect(() => {
    const w = window as typeof window & { __pwaInstallEvt?: unknown };
    const standalone =
      (window.matchMedia?.('(display-mode: standalone)').matches ?? false) ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    const hintInstall = () => {
      if (standalone || w.__pwaInstallEvt === undefined) return;
      try {
        if (sessionStorage.getItem('pwa-hint-shown')) return;
        sessionStorage.setItem('pwa-hint-shown', '1');
      } catch {
        /* 隐私模式 sessionStorage 不可用时也照常提示一次 */
      }
      toast({
        title: '📲 可安装到主屏幕',
        description: '设置 › 添加到主屏幕：像真 App 一样全屏使用，断网也能打开',
      });
    };
    if (w.__pwaInstallEvt) hintInstall();
    else window.addEventListener('pwa-installable', hintInstall, { once: true });
    const onOffline = () =>
      toast({
        title: '📴 网络已断开',
        description: 'AI 聊天、在线音乐等联网功能暂停；已打开过的页面仍可离线浏览',
      });
    const onOnline = () => toast({ title: '📶 网络已恢复' });
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('pwa-installable', hintInstall);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [toast]);

  // 开机门控：设置从 IndexedDB 读出前只显示纯黑开机屏（会话拉取中同样保持纯黑，
  // 避免登录页闪现后又被会话顶回主屏的闪烁）。
  // 若用户关闭了锁屏，locked 会在 load() 内同步纠正为 false——
  // 先等 loaded 再渲染锁屏/主屏，锁屏就不会“闪现一下再消失”。
  if (!loaded || authPhase === 'loading') {
    // 横屏全屏：纯黑铺满；竖屏桌面带壳占位，移动全屏随视口；
    // 手机横持（v4.9.54）：竖屏机身旋转铺满视口（App 恒竖屏）
    return (
      <PhoneRotBox rot={fit.rot}>
        <div
          data-pwa-wrap=""
          className={
            fit.rot
              ? 'h-full w-full bg-black'
              : 'flex min-h-[100svh] w-full items-center justify-center bg-[#dcdce1] dark:bg-black sm:p-8'
          }
        >
          {/* 外层按缩放后尺寸占位（transform 不改变布局，需显式给包裹盒防溢出/滚动条） */}
          <div
            className={fit.rot ? 'relative h-full w-full shrink-0' : 'relative h-[100svh] w-full shrink-0 sm:h-auto sm:w-auto'}
            style={
              fit.rot
                ? undefined
                : fit.landscape
                  ? undefined
                  : fit.desktop
                    ? { width: FRAME_W * fit.scale, height: FRAME_H * fit.scale }
                    : undefined
            }
          >
            <div
              data-phone-shell=""
              data-pwa-portrait-shell={fit.rot ? '' : fit.landscape ? undefined : ''}
              className={
                fit.rot
                  ? `relative h-full w-full pan-none bg-black ${dark ? 'dark' : ''}`
                  : fit.landscape
                    ? `relative h-[100svh] w-full pan-none bg-black ${dark ? 'dark' : ''}`
                    : `relative h-[100svh] w-full pan-none bg-black sm:h-[844px] sm:w-[390px] sm:rounded-[56px] sm:border-[12px] sm:border-[#151517] sm:shadow-[0_40px_90px_-20px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.08)] ${dark ? 'dark' : ''}`
              }
              style={fit.rot || fit.landscape ? undefined : { transform: `scale(${fit.scale})`, transformOrigin: 'top left' }}
            >
              {/* 灵动岛（开机阶段仅保留硬件开孔） */}
              <div
                className="pointer-events-none absolute left-1/2 top-[11px] h-[33px] w-[118px] -translate-x-1/2 rounded-full bg-black"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </PhoneRotBox>
    );
  }

  // 竖屏桌面按缩放后尺寸占位（transform 不改变布局，需显式给包裹盒防溢出/滚动条）；
  // 横屏全屏无占位盒（壳直接铺满视口）；移动端不缩放保持全屏
  const placeholderStyle = fit.desktop
    ? { width: FRAME_W * fit.scale, height: FRAME_H * fit.scale }
    : undefined;

  // v2.4.6 APK 原生安全区内容容器样式：壁纸层留在容器外铺满物理屏（系统状态栏浮在壁纸上），
  // 其余内容层整体内缩避让系统条/挖孔。本线横屏为「去壳铺满视口、天然轴向」（第十八轮定调，
  // 无旋转映射）→ 四边变量原值直用，横屏挖孔在侧边时 sar/sal>0 自动左右避让。
  // 网页端四个变量恒 0（layout 预注入脚本只在 APK 内设值）→ 容器与壳同矩形，零视觉变化。
  // 第三十三轮：顶边改用 --app-sat-eff（新壳 45% 挖孔，状态栏上提——机主反馈
  // 「APP 里面的状态栏往上一点」；内容随状态栏同步上提，间距不变；网页端恒 0）。
  //
  // v4.9.61 机主令「把手机横过来下面会多出来一块」根修（APK 横持 + PhoneRotBox 竖屏机身旋转）：
  // 原生壳报的四边安变量是【物理横屏方向】的，但机身盒是【局部竖屏坐标】——四边直接套在局部
  // 竖屏坐标上会把「物理右挖孔」错到「局部右 = 物理底」去，游戏桌下方凭空多出一条 App 底色带。
  // 现在 PhoneRotBox 激活时把四边变量按旋转方向转置回局部竖屏坐标（见下方转置 effect）；
  // contentInsetStyle 恒读转置后的公共变量，这里不再分支（转置 effect 已上移到 fit 计算后）。
  const contentInsetStyle: CSSProperties = {
    top: 'var(--app-sat-eff, 0px)',
    right: 'var(--app-sar, 0px)',
    bottom: 'var(--app-sab, 0px)',
    left: 'var(--app-sal, 0px)',
  };

  // 账号门禁（第一层）：未登录 → 登录/注册页；待审核 → 强制审核等待页（需求第二、七节）。
  // 门禁层保留手机壳/壁纸/灵动岛/状态栏观感，隐藏全部功能入口（主屏/App 窗口/全局层
  // 均不挂载——待审核用户无任何聊天、设置入口）；登录成功或审核通过（phase 变化）
  // 自动切到正常手机体验，无需路由跳转。
  if (authPhase === 'guest' || authPhase === 'pending') {
    return (
      <PhoneRotBox rot={fit.rot}>
        <div
          data-pwa-wrap=""
          className={
            fit.rot
              ? 'h-full w-full bg-black'
              : fit.landscape
                ? 'min-h-[100svh] w-full bg-black'
                : 'flex min-h-[100svh] w-full items-center justify-center bg-[#dcdce1] dark:bg-black sm:p-8'
          }
        >
          <div className={fit.rot ? 'relative h-full w-full shrink-0' : 'relative h-[100svh] w-full shrink-0 sm:h-auto sm:w-auto'} style={fit.rot ? undefined : placeholderStyle}>
            <div
              data-phone-shell=""
              data-pwa-portrait-shell={fit.rot ? '' : fit.landscape ? undefined : ''}
              className={
                fit.rot
                  ? `relative h-full w-full pan-none bg-black ${dark ? 'dark' : ''}`
                  : fit.landscape
                    ? `relative h-[100svh] w-full pan-none bg-black ${dark ? 'dark' : ''}`
                    : `relative h-[100svh] w-full pan-none bg-black sm:h-[844px] sm:w-[390px] sm:rounded-[56px] sm:border-[12px] sm:border-[#151517] sm:shadow-[0_40px_90px_-20px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.08)] ${dark ? 'dark' : ''}`
              }
              style={fit.rot || fit.landscape ? undefined : { transform: `scale(${fit.scale})`, transformOrigin: 'top left' }}
            >
            {/* 灵动岛（硬件开孔，常驻视觉锚点） */}
            <div
              className="pointer-events-none absolute left-1/2 top-[11px] h-[33px] w-[118px] -translate-x-1/2 rounded-full bg-black"
              aria-hidden="true"
            />
            {/* 壁纸层（与主屏同源：自定义壁纸边缘延伸 / 预设壁纸 cover） */}
            {customWallpaperUrl ? (
              <CustomWallpaperLayers url={customWallpaperUrl} />
            ) : (
              <div className="absolute -inset-[2px]" style={wallpaperStyle} aria-hidden="true" />
            )}
            {/* 门禁内容层（登录/注册 或 审核等待）
                第四十五轮沉浸式修复：data-bleed——门禁页自己的底色/渐变压暗直接铺满物理屏顶
                （含系统状态栏条带）。此前本层从安全区下开始，条带露出的壁纸是亮的 → 机主截图
                「登录页状态栏那里一块白色、没有沉浸式」。登录页深色压暗渐变压到物理屏顶后，
                状态栏白字浮在深色背景上；待审核页是整页白/黑底，状态栏随页面底色取黑/白。 */}
            <div className="absolute" data-shell-content="" data-bleed="" style={contentInsetStyle}>
              {authPhase === 'pending' ? <PendingReviewScreen /> : <AuthScreen />}
              {showStatusBar && <StatusBar forceLight={authPhase === 'guest' ? true : undefined} />}
            </div>
            {/* Home 指示条（门禁层用白杠：下方有深色渐变压暗） */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-[72] flex h-[28px] items-end justify-center pb-[7px] touch-none"
            >
              <div className="ph-homebar h-[5px] w-[134px] rounded-full bg-white/90" />
            </div>
            </div>
          </div>
        </div>
      </PhoneRotBox>
    );
  }

  // 壳内内容（壁纸 → 主屏 → App → 全局层）：横竖屏共用同一份，只换外壳几何
  const shellInner = (
    <>
        {/* 自定义 CSS（全局作用域，基础优先级）：所有界面/面板/按钮都受它影响；选择器限定在
            [data-phone-shell] 内不泄漏到手机外，且 <style> 渲染在壳内容首位 → 源顺序上
            联系人聊天/线下的 CSS（更高优先级，前缀多一级属性）都能压制它（第七十轮） */}
        {globalCustomCss.trim() ? <style>{scopeCss(globalCustomCss, GLOBAL_CSS_SCOPE)}</style> : null}

        {/* 壁纸层：v2.4.6 留在安全区容器外——APK 里铺满物理屏（系统状态栏浮在壁纸顶边像素上，
            「安全区条带壁纸化」），网站端容器与壳同矩形、效果等同原直挂。自定义壁纸绘制见
            CustomWallpaperLayers（D6：四周「边缘色延伸带」——取原图最外一行/列像素拉伸铺出，
            无 blur、接缝逐像素同色，肉眼几乎看不出垫了东西；预设壁纸保持单层 cover，
            -inset-[2px] 超采样防边缘细缝） */}
        {customWallpaperUrl ? (
          <CustomWallpaperLayers url={customWallpaperUrl} />
        ) : (
          <div className="absolute -inset-[2px]" style={wallpaperStyle} aria-hidden="true" />
        )}

        {/* 内容层：APK 原生安全区容器（position:absolute 不建层叠上下文，内部 z-40~z-95
            与壁纸的层叠关系保持不变）。四边 var 由 layout 预注入脚本/原生回调维护。 */}
        <div className="absolute" data-shell-content="" style={contentInsetStyle}>

        {/* 主屏幕 */}
        <HomeScreen />

        {/* App 窗口 */}
        <AppWindow />

        {/* 全局语音通话层：全屏通话页（z-62）+ 悬浮小窗（z-64，可拖动/边缘吸附隐藏）——
            与 App 窗口平级，退出聊天页/切换 App 电话不断；点小窗回通话页，拖到边缘只露一条边。
            v78：解锁后空闲挂载（冷启动不可能有进行中的通话会话） */}
        {layersReady && <GlobalCallLayer />}

        {/* v148 联机提速：同步引擎从「解锁+2.5s+idle」提前到「解锁+400ms+idle」挂载——
            打开微信/QQ 时联机联系人和群聊不再要等几秒（叠加 store 快照水合秒开）。
            通话层一并提前：来电任意界面可接，不受 watchersReady 拖延 */}
        {layersReady && <OnlineGlobalLayer />}
        {layersReady && <OnlineCallLayer />}
        {layersReady && <GroupCallLayer />}

        {/* 全局迷你播放器（z-55：高于 App 窗口 z-40，低于切换器/锁屏；音乐 App 前台时不显示） */}
        {layersReady && <MusicGlobalMini />}

        {/* 全局悬浮工具（z-56：悬浮球 + 提示词查看器/快捷操作弹窗；设置 › 悬浮工具 控制） */}
        {layersReady && <AssistiveTools />}

        {/* v73 AI 聊天悬浮小窗（z-58）：聊天页顶栏「小窗模式」打开——切 App 不卸载、
            拖拽吸附左右边缘、拖到底部松手销毁、最小化成胶囊；内容复用 ChatPage（float 变体），
            消息与会话状态同全屏实时互通（会话消息共享源）。
            v78：解锁后空闲挂载——小窗仅在用户主动开启后才有内容，延迟挂载无感知 */}
        {layersReady && <ChatFloatWindow />}

        {/* 第二十九轮「AI 专属分屏浏览器」：
            · AIBrowserSheet（z-59）：底部半屏分屏面板（上半屏聊天保持可见可互动，下半屏内置
              浏览器；AI 工具 openWebBrowser / 聊天网页分享卡片 / 悬浮球均可唤起）；
            · AIBrowserBall（z-57）：屏幕右侧常驻浏览器悬浮球（点击随时唤起/收起，可拖动换位）。 */}
        {layersReady && <AIBrowserSheet />}
        {layersReady && !immersive && <AIBrowserBall />}

        {/* v1.5 Mobile Agent：运行进度条（含紧急停止，z-60）+ 敏感操作确认弹层（z-95，Agent 运行中全局可见） */}
        {layersReady && <AgentGlobalLayers />}

        {/* 任务B（机主令「Memory MCP 落地」）：知识图谱写入确认弹窗（毛玻璃 [允许][拒绝]，
            z-120——AI 试图记住 / 机主指令式记忆「记住XX」时弹出，弹窗内容=实际写入的
            结构化三元组；信息/微信/QQ 三端聊天页都在 PhoneShell 下，任意会话可弹） */}
        <KgConfirmSheet />

        {/* C1 语音唤起智能体：悬浮球（z-57，右侧可拖动吸边）+ 语音面板，门槛见组件内注释。
            阅读器沉浸模式下隐藏（避免悬浮球压住正文文字，退出阅读自动恢复） */}
        {layersReady && !immersive && <AgentVoiceBall />}

        {/* 全局来电层：AI 来电弹窗（电话横幅/微信大窗 5s→胶囊，z-94，灵动岛原位弹出/收回、弹出期间盖住灵动岛）+
            iOS 全屏来电界面（z-84，仅电话来电自动显示、左上可退出，界面可见时不叠加弹窗；
            微信来电响铃期间不显示任何通话 UI，点弹窗非按钮区域才展开全屏来电页）——高于一切 App/锁屏，任何界面都显示 */}
        <IncomingCallLayer />

        {/* v1.9.19 吃醋锁全屏弹窗（z-86，高于锁屏/全屏来电）：活跃锁存在且用户回到 APP 时强制弹
            「角色名 · 锁定原因」+【去哄哄 TA】/【强制解锁】；锁屏期间不弹、解锁后第一时间出现 */}
        <JealousyLockOverlay />

        {/* C6 应用内通知中心：第四十一轮机主定夺整件删除（顶部下拖手势+状态栏点按热区+下拉面板一并移除；
            notification-center store 保留——条目/未读数继续供 AI 感知与设置›通知页消费，
            灵动岛横幅不受影响）；全屏吃醋锁 z-86 */}

        {/* v18 全局错误中心：极简指示器 z-[90]（有错才出现）+ 详情弹窗 z-[97]（机主定调
            「全部错误提示弹窗化」：界面不铺错误长文，点击弹窗看标题+详细） */}
        <ErrorCenter />

        {/* Home 指示条：所有界面常显，颜色由 useLightForeground 随身后背景明暗选黑/白
            （白底黑杠、黑底白杠；饱和色背景按明暗取色，不像 mix-blend-difference 那样变互补色）。
            上滑 = 回主屏幕：由 PhoneShell 顶部 window 捕获阶段全局边缘手势接管（鼠标/触摸均可，
            主屏幕与所有 App 内一致生效）；指示条本体 pointer-events-none——
            纯视觉元素不拦截点击（否则会挡住 App 内底部区域的按钮，如表情面板弹窗的完成按钮） */}
        {!screenOff && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-[72] flex h-[28px] items-end justify-center pb-[7px] touch-none"
          >
            <div
              className={`ph-homebar h-[5px] w-[134px] rounded-full opacity-90 transition-colors duration-300 ${
                barLight ? 'bg-white' : 'bg-black'
              }`}
            />
          </div>
        )}

        {/* 锁屏（含密码验证 / 手电筒 / 锁屏直达相机；解锁时播放退场动画） */}
        <AnimatePresence>{locked && <LockScreen key="lockscreen" />}</AnimatePresence>

        {/* 熄屏遮罩（电源键熄屏；轻点或再按电源键唤醒到锁屏）。
            v2.4.6 data-bleed：APK 里出血铺满物理屏（含系统状态栏条带）——熄屏即整屏黑，
            不残留壁纸顶边。 */}
        {screenOff && (
          <div
            role="button"
            aria-label="轻点唤醒屏幕"
            onClick={pressPower}
            data-bleed=""
            className="absolute inset-0 z-[95] cursor-pointer bg-black"
          />
        )}

        {/* 状态栏 + 灵动岛 + 全局灵动岛通知（通知展开期间灵动岛隐藏，收起后恢复）。
            状态栏渲染（第四十轮收敛·机主定调「不管透明融合/完全隐藏都让网页里的状态栏
            显示出来」）：两模式下自绘状态栏一律常驻（透明浮层融入顶部，时间/电量/WiFi
            永远在场）；v2.4.23+ APK 物理系统条两模式均隐藏（自绘是唯一状态栏）；
            旧 APK 壳（< v2.4.9）物理条仍显示，由 globals.css 旧壳规则隐藏自绘防双条。
            开关（Task 36/37）：statusBarVisible=false 时不渲染；灵动岛一并隐藏；
            全局弹窗不受影响——灵动岛通知卡/来电胶囊/闹钟横幅等仍照常从原位弹出。 */}
        {showStatusBar && <StatusBar />}
        {statusBarVisible && !immersive && islandPersistent && !islandCovered && (
          <div
            className="ph-island pointer-events-none absolute left-1/2 top-[11px] z-[80] h-[33px] w-[118px] -translate-x-1/2 rounded-full bg-black"
            aria-hidden="true"
          />
        )}
        <IslandNotificationLayer />

        {/* 音乐灵动岛（z-81：同位盖住静态灵动岛，低于聊天通知 z-93；消息通知展示期间整层隐身）。
            v78：解锁后空闲挂载（未播放时组件渲染 null，延迟无感知） */}
        {layersReady && <MusicIsland />}

        {/* v4.9.40 系统级听歌卡片（MediaSession：OS 媒体中心/锁屏/通知栏的封面+歌名+控制卡，
            系统层直接上/暂停/下；页面后台换歌补网易云同款「正在播放」系统通知） */}
        {layersReady && <MediaSessionWatcher />}

        {/* v4.9.40 通话中灵动岛胶囊（z-81）：接通后回主屏/切 App，岛内绿色声纹+通话时长，
            点胶囊回通话页；来电响铃期间不显示（来电横幅 z-94 占岛） */}
        {layersReady && <InCallIsland />}

        {/* v4.9.104 反向查手机·远程操控灵动岛（z-82）：TA 操控期间常驻黑胶囊
            （头像+「正在远程操控…」+绿点），点击展开大窗（实时在做什么+最近动作+夺回手机钮）；
            操控期间 App 上有一层透明拦截层（点屏幕=展开大窗，引导夺回入口） */}
        {layersReady && <RemoteControlIsland />}

        {/* v4.9.105 反向查机·实时点评气泡（z-80）：操控中 TA 对凡凡说的话弹在岛正下方，
            同一句已真实落进微信和 TA 的聊天记录（操控完翻聊天全都在）；不挡任何点击 */}
        {layersReady && <ReverseCommentLayer />}

        {/* v4.9.104 反向查手机·请求弹窗（z-92）：「xx想查看你的手机」+ TA 按人设说的一句话
            + 拒绝/同意两钮；45s 无响应自动拒绝 */}
        {layersReady && <ReversePeekRequestLayer />}

        {/* 美团外卖灵动岛（z-82：同锚位盖住音乐灵动岛 z-81，低于聊天通知 z-93；
            小窗常驻（骑手+送货中+剩余分钟），状态变化大窗 5 秒，点大窗进订单详情） */}
        {layersReady && <MeituanIsland />}

        {/* 淘宝快递灵动岛（z-82：与美团岛同规格同锚位，两者都有进行中单时「最新事件方」展示；
            小窗常驻（快递员+状态+剩余分钟），状态变化大窗 5 秒，点大窗进淘宝订单详情） */}
        {layersReady && <TaobaoIsland />}

        {/* 通知权限友好申请卡（首次使用时展示，应用内说明 → 用户手势内才弹浏览器授权框）。
            v78：解锁后空闲挂载（首用前用户必然已解锁） */}
        {layersReady && <NotifyPermissionCard />}

        {/* APP 更新弹窗（v1.4.2：开机后自动检查，有新版弹窗提示一键下载安装；锁屏时不出场，解锁后再弹）。
            v78：解锁后空闲挂载，与组件自身「锁屏不出场」逻辑天然对齐 */}
        {layersReady && <AppUpdateDialog />}

        {/* v70→v78：以下全局调度器/监听器「解锁后空闲」挂载（watchersReady 门控）——
            重模块移出首屏关键路径；锁屏期间零拉取，各调度器内部本就有 10s 级首跳延迟 */}
        {watchersReady && (
          <>
            {/* 全局闹钟监听（锁屏时也会响铃，铃声弹层 z-90 高于锁屏） */}
            <AlarmWatcher />

            {/* 全局提醒事项/日历到期监听：到点弹横幅 + 系统通知 + 短提示音（App 不打开也生效） */}
            <ReminderWatcher />

            {/* 朋友圈全局调度：AI 好友的点赞/评论/回复延迟队列结算 + 三种触发自动发动态（App 不打开也生效） */}
            <MomentsScheduler />
            <ForumScheduler />

            {/* 退群挽留全局调度：退群后 1 分钟内群成员按人设主动私信 + 私聊里拉回群（App 不打开也生效） */}
            <QuitFlowScheduler />

            {/* AI 主动来电全局调度：根据人设/聊天内容/时间自主决策并真正拨打（接听/拒接/超时走全局来电层） */}
            <ProactiveCallWatcher />

            {/* v4.9.104 反向查手机全局调度：机主按人设/记忆/当前事件/心情主动请求查看凡凡手机
                （请求弹窗→同意后远程操控灵动岛→随时夺回；深夜/冷却/每日上限守卫全在 lib tick） */}
            <ReversePeekWatcher />

            {/* AI 主动发消息全局调度：定时/事件/自主/自然语言提醒四类触发，到点 AI 主动给用户发消息（App 不打开也生效） */}
            <ProactiveMsgWatcher />

            {/* v1.9.19 吃醋锁全局守望：前台应用探测→三类触发（连续娱乐/说去看剧后消失/焦虑阈值）→AI 决策
                →pm suspend 锁定→剧情消息；倒计时到点自动解锁（App 不打开也生效，后台节流 ~1min 粒度） */}
            <JealousyWatcher />

            {/* v2.2 需求四：真机 App 冻结到期守护（AI 自定义时长到点自动解冻，App 不打开也生效） */}
            <RealFreezeWatcher />

            {/* 情侣空间 AI 常驻调度：自主决策链开机即起、刷新自动续链（不用先打开情侣空间，App 不打开也生效） */}
            <CoupleResidentWatcher />

            {/* 美团订单全局调度：订单状态机按时间戳推进（商家接单/骑手取餐/已送达），变化弹灵动岛通知（App 不打开也生效） */}
            <MeituanOrderWatcher />

            {/* AI 邀请一起听全局卡（仿网易云邀请弹窗：双头像+耳机线+歌名，✕/✓ 接受拒绝；
                触发源 = 聊天里 AI 的 [邀请一起听] 标记 + 全局调度器按人设/听歌数据主动邀约；
                接受后直接进音乐 App 一起听模式） */}
            <TogetherInviteLayer />
            <TogetherInviteWatcher />

          </>
        )}

        </div>
        {/* /内容层安全区容器（v2.4.6 APK 原生） */}

        {/* 电源键（桌面端机身右侧：熄屏 ↔ 亮屏锁定） */}
        <button
          type="button"
          aria-label="电源键：熄屏或唤醒"
          title="电源键"
          onClick={pressPower}
          className="absolute -right-[17px] top-[196px] z-[10] hidden h-[64px] w-[6px] rounded-r-[3px] bg-[#3a3a3d] transition-colors hover:bg-[#5a5a5e] active:bg-[#6a6a6e] sm:block"
        />
    </>
  );

  // 手机壳：竖屏沿用原布局（移动全屏/桌面带边框缩放）；桌面横屏去壳铺满视口（无旋转）；
  // 手机横持（v4.9.54）：竖屏机身反向旋转铺满（PhoneRotBox），App 恒竖屏不跟设备横屏
  const shell = (
    <div
      ref={shellRef}
      data-phone-shell=""
      data-pwa-portrait-shell={fit.rot ? '' : fit.landscape ? undefined : ''}
      className={
        fit.rot
          ? `relative h-full w-full pan-none bg-black text-foreground ${dark ? 'dark' : ''}`
          : fit.landscape
            ? `relative h-[100svh] w-full pan-none bg-black text-foreground ${dark ? 'dark' : ''}`
            : `relative h-[100svh] w-full pan-none bg-black text-foreground sm:h-[844px] sm:w-[390px] sm:rounded-[56px] sm:border-[12px] sm:border-[#151517] sm:shadow-[0_40px_90px_-20px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.08)] ${dark ? 'dark' : ''}`
      }
      style={
        fit.rot || fit.landscape
          ? undefined
          : { transform: `scale(${fit.scale})`, transformOrigin: 'top left' }
      }
    >
      {shellInner}
    </div>
  );

  return (
    <PhoneRotBox rot={fit.rot}>
      <div
        data-pwa-wrap=""
        className={
          fit.rot
            ? 'h-full w-full bg-black'
            : fit.landscape
              ? 'min-h-[100svh] w-full bg-black'
              : 'flex min-h-[100svh] w-full items-center justify-center bg-[#dcdce1] dark:bg-black sm:p-8'
        }
      >
        {/* 外层按缩放后尺寸占位（transform 不改变布局，需显式给包裹盒防溢出/滚动条）；
            移动端不缩放，保持全屏；横屏全屏无占位盒 */}
        {fit.rot ? (
          <div className="relative h-full w-full shrink-0">{shell}</div>
        ) : fit.landscape ? (
          shell
        ) : (
          <div className="relative h-[100svh] w-full shrink-0 sm:h-auto sm:w-auto" style={placeholderStyle}>
            {shell}
          </div>
        )}
      </div>
    </PhoneRotBox>
  );
}
