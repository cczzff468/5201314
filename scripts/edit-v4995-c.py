#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v4.9.95 十九轮编辑脚本（三）：气泡尾巴对准头像 + 换一批按钮删文字只留图标 + 空态文案"""
import io

def edit(path, old, new, label, count=1):
    with io.open(path, 'r', encoding='utf-8') as f:
        s = f.read()
    assert old in s, f'NOT FOUND [{label}]: {old[:70]!r}'
    assert s.count(old) == count, f'COUNT [{label}]: {s.count(old)} != {count}'
    s = s.replace(old, new)
    with io.open(path, 'w', encoding='utf-8') as f:
        f.write(s)
    print(f'ok [{label}]')

P = 'src/components/apps/phone-peek/pages.tsx'
L = 'src/components/apps/phone-peek/live.tsx'

# ============ A) 尾巴对准头像（机主令「小尾巴没有对准头像」） ============
# 病根：文字/语音行 items-end 头像与气泡底部对齐（头像38px中线在底部上方19px），
# 但 native/retro 菱形尾巴挂在气泡顶部 top-[11px]——短气泡差几像素、长气泡差几十像素，
# 尾巴彻底离开头像。根修：菱形尾巴下移到气泡底部 bottom-[15px]（中心19px 正对头像中线）；
# iOS 主题（机主令「iOS 主题气泡不要动」）保持原 top-[11px] 不动。

# A1) pages.tsx native 菱形（默认/液态玻璃主题 = 原生绿白泡走这颗）
edit(
    P,
    """      {bvis.tail === 'native' && !retro ? (
        <span
          aria-hidden="true"
          className={`absolute h-[8px] w-[8px] rotate-45 top-[11px] ${me ? '-right-[3px]' : '-left-[3px]'} ${""",
    """      {bvis.tail === 'native' && !retro ? (
        <span
          aria-hidden="true"
          className={`absolute h-[8px] w-[8px] rotate-45 ${iosLike ? 'top-[11px]' : 'bottom-[15px]'} ${me ? '-right-[3px]' : '-left-[3px]'} ${""",
    'tail-native',
)
# A2) pages.tsx retro 菱形（古早主题装扮走这颗；古早与 iOS 互斥——无 iOS 分歧）
edit(
    P,
    """      {retro && bvis.tail === 'native' ? (
        <span
          aria-hidden="true"
          className={`absolute h-[8px] w-[8px] rotate-45 top-[10px] ${me ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`}""",
    """      {retro && bvis.tail === 'native' ? (
        <span
          aria-hidden="true"
          className={`absolute h-[8px] w-[8px] rotate-45 bottom-[15px] ${me ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`}""",
    'tail-retro',
)
# A3) pages.tsx 尾巴注释同步
edit(
    P,
    """  /** 小尾巴（机主同款三分支）：im/ios = 18×14 剪影挂底角随色；native = 8px 菱形 top-[11px]
   *  ±3px 外凸（retro 1px 描边补偿外移 1px，颜色走 .rt-tail-* 深浅自适应类） */""",
    """  /** 小尾巴（v4.9.95 机主令「小尾巴没有对准头像」根修）：native/retro 8px 菱形从气泡顶部
   *  移到底部 bottom-[15px]（菱形中心 19px = 38px 头像中线——头像与气泡 items-end 底对齐，
   *  长气泡的尾巴也不再离开头像）；im/ios = 18×14 剪影挂底角随色（本来就在底部）；
   *  iOS 主题（theme='ios'）按机主令「iOS 主题气泡不要动」保持原 top-[11px] 几何 */""",
    'tail-comment',
)

# A4) live.tsx native 菱形（!bvis.override 原生默认分支）
edit(
    L,
    """            {!bvis.override ? (
              <span
                aria-hidden="true"
                className={`absolute h-[8px] w-[8px] rotate-45 top-[11px] ${me ? '-right-[3px] bg-[#95EC69] dark:bg-[#3EB575]' : '-left-[3px] bg-white dark:bg-[#1E1E1E]'}`}
              />""",
    """            {!bvis.override ? (
              <span
                aria-hidden="true"
                className={`absolute h-[8px] w-[8px] rotate-45 ${styleCfg?.wx?.theme === 'ios' ? 'top-[11px]' : 'bottom-[15px]'} ${me ? '-right-[3px] bg-[#95EC69] dark:bg-[#3EB575]' : '-left-[3px] bg-white dark:bg-[#1E1E1E]'}`}
              />""",
    'tail-live-native',
)
# A5) live.tsx 装扮 native/retro 分支
edit(
    L,
    """                className={`absolute h-[8px] w-[8px] rotate-45 ${
                  retro
                    ? `top-[10px] ${me ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`
                    : `top-[11px] ${me ? '-right-[3px]' : '-left-[3px]'} ${""",
    """                className={`absolute h-[8px] w-[8px] rotate-45 ${
                  retro
                    ? `bottom-[15px] ${me ? '-right-[4px]' : '-left-[4px]'}${bvis.tailClass ? ` ${bvis.tailClass}` : ''}`
                    : `${styleCfg?.wx?.theme === 'ios' ? 'top-[11px]' : 'bottom-[15px]'} ${me ? '-right-[3px]' : '-left-[3px]'} ${""",
    'tail-live-retro',
)
# A6) live.tsx 尾巴注释同步
edit(
    L,
    """        {/* 小尾巴：装扮 im/ios = 18×14 弯钩剪影挂底角随色；原生默认 = 8px 菱形 top-[11px]（微信）；
            短信 = 组尾弯钩剪影（我方 iOS 蓝 / 对方灰） */}""",
    """        {/* 小尾巴（v4.9.95 对准头像根修）：native/retro 菱形移到气泡底部 bottom-[15px]
            （中心 19px = 38px 头像中线，items-end 底对齐行长气泡不离开头像）；im/ios 剪影
            挂底角不变；iOS 主题保持原 top-[11px]（机主令 iOS 不动）；短信 = 组尾弯钩剪影 */}""",
    'tail-live-comment',
)

