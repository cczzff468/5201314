import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  // next upgrade --agent=security：标记本应用已按安全代理指引升级（16.4.3 → 16.4.6）
  experimental: {
    agentUpgrade: "security",
  },
  // 【预览反复刷新根因修复】Turbopack watch 默认盯着整个项目目录：
  // dev.log（每个请求 tee 都会写）、db/**（Prisma 每次读写 SQLite 都变）、
  // tool-results/**（工具输出）这些「运行时持续变化」的文件被误判为源码变化
  // → 无限触发重编译 → HMR 升级为整页 reload → 刷新又写日志 → 死循环
  // （git 干净状态下 574 次无意义编译的元凶）。把这些路径从 watch 中排除。
  // v4.9.75 实测勘误：启动横幅虽报 Unrecognized key（zod 校验层不认识），但 turbopack
  // Rust 侧仍读取并生效这块 watchOptions——删掉它 dev.log 写入立刻把重建循环招回来
  // （实测：删除后 3 分钟内浏览器连续整页 reload、BootSplash 水合被打断卡死）。
  // 因此保留该块，只在类型层用 @ts-expect-error 压掉 TS2353（运行时恒优先于类型层警告）。
  turbopack: {
    // @ts-expect-error TS2353 Next 16.4.6 的 zod 配置层不认 watchOptions，但 turbopack 运行时认（见上）
    watchOptions: {
      ignore: [
        "dev.log",
        "**/dev.log",
        "/home/z/my-project/dev.log",
        "dev-daemon.log",
        "tool-results/**",
        "db/**",
        "db/**/**",
        "/home/z/my-project/db/**",
        ".data/**",
        ".data/**/**",
        "mini-services/**/node_modules/**",
        "e2e-*.png",
        "deploy/**/logs/**",
        "scripts/**",
        "upload/**",
        "download/**",
      ],
    },
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // 预览面板通过代理域名访问 dev server（域名随平台会话变化，无法穷举）；
  // Next 16 dev server 默认只允许 localhost，不匹配的 Origin/Referer 请求 /_next 静态
  // chunk 时会被 403 拦截 → 页面 HTML 能出但 CSS/JS 加载失败 → 预览白屏/卡启动屏。
  // 对策：除已知域名外，用递归通配符 **.tld 覆盖所有常见顶级域，任何预览域名都放行。
  // （**.tld 经 isCsrfOriginAllowed 匹配任意深度子域，裸 * 无效，必须带 TLD）
  allowedDevOrigins: [
    // 已知平台域名
    "*.space.zhipuaidemo.cn",
    "space.zhipuaidemo.cn",
    "*.zhipuaidemo.cn",
    "zhipuaidemo.cn",
    "*.monkeycode-ai.online",
    "monkeycode-ai.online",
    "localhost",
    "127.0.0.1",
    // 常见 TLD 递归通配（预览域名兜底）
    "**.com", "**.cn", "**.net", "**.org", "**.io", "**.ai", "**.dev",
    "**.app", "**.online", "**.site", "**.space", "**.cloud", "**.tech",
    "**.xyz", "**.me", "**.cc", "**.co", "**.info", "**.live", "**.pro",
    "**.run", "**.sh", "**.fun", "**.top", "**.vip", "**.club", "**.link",
    "**.work", "**.zone", "**.wiki", "**.world", "**.studio", "**.tools",
    "**.codes", "**.today", "**.net.cn", "**.com.cn", "**.org.cn",
  ],
  // 触发 dev server 进程内重启以加载 src/instrumentation.ts（拉起 ncm-keeper 守护网易云 API）
  outputFileTracingIncludes: {},
  // 4GB 沙箱内存紧张：Next 16.4 已移除 experimental.turbopackMemoryLimit
  //（16.1 可用），靠默认缓存驱逐策略即可
  // 关闭开发模式悬浮指示器（左下角黑色 N 圆钮）：会遮挡应用底部 TabBar 视觉验收
  devIndicators: false,
  // v79 预览提速：dev 下静态资源与 /_next/image 默认 max-age=0，预览走外网网关时
  // 每次刷新 100+ 图标都要逐个重验证（每张一个 RTT），观感就是「图标慢慢冒出来」。
  // 这些资源内容不变（图标/贴纸/表情按文件名寻址），给 1 天强缓存 + 7 天 SWR，
  // 浏览器二次加载直接走本地缓存，不再发请求。
  async headers() {
    const cache = [
      { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
    ];
    const staticPaths = [
      "/icons/:path*",
      "/icons-dark/:path*",
      "/wallpapers/:path*",
      "/home/:path*",
      "/images/:path*",
      "/stickers/:path*",
      "/qq-emojis/:path*",
      "/avatar-library/:path*",
      "/tarot/:path*",
      "/board-bg/:path*",
      "/board-cards/:path*",
      "/pets/:path*",
      "/mt/:path*",
      "/couriers/:path*",
      "/fonts/:path*",
    ];
    return [
      // next/image 优化器输出按「源图+参数」内容寻址，可安全长缓存
      { source: "/_next/image", headers: cache },
      ...staticPaths.map((source) => ({ source, headers: cache })),
    ];
  },
};

export default nextConfig;
