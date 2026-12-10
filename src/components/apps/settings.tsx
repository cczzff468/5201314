'use client';

// 设置 App 瘦入口（W4-E2 模块化拆分）：本文件只保留 SettingsApp 根调度器（Page 路由状态机）
// 与 ./settings/* 各域模块的桶导出。原 10398 行单文件的 20+ 个页面组件已按域原样迁至
// src/components/apps/settings/ 目录（纯结构搬运，组件本体逻辑/JSX/文案/样式零改动）。
// 对外契约不变：registry 等外部仍按 `import('./settings')` 取 default SettingsApp；
// 各子模块具名导出统一从本入口再导出，供外部按需引用。

import { useEffect, useState, type CSSProperties } from 'react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { useUI, useSettings, useSystemDark, selectResolvedTheme } from '@/lib/ios/store';
// v4.5.0 虚拟返回栈：设置子页入栈（系统返回键逐级退）
import { pushScreen } from '@/lib/ios/virtual-back';

import { type Page, DetailShell, GrayCard } from './settings/shared';
import { RootPage } from './settings/root-page';
import { AgentVoicePage } from './settings/agent-voice';
import { PermissionHubPage } from './settings/permission';
import { AppUpdatePage } from './settings/updates';
import { ThemePage } from './settings/theme';
import { NotificationPage } from './settings/notifications';
import { WallpaperPage } from './settings/wallpaper';
import { ApiPage } from './settings/api';
import { VisionPage } from './settings/vision';
import { ImageGenPage } from './settings/imagegen';
import { LockPage } from './settings/lock';
import { PwaInstallPage } from './settings/pwa';
// v7 sense-refactor（机主令）：应用感知与隐私整块从全局设置下线——迁入聊天设置
// （按联系人隔离，见 components/apps/contact-sense-privacy-section.tsx）；这里不再挂载。
import { AboutPage, AccountSwitchPage, ProfilePage } from './settings/profile';
import { VoicePage } from './settings/voice';
import { FontPage } from './settings/fonts';
import { PromptEntriesPage } from './settings/prompts';
import { ClawBoxPage } from './settings/cloud';
// v4.9.11 悬浮助手独立页（机主令：样式/大小/透明度/API/字号/听歌）
import { FloatAssistantPage } from './settings/float-assistant';
// v2.7 MCP 应用管理页：任务7 已升级为独立主屏 App（mcp-app.tsx，液体玻璃控制台）。
// settings/mcp.tsx 原组件保留在仓库但不再在此引用（桶导出仍对外提供）。

// 桶导出：各域子模块的具名导出（组件/类型/常量）统一从本入口对外再导出
export * from './settings/shared';
export * from './settings/root-page';
export * from './settings/agent-voice';
export * from './settings/permission';
export * from './settings/updates';
export * from './settings/theme';
export * from './settings/notifications';
export * from './settings/wallpaper';
export * from './settings/api';
export * from './settings/vision';
export * from './settings/imagegen';
export * from './settings/lock';
export * from './settings/pwa';
export * from './settings/profile';
export * from './settings/voice';
export * from './settings/fonts';
export * from './settings/prompts';
export * from './settings/cloud';
export * from './settings/clawbot-doc';
export * from './settings/mcp';
export * from './settings/float-assistant';

// ---------------- 根组件 ----------------

/**
 * SETTINGS-THEME：设置 App 全域主题 token（v129 机主令：「深色模式设置APP界面怎么不变黑」
 * ——由恒浅色改为跟随系统深色）。Tailwind 语义色（bg-background / text-foreground /
 * text-muted-foreground / bg-popover 等）的取值来自 :root 与 .dark 两套 CSS 变量的级联——
 * 这里在最外层用 inline CSS 变量按【解析后的主题】钉死整套值：浅色沿用 iOS 浅色系
 * （v2.4.36 页面底改中性 #F2F2F7——原 #F3F6F3 绿调在屏幕上呈「泛黄」观感，按机主参考图
 * 换 iOS systemGroupedBackground；卡片白、次文字 zinc-500、主色蓝 #007AFF、破坏性红
 * #FF3B30）；深色换 iOS 深色系（页面底 #1C1C1E、卡片 #2C2C2E、次文字约 zinc-400、
 * 主色蓝 #0A84FF、破坏性红 #FF453A），并挂 .settings-dark 作用域类，由
 * settings-dark.css（参照 shop-dark.css 先例）把子页硬编码的浅色工具类翻深。深浅两套
 * token 下，设置 App（含不可修改的 IOSNavBar 与 ui/ 内 Input、Textarea、alert-dialog、
 * Slider 等共享件）整体与主题一致。包装层用 display:contents，不产生布局盒子，
 * IOSScreen 仍作为唯一 flex 子级填满 App 窗口。
 */
