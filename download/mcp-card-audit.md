# 21 个 MCP 卡片跳转体检表（v2.9 · 2026-12-02）

体检规则（机主令）：原样透传、禁自拼 scheme、禁未探测深链、禁反内嵌域进 WebView。
统一收口：全部卡片按钮走 card-link-router（openCardLink / openExternalCard 公共组件），
三级路由 + 1.5s 黑屏计时降级 + Loading>1s + Toast「未找到对应页面，正在为您打开网页版」
+ http→https 链接清洗（安卓 9+ 禁明文根修）。

| MCP | 卡片按钮链接类型 | 是否自拼scheme | 是否反内嵌域 | 是否配fallback | 探测/降级 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 高德地图（amap） | scheme（androidamap://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 知识图谱 Memory（kgmemory） | —（不发卡片） | — | — | — | — | ✅（无跳转行为） |
| 联网搜索（search） | —（不发卡片） | — | — | — | — | ✅（无跳转行为） |
| 瑞幸咖啡（luckin） | https（原样透传） | 否 | 否 | 是 | L2 系统浏览器（takeout-rule），已装 App 系统自决拉起 | ✅ 通过 |
| 滴滴打车（didi） | scheme（diditaxi://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 小红书（xiaohongshu） | scheme（xhsdiscover://）+ H5 兜底 | 否 | 是（走L2） | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 哔哩哔哩（bilibili） | scheme（bilibili://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 微信读书（weread） | scheme（weread://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 12306 火车票（train12306） | https（原样透传） | 否 | 否 | 是 | L2 系统浏览器（takeout-rule），已装 App 系统自决拉起 | ✅ 通过 |
| AIHOT 热点（aihot） | https（原样透传） | 否 | 是（走L2） | 是 | L2 系统浏览器（embed-blocked），已装 App 系统自决拉起 | ✅ 通过 |
| 麦当劳（mcd） | https（原样透传） | 否 | 是（走L2） | 是 | L2 系统浏览器（embed-blocked），已装 App 系统自决拉起 | ✅ 通过 |
| 滴答清单（dida） | scheme（ticktick://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 美团跑腿（paotui） | scheme（imeituan://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 百度地图（baidu_map） | scheme（bdapp://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 腾讯地图（tencent_map） | scheme（qqmap://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| 百度网盘（netdisk） | scheme（baidunetdisk://）+ H5 兜底 | 否 | 否 | 是 | L1 直拉 + 1.5s 计时降级开 H5（Loading>1s+Toast） | ✅ 通过 |
| Playwright 后台浏览器（playwright） | —（不发卡片） | — | — | — | — | ✅（无跳转行为） |
| 天气（weather） | https（原样透传） | 否 | 否 | 是 | L3 AI 内嵌浏览器 + 拒嵌自动降级系统浏览器 | ✅ 通过 |
| 全网热搜（hotlist） | https（原样透传） | 否 | 否 | 是 | L3 AI 内嵌浏览器 + 拒嵌自动降级系统浏览器 | ✅ 通过 |
| 快递查询（express） | https（原样透传） | 否 | 否 | 是 | L3 AI 内嵌浏览器 + 拒嵌自动降级系统浏览器 | ✅ 通过 |
| 汇率换算（exchange） | https（原样透传） | 否 | 否 | 是 | L3 AI 内嵌浏览器 + 拒嵌自动降级系统浏览器 | ✅ 通过 |

## 硬校验结果

✅ 全部通过：① 零自拼 scheme；② 全部 card.webUrl 为合法 https；③ 全部带 scheme 的卡片均配官方 fallback H5。

## 重点抽查口径（机主令）

1. **美团/滴滴（有真 scheme，未装 App 是常态）**：L1 直拉 → 1.5s 未离开（无 handler）→ Toast + 自动系统浏览器开官方 H5（美团 waimai.meituan.com / 滴滴 common.diditaxi.com.cn）。黑屏不超 2s。
2. **地图类三选一**：高德 androidamap:// / 百度 bdapp:// / 腾讯 qqmap:// 均在真实注册白名单；拉不起来（未装）→ 1.5s 降级各自网页版（ditu.amap.com / map.baidu.com / map.qq.com）。
3. **B站/小红书（链接解析卡片 ≠ 下单卡片）**：搜索卡片（bilibili 真实数据 http 通道 + 演示口径 card 通道）都带 appLink bilibili:// + webUrl search.bilibili.com → L1；小红书 xhsdiscover:// + xiaohongshu.com（反内嵌域）→ L1 拉起失败降级时落系统浏览器（域名拒嵌所以绝不进内嵌 WebView）。
