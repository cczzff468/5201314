#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v4.9.95 十九轮编辑脚本（二）：换一批文案映射 + PhonePeekApp.tsx 全局虚化遮罩 + 轮询时限"""
import io

def edit(path, old, new, label):
    with io.open(path, 'r', encoding='utf-8') as f:
        s = f.read()
    assert old in s, f'NOT FOUND [{label}]: {old[:60]!r}'
    assert s.count(old) == 1, f'MULTI [{label}]: {s.count(old)}'
    s = s.replace(old, new)
    with io.open(path, 'w', encoding='utf-8') as f:
        f.write(s)
    print(f'ok [{label}]')

# ---------- 1) phone-peek.ts：换一批转圈文案映射（追加在 peekAvatarFor 之后） ----------
edit(
    'src/lib/phone-peek.ts',
    """  return PEEK_AVATAR_POOL[h % PEEK_AVATAR_POOL.length];
}""",
    """  return PEEK_AVATAR_POOL[h % PEEK_AVATAR_POOL.length];
}

/** v4.9.95 换一批转圈提示文案（机主令「TA的浏览器正在换一批」）：
 *  section → 页面显示名（全屏虚化遮罩文案「TA的{name}正在换一批…」用） */
export const PEEK_SECTION_LABELS: Partial<Record<PeekSection, string>> = {
  device: '手机',
  remark: '备注',
  moments: '朋友圈',
  events: '日历',
  songs: '最近播放',
  wxChats: '微信',
  sms: '短信',
  calls: '通话',
  album: '相册',
  notes: '备忘录',
  weather: '天气',
  forum: 'X论坛',
  browser: '浏览器',
  meituan: '美团',
  taobao: '淘宝',
  wallet: '钱包',
  playlists: '歌单',
  apps: '其他App',
};

/** apps 段 AppId → 显示名（转圈文案「TA的{App}正在换一批…」用） */
export const PEEK_APP_NAMES: Record<string, string> = {
  browser: '浏览器',
  clock: '时钟',
  themes: '主题',
  files: '文件',
  reminders: '提醒事项',
  calculator: '计算器',
  recorder: '录音机',
  couple: '情侣空间',
  forum: 'X论坛',
  reading: '书架',
  taobao: '淘宝',
  meituan: '美团',
  jumpjump: '跳一跳',
  ddz: '斗地主',
  gomoku: '五子棋',
  drawguess: '你画我猜',
  undercover: '谁是卧底',
};""",
    'labels',
)

# ---------- 2) PhonePeekApp.tsx import ----------
edit(
    'src/components/apps/phone-peek/PhonePeekApp.tsx',
    """  emptyPeekPack, mergePeekPack, normalizePeekPack, peekPackKey, peekWallKey,
  PEEK_SECTIONS, sectionsOfPartial, type PeekPack, type PeekSection,
} from '@/lib/phone-peek';""",
    """  emptyPeekPack, mergePeekPack, normalizePeekPack, peekPackKey, peekWallKey,
  PEEK_APP_NAMES, PEEK_SECTION_LABELS, PEEK_SECTIONS, sectionsOfPartial, type PeekPack, type PeekSection,
} from '@/lib/phone-peek';""",
    'import',
)

# ---------- 3) generate() 轮询总时限 6 分钟 → 11 分钟 ----------
edit(
    'src/components/apps/phone-peek/PhonePeekApp.tsx',
    """    // ---- 轮询任务（服务端后台逐批生成；这里每次请求都是毫秒级，网关稳过） ----
    const deadline = Date.now() + 6 * 60_000;""",
    """    // ---- 轮询任务（服务端后台逐批生成；这里每次请求都是毫秒级，网关稳过） ----
    /* v4.9.95：上游单批超时抬到 150s + 失败重试一次后，慢上游单批最坏 ~5 分钟——
     * 总时限 6 分钟兜不住了，抬到 11 分钟（< 服务端任务 TTL 12 分钟；boot 页有实时进度
     * 「正在翻TA的微信聊天…(2/9)」，等待有反馈不是黑屏干等） */
    const deadline = Date.now() + 11 * 60_000;""",
    'deadline',
)

# ---------- 4) 全局虚化遮罩 ----------
edit(
    'src/components/apps/phone-peek/PhonePeekApp.tsx',
    """      <div className={`relative z-10 flex h-full flex-col ${subPage ? '' : 'pt-[54px]'}`}>""",
    """      {/* v4.9.95 机主令「换一批按钮统一加转圈提示文案（TA的浏览器正在换一批），然后页面虚化」：
          换一批进行中整屏虚化（blur + 降透明 + 拦截点击——防半新半旧内容被点乱），中央胶囊
          报出正在换哪个 App；z-[70] 盖过子页/Spotlight/音乐一起听（z-[60]）所有层 */}
      {stage === 'phone' && (busySection || busyApp) && (
        <div
          data-testid="peek-refresh-veil"
          className="absolute inset-0 z-[70] flex items-center justify-center bg-black/25 backdrop-blur-[2.5px]"
        >
          <div className="flex items-center gap-2.5 rounded-full border border-white/25 bg-black/70 px-[18px] py-2.5 shadow-xl backdrop-blur-xl">
            <Loader2 className="h-4 w-4 animate-spin text-white/90" strokeWidth={2.2} aria-hidden="true" />
            <span className="text-[13px] font-medium text-white" data-testid="peek-refresh-veil-label">
              TA的{(busySection && (PEEK_SECTION_LABELS[busySection] ?? '手机')) || (busyApp ? PEEK_APP_NAMES[busyApp] ?? '这个App' : '手机')}正在换一批…
            </span>
          </div>
        </div>
      )}
      <div className={`relative z-10 flex h-full flex-col ${subPage ? '' : 'pt-[54px]'}`}>""",
    'veil',
)

print('ALL OK')
