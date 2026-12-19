#!/usr/bin/env python3
# v4.9.98 owner-pages-b.tsx 浏览器 iOS 简约美化：Safari 真实风格
# systemGray6 平底 + 白玻璃顶栏 + 无蓝描边白卡 + 中性地址胶囊 + 中性底栏（active 蓝 tint）
import io

P = '/home/z/my-project/src/components/apps/phone-peek/owner-pages-b.tsx'
s = io.open(P, encoding='utf-8').read()

def rep(old, new, cnt):
    global s
    n = s.count(old)
    assert n == cnt, f'expect {cnt} got {n}: {old[:70]}'
    s = s.replace(old, new)

# ---------- 1) 根底色：蓝渐变 → iOS systemGray6 平底（详情×2 + 主页） ----------
rep('bg-gradient-to-b from-[#eef4fc] via-[#e9f0f8] to-[#e3ebf6] text-foreground dark:from-[#161a21] dark:via-[#12171f] dark:to-[#0e1218]',
    'bg-[#F2F2F7] text-foreground dark:bg-[#0D0D0F]', 3)

# ---------- 2) 顶栏：蓝玻璃 → 白玻璃无蓝描边 ----------
rep('className="shrink-0 border-b border-[#007AFF]/[0.08] bg-[#f4f8fd]/90 pt-[54px] shadow-[0_1px_0_rgba(120,160,210,0.25)] backdrop-blur-2xl dark:border-white/[0.09] dark:bg-[#1a1f27]/95"',
    'className="shrink-0 border-b border-black/[0.06] bg-white/85 pt-[54px] backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E]/90"', 3)

# ---------- 3) 地址胶囊：蓝灰 → iOS 中性灰 ----------
rep('rounded-full bg-[#e4ebf5] px-3.5 shadow-sm ring-1 ring-[#007AFF]/[0.06] dark:bg-white/[0.08] dark:ring-white/[0.1]',
    'rounded-full bg-[#E9E9EB] px-3.5 dark:bg-[#2C2C2E]', 2)

# ---------- 4) 通用卡片：蓝环重投影 → 无描边白卡细投影（评论/正文/行/骨架/空态/入口） ----------
rep('shadow-[0_6px_18px_rgba(28,80,180,0.10)] ring-1 ring-[#007AFF]/[0.07] dark:bg-white/[0.06] dark:ring-white/[0.09]',
    'shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_12px_rgba(0,0,0,0.03)] dark:bg-[#1C1C1E]', 7)

# ---------- 5) 个人收藏宫格卡 ----------
rep('rounded-[18px] bg-white/70 px-4 py-4 shadow-[0_8px_26px_rgba(28,80,180,0.08)] ring-1 ring-[#007AFF]/[0.07] backdrop-blur-xl dark:bg-white/[0.05] dark:ring-white/[0.08]',
    'rounded-[18px] bg-white px-4 py-4 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_12px_rgba(0,0,0,0.03)] dark:bg-[#1C1C1E]', 1)

# ---------- 6) 空态刷新钮：白底蓝环 → iOS tinted 按钮 ----------
rep('className="rounded-full bg-white px-4 py-2 text-[13px] font-medium text-[#007AFF] shadow-[0_4px_14px_rgba(28,80,180,0.12)] ring-1 ring-[#007AFF]/[0.08] transition active:scale-95 disabled:opacity-50 dark:bg-white/10 dark:text-[#6FB1FF] dark:ring-white/[0.1]"',
    'className="rounded-full bg-[#007AFF]/10 px-4 py-2 text-[13px] font-medium text-[#007AFF] transition active:scale-95 disabled:opacity-50 dark:bg-[#0A84FF]/15 dark:text-[#6FB1FF]"', 2)

# ---------- 7) 阅读列表空态 ----------
rep('rounded-[14px] bg-white/60 px-4 py-3 text-[12px] text-muted-foreground ring-1 ring-[#007AFF]/[0.06] dark:bg-white/[0.04] dark:ring-white/[0.07]',
    'rounded-[14px] bg-white px-4 py-3 text-[12px] text-muted-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)] dark:bg-[#1C1C1E]', 1)

# ---------- 8) 评论头像：蓝圆 → 中性灰圆 ----------
rep('grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-[#007AFF]/10 text-[13px] font-bold text-[#007AFF] dark:bg-[#6FB1FF]/15 dark:text-[#6FB1FF]',
    'grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-black/[0.06] text-[13px] font-bold text-foreground/75 dark:bg-white/10 dark:text-zinc-300', 1)

# ---------- 9) 搜索引擎分段底座 ----------
rep('className="flex rounded-full bg-[#e8eef6] p-[3px] shadow-sm ring-1 ring-[#007AFF]/[0.06] dark:bg-white/[0.08] dark:ring-white/[0.1]"',
    'className="flex rounded-full bg-black/[0.05] p-[3px] dark:bg-white/[0.08]"', 1)

# ---------- 10) 帖子类型徽标底（浅蓝实底 → iOS tinted） ----------
rep("if (kind === 'post') return { label: 'TA 的帖子', cls: 'bg-[#E8F3FF] text-[#007AFF]', icon: PenLine };",
    "if (kind === 'post') return { label: 'TA 的帖子', cls: 'bg-[#007AFF]/10 text-[#007AFF]', icon: PenLine };", 1)

# ---------- 11) 底部三 tab 悬浮胶囊：蓝调 → 中性玻璃 + 蓝 tint 选中态 ----------
rep('pointer-events-auto flex items-center gap-1 rounded-full border border-[#007AFF]/[0.10] bg-[#f7fafe]/95 p-1 shadow-[0_10px_34px_rgba(28,80,180,0.22)] backdrop-blur-2xl dark:border-white/10 dark:bg-white/10',
    'pointer-events-auto flex items-center gap-1 rounded-full border border-black/[0.06] bg-white/90 p-1 shadow-[0_8px_28px_rgba(0,0,0,0.12)] backdrop-blur-2xl dark:border-white/10 dark:bg-[#1C1C1E]/90', 1)
rep("""                className={`flex h-[42px] min-w-[76px] items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-all active:scale-95 ${
                  active
                    ? 'bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.35)]'
                    : 'text-muted-foreground hover:text-foreground'
                }`}""",
    """                className={`flex h-[42px] min-w-[76px] items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-all active:scale-95 ${
                  active
                    ? 'bg-[#007AFF]/[0.10] text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#6FB1FF]'
                    : 'text-black/40 hover:text-foreground dark:text-white/45'
                }`}""", 1)

io.open(P, 'w', encoding='utf-8').write(s)
print('owner-pages-b.tsx 浏览器 iOS 简约美化完成')
