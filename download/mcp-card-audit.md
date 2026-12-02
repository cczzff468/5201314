# 21 个 MCP 卡片跳转体检表（v3.0 · 2026-12-02）

体检规则（机主令）：原样透传、禁自拼 scheme、禁未探测深链、禁反内嵌域进 WebView。
v3.0 统一收口：全部卡片按钮走 card-link-router（openCardLink / openExternalCard 公共入口）
→ 原生 Intent（NativePerceptionPlugin.openUrl：ACTION_VIEW + FLAG_ACTIVITY_NEW_TASK）：
https 交系统弹「浏览器/App」选择菜单；深链未装 App → ActivityNotFound 自动降级官方 H5；
空/非法链接前置拦截「卡片链接已失效」；绝不进 App 内 iframe/WebView（反内嵌必黑屏）。
原生桥不在场（纯网页/旧 APK）→ Web 兜底：白名单 scheme 直拉 + 1.5s 计时降级 / 系统浏览器。

| MCP | 卡片按钮链接类型 | 是否自拼scheme | 是否反内嵌域 | 是否配fallback | 原生Intent行为 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 高德地图（amap） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 知识图谱 Memory（kgmemory） | —（不发卡片） | — | — | — | — | ✅（无跳转行为） |
| 联网搜索（search） | —（不发卡片） | — | — | — | — | ✅（无跳转行为） |
| 瑞幸咖啡（luckin） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 滴滴打车（didi） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 小红书（xiaohongshu） | https（原样透传，webUrl 优先） | 否 | 是（原生Intent，绝不内嵌） | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 哔哩哔哩（bilibili） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 微信读书（weread） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 12306 火车票（train12306） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| AIHOT 热点（aihot） | https（原样透传，webUrl 优先） | 否 | 是（原生Intent，绝不内嵌） | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 麦当劳（mcd） | https（原样透传，webUrl 优先） | 否 | 是（原生Intent，绝不内嵌） | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 滴答清单（dida） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 美团跑腿（paotui） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 百度地图（baidu_map） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 腾讯地图（tencent_map） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 百度网盘（netdisk） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| Playwright 后台浏览器（playwright） | —（不发卡片） | — | — | — | — | ✅（无跳转行为） |
| 天气（weather） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 全网热搜（hotlist） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 快递查询（express） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |
| 汇率换算（exchange） | https（原样透传，webUrl 优先） | 否 | 否 | 是 | 原生 ACTION_VIEW：系统弹「浏览器/App」选择菜单；Web 兜底=系统浏览器 | ✅ 通过 |

## 硬校验结果

✅ 全部通过：① 零自拼 scheme；② 全部 card.webUrl 为合法 https；③ 全部带 scheme 的卡片均配官方 fallback H5。

## 重点抽查口径（机主令）

1. **美团/滴滴（有真 scheme，未装 App 是常态）**：原生 ACTION_VIEW 抛深链 → 未装时 ActivityNotFoundException → 原生自动开官方 H5（美团 waimai.meituan.com / 滴滴 common.diditaxi.com.cn），零黑屏。
2. **地图类三选一**：高德 androidamap:// / 百度 bdapp:// / 腾讯 qqmap:// 均在真实注册白名单；未装 → 原生降级各自网页版（ditu.amap.com / map.baidu.com / map.qq.com）。
3. **B站/小红书（链接解析卡片 ≠ 下单卡片）**：搜索卡片 bilibili:// + search.bilibili.com、小红书 xhsdiscover:// + xiaohongshu.com——全部原样抛给系统，装了拉 App、没装落系统浏览器，绝不内嵌。
