# 21 个 MCP 卡片跳转全量体检报告（v3.1 · 2026-12-02 实测）

体检方法（机主令五步法）：盘点注册表全部 21 个 MCP → 四关逐项检查 → 批量修复 → 复测闭环。
探测方式：`scripts/audit-mcp-links-v31.mjs`（真实 HTTP 探测，Android 移动端 UA，等同系统浏览器匿名打开）
+ `scripts/e2e-card-pkg-v31.mjs`（页面端点击回归：路由/pkg 透传/坏链拦截/兜底闭环/服务端包名映射环）
+ 原生层逻辑编译进 `public/Cove.apk`（v3.1 openUrl：queryIntentActivities 主动探测 + setPackage 强制拉起）。

v3.1 跳转链路（全 MCP 统一走 openExternalCard/openCardLink 公共收口，禁止单独写跳转）：

```
点卡片 → card-link-router（唯一收口）
  → 非法/空链接 → 拦截提示「卡片链接已失效」
  → 原生 openUrl(url, fallback, pkgs)（包名映射服务端可配，60s 缓存）
      ① pkgs 映射逐个探测（getPackageInfo 判已装 + queryIntentActivities 判能处理）
         → 命中 → ACTION_VIEW + setPackage(pkg) 强制拉起（装了就进 App，不赌 App Links）
         → 无映射 → queryIntentActivities 找唯一非浏览器 handler（覆盖装A链B场景）
      ② 探测不到 → ACTION_VIEW 系统自决（浏览器/App 选择菜单）
      ③ 无任何 handler → 自动降级开 fallback H5（实测有内容）
      ④ 全失败 → 如实回执 → Toast + 【打开网页版】/【重试】按钮（关4闭环，无静默黑屏）
```

## 第一步·盘点清单（21 项：18 项带跳转 + 3 项纯数据工具）

| MCP | 主链接(scheme/https) | App包名 | fallback H5 | 状态 |
| --- | --- | --- | --- | --- |
| 高德地图 amap | androidamap://map | com.autonavi.minimap | ditu.amap.com/search | 已检 |
| 知识图谱 kgmemory | —（不发卡片） | — | — | 无跳转 |
| 联网搜索 search | —（不发卡片） | — | — | 无跳转 |
| 瑞幸 luckin | https 官网 | com.lucky.luckyclient | www.luckincoffee.com | 已检 |
| 滴滴 didi | diditaxi://gulf | com.sdu.didi.psnger | www.didiglobal.com（换血） | 已修复 |
| 小红书 xiaohongshu | xhsdiscover:// | com.xingin.xhs | xiaohongshu.com/explore（换血） | 已修复 |
| B站 bilibili | bilibili://search | tv.danmaku.bili | search.bilibili.com | 已检 |
| 微信读书 weread | weread:// | com.weixin.read | weread.qq.com（换血） | 已修复 |
| 12306 train12306 | https 官网 | com.MobileTicket | www.12306.cn/index | 已检 |
| AIHOT aihot | https | —（H5 内容站） | aihot.news | 已检 |
| 麦当劳 mcd | https 官网 | com.mcdonalds.gma | mcdonalds.com.cn（换血） | 已修复 |
| 滴答清单 dida | ticktick:// | cn.ticktick.task + com.ticktick.task 双包名 | dida365.com | 已检 |
| 美团跑腿 paotui | imeituan://track | com.sankuai.meituan | waimai.meituan.com | 已检 |
| 百度地图 baidu_map | bdapp://map | com.baidu.BaiduMap | map.baidu.com/search | 已检 |
| 腾讯地图 tencent_map | qqmap:// | com.tencent.map | map.qq.com | 已检 |
| 百度网盘 netdisk | baidunetdisk:// | com.baidu.netdisk | pan.baidu.com | 已检 |
| Playwright | —（不发卡片） | — | — | 无跳转 |
| 天气 weather | https | —（H5） | tianqi.moji.com | 已检 |
| 全网热搜 hotlist | https | —（H5） | s.weibo.com/top/summary | ⚠️访客墙 |
| 快递查询 express | https | —（H5） | www.kuaidi100.com | 已检 |
| 汇率换算 exchange | https | —（H5） | boc.cn/sourcedb/whpj | 已检 |

