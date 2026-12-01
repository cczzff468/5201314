'use client';

// 设置 App 瘦入口（W4-E2 模块化拆分）：本文件只保留 SettingsApp 根调度器（Page 路由状态机）
// 与 ./settings/* 各域模块的桶导出。原 10398 行单文件的 20+ 个页面组件已按域原样迁至
// src/components/apps/settings/ 目录（纯结构搬运，组件本体逻辑/JSX/文案/样式零改动）。
// 对外契约不变：registry 等外部仍按 `import('./settings')` 取 default SettingsApp；
// 各子模块具名导出统一从本入口再导出，供外部按需引用。

import { useEffect, useState, type CSSProperties } from 'react';
import { IOSScreen } from '@/components/ios/IOSNavBar';
import { useUI } from '@/lib/ios/store';

import { type Page } from './settings/shared';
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
import { AboutPage, AccountSwitchPage, ProfilePage } from './settings/profile';
import { VoicePage } from './settings/voice';
import { FontPage } from './settings/fonts';
import { PromptEntriesPage } from './settings/prompts';
import { ClawBoxPage } from './settings/cloud';
// v2.7.0 MCP 应用中心（机主令「主页面添加一个 MCP 应用」）：设置主页新分组入口 → 专页
import { McpAppsPage } from './settings/mcp-apps';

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
export * from './settings/mcp-apps';

// ---------------- 根组件 ----------------

/**
 * SETTINGS-THEME：设置 App 全域强制浅色 token。
 * 机主要求设置子界面恒呈现「白/灰/蓝」清爽浅色风，不随系统深色主题变黑。
 * Tailwind 语义色（bg-background / text-foreground / text-muted-foreground / bg-muted /
 * bg-popover 等）的取值来自 :root 与 .dark 两套 CSS 变量的级联——这里在最外层用
 * inline CSS 变量把整套值钉死为浅色（v2.4.36 页面底改中性 #F2F2F7——原 #F3F6F3
 * 绿调在屏幕上呈「泛黄」观感，按机主参考图换 iOS systemGroupedBackground；卡片白、
 * 次文字 zinc-500、主色蓝 #007AFF、破坏性红 #FF3B30），深色主题下设置 App（含不可
 * 修改的 IOSNavBar 与 ui/ 内 Input、Textarea、alert-dialog、Slider 等共享件）也整体呈现浅色。
 * 包装层用 display:contents，不产生布局盒子，IOSScreen 仍作为唯一 flex 子级填满 App 窗口。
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

export default function SettingsApp() {
  // 跨 App 跳转（X 论坛「生图模型」入口等）：别的 App switchToApp('settings') 前写入
  // pendingSettingsPage，这里挂载时读取直接进对应设置页（如 imggen 图像生成）。
  // 消费清空放到挂载后的 effect 里——渲染期间写 store 会触发「渲染中更新其它组件」告警。
  const [page, setPage] = useState<Page>(() => {
    const pending = useUI.getState().pendingSettingsPage;
    if (pending && ['root', 'account', 'profile', 'theme', 'notification', 'wallpaper', 'font', 'api', 'vision', 'imggen', 'voice', 'about', 'lock', 'prompts', 'autonomy', 'voiceagent', 'appupdate', 'cloud', 'userdoc', 'mcpapps'].includes(pending)) {
      return pending as Page;
    }
    return 'root';
  });
  useEffect(() => {
    if (useUI.getState().pendingSettingsPage) useUI.getState().setPendingSettingsPage(null);
  }, []);

  return (
    <div className="contents" style={SETTINGS_LIGHT_TOKENS}>
      {/* v2.4.40 机主令「设置界面后面的背景图变成白色」：窗口层不再透壁纸——
          纯白实底（SETTINGS-THEME 恒浅色，不挂 dark 变体）；子页 DetailShell 同步实底。
          子页全部经共享 DetailShell 以【独立整页】右滑入场景浮在其上
          （不再底部弹层），主列表的滚动位置与各弹窗开关状态在开关子页期间全程保留
          （iOS 导航栈感）；RootPage 只读设置与本地状态 */}
      <IOSScreen className="relative bg-white!">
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
        {/* v2.7.0 MCP 应用中心：每项 MCP 一个开关（关=AI 不可用；开=AI 当真工具用）；
            外卖类开启后 AI 停用站内美团/淘宝（互斥）；调用成功自动发 App 跳转卡片 */}
        {page === 'mcpapps' && <McpAppsPage onBack={() => setPage('root')} />}
        {page === 'vision' && <VisionPage onBack={() => setPage('root')} />}
        {page === 'imggen' && <ImageGenPage onBack={() => setPage('root')} />}
        {page === 'voice' && <VoicePage onBack={() => setPage('root')} />}
        {page === 'font' && <FontPage onBack={() => setPage('root')} />}
        {page === 'lock' && <LockPage onBack={() => setPage('root')} />}
        {page === 'prompts' && <PromptEntriesPage onBack={() => setPage('root')} />}
        {page === 'about' && <AboutPage onBack={() => setPage('root')} />}
        {page === 'autonomy' && <PermissionHubPage onBack={() => setPage('root')} />}
        {page === 'voiceagent' && <AgentVoicePage onBack={() => setPage('root')} />}
        {page === 'appupdate' && <AppUpdatePage onBack={() => setPage('root')} />}
        {page === 'pwa' && <PwaInstallPage onBack={() => setPage('root')} />}
      </IOSScreen>
    </div>
  );
}