const SETTINGS_LIGHT_TOKENS = {
  '--background': '#F2F2F7',
  '--foreground': '#18181B',
  '--card': '#FFFFFF',
  '--card-foreground': '#18181B',
  '--popover': '#FFFFFF',
  '--popover-foreground': '#18181B',
  '--primary': '#007AFF',
  '--primary-foreground': '#FFFFFF',
  '--secondary': '#F4F4F5',
  '--secondary-foreground': '#18181B',
  '--muted': '#F4F4F5',
  '--muted-foreground': '#71717A',
  '--accent': '#F4F4F5',
  '--accent-foreground': '#18181B',
  '--destructive': '#FF3B30',
  '--border': '#E4E4E7',
  '--input': '#E4E4E7',
  '--ring': '#007AFF',
} as CSSProperties;

/** iOS 深色系 token（v129 机主令「深色模式设置APP界面怎么不变黑」）：页面底
 *  systemBackground 深色 #1C1C1E、卡片 secondarySystemGroupedBackground #2C2C2E、
 *  次文字约 zinc-400（#ABAFB8）、主色蓝深色版 #0A84FF、破坏性红深色版 #FF453A、
 *  边框/输入底用白系低透明（.dark 全局变量同款观感）。 */
const SETTINGS_DARK_TOKENS = {
  '--background': '#1C1C1E',
  '--foreground': '#F2F2F7',
  '--card': '#2C2C2E',
  '--card-foreground': '#F2F2F7',
  '--popover': '#2C2C2E',
  '--popover-foreground': '#F2F2F7',
  '--primary': '#0A84FF',
  '--primary-foreground': '#FFFFFF',
  '--secondary': '#3A3A3C',
  '--secondary-foreground': '#F2F2F7',
  '--muted': '#3A3A3C',
  '--muted-foreground': '#ABAFB8',
  '--accent': '#3A3A3C',
  '--accent-foreground': '#F2F2F7',
  '--destructive': '#FF453A',
  '--border': 'rgba(255,255,255,0.15)',
  '--input': 'rgba(255,255,255,0.18)',
  '--ring': '#0A84FF',
} as CSSProperties;

// ---------------- MCP 过渡页（任务7：MCP 已升级为独立主屏 App） ----------------

/** 设置 › AI 感知与操控 › MCP：主列表入口已改为直达独立 App（root-page 直调
 *  useUI.switchToApp('mcp')）；本页仅作深链兑底（pendingSettingsPage='mcp' 等旧路径），
 *  告知升级并提供「打开 MCP App」按钮（跨 App 直达用 switchToApp，设置自身在前台时
 *  openApp 会被「已有前台 App」守卫拦下）。 */
