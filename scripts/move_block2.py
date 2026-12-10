#!/usr/bin/env python3
"""Precisely move the 悬浮工具 block (默认预设) below the 云端(ClawBot) block.

Original layout (1-indexed lines):
  566-638  悬浮工具 block ({showAssist && ...})  idx 565..637
  639      blank                                   idx 638
  640-686  AI 感知与操控 block                     idx 639..685
  687      blank                                   idx 686
  688-713  云端/ClawBot block                      idx 687..712
  714      blank                                   idx 713
  715+     icons card ...

Target: AI 感知与操控 → 云端(ClawBot) → 悬浮工具(默认预设) → icons card
"""

PATH_ = '/home/z/my-project/5201314/src/components/apps/settings/root-page.tsx'

with open(PATH_, encoding='utf-8') as f:
    lines = f.readlines()

# --- hard assertions on the anchors we rely on ---
assert lines[565].startswith('        {/* 悬浮工具（v72）：'), lines[565]
assert lines[568].rstrip('\n') == '            v1.9.13：默认预设入口移到「提示词查看器」上方（机主要求的排序） */}', lines[568]
assert lines[569].rstrip('\n') == '        {showAssist && (', lines[569]
assert lines[637].rstrip('\n') == '        )}', lines[637]
assert lines[638] == '\n', repr(lines[638])
assert lines[639].startswith('        {/* AI 感知与操控：'), lines[639]
assert lines[687].startswith('        {/* ClawBot（v2.5.3 机主令'), lines[687]
assert lines[712].rstrip('\n') == '        )}', lines[712]
assert lines[713] == '\n', repr(lines[713])
assert lines[714].startswith('        {/* 第三十三轮开屏动画'), lines[714]

block_a = lines[565:638]  # comment .. '        )}\n' (no trailing blank)

# --- document the reorder in the block comment (v1.9.13 line = block_a[3]) ---
block_a[3] = (
    '            v1.9.13：默认预设入口移到「提示词查看器」上方（机主要求的排序）；\n'
    '            v2.6.2（机主令「把 ClawBot 放在默认预设上面，把 AI 感知与操控放在 ClawBot 上面」）：\n'
    '            本组整块下移到「云端」（ClawBot）下方——排序：AI 感知与操控 → ClawBot → 默认预设 */}\n'
)
assert block_a[2].rstrip('\n').endswith('51×31 大开关。'), block_a[2]

new_lines = lines[:565] + lines[639:713] + ['\n'] + block_a + lines[713:]

with open(PATH_, 'w', encoding='utf-8') as f:
    f.writelines(new_lines)

print('moved OK, total lines:', len(new_lines))
