'use client';

// 设置 App 主列表页（RootPage）：各子页入口行 + 全局开关（状态栏 / 灵动岛 / 后台保活 / 悬浮工具）。

import {
  useEffect,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import { Check } from 'lucide-react';

import {
  Activity,
  AudioLines,
  BatteryCharging,
  Bell,
  Bluetooth,
  Box,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Image as ImageIcon,
  ImagePlus,
  Info,
  Layers,
  Lock,
  Mic,
  PanelTop,
  Plane,
  Search,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Type,
  User,
  UsersRound,
  Wifi,
  Wrench,
  X,
  ShieldCheck,
  Sparkles,
  Unplug,
} from 'lucide-react';

import { useUI } from '@/lib/ios/store';

import { localDB } from '@/lib/ios/db';

import {
  WALLPAPER_PRESETS,
  useSettings,
  type AppIconId,
  type BatteryPercentMode,
  type ThemeMode,
  type CoveSplashTheme,
} from '@/lib/ios/store';

// v2.4.10 电量百分比预览：状态栏同款电池组件（三种显示方式实时小预览）
import { BatteryIcon } from '@/components/ios/StatusBar';

// 第三十四轮「立马生效」：选完开屏主题即整屏播放一遍预览（BootSplash 自带退场/自卸载）
import BootSplash from '@/components/ios/BootSplash';

import { imgGenConfigReady } from '@/lib/imggen';

import { ownerRealName } from '@/lib/ios/contacts-store';

// v1.3 AI 动手（真机自主权）+ APP 更新：设置页新入口；v1.9.36 重命名为「权限给予」；
// v1.9.38 AI 动手能力恒开（开关全部下线）：这里只保留动手范围的读写
import { getAiActionTarget } from '@/lib/ios/device-autonomy';
// Task 2 应用感知与隐私：两级隐私开关（总开关+黑名单）状态读取
import { getPrivacySwitch } from '@/lib/ios/app-awareness';
// v2.7 MCP 应用入口（机主令「MCP 完善行动」）：主列表显示开启数徽标
import { MCP_APPS } from '@/lib/ios/mcp-registry';
import { allMcpStates } from '@/lib/ios/mcp-state';

// C1 语音唤起智能体（v1.9.3 独立设置页：唤醒名 / 悬浮球 / 连续监听）
import {
  DEFAULT_WAKE_NAME,
  useAgentVoice,
} from '@/lib/ios/agent-voice';

// v2.4.11 原生壳自诊断（还看得到系统状态栏 = 手机上是旧 APK，一眼分辨）
import { readShellInfo } from '@/lib/ios/shell-info';
import { AppIconGrid } from './app-icon-grid';
import { isNativePerception } from '@/lib/ios/native-perception';

// v1.4.2 APP 更新：自动检查 + 红点 + 版本历史
import { useAppUpdate } from '@/lib/ios/app-update';

import { BUILTIN_APP_FONTS } from '@/lib/ios/fonts';

import {
  type Page,
  TONE_ORANGE,
  TONE_BLUE,
  TONE_GREEN,
  TONE_RED,
  TONE_GRAY,
  TONE_CYAN,
  TONE_PURPLE,
  TONE_PINK,
  RowIcon,
  MainRow,
  useOwnerAvatar,
} from './shared';


/** 主列表"显示与亮度"右侧的主题短名 */
export const THEME_SHORT: Record<ThemeMode, string> = {
  light: '浅色',
  dark: '深色',
  auto: '自动',
};
// ---------------- 主列表 ----------------

export function RootPage({ onOpen }: { onOpen: (page: Page) => void }) {
  const theme = useSettings((s) => s.theme);
  const wallpaperPreset = useSettings((s) => s.wallpaperPreset);
  const customWallpaperUrl = useSettings((s) => s.customWallpaperUrl);
  const apiKey = useSettings((s) => s.apiConfig.apiKey);
  const apiModel = useSettings((s) => s.apiConfig.model);
  const visionConfigured = useSettings((s) => Boolean(s.visionConfig.baseUrl.trim()));
  const visionModel = useSettings((s) => s.visionConfig.model);
  const ttsProvider = useSettings((s) => s.ttsConfig.provider);
  const ttsConfigured = useSettings((s) =>
    s.ttsConfig.provider === 'builtin' ? true : Boolean(s.ttsConfig.apiKey.trim() && s.ttsConfig.baseUrl.trim())
  );
  const ttsModel = useSettings((s) => s.ttsConfig.model);
  const imgGenConfig = useSettings((s) => s.imgGenConfig);
  const imgGenReady = imgGenConfigReady(imgGenConfig);
  const profile = useSettings((s) => s.profile);
  const ownerAvatar = useOwnerAvatar();
  const appFontId = useSettings((s) => s.appFontId);
  // 状态栏显示开关（Task 36）：控制顶部时间/信号/电量状态栏是否显示
  const statusBarVisible = useSettings((s) => s.statusBarVisible);
  const setStatusBarVisible = useSettings((s) => s.setStatusBarVisible);
  // v2.4.10 电量百分比显示方式（三选一：不显示 / 图标外部 / 图标内部 iOS 16+ 风格）
  const batteryPercent = useSettings((s) => s.batteryPercent);
  const setBatteryPercent = useSettings((s) => s.setBatteryPercent);
  // 第三十轮：电量百分比显示方式弹窗开关（点行打开，选完/点背板关闭）
  const [batteryModeOpen, setBatteryModeOpen] = useState(false);
  // 第三十一轮：App 图标三选一（App 改名 Cove；开屏/设置预览即时跟随 + 同步服务器 manifest）
  const appIcon = useSettings((s) => s.appIcon);
  const splashTheme = useSettings((s) => s.splashTheme);
  const setSplashTheme = useSettings((s) => s.setSplashTheme);
  const [splashThemeOpen, setSplashThemeOpen] = useState(false);
  // 第三十四轮「立马生效」：选中开屏主题后立即整屏播放一遍（BootSplash 自退场自卸载）
  const [splashPreview, setSplashPreview] = useState<CoveSplashTheme | null>(null);
  const setAppIcon = useSettings((s) => s.setAppIcon);
  const [appIconOpen, setAppIconOpen] = useState(false);
  // 灵动岛常驻开关（用户需求）：关闭后隐藏顶部黑色胶囊基础灵动岛，只显示 APP 灵动岛
  const islandPersistent = useSettings((s) => s.islandPersistent);
  const setIslandPersistent = useSettings((s) => s.setIslandPersistent);
  // 后台保活开关（v80）：开启后切后台/锁屏时尽量保持网页运行——主动消息与轮询不中断
  const bgKeepAlive = useSettings((s) => s.bgKeepAlive);
  const setBgKeepAlive = useSettings((s) => s.setBgKeepAlive);
  // 全局悬浮工具（v72）：提示词查看器 / 快捷操作——开启后手机右下角出现可拖拽悬浮球
  const assistViewer = useSettings((s) => s.assistViewer);
  const setAssistViewer = useSettings((s) => s.setAssistViewer);
  const assistQuickOps = useSettings((s) => s.assistQuickOps);
  const setAssistQuickOps = useSettings((s) => s.setAssistQuickOps);
  // v1.4.2 APP 更新：版本清单 + 有新版红点（开机 6s 自动检查未到/失败时，打开设置补拉一次）
  const updInfo = useAppUpdate((s) => s.info);
  const updHas = useAppUpdate((s) => s.hasUpdate);
  // v2.4.11 壳自检（同步桥只读一次）：APK 里读不到壳版本 → 旧壳，系统状态栏没隐藏等修复都不在
  const shellInfo = readShellInfo();
  const shellOld = isNativePerception() && !shellInfo;
  const updCheck = useAppUpdate((s) => s.check);
  useEffect(() => {
    if (useAppUpdate.getState().info === null) void updCheck(true);
  }, [updCheck]);

  const [airplane, setAirplane] = useState(false);

  // v2.4.36 底部浮动搜索胶囊（机主 iOS 设置参考图）：输入即过滤下方各设置入口行
  const [search, setSearch] = useState('');

  // v1.9.38 AI 动手恒开（无开关）：主列表入口右侧改显动手范围（localStorage 现场读取；
  // 从子页切换后返回时 RootPage 重挂载，状态自动刷新）
  const autonomyTarget = getAiActionTarget() === 'device' ? '真机' : '网站里面';
  // Task 2 应用感知与隐私（独立设置页入口）：总开关状态（localStorage 现场读取；
  // 从子页切换后返回时 RootPage 重挂载，状态自动刷新——同 autonomyTarget 范式）
  const appAwareMaster = getPrivacySwitch().master;
  // v1.9.3 语音唤起智能体（独立设置页入口）：右侧状态（悬浮球/监听任一开=已开启，显示唤醒名）
  const agentVoiceCfg = useAgentVoice((s) => s.cfg);
  const agentVoiceOn = agentVoiceCfg.ball || agentVoiceCfg.listen;

  // 挂载读取持久化的飞行模式开关（演示项）
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rec = await localDB.get('settings', 'radios');
        if (!cancelled && rec && typeof rec.value === 'object' && rec.value !== null) {
          const v = rec.value as { airplane?: unknown };
          setAirplane(v.airplane === true);
        }
      } catch {
        // IndexedDB 不可用时保持默认关闭
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleAirplane = (v: boolean) => {
    setAirplane(v);
    void localDB.put('settings', { key: 'radios', value: { airplane: v } });
  };

  // 「切换账号」行右侧值：恒机主名（多账号 v2 无全局当前账号——微信/QQ/信息/电话
  // 分别在各自 App 内切换，这里固定显示机主身份）。
  const [accountName, setAccountName] = useState('机主');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const name = await ownerRealName();
        if (!cancelled && name.trim()) setAccountName(name.trim());
      } catch {
        // 资料不可用时保持回退「机主」
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const wallpaperName = customWallpaperUrl
    ? '自定义'
    : (WALLPAPER_PRESETS.find((p) => p.id === wallpaperPreset)?.name ?? '自定义');

  /** 「字体」行右侧摘要：内置字体名 / 自定义 / 默认（appFontId='' 表示跟随系统默认） */
  const fontRowValue =
    BUILTIN_APP_FONTS.find((f) => f.id === appFontId)?.name ?? (appFontId.startsWith('custom:') ? '自定义' : '默认');

  /** 搜索过滤（v2.4.36）：q 非空时只保留标签命中的导航入口行；开关行（状态栏/灵动岛常驻/
   *  后台保活/提示词查看器/快捷操作）、弹窗行（电量百分比/开屏动画/App 图标）、
   *  头像资料卡、无线控制演示组等非导航区块整组隐藏；全组无命中时连卡片带分组标题一起隐藏 */
  const q = search.trim().toLowerCase();
  const match = (label: string): boolean => !q || label.toLowerCase().includes(q);
  // v2.7 MCP 开启数（主列表徽标；纯客户端读取，设置 App 挂载即用户交互后）
  const mcpOnCount = allMcpStates().filter((s) => s.on).length;
  const showProfileCard = match('账号管理');
  const showLock = match('锁屏与密码');
  const showAiService =
    match('API 配置') || match('识图模型') || match('图像生成') || match('语音 API');
  const showDisplay = match('显示与亮度') || match('壁纸') || match('通知') || match('字体');
  const showAssist = match('默认预设（内置）');
  const showAiCtrl = match('权限给予') || match('语音助手') || match('MCP') || match('应用感知与隐私');
  const showCloud = match('云端助手') || match('消息通道') || match('ClawBot');
  const showIconsCard = match('APP 更新') || match('添加到主屏幕');
  const showAbout = match('关于本机');
  const anyResult =
    showProfileCard || showLock || showAiService || showDisplay || showAssist ||
    showAiCtrl || showCloud || showIconsCard || showAbout;

  return (
    <>
      {/* 顶部：返回主屏幕箭头 + 大标题「设置」（用户要求补上标签；返回键处不显示文字） */}
      <div className="sticky top-0 z-20 shrink-0 bg-background/80 pt-[54px] backdrop-blur-xl">
        <div className="flex h-11 items-center gap-1.5 px-4">
          <button
            type="button"
            onClick={useUI.getState().closeApp}
            aria-label="返回主屏幕"
            className="flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors active:bg-black/[0.06]"
          >
            <ChevronLeft className="h-6 w-6" strokeWidth={2.4} />
          </button>
          <span className="truncate text-[19px] font-bold leading-none tracking-tight">设置</span>
        </div>
      </div>
      {/* 主滚动区：底部 padding 放在内层包裹盒上（不能直接放滚动容器——padding 会抬
          高 sticky 子元素的吸附基准线，胶囊会浮在“padding+12px”高处而不是紧贴底 12px） */}
      <div className="no-scrollbar flex-1 overflow-y-auto">
        <div className="pb-[76px]">
        {/* 个人资料卡（点击进入个人信息：头像/名字/标签）+ 切换账号入口行（同一分组）。
            搜索中：头像资料卡属非搜索 UI 整体隐藏，仅保留命中的「账号管理」导航行 */}
        {showProfileCard && (
        <div className="mx-4 mt-2 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {!q && (
          <button
            type="button"
            onClick={() => onOpen('profile')}
            className="flex w-full items-center gap-4 p-4 text-left transition-colors active:bg-black/[0.05]"
          >
            {(profile.avatar || ownerAvatar) ? (
              <img
                src={profile.avatar || ownerAvatar || ''}
                alt="头像"
                className="h-[56px] w-[56px] shrink-0 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#D8D8DD] to-[#AEB0B8]">
                <User className="h-7 w-7 text-[#7C7C84]" strokeWidth={1.8} />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[22px] font-semibold leading-tight">
                {profile.name.trim() || 'iPhone 用户'}
              </span>
              <span className="mt-1 block truncate text-[13px] text-zinc-500">
                {profile.tag.trim() || 'Apple 账户、iCloud'}
              </span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
          {/* 账号管理入口（Task 40-C / v2 适配）：右侧值 = 恒机主名（无全局当前账号） */}
          {match('账号管理') && (
          <MainRow
            icon={UsersRound}
            tone={TONE_CYAN}
            label="账号管理"
            value={accountName}
            onClick={() => onOpen('account')}
            testId="settings-account-entry"
          />
          )}
        </div>
        )}

        {/* 无线控制（演示项）。搜索中整组隐藏（飞行模式为开关、无线/蓝牙为演示展示行，非导航入口） */}
        {!q && (
        <div className="mx-4 mt-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
            <RowIcon icon={Plane} tone={TONE_ORANGE} />
            <span className="min-w-0 flex-1 truncate text-[16px]">飞行模式</span>
            {/* 用户要求：绿色大开关（iOS 原生 51×31 规格，开启态 #34C759 绿） */}
            <button
              type="button"
              role="switch"
              aria-checked={airplane}
              aria-label="飞行模式"
              data-testid="settings-airplane-switch"
              onClick={() => toggleAirplane(!airplane)}
              className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                airplane ? 'bg-[#34C759]' : 'bg-black/15'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                  airplane ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          <MainRow icon={Wifi} tone={TONE_BLUE} label="无线局域网" value="我爱你" chevron />
          <MainRow icon={Bluetooth} tone={TONE_BLUE} label="蓝牙" value="love" chevron />
        </div>
        )}

        {/* 锁屏与密码（按用户要求不显示开启状态提示） */}
        {showLock && (
        <div className="mx-4 mt-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          <MainRow icon={Lock} tone={TONE_RED} label="锁屏与密码" onClick={() => onOpen('lock')} />
        </div>
        )}

        {/* 第三十六轮：AI 服务四件套上移到「锁屏与密码」下面（机主要求：API、识图、图像、语言放这里）
            ——从原「开发者」组剪出，开发者组剩 ClawBox + 存储改组名「云端与存储」 */}
        {showAiService && (
        <div className="mx-4 mt-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {match('API 配置') && (
          <MainRow
            icon={Wrench}
            tone={TONE_GRAY}
            label="API 配置"
            value={apiKey.trim() ? `已配置 · ${apiModel}` : '未配置'}
            onClick={() => onOpen('api')}
          />
          )}
          {match('识图模型') && (
          <MainRow
            icon={Eye}
            tone={TONE_PURPLE}
            label="识图模型"
            value={visionConfigured ? `已配置 · ${visionModel.trim() || '未填模型名'}` : '未配置'}
            onClick={() => onOpen('vision')}
          />
          )}
          {match('图像生成') && (
          <button
            type="button"
            data-testid="settings-imggen-row"
            onClick={() => onOpen('imggen')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={ImagePlus} tone={TONE_PINK} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">图像生成</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">
                自动生图 · 锁脸 · OpenAI 兼容
              </span>
            </span>
            <span className="max-w-[50%] shrink-0 truncate text-[15px] text-zinc-500">
              {imgGenConfig.enabled && imgGenReady
                ? `已开启 · ${imgGenConfig.model.trim() || '未填模型名'}`
                : imgGenReady
                  ? '已配置'
                  : '未配置'}
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
          {match('语音 API') && (
          <MainRow
            icon={AudioLines}
            tone={TONE_CYAN}
            label="语音 API"
            value={
              ttsProvider === 'builtin'
                ? '内置语音 · 免费'
                : ttsConfigured
                  ? `已配置 · ${ttsModel.trim() || '未填模型名'}`
                  : '未配置'
            }
            onClick={() => onOpen('voice')}
          />
          )}
        </div>
        )}

        {/* 显示与亮度 / 壁纸 / 通知（搜索中：开关行整组隐藏，只过滤导航入口行） */}
        {showDisplay && (
        <div className="mx-4 mt-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {match('显示与亮度') && (
          <MainRow
            icon={Sun}
            tone={TONE_BLUE}
            label="显示与亮度"
            value={THEME_SHORT[theme]}
            onClick={() => onOpen('theme')}
          />
          )}
          {match('壁纸') && (
          <MainRow
            icon={ImageIcon}
            tone={TONE_CYAN}
            label="壁纸"
            value={wallpaperName}
            onClick={() => onOpen('wallpaper')}
          />
          )}
          {match('通知') && (
          <MainRow icon={Bell} tone={TONE_RED} label="通知" onClick={() => onOpen('notification')} />
          )}
          {match('字体') && (
          <MainRow
            icon={Type}
            tone={TONE_CYAN}
            label="字体"
            value={fontRowValue}
            onClick={() => onOpen('font')}
          />
          )}
          {/* 状态栏开关（Task 36；Task 37 换绿色大开关；v58 行为更新）：关闭后隐藏顶部时间/信号/电量状态栏
              与黑色胶囊基础灵动岛；APP 灵动岛（音乐岛、美团/淘宝配送岛、灵动岛通知卡、来电胶囊）照常显示。
              与飞行模式同款 iOS 原生 51×31 大开关，开启态 #34C759 绿 */}
          {!q && (
          <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
            <RowIcon icon={PanelTop} tone={TONE_GRAY} />
            <span className="min-w-0 flex-1 truncate text-[16px]">状态栏</span>
            <button
              type="button"
              role="switch"
              aria-checked={statusBarVisible}
              aria-label="状态栏"
              data-testid="settings-statusbar-switch"
              onClick={() => setStatusBarVisible(!statusBarVisible)}
              className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                statusBarVisible ? 'bg-[#34C759]' : 'bg-black/15'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                  statusBarVisible ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          )}
          {/* 灵动岛常驻开关（用户需求）：关闭后顶部黑色胶囊灵动岛不显示，
              但 APP 灵动岛（音乐岛大/小窗、外卖/快递配送岛、灵动岛通知卡、来电胶囊）照常显示。
              与飞行模式同款 iOS 原生 51×31 大开关，开启态 #34C759 绿 */}
          {!q && (
          <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
            <RowIcon icon={Smartphone} tone={TONE_GRAY} />
            <span className="min-w-0 flex-1 truncate text-[16px]">灵动岛常驻</span>
            <button
              type="button"
              role="switch"
              aria-checked={islandPersistent}
              aria-label="灵动岛常驻"
              data-testid="settings-island-persistent-switch"
              onClick={() => setIslandPersistent(!islandPersistent)}
              className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                islandPersistent ? 'bg-[#34C759]' : 'bg-black/15'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                  islandPersistent ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          )}
          {/* v80 后台保活开关：Worker 心跳 + 无声音频双通道——切到后台/锁屏时尽量保持
              网页运行（防定时器节流/防冻结），AI 主动消息与后台接力轮询不中断；代价是略更耗电。
              与飞行模式同款 iOS 原生 51×31 大开关，默认关（省电），开启态 #34C759 绿 */}
          {!q && (
          <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
            <RowIcon icon={Activity} tone={TONE_GRAY} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">后台保活</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">切后台保持网页运行，主动消息与轮询不中断</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={bgKeepAlive}
              aria-label="后台保活"
              data-testid="settings-keepalive-switch"
              onClick={() => setBgKeepAlive(!bgKeepAlive)}
              className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                bgKeepAlive ? 'bg-[#34C759]' : 'bg-black/15'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                  bgKeepAlive ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          )}
        </div>
        )}

        {/* 第三十轮：电量百分比显示方式改为【点行弹窗选择】（机主需求：设置里的百分比显示选择要弹窗）。
            第三十三轮：入口行左侧图标改为与其他行一致的 RowIcon（机主要求「前面的图标变成跟其他的图标一样」，
            弃用第三十二轮的状态栏仿真预览条）；当前模式名 + ›，点开 iOS 居中弹窗：三选项各带状态栏同款
            实时小预览（固定 67%），点选即时生效并持久化；点背板/Esc 关闭。
            第三十五轮：入口行下方说明文字按机主要求删除（保持卡片列表干净）。 */}
        {/* 电量百分比弹窗行（搜索中隐藏：非导航入口） */}
        {!q && (
        <div className="mx-4 mt-4 overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={batteryModeOpen}
            data-testid="settings-battery-mode-row"
            onClick={() => setBatteryModeOpen(true)}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={BatteryCharging} tone={TONE_GREEN} />
            <span className="min-w-0 flex-1 truncate text-[16px]">电量百分比</span>
            <span className="shrink-0 text-[13px] text-zinc-500">{batteryModeLabel(batteryPercent)}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500/60" strokeWidth={2.2} />
          </button>
        </div>
        )}
        {batteryModeOpen && (
          <BatteryModeDialog
            current={batteryPercent}
            onPick={setBatteryPercent}
            onClose={() => setBatteryModeOpen(false)}
          />
        )}

        {/* AI 感知与操控：v1.9.36「AI 动手」入口改为「权限给予」——系统权限（v2.3.0 权限中心 16 项，
            原生系统 API + 无障碍服务，无 Shizuku）/时长数据源/AI 动手范围（真机 vs 网站）一页全管；
            v1.9.38 AI 动手能力恒开（能力开关组下线）；
            v1.9.3 语音唤起智能体拆出为独立设置页（同分组独立入口） */}
        {showAiCtrl && (
        <>
        <div className="mb-2 mt-6 px-8 text-[13px] text-zinc-500">AI 感知与操控</div>
        <div className="mx-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {match('MCP') && (
          <button
            type="button"
            data-testid="settings-mcp-entry"
            onClick={() => useUI.getState().switchToApp('mcp')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={Unplug} tone={TONE_PURPLE} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">MCP</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">已升级为独立 App · 高德/瑞幸/滴滴/小红书/B站/天气/热搜/快递…</span>
            </span>
            <span className="max-w-[50%] shrink-0 truncate text-[15px] text-zinc-500">
              {mcpOnCount}/{MCP_APPS.length} 已开启
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
          {match('权限给予') && (
          <button
            type="button"
            data-testid="settings-autonomy-entry"
            onClick={() => onOpen('autonomy')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={ShieldCheck} tone={TONE_GREEN} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">权限给予</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">无障碍/使用情况/悬浮窗/短信/位置…系统权限 · AI 动手范围</span>
            </span>
            <span className="max-w-[50%] shrink-0 truncate text-[15px] text-zinc-500">
              AI 已开启 · {autonomyTarget}
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
          {match('应用感知与隐私') && (
          <button
            type="button"
            data-testid="settings-appaware-entry"
            onClick={() => onOpen('privacy')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={Eye} tone={TONE_BLUE} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">应用感知与隐私</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">TA 能感知你正在用什么 App · 两级隐私开关 · 黑名单</span>
            </span>
            <span className="max-w-[50%] shrink-0 truncate text-[15px] text-zinc-500">
              {appAwareMaster ? '已开启' : '已关闭'}
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
          {match('语音助手') && (
          <button
            type="button"
            data-testid="settings-agentvoice-entry"
            onClick={() => onOpen('voiceagent')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={Mic} tone={TONE_CYAN} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">语音助手</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">喊唤醒名/点悬浮球唤起 · 能聊也能办</span>
            </span>
            <span className="max-w-[50%] shrink-0 truncate text-[15px] text-zinc-500">
              {agentVoiceOn ? `「${agentVoiceCfg.name || DEFAULT_WAKE_NAME}」已开启` : '已关闭'}
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
        </div>
        </>
        )}

        {/* ClawBot（v2.5.3 机主令「消息通道改名 ClawBot」）：微信/QQ/企微接入
            与内置网关（本地模式）都在这一页；存储/备份仍在文件 App › 数据管理 */}
        {showCloud && (
        <>
        <div className="mb-2 mt-6 px-8 text-[13px] text-zinc-500">云端</div>
        <div className="mx-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {(match('云端助手') || match('消息通道') || match('ClawBot')) && (
          <button
            type="button"
            data-testid="settings-cloud-entry"
            onClick={() => onOpen('cloud')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={Box} tone={TONE_ORANGE} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">ClawBot</span>
              <span className="mt-0.5 block truncate text-[12px] text-zinc-500">
                微信 · QQ 接入与 7×24 自动回复
              </span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500/60" />
          </button>
          )}
        </div>
        </>
        )}

        {/* 悬浮工具（v72）：两个开关控制手机右下角的可拖拽悬浮球——
            提示词查看器（下一轮完整 Prompt 只读预览）与快捷操作（API/世界书一键切换）。
            两个开关全关时不显示悬浮球；与状态栏/灵动岛同款 iOS 原生 51×31 大开关。
            v1.9.13：默认预设入口移到「提示词查看器」上方（机主要求的排序）；
            v2.6.2（机主令「把 ClawBot 放在默认预设上面，把 AI 感知与操控放在 ClawBot 上面」）：
            本组整块下移到「云端」（ClawBot）下方——排序：AI 感知与操控 → ClawBot → 默认预设 */}
        {showAssist && (
        <>
        <div className="mb-2 mt-6 px-8 text-[13px] text-zinc-500">悬浮工具</div>
        <div className="mx-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {match('默认预设（内置）') && (
          <MainRow
            icon={Layers}
            tone={TONE_PURPLE}
            label="默认预设（内置）"
            value="按 App 整理 · 501 条 · 模块 12 组"
            onClick={() => onOpen('prompts')}
            testId="settings-prompts-row"
          />
          )}
          {!q && (
          <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
            <RowIcon icon={Eye} tone={TONE_CYAN} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">提示词查看器</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">悬浮球菜单里预览下一轮完整 Prompt</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={assistViewer}
              aria-label="提示词查看器"
              data-testid="settings-assist-viewer-switch"
              onClick={() => setAssistViewer(!assistViewer)}
              className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                assistViewer ? 'bg-[#34C759]' : 'bg-black/15'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                  assistViewer ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          )}
          {!q && (
          <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
            <RowIcon icon={SlidersHorizontal} tone={TONE_GREEN} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">快捷操作</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">悬浮球菜单里快速切换 API 与世界书</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={assistQuickOps}
              aria-label="快捷操作"
              data-testid="settings-assist-quickops-switch"
              onClick={() => setAssistQuickOps(!assistQuickOps)}
              className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${
                assistQuickOps ? 'bg-[#34C759]' : 'bg-black/15'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-[2px] top-[2px] block h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.25)] transition-transform duration-200 ${
                  assistQuickOps ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          )}
        </div>
        </>
        )}

        {/* 第三十三轮开屏动画 + 第四十二轮机主要求「开屏动画、App 图标放在一起」：
            原独立卡片并入下方「App 图标」同卡片（行序：开屏动画 → App 图标 → APP 更新 → 添加到主屏幕）。
            开屏动画行：入口预览当前主题微缩场景 + 名称，点开三选一弹窗（星空月夜/雾中远山/雨落成诗），
            点选【立马生效】：选完即整屏播放一遍预览 + 本会话下次冷启动/下次打开即播放所选主题 */}
        {/* 搜索中：开屏动画 / App 图标两个弹窗行隐藏，仅保留命中的导航行（APP 更新/添加到主屏幕） */}
        {showIconsCard && (
        <div className="mx-4 mt-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          {!q && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={splashThemeOpen}
            data-testid="settings-splash-theme-row"
            onClick={() => setSplashThemeOpen(true)}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left transition-colors active:bg-black/[0.05]"
          >
            <RowIcon icon={Sparkles} tone={TONE_PURPLE} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">开屏动画</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">
                四选一 · 可选无开屏动画
              </span>
            </span>
            <span className="shrink-0 text-[13px] text-zinc-500">{splashThemeName(splashTheme)}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500/60" strokeWidth={2.2} />
          </button>
          )}

          {/* App 图标五选一（第四十一轮：3 号换机主原图设默认 + 新增 5 号元气气泡）——行内预览当前图标 */}
          {!q && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={appIconOpen}
            data-testid="settings-app-icon-row"
            onClick={() => setAppIconOpen(true)}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left transition-colors active:bg-black/[0.05]"
          >
            <span className="grid h-[31px] w-[31px] shrink-0 place-items-center">
              {/* 当前 App 图标小预览（squircle 圆角 + 细描边；?v=41 破缓存——第四十一轮 3/5 号换机主原图） */}
              <img
                src={`/icons/app/icon-${appIcon}-192.png?v=41`}
                alt="当前 App 图标"
                className="h-[29px] w-[29px] rounded-[6.8px] object-cover ring-[0.5px] ring-black/10"
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px]">App 图标</span>
              <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">五款图标 · 免重装一键切换</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500/60" strokeWidth={2.2} />
          </button>
          )}
          {match('APP 更新') && (
          <MainRow
            icon={Download}
            tone={TONE_CYAN}
            label="APP 更新"
            value={shellOld ? '旧壳·需重装' : shellInfo ? `壳 v${shellInfo.versionName}` : updHas ? '有新版' : updInfo ? `v${updInfo.version}` : undefined}
            badge={updHas || shellOld}
            onClick={() => onOpen('appupdate')}
            testId="settings-appupdate-entry"
          />
          )}
          {match('添加到主屏幕') && (
          <MainRow
            icon={Smartphone}
            tone={TONE_PINK}
            label="添加到主屏幕"
            onClick={() => onOpen('pwa')}
            testId="settings-pwa-entry"
          />
          )}
        </div>
        )}
        {appIconOpen && (
          <AppIconDialog
            current={appIcon}
            onPick={setAppIcon}
            onClose={() => setAppIconOpen(false)}
          />
        )}
        {splashThemeOpen && (
          <SplashThemeDialog
            current={splashTheme}
            onPick={(t) => {
              setSplashTheme(t);
              // 立马生效：选完即整屏预览一遍（同时 localStorage 已写，下次冷启动也是它）
              setSplashPreview(t);
            }}
            onClose={() => setSplashThemeOpen(false)}
          />
        )}
        {splashPreview && <BootSplash forceTheme={splashPreview} />}

        {/* 关于本机（第三十六轮：移到设置列表最下面——机主要求）。
            mb-2：末段卡与下方 sticky 搜索胶囊之间留间隙，胶囊不压最后一行 */}
        {showAbout && (
        <div className="mx-4 mb-2 mt-4 divide-y divide-black/[0.05] overflow-hidden rounded-[24px] bg-white/[0.66] shadow-[0_2px_8px_rgba(24,24,27,0.03),0_14px_44px_rgba(24,24,27,0.07),inset_0_1px_0_rgba(255,255,255,0.55)] ring-1 ring-white/40 backdrop-blur-2xl">
          <MainRow icon={Info} tone={TONE_GRAY} label="关于本机" onClick={() => onOpen('about')} />
        </div>
        )}

        {/* 搜索无结果空态 */}
        {q && !anyResult && (
          <p className="p-10 text-center text-[14px] text-zinc-400">没有找到相关设置项</p>
        )}

        <p className="py-6 text-center text-[12px] text-zinc-500">
          iOS Web · 本地优先架构 · 数据仅存于你的浏览器
        </p>

        {/* 底部浮动搜索胶囊（v2.4.36 机主 iOS 设置参考图）：sticky 悬浮于滚动容器底部，
            实时过滤上方设置入口行；仅过滤、不触发任何页面跳转；滚动容器底部 pb-[64px]
            保证最后一行能滚出胶囊悬浮区。
            v2.4.38 机主令「搜索框往上一点点」：吸附位 bottom-[6px] → bottom-[16px] */}
        <div className="sticky bottom-[16px] z-30 mx-4 mt-3">
          <div className="flex h-[50px] items-center gap-2.5 rounded-full border border-white/50 bg-white/[0.68] px-4 shadow-[0_8px_28px_rgba(24,24,27,0.10),inset_0_1px_0_rgba(255,255,255,0.6)] backdrop-blur-2xl">
            <Search className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden="true" />
            <input
              type="text"
              className="flex-1 bg-transparent text-[15px] text-zinc-900 outline-none placeholder:text-zinc-400"
              placeholder="搜索"
              aria-label="搜索设置项"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              enterKeyHint="search"
            />
            {search !== '' && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearch('')}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-black/[0.06] active:scale-90 dark:bg-white/10"
              >
                <X className="h-3.5 w-3.5 text-zinc-500" />
              </button>
            )}
            <Mic className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden="true" />
          </div>
        </div>
        </div>
      </div>
    </>
  );
}
/** 电量百分比模式中文名（入口行右侧 value 展示） */
function batteryModeLabel(mode: BatteryPercentMode): string {
  return mode === 'inside' ? '电池图标内部' : mode === 'outside' ? '电池图标外部' : '不显示';
}

/** App 图标弹窗（iOS 居中卡；第三十一轮三选一 → 第三十八轮四选一 → 第三十九轮两选一）：
 *  共享 AppIconGrid 渲染两款大图（选中态蓝描边+角标），点选即换——APK 端走原生
 *  activity-alias 切换（全屏提示层 + 免重装 + 自动退回桌面）；浏览器端同步服务器
 *  （PWA manifest 动态图标，下次打开自动跟随）。点背板/Esc/好 关闭。 */
function AppIconDialog({
  current,
  onPick,
  onClose,
}: {
  current: AppIconId;
  onPick: (id: AppIconId) => void;
  onClose: () => void;
}) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <>
      <button
        type="button"
        aria-label="关闭 App 图标弹窗"
        data-testid="app-icon-backdrop"
        className="fixed inset-0 z-[300] cursor-default bg-black/45 backdrop-blur-md"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label="App 图标"
        data-testid="app-icon-dialog"
        className="pointer-events-none fixed inset-0 z-[310] flex items-center justify-center p-8"
      >
        <div
          className={`pointer-events-auto w-full max-w-[320px] overflow-hidden rounded-[24px] bg-white/[0.84] shadow-[0_4px_12px_rgba(24,24,27,0.05),0_24px_64px_rgba(24,24,27,0.16),inset_0_1px_0_rgba(255,255,255,0.6)] ring-1 ring-white/50 backdrop-blur-2xl transition-[opacity,transform] duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1.2)] ${
            entered ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-3 scale-[0.92] opacity-0'
          }`}
        >
          {/* 标题区 */}
          <div className="border-b border-black/[0.06] px-5 pb-3 pt-4 text-center">
            <p className="text-[16px] font-semibold text-zinc-900">App 图标</p>
            <p className="mt-0.5 text-[11.5px] text-zinc-500">Cove · 选一个喜欢的样子</p>
          </div>
          {/* 五款图标网格（共享 AppIconGrid：APK 端原生一键切换 + PWA 自动跟随，
              选点逻辑与「设置›显示与亮度」外观页同一份）。
              第四十二轮：底部说明提示删除（机主定夺——切结果由即时反馈/失败提示承担） */}
          <AppIconGrid current={current} size="dialog" onAfterPick={onClose} />
          <button
            type="button"
            onClick={onClose}
            className="w-full border-t border-black/[0.06] py-3 text-[16px] font-medium text-[#007AFF] transition-colors active:bg-black/[0.04]"
          >
            好
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

/** 第三十一轮：电量百分比显示方式弹窗美化（iOS 居中卡）：
 * - 每个选项带【状态栏仿真预览条】：深浅两张壁纸样条上呈现 9:41 + 信号/WiFi + 三种电池样式，
 *   所见即所得（原来只有一个孤零零的图标，机主要求美化）；
 * - 毛玻璃卡体 + 弹性入场 + 选中态高亮描边；点选即时生效持久化；点背板/Esc 关闭；
 * - portal 到 body 不受卡片层叠限制 */
function BatteryModeDialog({
  current,
  onPick,
  onClose,
}: {
  current: BatteryPercentMode;
  onPick: (m: BatteryPercentMode) => void;
  onClose: () => void;
}) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const options: { value: BatteryPercentMode; label: string; desc: string }[] = [
    { value: 'none', label: '不显示', desc: '只有电池图标' },
    { value: 'outside', label: '电池图标外部', desc: '数字+% 在电池左侧' },
    { value: 'inside', label: '电池图标内部', desc: 'iOS 16.1+ 同款 · 数字嵌电池内' },
  ];

  return createPortal(
    <>
      <button
        type="button"
        aria-label="关闭电量百分比弹窗"
        data-testid="battery-mode-backdrop"
        className="fixed inset-0 z-[300] cursor-default bg-black/45 backdrop-blur-md"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label="电量百分比显示方式"
        data-testid="battery-mode-dialog"
        className="pointer-events-none fixed inset-0 z-[310] flex items-center justify-center p-8"
      >
        <div
          className={`pointer-events-auto w-full max-w-[320px] overflow-hidden rounded-[24px] bg-white/[0.84] shadow-[0_4px_12px_rgba(24,24,27,0.05),0_24px_64px_rgba(24,24,27,0.16),inset_0_1px_0_rgba(255,255,255,0.6)] ring-1 ring-white/50 backdrop-blur-2xl transition-[opacity,transform] duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1.2)] ${
            entered ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-3 scale-[0.92] opacity-0'
          }`}
        >
          {/* 标题区（iOS 弹窗标题 + 说明） */}
          <div className="border-b border-black/[0.06] px-5 pb-3 pt-4 text-center">
            <p className="text-[16px] font-semibold text-zinc-900">电量百分比</p>
            <p className="mt-0.5 text-[11.5px] text-zinc-500">状态栏电量的显示方式</p>
          </div>
          <div className="divide-y divide-black/[0.05]">
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="menuitemradio"
                aria-checked={current === o.value}
                data-testid={`battery-mode-${o.value}`}
                onClick={() => {
                  onPick(o.value);
                  onClose();
                }}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-black/[0.04] ${
                  current === o.value ? 'bg-[#007AFF]/[0.06]' : ''
                }`}
              >
                {/* 状态栏仿真预览条：浅色壁纸样条上「9:41 + 电池」所见即所得 */}
                <span
                  className="relative flex h-[30px] w-[92px] shrink-0 items-center justify-between overflow-hidden rounded-[9px] bg-gradient-to-br from-[#E8E4DC] via-[#EFEBE4] to-[#E2D9CC] px-[7px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.08)] ring-1 ring-black/[0.06]"
                  data-testid={`battery-mode-preview-${o.value}`}
                >
                  <span className="text-[10.5px] font-semibold leading-none tabular-nums tracking-tight text-black">
                    9:41
                  </span>
                  <span className="flex items-center text-black">
                    <BatteryIcon level={67} charging={false} low={false} mode={o.value} light={false} />
                  </span>
                  {/* 选中态右上角小对勾角标 */}
                  {current === o.value && (
                    <span className="absolute right-[3px] top-[3px] grid h-[13px] w-[13px] place-items-center rounded-full bg-[#007AFF] shadow-sm">
                      <Check className="h-[9px] w-[9px] text-white" strokeWidth={3.2} />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15.5px]">{o.label}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-zinc-500">{o.desc}</span>
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full border-t border-black/[0.06] py-3 text-[16px] font-medium text-[#007AFF] transition-colors active:bg-black/[0.04]"
          >
            好
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

/** 开屏动画主题中文名（入口行右侧 value 展示；第三十四轮：moon 重做为雨落成诗；
 *  第三十六轮：chat 星空化改名「星空对话」；第三十九轮：机主删除星空对话；
 *  v2.4.52：新增 none——机主令「开屏动画让他可以选择没有开屏动画」） */
function splashThemeName(t: CoveSplashTheme): string {
  return t === 'star' ? '星空月夜' : t === 'mist' ? '雾中远山' : t === 'none' ? '无开屏动画' : '雨落成诗';
}

/** 三主题微缩场景底（弹窗预览卡背景——CSS 渐变近似还原各主题第一眼观感；第三十九轮删 chat） */
const SPLASH_THEME_PREVIEW: Record<
  CoveSplashTheme,
  { bg: string; fg: string; accent: string; desc: string }
> = {
  star: {
    bg: 'linear-gradient(176deg, #15161B 0%, #1C1E26 46%, #23252F 78%, #1A1B22 100%)',
    fg: '#E9E9E4',
    accent: 'radial-gradient(circle at 30% 28%, #F4F4EF 0%, #E4E4DE 62%, #D4D4CE 100%)',
    desc: '星点 · 新月 · 深夜',
  },
  mist: {
    bg: 'linear-gradient(168deg, #F6F6F4 0%, #EDEDEB 52%, #E7E7E4 100%)',
    fg: '#3A3A38',
    accent: 'linear-gradient(180deg, #D8D8D3 0%, #AFAFAA 60%, #8A8A86 100%)',
    desc: '雾面 · 山影 · 灰白',
  },
  moon: {
    bg: 'linear-gradient(166deg, #C4CEDA 0%, #A9B6C5 34%, #93A2B4 62%, #7E8DA1 100%)',
    fg: '#FBFCFE',
    accent: 'radial-gradient(circle at 34% 28%, rgba(255,255,255,0.9) 0%, rgba(255,255,255,0.28) 48%, rgba(105,122,142,0.16) 100%)',
    desc: '雨丝 · 水珠 · 诗行',
  },
  // v2.4.52（机主令「开屏动画让他可以选择没有开屏动画」）：none = 冷启动不开屏直接进桌面
  none: {
    bg: 'linear-gradient(168deg, #F4F4F5 0%, #E9E9EB 100%)',
    fg: '#3F3F46',
    accent: '#A1A1AA',
    desc: '不开屏 · 直接进入',
  },
};

/** 第三十四轮：开屏动画弹窗（iOS 居中卡，与 App 图标弹窗同规格；第三十九轮三选一）：
 *  三张 76×76 微缩场景预览（CSS 渐变近似还原主题观感：星空=深底+月、
 *  远山=灰白+山影渐变、雨窗=蓝灰+水珠），点选【立马生效】——
 *  选完即整屏播放一遍（BootSplash forceTheme 预览）+ localStorage 已同步写，
 *  下次冷启动 BootSplash 首帧即新主题；点背板/Esc/好 关闭。 */
function SplashThemeDialog({
  current,
  onPick,
  onClose,
}: {
  current: CoveSplashTheme;
  onPick: (t: CoveSplashTheme) => void;
  onClose: () => void;
}) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const options: CoveSplashTheme[] = ['star', 'mist', 'moon', 'none'];

  return createPortal(
    <>
      <button
        type="button"
        aria-label="关闭开屏动画弹窗"
        data-testid="splash-theme-backdrop"
        className="fixed inset-0 z-[300] cursor-default bg-black/45 backdrop-blur-md"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label="开屏动画"
        data-testid="splash-theme-dialog"
        className="pointer-events-none fixed inset-0 z-[310] flex items-center justify-center p-8"
      >
        <div
          className={`pointer-events-auto w-full max-w-[320px] overflow-hidden rounded-[24px] bg-white/[0.84] shadow-[0_4px_12px_rgba(24,24,27,0.05),0_24px_64px_rgba(24,24,27,0.16),inset_0_1px_0_rgba(255,255,255,0.6)] ring-1 ring-white/50 backdrop-blur-2xl transition-[opacity,transform] duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1.2)] ${
            entered ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-3 scale-[0.92] opacity-0'
          }`}
        >
          <div className="border-b border-black/[0.06] px-5 pb-3 pt-4 text-center">
            <p className="text-[16px] font-semibold text-zinc-900">开屏动画</p>
            <p className="mt-0.5 text-[11.5px] text-zinc-500">Cove · 三款主题任选</p>
          </div>
          <div className="grid grid-cols-2 gap-2 px-4 py-4">
            {options.map((t) => {
              const sel = current === t;
              const pv = SPLASH_THEME_PREVIEW[t];
              return (
                <button
                  key={t}
                  type="button"
                  role="menuitemradio"
                  aria-checked={sel}
                  aria-label={`${splashThemeName(t)}（${pv.desc}）`}
                  data-testid={`splash-theme-option-${t}`}
                  onClick={() => {
                    onPick(t);
                    onClose();
                  }}
                  className={`flex flex-col items-center gap-2 rounded-[16px] px-1 py-3 transition-all active:scale-[0.97] ${
                    sel ? 'bg-[#007AFF]/[0.08] ring-[1.5px] ring-[#007AFF]/60' : 'ring-[1.5px] ring-transparent'
                  }`}
                >
                  <span className="relative">
                    {/* 微缩场景卡：CSS 渐变近似各主题 */}
                    <span
                      className={`flex h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-[16px] shadow-[0_6px_16px_rgba(0,0,0,0.14)] ${sel ? '' : 'opacity-95'}`}
                      style={{ background: pv.bg }}
                      aria-hidden="true"
                    >
                      {t === 'none' ? (
                        // 无开屏动画：浅灰底 + 中间一道直入箭头（表示直接进入桌面）
                        <>
                          <span
                            className="absolute left-1/2 top-1/2 block h-[26px] w-[2px] -translate-x-1/2 -translate-y-[62%] rounded-full"
                            style={{ background: '#A1A1AA' }}
                          />
                          <span
                            className="absolute left-1/2 top-1/2 block -translate-x-1/2 -translate-y-[10%] text-[13px] font-semibold leading-none"
                            style={{ color: '#71717A' }}
                          >
                            ▶
                          </span>
                          <span
                            className="absolute left-[22%] bottom-[18%] block text-[8.5px] leading-none"
                            style={{ color: '#71717A' }}
                          >
                            cove
                          </span>
                        </>
                      ) : t === 'mist' ? (
                        // 远山：山形渐变块
                        <span
                          className="absolute inset-x-[10%] bottom-0 block h-[38%]"
                          style={{ background: pv.accent, clipPath: 'polygon(0% 100%, 12% 42%, 30% 68%, 48% 22%, 66% 62%, 84% 34%, 100% 78%, 100% 100%)' }}
                        />
                      ) : t === 'moon' ? (
                        // 雨窗：蓝灰底 + 三颗高光水珠 + 斜雨丝 + 手写 cove 意象
                        <>
                          <span
                            className="absolute left-[16%] top-[18%] block h-[10px] w-[10px] rounded-full"
                            style={{ background: pv.accent }}
                          />
                          <span
                            className="absolute left-[58%] top-[34%] block h-[7px] w-[7px] rounded-full"
                            style={{ background: pv.accent, opacity: 0.9 }}
                          />
                          <span
                            className="absolute left-[30%] bottom-[22%] block h-[8px] w-[8px] rounded-full"
                            style={{ background: pv.accent, opacity: 0.8 }}
                          />
                          <span
                            className="absolute left-[18%] top-0 block h-[30px] w-[1.5px] rotate-[9deg] rounded-full"
                            style={{ background: 'linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 55%, rgba(255,255,255,0) 100%)' }}
                          />
                          <span
                            className="absolute left-[64%] top-[8%] block h-[26px] w-[1.5px] rotate-[9deg] rounded-full"
                            style={{ background: 'linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.5) 55%, rgba(255,255,255,0) 100%)' }}
                          />
                          <span
                            className="absolute left-1/2 top-[62%] -translate-x-1/2 text-[15px] leading-none text-white"
                            style={{ fontFamily: "'Zhi Mang Xing', 'Kaiti SC', serif", textShadow: '0 1px 3px rgba(58,72,92,0.4)' }}
                          >
                            cove
                          </span>
                        </>
                      ) : (
                        // 星空：新月（渐变圆 + 缺口圆）
                        <>
                          <span
                            className="absolute left-[22%] top-[20%] block h-[20px] w-[20px] rounded-full"
                            style={{ background: pv.accent }}
                          />
                          <span
                            className="absolute left-[27%] top-[16%] block h-[19px] w-[19px] rounded-full"
                            style={{ background: '#1C1E26' }}
                          />
                          {Array.from({ length: 5 }).map((_, i) => (
                            <span
                              key={i}
                              className="absolute rounded-full"
                              style={{
                                left: `${58 + (i % 3) * 12}%`,
                                top: `${18 + i * 15}%`,
                                width: 2,
                                height: 2,
                                background: '#E9E9E4',
                                opacity: 0.8,
                              }}
                            />
                          ))}
                        </>
                      )}
                    </span>
                    {sel && (
                      <span className="absolute -right-[6px] -top-[6px] grid h-[18px] w-[18px] place-items-center rounded-full bg-[#007AFF] shadow-[0_2px_6px_rgba(0,122,255,0.5)] ring-2 ring-white">
                        <Check className="h-[12px] w-[12px] text-white" strokeWidth={3.2} />
                      </span>
                    )}
                  </span>
                  <span className="text-center leading-tight">
                    <span className={`block text-[12.5px] ${sel ? 'font-semibold text-[#007AFF]' : 'text-zinc-800'}`}>
                      {splashThemeName(t)}
                    </span>
                    <span className="mt-0.5 block text-[9.5px] text-zinc-500">{pv.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="px-6 pb-2 text-center text-[10.5px] leading-relaxed text-zinc-500">
            点选立马生效 · 立即播放预览 + 下次打开 Cove 时播放所选主题
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full border-t border-black/[0.06] py-3 text-[16px] font-medium text-[#007AFF] transition-colors active:bg-black/[0.04]"
          >
            好
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