## 第二步+第三步·四关体检报告（逐行，实测口径）

| MCP | 主链接 | 包名 | 拉起结果 | fallback 实测 | 结论 |
| --- | --- | --- | --- | --- | --- |
| 高德 | androidamap://map | com.autonavi.minimap | 代码层✓（探测+setPackage 进 APK）·真机待装复测 | ✅ HTTP 200「高德地图」54KB | ✅ |
| 瑞幸 | https 官网 | com.lucky.luckyclient | 代码层✓·真机待复测 | ✅ 200「Luckin Coffee」6KB | ✅ |
| 滴滴 | diditaxi://gulf | com.sdu.didi.psnger | 代码层✓·真机待复测 | ✅ 200「首页-滴滴官网」4.6KB（换血前 common.diditaxi.com.cn 0 字节空壳） | ✅（换血修复） |
| 小红书 | xhsdiscover:// | com.xingin.xhs | 代码层✓·真机待复测 | ✅ 200「小红书」12KB（换血前 search_result「你访问的页面不见了」+XFO=DENY） | ✅（换血修复） |
| B站 | bilibili://search?keyword={query} | tv.danmaku.bili | 代码层✓（{query} 由 buildMcpCard 运行时替换，审计脚本静态扫描误报） | ✅ 200「咖啡-哔哩哔哩」17KB | ✅ |
| 微信读书 | weread:// | com.weixin.read | 代码层✓·真机待复测 | ✅ 200「微信读书」504KB（换血前 web/search/global 匿名空壳无 title） | ✅（换血修复） |
| 12306 | https 官网 | com.MobileTicket | 代码层✓·真机待复测 | ✅ 200「中国铁路12306网站」2.9KB（查车次可用；购票登录属正常业务流程） | ✅（非白屏） |
| AIHOT | https | — | —（H5 内容站无 App 拉起诉求） | ✅ 200「AI 新闻资讯…」55KB | ✅ |
| 麦当劳 | https 官网 | com.mcdonalds.gma | 代码层✓（setPackage 强制拉起；App Links 不再赌）·真机待复测 | ✅ 200「麦当劳官网」15KB（换血前 index/Food/food 0 字节空壳=用户黑屏实锤） | ✅（双根修） |
| 滴答 | ticktick:// | cn.ticktick.task（国内）+ com.ticktick.task（国际）双探测 | 代码层✓（主备逐个探测） | ✅ 200「滴答清单」3KB | ✅ |
| 美团跑腿 | imeituan://track | com.sankuai.meituan | 代码层✓·真机待复测 | ✅ 200「美团外卖」28KB | ✅ |
| 百度地图 | bdapp://map | com.baidu.BaiduMap | 代码层✓（装A链B场景：无映射时探测唯一非浏览器 handler） | ✅ 200「百度地图」138KB | ✅ |
| 腾讯地图 | qqmap:// | com.tencent.map | 同上 | ✅ 200「腾讯地图」30KB | ✅ |
| 百度网盘 | baidunetdisk:// | com.baidu.netdisk | 代码层✓ | ✅ 200「百度网盘」3.5KB | ✅ |
| 天气 | https | — | —（H5） | ✅ 200「墨迹天气」（沙箱出口被地理定位到新界=出口IP在境外；国内真机出本地天气） | ✅ |
| 全网热搜 | https | — | —（H5） | ⚠️ 200 但命中「Sina Visitor System」访客墙——本探测出口（境外 IP）全微博系域名均拦；真机国内浏览器经访客自动通行可见热搜榜。**待真机复测确认**（不作静默放行，如实标注） | ⚠️（唯一遗留） |
| 快递 | https | — | — | ✅ 200「快递100」13KB | ✅ |
| 汇率 | https | — | — | ✅ 200「中国银行 外汇牌价」4.5KB | ✅ |
| kgmemory/search/playwright | — | — | — | — | ✅ 无跳转行为 |

