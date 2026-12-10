#!/bin/bash
# 四位角色娘差分质检（v4.9.20）：每张差分 vs 编辑底图 —— 确认目标改动生效、
# 无崩坏、构图与底图一致（人物大小/位置没漂移）。批量跑完打印汇总。
# 用法：bash scripts/check-char-variants.sh [id ...]   # 不传 = 全部角色全部差分
set -u
cd "$(dirname "$0")/.."
IDS=("$@")
[ ${#IDS[@]} -eq 0 ] && IDS=(blossom vampire starcat dragon)
declare -A BAD
declare -A WARN

for id in "${IDS[@]}"; do
  base="upload/char-variants/${id}-white.png"
  [ -f "$base" ] || { echo "!! $id 底图缺失"; continue; }
  for png in upload/char-variants/$id/*.png; do
    name=$(basename "$png" .png)
    z-ai vision -p "这是同一个Q版少女角色的两张全身立绘（第一张=底图：正面站立、大眼睛；第二张=差分图）。请严格检查：1) 第二张相对第一张改了什么（具体到眼睛/嘴巴/手势/道具） 2) 第二张有没有畸形/崩坏/多余元素 3) 第二张的人物大小和在画面中的位置与第一张是否一致（构图有没有漂移）。用中文回答，格式：改动=...；崩坏=无/有...；漂移=无/有...。" -i "$base" -i "$png" -o "/tmp/ccheck-${id}-${name}.json" >/dev/null 2>&1
    out=$(node -e "const j=require('/tmp/ccheck-${id}-${name}.json'); const c=(j.choices&&j.choices[0]&&j.choices[0].message&&j.choices[0].message.content)||''; console.log(c.trim().replace(/\n/g,' ').slice(0,260));" 2>/dev/null)
    echo "=== ${id}/${name} ==="
    echo "  $out"
    if echo "$out" | grep -qE "崩坏=有|漂移=有|畸形|多手|多指|肢体|残缺|撕裂|重影"; then
      BAD["${id}/${name}"]=1
    elif echo "$out" | grep -qE "崩坏=|漂移=|改动="; then
      : # 正常格式
    else
      WARN["${id}/${name}"]=1
    fi
  done
done

echo
echo "==== 汇总 ===="
if [ ${#BAD[@]} -gt 0 ]; then
  echo "需重生成（崩坏/漂移）：${!BAD[@]}"
else
  echo "全部差分质检通过（无崩坏/无构图漂移）"
fi
[ ${#WARN[@]} -gt 0 ] && echo "回答格式异常需人工复核：${!WARN[@]}"
exit 0
