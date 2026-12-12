import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
// v2.4.36 液态玻璃大清洗：sonner 轻提示改为「屏幕中央液态玻璃胶囊」——
// position 仅作占位（globals.css 已把视口钉死在屏幕几何中心并胶囊化），
// 所有后台操作反馈（已备份/已切换/已清理…）统一走这里，2 秒自动消失。
import { Toaster as SonnerToaster } from "@/components/ui/sonner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Cove",
  description:
    "高还原度 iOS 风格 AI 聊天手机：灵动岛状态栏、真实电量、相册、相机、计算器、时钟、音乐、天气、备忘录、日历、录音机、浏览器、设置。本地优先，数据存于 IndexedDB。",
  keywords: ["Cove", "iOS", "AI聊天", "仿苹果", "PWA", "IndexedDB", "Next.js"],
  // PWA 可安装：动态 manifest（/api/pwa/manifest 按设置›APP图标 五选一实时返回所选图标；
  // 静态初始图标 = 当前默认 3 号情书字标（第四十一轮），运行时 favicon 重写即时跟随用户选择）
  manifest: "/api/pwa/manifest",
  icons: {
    icon: [
      { url: "/icons/app/icon-3-192.png?v=42", sizes: "192x192", type: "image/png" },
      { url: "/icons/app/icon-3-512.png?v=42", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/app/apple-touch-icon.png?v=42",
  },
  // iOS 添加到主屏幕：全屏独立窗口 + 沉浸式状态栏 + 桌面图标名
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Cove",
  },
};

