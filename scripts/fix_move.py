#!/usr/bin/env python3
"""Repair root-page.tsx after the bad insert: restore the icons card
(添加到主屏幕 row) and re-insert the 悬浮工具 block right after the
云端(ClawBot) group, i.e. before the 开屏动画 comment."""

PATH_ = '/home/z/my-project/5201314/src/components/apps/settings/root-page.tsx'

with open(PATH_, encoding='utf-8') as f:
    src = f.read()

# --- 1. extract the misplaced 悬浮工具 block ---
a_start = src.index('        {/* 悬浮工具（v72）：两个开关控制手机右下角的可拖拽悬浮球——')
# it is followed by the displaced tail of the pwa MainRow: '        )}\n         />\n          )}\n        </div>\n        )}\n'
tail_marker = '         />\n          )}\n        </div>\n        )}\n'
t_start = src.index(tail_marker, a_start)
a_end = src.index('        )}\n', a_start) + len('        )}\n')  # end of the showAssist block
misplaced = src[a_start:a_end]
assert 'showAssist' in misplaced and '默认预设（内置）' in misplaced

# --- 2. restore the icons card around the pwa row: remove misplaced block + stray blank lines ---
# damaged region:  `            testId="settings-pwa-entry"\n \n\n` + misplaced + tail_marker
damaged_prefix = '            testId="settings-pwa-entry"\n \n\n'
assert src.count(damaged_prefix) == 1, 'damaged prefix not found'
restored_row = '            testId="settings-pwa-entry"\n          />\n          )}\n        </div>\n        )}\n'
src = src.replace(damaged_prefix + misplaced + tail_marker, restored_row, 1)

# --- 3. insert the 悬浮工具 block after the 云端 group close, before 开屏动画 comment ---
icons_marker = '        {/* 第三十三轮开屏动画'
ins = src.index(icons_marker)
# walk back over the blank line(s) directly before the marker
while src[ins - 1] == '\n':
    ins -= 1
src = src[:ins] + '\n\n' + misplaced.rstrip('\n') + '\n' + src[ins:]

with open(PATH_, 'w', encoding='utf-8') as f:
    f.write(src)
print('repaired OK')