**关1（主链接有效性）**：21 项全过——全部 https 非明文、无相对路径（B站 scheme 的 {query} 占位符由 buildMcpCard 运行时替换，非残缺）。
**关2（App 拉起）**：全部接入「主动探测 + setPackage」公共链路（原生 openUrl v3.1 已编译进 Cove.apk 7.9M）；包名 6 项机主提供 + 7 项商店/官方文档核实（小米商店/LBS 官方文档等）。真机装机复测为唯一验收口径，浏览器沙箱无法模拟已装 App。
**关3（fallback 可用性）**：修复前 4 项不合格（麦当劳/滴滴/小红书/微信读书实测空壳或404页）；修复后 17/18 项实测有真实内容，1 项（微博热搜）访客墙如实标注。
**关4（兜底闭环）**：拉起失败 → 原生如实回执 → Web 侧 Toast +【打开网页版】/【重试】操作按钮（sonner action）；非法链接前置拦截「卡片链接已失效」。E2E 实测通过。

## 第四步·批量修复清单

| ❌项 | 病灶 | 修复 |
| --- | --- | --- |
| 麦当劳 fallback | index/Food/food 浏览器打开 0 字节空壳（App 专用路由页）+ https 赌 App Links 自动验证失败落浏览器 | fallback 换官网首页（实测 15KB 内容）+ 原生主动探测 setPackage(com.mcdonalds.gma) 强制拉起 |
| 滴滴 fallback | common.diditaxi.com.cn 200 空壳 0 字节（page.didichuxing.com 404、h5kuaidi 连接失败均实测排除） | 换 www.didiglobal.com（实测有内容）+ pkg com.sdu.didi.psnger |
| 小红书 fallback | search_result 匿名 404 页 + XFO=DENY 反爬 | 换发现页 /explore（实测「小红书」12KB）+ pkg com.xingin.xhs |
| 微信读书 fallback | web/search/global 匿名空壳无 title（H5 受限严重=机主高危项） | 换书城首页 weread.qq.com（实测 504KB 匿名可浏览）+ pkg com.weixin.read |
| 包名缺失（全量） | 注册表无包名字段，无法 setPackage 强拉 | 补全 13 项包名映射（6 机主提供 + 7 核实），服务端 AppConfig 'mcpCardPkgs' 可配覆盖（getCardPkgs/saveCardPkgs，60s 缓存） |
| scheme 失效 | 无自拼 scheme 存量（v2.8.2 已清） | 全部 https/scheme 走统一主动探测链路，禁止单独写跳转 |

## 第五步·回归结果（e2e-card-pkg-v31.mjs 全过）

- ✅ 服务端包名映射环：saveCardPkgs（管理员）→ getCardPkgs 回读一致 → 页面点卡片时命中接口合并 → 清空映射回退注册表内置
- ✅ 卡片渲染 4/4 注入卡；[card-link] 日志带 `pkg → com.mcdonalds.gma`（主动探测参数透传）
- ✅ https 卡（无原生桥=浏览器环境）→ Web 兜底系统浏览器打开换血后官网首页（window.open 捕获实测）
- ✅ 坏链（相对路径）→ 前置拦截 Toast「卡片链接已失效」+ invalid 日志
- ✅ 全程零页面错误；tsc 0 错；eslint 改动文件 0 新增
- ✅ APK 重打包成功（public/Cove.apk 7.9M，含 openUrl v3.1 主动探测+setPackage+浏览器兜底+包名映射）

真机验收清单（装机后复测，浏览器沙箱无法替代）：
1. 已装麦当劳 → 点卡片直接进 App（[card-link] 日志 via=app / launchedPkg=com.mcdonalds.gma）
2. 未装麦当劳 → 系统浏览器打开官网首页（有内容非白屏）
3. 拉起异常 → Toast + 一键「打开网页版」按钮
4. 美团/滴滴/B站/瑞幸/微信读书/滴答清单（双包名）逐一同口径
5. 微博热搜卡真机国内网络复测访客墙是否自动通行