/** 手机模拟器禁用页面捏合缩放（双指缩放交给 3D 场景/系统手势，不缩放页面） */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  // v1.9.12 键盘弹起时收缩布局视口（而非覆盖）：聊天输入条/底部消息不被软键盘遮挡
  //（配合 useChatAutoScroll 的 visualViewport 贴底跟随，键盘弹出后最新消息仍在可视范围）
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 手写体（智芒星·分包 unicode-range 惰性加载）：开屏「雨落成诗」主题的
            花体 cove + 散落诗行；情侣空间书信共用同一份（浏览器自动去重） */}
        <link rel="stylesheet" href="/fonts/zhimangxing/font.css" />
      </head>
      <body className={`${geistSans.variable} antialiased bg-background text-foreground`}>
        {children}
        <Toaster />
        <SonnerToaster
          position="top-center"
          duration={2000}
          gap={8}
          visibleToasts={2}
          toastOptions={{ classNames: { toast: "!rounded-full !font-sans" } }}
        />
        {/* v80 预览提速：启动即注册 Service Worker（资源 SWR 缓存 + v1.9.22 离线壳）。
            原先只有开启通知权限才会注册（push-client），大多数会话享受不到静态资源缓存。
            register 幂等（同 URL 同 scope），与 push-client 的注册不冲突；iframe/不支持环境静默失败。
            v1.9.22：同一脚本尽早捕获 beforeinstallprompt（Chrome 在页面加载早期就可能派发，
            React 挂载后再监听会错过）——preventDefault 收下事件存 window.__pwaInstallEvt，
            设置 › 添加到主屏幕 页的「立即安装」按钮消费它；appinstalled 后清空并广播。
            v2.2：dev 模式不注册 SW——Turbopack dev 重启后 chunk 内容变但 SW 的 SWR 缓存返回旧
            chunk，导致 next/dynamic 组件「module factory is not available」运行时错误。
            SW 缓存只对生产环境（稳定 chunk）有意义；dev 模式 chunks 是 no-cache，SW 反而干扰。 */}
        {/* v1.9.46 APK 原生安全区预注入（消首帧位移 + 安全区条带壁纸化的网页端入口）：
            ① 预注入：本脚本渲染在 body 首位、先于任何内容绘制执行——APK 原生壳
               (MainActivity addJavascriptInterface) 的 window.AIPhoneNative 从 WebView 建立起
               就存在，HTML 解析到本脚本时同步调 getSafeArea() 把真实安全区写进
               <html> 的 --app-sat/-sar/-sab/-sal，首帧即按安全区布局，零位移；
               网页/浏览器无该对象 → 什么也不做，四个变量保持 0，行为与从前完全一致。
            ② data-app-native 标记：globals.css 与 PhoneShell 据此启用 APK 专属布局
               （壁纸铺满物理屏、内容内缩）；v2.4.9 新壳（getShellInfo 桥存在）另打
               data-shell-fullscreen 标记：系统状态栏由原生层直接隐藏——自绘状态栏回归
               显示，成为全屏后的唯一状态栏；旧壳（无该桥）维持 v2.4.8 行为（自绘状态栏
               隐藏、系统状态栏融入），避免旧 APK 先拿到新 CSS 时出现双状态栏。
            ③ __aiphoneApplySafeArea：横竖屏旋转时原生侧 evaluateJavascript 回调，
               实时更新变量（configChanges 指定不重载页面，旋转仅重排不闪白）。 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function () {
  function apply(r) {
    try {
      var d = document.documentElement;
      // v4.9.61：原始值同时备份到 --app-raw-*——手机横持（PhoneRotBox 旋转机身）时
      // PhoneShell 会把四边安变量按旋转方向转置回局部竖屏坐标（见 PhoneShell 转置效应）。
      if (typeof r.top === 'number') { d.style.setProperty('--app-sat', r.top + 'px'); d.style.setProperty('--app-raw-sat', r.top + 'px'); }
      if (typeof r.right === 'number') { d.style.setProperty('--app-sar', r.right + 'px'); d.style.setProperty('--app-raw-sar', r.right + 'px'); }
      if (typeof r.bottom === 'number') { d.style.setProperty('--app-sab', r.bottom + 'px'); d.style.setProperty('--app-raw-sab', r.bottom + 'px'); }
      if (typeof r.left === 'number') { d.style.setProperty('--app-sal', r.left + 'px'); d.style.setProperty('--app-raw-sal', r.left + 'px'); }
      d.setAttribute('data-app-native', '1');
    } catch (e) {}
  }
  window.__aiphoneApplySafeArea = function (payload) {
    try { apply(typeof payload === 'string' ? JSON.parse(payload) : payload); } catch (e) {}
    try { window.dispatchEvent(new Event('app-safearea-raw')); } catch (e) {}
  };
  try {
    var N = window.AIPhoneNative;
    if (N && typeof N.getSafeArea === 'function') apply(JSON.parse(N.getSafeArea() || '{}'));
    if (N && typeof N.getShellInfo === 'function') {
      // v2.4.9 新壳：系统状态栏已原生隐藏（全屏）——自绘状态栏回归显示
      document.documentElement.setAttribute('data-shell-fullscreen', '1');
      // v2.4.22 新壳：状态栏模式桥存在（第四十轮收敛后仅作壳能力标记——两模式自绘
      // 状态栏均常驻渲染、物理系统条均原生隐藏，不再有 CSS 消费该标记的分支）
      if (typeof N.setStatusBarMode === 'function') {
        document.documentElement.setAttribute('data-sb-native', '1');
      }
    }
  } catch (e) {}
  // 第三十九轮状态栏模式首帧镜像：localStorage 同步可读（store 装载前 CSS 即生效；
  // 第四十轮收敛后无 CSS 渲染分支消费，仅作壳能力/调试标记，值仍由
  // setStatusBarMode/load 回写）
  try {
    var m = localStorage.getItem('cove-statusbar-mode');
    if (m === 'hidden' || m === 'transparent') {
      document.documentElement.setAttribute('data-sb-mode', m);
    }
  } catch (e) {}
})();`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if('serviceWorker' in navigator){if(${process.env.NODE_ENV === 'production'}){navigator.serviceWorker.register('/sw.js').catch(function(){});}else{navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister();});}).catch(function(){});if(window.caches){window.caches.keys().then(function(ks){ks.forEach(function(k){window.caches.delete(k);});}).catch(function(){});}}}}catch(e){}
try{window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__pwaInstallEvt=e;window.dispatchEvent(new CustomEvent('pwa-installable'));});
window.addEventListener('appinstalled',function(){window.__pwaInstallEvt=null;window.dispatchEvent(new CustomEvent('pwa-installed'));});}catch(e){}`,
          }}
        />
      </body>
    </html>
  );
}
