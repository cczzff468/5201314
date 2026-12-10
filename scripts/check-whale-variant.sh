#!/bin/bash
# 差分质检（输出提纯版）：确认目标改动生效、其余部位与底图一致
for name in "$@"; do
  z-ai vision -p "这是同一Q版女仆角色的两张全身立绘（第一张=底图：正面站立、大圆蓝眼睛；第二张=差分图）。请回答：1) 第二张相对第一张改了什么（具体到眼睛/嘴巴/手势/道具） 2) 第二张有没有畸形/崩坏/多余元素 3) 第二张的人物大小和在画面中的位置与第一张是否一致（构图有没有漂移）。用中文简短回答（3行内）。" -i "upload/1796524938097.png" -i "upload/whale-variants/$name.png" -o "/tmp/vcheck-$name.json" >/dev/null 2>&1
  echo "=== $name ==="
  node -e "const j = require('/tmp/vcheck-$name.json'); const c = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || JSON.stringify(j).slice(0, 200); console.log(c.trim().slice(0, 400));"
done
