#!/usr/bin/env python3
"""Move the 悬浮工具 block (containing 默认预设) below the 云端(ClawBot) block
in root-page.tsx so the settings order becomes:
AI 感知与操控 → 云端(ClawBot) → 悬浮工具(默认预设)."""

PATH_ = '/home/z/my-project/5201314/src/components/apps/settings/root-page.tsx'

with open(PATH_, encoding='utf-8') as f:
    src = f.read()

# --- 1. locate the 悬浮工具 block: from its leading comment to the closing `{showAssist && (...)}` span ---
assist_start = src.index('        {/* 悬浮工具（v72）：两个开关控制手机右下角的可拖拽悬浮球——')
# the block ends right before the AI 感知与操控 comment
ai_ctrl_marker = '        {/* AI 感知与操控：'
ai_ctrl_start = src.index(ai_ctrl_marker)
assist_block = src[assist_start:ai_ctrl_start]
assert 'showAssist' in assist_block and '默认预设（内置）' in assist_block, 'assist block mismatch'
assert assist_block.rstrip().endswith(')}'), 'assist block must end with )}'

# --- 2. locate the 开屏动画 comment (block right after the 云端/ClawBot group) ---
icons_marker = '        {/* 第三十三轮开屏动画'
icons_start = src.index(icons_marker)
src_wo_assist = src[:assist_start] + src[ai_ctrl_start:]
assert '{showCloud && (' in src_wo_assist[:icons_start]
tail = src_wo_assist[:icons_start]
insert_at = len(tail.rstrip('\n'))   # end of the `)}` line closing the 云端 group
blank_suffix = tail[insert_at:]      # blank lines kept after insertion

# --- 3. document the reorder in the moved block's comment ---
assist_block = assist_block.replace(
    'v1.9.13：默认预设入口移到「提示词查看器」上方（机主要求的排序） */}',
    'v1.9.13：默认预设入口移到「提示词查看器」上方（机主要求的排序）；\n'
    '            v2.6.2（机主令「把 ClawBot 放在默认预设上面，把 AI 感知与操控放在 ClawBot 上面」）：\n'
    '            本组整块下移到「云端」（ClawBot）下方——排序：AI 感知与操控 → ClawBot → 默认预设 */}',
)

# --- 4. reassemble: [before] + [AI感知操控 + 云端] + [悬浮工具] + [rest] ---
new_src = (
    src_wo_assist[:insert_at] + '\n\n' + assist_block.rstrip('\n') + '\n' + blank_suffix + src_wo_assist[icons_start:]
)

with open(PATH_, 'w', encoding='utf-8') as f:
    f.write(new_src)

print('moved OK')
