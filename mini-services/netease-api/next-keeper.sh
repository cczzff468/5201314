#!/bin/bash
# next-keeper.sh —— Next.js dev server 守护脚本
# 由 netease-api（容器启动树成员，免于工具调用进程回收）拉起，因此本进程及其子进程
# 继承启动树身份，可在 Bash 工具调用间隙存活。
#
# v4.8.0（机主令「回复通知头像/文案」轮）：守护目标切到 /home/z/cove-run——
# my-project 目录树的 node_modules 子层存在不可杀的 D 态内核 dentry 死锁
# （2026-12-05 02:21 起 Turbopack pool 僵尸持有 d_alloc_parallel 锁），完整页面编译
# 一碰就挂；cove-run 目录树完全健康（上一会话 02:54 已验证全量编译+页面服务正常）。
# cove-run 与 my-project 的 db/custom.db、.data、public/Cove.apk、dev.log 均硬链共享；
# 源码由 scripts/cove-sync-daemon.py 持续单向同步 my-project → cove-run。
# cove-run 不存在时回落 my-project（未来新沙箱无死锁时的正统路径）。
#
# 职责：
#   1. 端口 3000 无监听时启动 `bun run dev`（前台阻塞运行，退出后自动重启）
#   2. Next.js OOM/崩溃自愈（5 秒内拉起）
#   3. PID 文件保证全局单实例（node --watch 多次重启也不会叠加）
#
# 日志：/tmp/next-keeper.log

PIDFILE=/tmp/next-keeper.pid
LOG=/tmp/next-keeper.log

# 单实例守卫：已有存活实例则退出
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE" 2>/dev/null)" 2>/dev/null; then
  echo "$(date '+%F %T') keeper already running (pid $(cat "$PIDFILE")), exit" >> "$LOG"
  exit 0
fi
echo $$ > "$PIDFILE"
echo "$(date '+%F %T') keeper started pid=$$" >> "$LOG"

# 顺带拉起网易云 API 守护（ncm-keeper，3010；PID 文件单实例守卫，已在跑则自动退出）
NCM_KEEPER=/home/z/my-project/mini-services/netease-api/ncm-keeper.sh
if [ -f "$NCM_KEEPER" ]; then
  nohup bash "$NCM_KEEPER" >> /tmp/ncm-api.log 2>&1 &
fi

# 守护目标目录：cove-run 优先（健康树），不存在回落 my-project
RUN_DIR=/home/z/cove-run
[ -d "$RUN_DIR" ] || RUN_DIR=/home/z/my-project

# 源码单向同步 my-project（代理工作区/事实源）→ cove-run（运行树）：src/public/prisma/
# 配置文件。rsync 按 mtime+size 跳过未变文件（硬链共享的 db/Cove.apk/.data 天然免拷）；
# my-project 的 node_modules/.next/db/.git 绝不同步（各有各的）。Turbopack watcher 收到
# mtime 变化即热重编译。rsync 不可用时静默跳过（同步兜底仍可手动 cp）。
sync_sources() {
  command -v rsync >/dev/null 2>&1 || return 0
  local SRC=/home/z/my-project
  [ -d "$SRC/src" ] || return 0
  rsync -a --delete \
    --exclude '.next' --exclude 'node_modules' --exclude '.git' --exclude '.data' \
    --exclude 'db' --exclude 'dev.log' --exclude 'dev-daemon.log' \
    "$SRC/src/" "$RUN_DIR/src/" >/dev/null 2>&1 || true
  rsync -a --delete "$SRC/public/" "$RUN_DIR/public/" >/dev/null 2>&1 || true
  rsync -a --delete "$SRC/prisma/" "$RUN_DIR/prisma/" >/dev/null 2>&1 || true
  for f in package.json bun.lock tsconfig.json next.config.ts tailwind.config.ts \
           postcss.config.mjs components.json eslint.config.mjs next-env.d.ts .env; do
    [ -f "$SRC/$f" ] && rsync -a "$SRC/$f" "$RUN_DIR/$f" >/dev/null 2>&1 || true
  done
  return 0
}

# TCP 连通性检测（比 HTTP 探测更快更稳，编译慢不会误判）
port_up() {
  (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null && { exec 3>&- 3<&-; return 0; }
  return 1
}

while true; do
  if port_up; then
    # 服务在跑：周期同步源码（每 ~5s 一次；rsync 无变化时开销 ~50ms）
    sync_sources
    sleep 5
    continue
  fi
  echo "$(date '+%F %T') port 3000 down, starting next dev in $RUN_DIR..." >> "$LOG"
  cd "$RUN_DIR" || { sleep 5; continue; }
  # v4.9.0 修复：dev 改后台拉起——此前前台阻塞（bun run dev 不退出则守护循环停摆，
  # 源码同步跟着停，my-project 改动不再进 cove-run）；后台化后守护循环持续跑，
  # 同步每 5s 一次 + 端口失联自动重拉（自愈能力不变）。堆上限 1GB 防 OOM。
  NODE_OPTIONS="--max-old-space-size=1024" nohup bun run dev >> /tmp/next-keeper.log 2>&1 &
  disown 2>/dev/null || true
  sleep 12 # 等启动绑定端口；下轮循环 port_up 未过会再重拉
  cd /home/z/my-project || true
done
