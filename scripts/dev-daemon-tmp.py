#!/usr/bin/env python3
"""
dev server 临时启动器（v4.9.100 排障期）：与 dev-daemon.py 同款 double-fork 守护化，
但日志走 /tmp/cove-dev.log——dev.log（项目内）写入曾触发 Turbopack 误判重建循环。
用法：python3 scripts/dev-daemon-tmp.py
"""
import os
import sys

PROJECT_DIR = '/home/z/my-project'


def daemonize() -> None:
    pid = os.fork()
    if pid > 0:
        sys.exit(0)
    os.setsid()
    pid2 = os.fork()
    if pid2 > 0:
        sys.exit(0)
    log = open('/tmp/cove-dev.log', 'ab', buffering=0)
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    devnull = os.open(os.devnull, os.O_RDONLY)
    os.dup2(devnull, 0)


def main() -> None:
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
    os.execvp('bun', ['bun', 'x', 'next', 'dev', '-p', '3000'])


if __name__ == '__main__':
    main()
