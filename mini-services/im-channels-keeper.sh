#!/bin/bash
# im-channels-keeper.sh —— IM 通道服务统一守护（v2.5.2）
#
# 背景：网关 502 的根因就是服务挂了没人拉（mini-services 无 systemd 环境下，
# 服务静默掉线后浏览器侧只看到 502，没有任何自愈）。与 llm-keeper.sh / im-keeper.sh
# 同模式，一个脚本守护各通道：
#   im-weixin-mcp :3120（微信 ClawBot 通道）
#   im-qqbot-mcp  :3130（QQ 官方机器人通道 · v32 机主令「接入真机QQ功能再添加上」回迁）
#   （v2.5.8 删企微：im-wecom :3140 已下线）
# 日志：/tmp/im-channels.log

PIDFILE=/tmp/im-channels-keeper.pid
LOG=/tmp/im-channels.log
HERE="$(cd "$(dirname "$0")" && pwd)"

# 单实例守卫：已有存活实例则退出
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE" 2>/dev/null)" 2>/dev/null; then
  echo "$(date '+%F %T') keeper already running (pid $(cat "$PIDFILE")), exit" >> "$LOG"
  exit 0
fi
echo $$ > "$PIDFILE"
echo "$(date '+%F %T') keeper started pid=$$" >> "$LOG"

port_up() {
  (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null && { exec 3>&- 3<&-; return 0; }
  return 1
}

# 服务表：目录名:端口
SERVICES="im-weixin-mcp:3120 im-qqbot-mcp:3130"

while true; do
  for entry in $SERVICES; do
    dir="${entry%%:*}"
    port="${entry##*:}"
    if ! port_up "$port"; then
      echo "$(date '+%F %T') port $port ($dir) down, starting..." >> "$LOG"
      ( cd "$HERE/$dir" && exec setsid bun run dev >> "$LOG" 2>&1 < /dev/null & )
      # 等端口起来（最多 15s）
      for _ in $(seq 1 15); do
        port_up "$port" && break
        sleep 1
      done
    fi
  done
  sleep 5
done
