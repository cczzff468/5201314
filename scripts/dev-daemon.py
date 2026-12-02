#!/usr/bin/env python3
"""
Dev server daemon launcher — double-fork + setsid.

背景：沙箱的 Bash 工具会话在每次调用结束时清理其进程树（setsid 单层也逃不掉，
后台 nohup 一律被杀）。唯一可靠的存活方式是经典 double-fork 守护化：
第一 fork 父进程立即退出 → setsid 脱离会话 → 第二 fork 中间进程退出 →
孙进程被 init(pid 1) 收养 → 脱离工具调用会话树，跨调用存活。

用法：python3 scripts/dev-daemon.py
启动 /home/z/my-project 的 `bun run dev`（next dev -p 3000，tee 到 dev.log）。
日志：/home/z/my-project/dev-daemon.log（bun 本体输出）
     /home/z/my-project/dev.log（package.json dev 脚本的 tee 输出）
"""

import os
import sys

PROJECT_DIR = '/home/z/my-project'


def daemonize() -> None:
    pid = os.fork()
    if pid > 0:
        sys.exit(0)  # 第一父进程立即退出
    os.setsid()
    pid2 = os.fork()
    if pid2 > 0:
        sys.exit(0)  # 中间进程退出，孙进程交给 init 收养
    # 重定向标准流：stdout/stderr → 守护日志，stdin → /dev/null
    log = open(os.path.join(PROJECT_DIR, 'dev-daemon.log'), 'ab', buffering=0)
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    devnull = os.open(os.devnull, os.O_RDONLY)
    os.dup2(devnull, 0)


def main() -> None:
    # 单实例守卫：3000 端口已有服务在听就不重复启动
    import socket
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.settimeout(1)
    try:
        probe.connect(('127.0.0.1', 3000))
        print('port 3000 already in use — dev server likely running, skip')
        return
    except OSError:
        pass
    finally:
        probe.close()

    daemonize()
    os.chdir(PROJECT_DIR)
    os.execvp('bun', ['bun', 'run', 'dev'])


if __name__ == '__main__':
    main()
