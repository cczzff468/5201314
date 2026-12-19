# -*- coding: utf-8 -*-
# v4.9.97 浏览器 Safari 起始页：插入 PEEK_FAV_POOL 图标池 + favTiles/privacyCount/readingList 计算
import io

P = 'src/components/apps/phone-peek/owner-pages-b.tsx'
src = io.open(P, encoding='utf-8').read()

# 1) PEEK_QUICK_LINKS 数组结束后插入个人收藏图标池
anchor1 = "const PEEK_QUICK_LINKS: { name: string; icon: LucideIcon }[] = [\n  { name: '维基百科', icon: BookOpen },\n  { name: '必应', icon: Globe },\n  { name: '百度', icon: PawPrint },\n  { name: '搜狗', icon: Search },\n];\n"
assert src.count(anchor1) == 1, f'anchor1 x{src.count(anchor1)}'
pool = anchor1 + """
/** v4.9.97 Safari 起始页「个人收藏」图标池（品牌色 + Lucide 图标；按 TA 的 id 稳定洗牌取 8 个） */
const PEEK_FAV_POOL: { name: string; icon: LucideIcon; bg: string; fg: string }[] = [
  { name: '知乎', icon: BookMarked, bg: '#FFFFFF', fg: '#0084FF' },
  { name: '哔哩哔哩', icon: Tv, bg: '#FFFFFF', fg: '#FB7299' },
  { name: '微博', icon: AtSign, bg: '#FFFFFF', fg: '#E6162D' },
  { name: '小红书', icon: Heart, bg: '#FFFFFF', fg: '#FF2442' },
  { name: '豆瓣', icon: BookOpen, bg: '#FFFFFF', fg: '#00B51D' },
  { name: '高德地图', icon: Map, bg: '#FFFFFF', fg: '#00C1C1' },
  { name: 'GitHub', icon: BookText, bg: '#FFFFFF', fg: '#24292E' },
  { name: '百度贴吧', icon: MessageSquare, bg: '#FFFFFF', fg: '#4E6EF2' },
  { name: '淘宝', icon: ShoppingBag, bg: '#FFFFFF', fg: '#FF5000' },
  { name: '网易云', icon: Music2, bg: '#FFFFFF', fg: '#C20C0C' },
  { name: '简书', icon: PenLine, bg: '#FFFFFF', fg: '#EA6F5A' },
  { name: '豆瓣阅读', icon: BookText, bg: '#FFFFFF', fg: '#42C02E' },
];
"""
src = src.replace(anchor1, pool, 1)

# 2) histSites/histVideos 定义之后、allEmpty 之前插入 Safari 起始页三件计算
anchor2 = "  const allEmpty =\n    histSites.length === 0 && histVideos.length === 0 && favSites.length === 0 && favVideos.length === 0;\n"
assert src.count(anchor2) == 1, f'anchor2 x{src.count(anchor2)}'
calc = """  /** v4.9.97 Safari 起始页三件：个人收藏图标（按 TA id 稳定洗牌 8 个）/ 隐私报告跟踪器数 / 阅读列表（最近 3 站） */
  const favTiles = useMemo(() => {
    const pool2 = [...PEEK_FAV_POOL];
    const out: typeof pool2 = [];
    let seed = hashOf(ctx.contact.id, 71);
    while (out.length < 8 && pool2.length > 0) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      out.push(pool2.splice(seed % pool2.length, 1)[0]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.contact.id]);
  const privacyCount = 15 + (hashOf(ctx.contact.id, 77) % 26);
  const readingList = useMemo(() => histSites.slice(0, 3), [histSites]);
  const allEmpty =
    histSites.length === 0 && histVideos.length === 0 && favSites.length === 0 && favVideos.length === 0;
"""
src = src.replace(anchor2, calc, 1)

io.open(P, 'w', encoding='utf-8').write(src)
print('OK: browser home Safari startpage calc inserted')