# ============ B) 换一批按钮删文字只留图标（机主令「右上角的生成图标换一批删除，只显示图标」） ============

# B1) PeekChrome 通用页骨架按钮
edit(
    P,
    """            className={`flex shrink-0 items-center gap-1 px-3 py-1.5 text-[12px] font-medium transition active:scale-95 disabled:opacity-50 ${PILL} ${AMBER_TXT}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
            换一批
          </button>""",
    """            className={`flex shrink-0 items-center px-3 py-1.5 transition active:scale-95 disabled:opacity-50 ${PILL} ${AMBER_TXT}`}
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
          </button>""",
    'btn-chrome',
)
# B2) 朋友圈右上角
edit(
    P,
    """                className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition active:scale-95 disabled:opacity-40 ${
                  momentsScrolled
                    ? 'bg-black/[0.06] text-black/60 dark:bg-white/[0.08] dark:text-white/60'
                    : 'bg-black/35 text-white backdrop-blur'
                }`}
              >
                <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
                换一批
              </button>""",
    """                className={`flex h-8 items-center justify-center rounded-full px-2.5 transition active:scale-95 disabled:opacity-40 ${
                  momentsScrolled
                    ? 'bg-black/[0.06] text-black/60 dark:bg-white/[0.08] dark:text-white/60'
                    : 'bg-black/35 text-white backdrop-blur'
                }`}
              >
                <RefreshCw className={`h-[15px] w-[15px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              </button>""",
    'btn-moments',
)
# B3) 微信主界面顶栏
edit(
    P,
    """              className="flex h-8 items-center gap-1 rounded-full bg-black/[0.06] px-2.5 text-[11px] font-medium text-black/60 transition active:scale-95 disabled:opacity-40 dark:bg-white/[0.08] dark:text-white/60"
            >
              <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              换一批
            </button>""",
    """              className="flex h-8 items-center justify-center rounded-full bg-black/[0.06] px-2.5 text-black/60 transition active:scale-95 disabled:opacity-40 dark:bg-white/[0.08] dark:text-white/60"
            >
              <RefreshCw className={`h-[15px] w-[15px] ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
            </button>""",
    'btn-wxmain',
)
# B4) 通话记录右上角
edit(
    P,
    """                className="flex items-center gap-1.5 rounded-full bg-foreground/[0.08] px-3.5 py-[7px] text-[13px] font-medium leading-none text-foreground transition-all active:scale-95 active:bg-foreground/[0.16] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
                换一批
              </button>""",
    """                className="flex items-center justify-center rounded-full bg-foreground/[0.08] px-3 py-[7px] text-foreground transition-all active:scale-95 active:bg-foreground/[0.16] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
              </button>""",
    'btn-calls',
)
# B5) 联系人右上角
edit(
    P,
    """            className="flex items-center gap-1.5 rounded-full bg-[#007AFF]/10 px-3.5 py-[7px] text-[13px] font-medium leading-none text-[#007AFF] transition-all active:scale-95 disabled:opacity-50 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
            换一批
          </button>""",
    """            className="flex items-center justify-center rounded-full bg-[#007AFF]/10 px-3 py-[7px] text-[#007AFF] transition-all active:scale-95 disabled:opacity-50 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.2} />
          </button>""",
    'btn-contacts',
)
# B6) 游戏战绩页右上角
edit(
    P,
    """          className={`flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[12px] font-semibold transition active:scale-95 disabled:opacity-50 ${chipCls}`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
          换一批
        </button>""",
    """          className={`flex h-9 shrink-0 items-center justify-center rounded-full px-3 transition active:scale-95 disabled:opacity-50 ${chipCls}`}
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} strokeWidth={2.4} />
        </button>""",
    'btn-games',
)

# ============ C) 空态提示文案（不再引用已删的「换一批」文字） ============
edit(P, "      <div className=\"mt-1 text-[11px]\">点右上角「换一批」重新生成</div>",
        "      <div className=\"mt-1 text-[11px]\">点右上角图标重新生成</div>", 'empty-hint')
edit(P, "              <p className=\"mt-1 text-[12.5px]\">点右上角「换一批」让 TA 发几条</p>",
        "              <p className=\"mt-1 text-[12.5px]\">点右上角图标让 TA 发几条</p>", 'empty-moments')
edit(P, "                    {pack.calls.length === 0 ? '点右上角「换一批」给 TA 生成通话记录' : '切换回「所有」看看全部记录'}",
        "                    {pack.calls.length === 0 ? '点右上角图标给 TA 生成通话记录' : '切换回「所有」看看全部记录'}", 'empty-calls')
edit(P, "            <p className=\"mt-1 text-[13px] text-muted-foreground/70\">点右上角「换一批」给 TA 换一拨亲友</p>",
        "            <p className=\"mt-1 text-[13px] text-muted-foreground/70\">点右上角图标给 TA 换一拨亲友</p>", 'empty-contacts')
edit(P, "                <div className=\"mt-1 text-[11px]\">点右上角「换一批」重新生成</div>",
        "                <div className=\"mt-1 text-[11px]\">点右上角图标重新生成</div>", 'empty-games')

print('ALL OK')
