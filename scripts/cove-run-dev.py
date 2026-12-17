#!/usr/bin/env python3
"""
cove-run dev server 守护启动器（double-fork + setsid 常驻）。

背景（v4.8.0 轮）：my-project 目录树的 node_modules 子层有不可杀的 D 态内核
dentry 死锁（Turbopack pool 僵尸持有 d_alloc_parallel 锁，2026-12-05 02:21 起），
完整页面编译一碰就挂；/home/z/cove-run 是健康树（硬链共享 db/.data/Cove.apk/dev.log，
mini-services 全硬链，src 由 cove-sync-daemon.py 单向同步）。本脚本从 cove-run
拉起 `bun run dev`（next dev -p 3000 | tee dev.log），供 next-keeper.sh 与手动重启共用。

用法：python3 scripts/cove-run-dev.py start   # 常驻启动（端口被占则跳过）
"""

import os
import socket
import sys

RUN_DIR = '/home/z/cove-run'


def port_up() -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(1)
    try:
        s.connect(('127.0.0.1', 3000))
        return True
    except OSError:
        return False
    finally:
        s.close()


def daemonize() -> None:
    pid = os.fork()
    if pid > 0:
        sys.exit(0)
    os.setsid()
    pid2 = os.fork()
    if pid2 > 0:
        sys.exit(0)
    log = open('/home/z/my-project/dev-daemon.log', 'ab', buffering=0)
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    devnull = os.open(os.devnull, os.O_RDONLY)
    os.dup2(devnull, 0)


def main() -> None:
    if port_up():
        print('port 3000 already in use — dev server likely running, skip')
        return
    daemonize()
    os.chdir(RUN_DIR)
    # 与容器侧原启动环境对齐：DB 用 my-project 的绝对路径（两份硬链同库，显式锚定一份）
    os.environ['DATABASE_URL'] = 'file:/home/z/my-project/db/custom.db'
    os.environ.setdefault('NODE_OPTIONS', '--max-old-space-size=1024')
    os.execvp('bun', ['bun', 'run', 'dev'])


if __name__ == '__main__':
    main()