function McpAppTransitionPage({ onBack, onOpenApp }: { onBack: () => void; onOpenApp: () => void }) {
  return (
    <DetailShell title="MCP" onBack={onBack}>
      <div className="px-1 pt-2">
        <GrayCard>
          <div className="flex items-start gap-2.5">
            <span className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-[12px] bg-[linear-gradient(145deg,#A855F7,#EC4899)] text-[21px] shadow-[0_4px_12px_rgba(0,0,0,0.16)]" aria-hidden="true">
              🧊
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold">MCP 已升级为独立 App</p>
              <p className="mt-1 text-[12px] leading-[1.6] text-zinc-500">
                毛玻璃胶囊 / 液体玻璃风格的全新控制台：可折叠分组、即点即存开关、工具详情弹窗与通道检测，主屏幕图标即可打开。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenApp}
            className="mt-3 h-11 w-full rounded-full bg-[linear-gradient(90deg,#A855F7,#EC4899)] px-4 text-[14px] font-semibold text-white shadow-[0_6px_18px_rgba(168,85,247,0.32)] transition active:opacity-80"
            aria-label="打开 MCP 独立应用"
          >
            打开 MCP App
          </button>
        </GrayCard>
      </div>
    </DetailShell>
  );
}

export default function SettingsApp() {
  // v129 深色化：跟随用户/系统主题（与 PhoneShell / AppWindow 同款判定），深色时给
  // 包装层换 iOS 深色 token + 挂 .settings-dark 作用域类（settings-dark.css 兜底翻深
  // 子页硬编码的浅色工具类，参照淘宝/美团 shop-dark 先例）。
  const theme = useSettings((s) => s.theme);
  const systemDark = useSystemDark();
  const dark = selectResolvedTheme(theme, systemDark) === 'dark';

  // 跨 App 跳转（X 论坛「生图模型」入口等）：别的 App switchToApp('settings') 前写入
  // pendingSettingsPage，这里挂载时读取直接进对应设置页（如 imggen 图像生成）。
  // 消费清空放到挂载后的 effect 里——渲染期间写 store 会触发「渲染中更新其它组件」告警。
  const [page, setPage] = useState<Page>(() => {
    const pending = useUI.getState().pendingSettingsPage;
    if (pending && ['root', 'account', 'profile', 'theme', 'notification', 'wallpaper', 'font', 'api', 'vision', 'imggen', 'voice', 'about', 'lock', 'prompts', 'autonomy', 'voiceagent', 'appupdate', 'cloud', 'userdoc', 'mcp', 'floatassist'].includes(pending)) {
      return pending as Page;
    }
    return 'root';
  });
  useEffect(() => {
    if (useUI.getState().pendingSettingsPage) useUI.getState().setPendingSettingsPage(null);
  }, []);

  // v4.5.0 虚拟返回栈：设置子页入栈（系统返回键从子页退回主列表；再退退 App 回主屏）
  useEffect(() => {
    if (page === 'root') return;
    pushScreen(
      'st-page-' + page,
      () => {
        setPage('root');
        return true;
      },
      'app:settings'
    );
  }, [page]);

  return (
    <div className={`contents ${dark ? 'settings-dark' : ''}`} style={dark ? SETTINGS_DARK_TOKENS : SETTINGS_LIGHT_TOKENS}>
      {/* v2.4.40 机主令「设置界面后面的背景图变成白色」：窗口层不再透壁纸——不透明实底
          （SETTINGS-THEME v129 起跟随深色主题：浅色纯白 / 深色 iOS 深色页面底 #1C1C1E；
          「!」是 Tailwind important 后缀，压过 IOSScreen 自带 bg-background）；子页
          DetailShell 同步实底。子页全部经共享 DetailShell 以【独立整页】右滑入场景浮在其上
          （不再底部弹层），主列表的滚动位置与各弹窗开关状态在开关子页期间全程保留
          （iOS 导航栈感）；RootPage 只读设置与本地状态 */}
      <IOSScreen className={`relative ${dark ? 'bg-[#1C1C1E]!' : 'bg-white!'}`}>
        <RootPage onOpen={setPage} />
        {page === 'account' && <AccountSwitchPage onBack={() => setPage('root')} />}
        {page === 'profile' && <ProfilePage onBack={() => setPage('root')} />}
        {page === 'theme' && <ThemePage onBack={() => setPage('root')} />}
        {page === 'notification' && <NotificationPage onBack={() => setPage('root')} />}
        {page === 'wallpaper' && <WallpaperPage onBack={() => setPage('root')} />}
        {page === 'api' && <ApiPage onBack={() => setPage('root')} />}
        {/* v2.5.9 ClawBot 页双 tab 改版（机主令「两个 tab，毛玻璃胶囊，在底部」）：文档内嵌
            「文档」tab（ClawBoxPage 内部管理 tab 状态），userdoc 独立路由已删（'userdoc' 联合
            成员保留兼容 pendingSettingsPage 白名单，无写入方） */}
        {page === 'cloud' && <ClawBoxPage onBack={() => setPage('root')} />}
        {page === 'vision' && <VisionPage onBack={() => setPage('root')} />}
        {page === 'imggen' && <ImageGenPage onBack={() => setPage('root')} />}
        {page === 'voice' && <VoicePage onBack={() => setPage('root')} />}
        {page === 'font' && <FontPage onBack={() => setPage('root')} />}
        {page === 'lock' && <LockPage onBack={() => setPage('root')} />}
        {page === 'prompts' && <PromptEntriesPage onBack={() => setPage('root')} />}
        {page === 'about' && <AboutPage onBack={() => setPage('root')} />}
        {page === 'autonomy' && <PermissionHubPage onBack={() => setPage('root')} />}
        {page === 'mcp' && (
          <McpAppTransitionPage
            onBack={() => setPage('root')}
            onOpenApp={() => useUI.getState().switchToApp('mcp')}
          />
        )}
        {page === 'voiceagent' && <AgentVoicePage onBack={() => setPage('root')} />}
        {page === 'appupdate' && <AppUpdatePage onBack={() => setPage('root')} />}
        {page === 'pwa' && <PwaInstallPage onBack={() => setPage('root')} />}
        {/* v4.9.12 悬浮助手独立页（灰白风重制：预览/样式/大小透明度；字体/API/听歌在球旁面板） */}
        {page === 'floatassist' && <FloatAssistantPage onBack={() => setPage('root')} />}
      </IOSScreen>
    </div>
  );
}
