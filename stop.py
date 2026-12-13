#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""停止台词上屏的本地服务：先请求正常退出，失败再按端口兜底。"""

import os
import subprocess
import sys
import time
import urllib.request

PORT = 57331


def port_open():
    import socket
    s = socket.socket()
    s.settimeout(0.4)
    try:
        s.connect(("127.0.0.1", PORT))
        return True
    except OSError:
        return False
    finally:
        s.close()


def graceful():
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:%d/api/shutdown" % PORT, data=b"{}"
        )
        urllib.request.urlopen(req, timeout=3).read()
        return True
    except Exception:
        return False


def force():
    """按端口找到监听进程，确认是 python 再结束。"""
    if os.name != "nt":
        return False
    ps = (
        "$c = Get-NetTCPConnection -LocalPort {port} -State Listen "
        "-ErrorAction SilentlyContinue | Select-Object -First 1; "
        "if ($c) {{ $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; "
        "if ($p -and $p.ProcessName -match '^python') {{ "
        "Stop-Process -Id $p.Id -Force; 'killed' }} else {{ 'other' }} }} else {{ 'none' }}"
    ).format(port=PORT)
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
            capture_output=True, text=True, timeout=15,
        ).stdout.strip()
        return "killed" in out
    except Exception:
        return False


def main():
    if not port_open():
        print("服务没有在运行。")
        return 0
    if graceful():
        time.sleep(0.8)
        print("服务已停止。")
        return 0
    if force():
        time.sleep(0.5)
        print("服务无响应，已强制结束。")
        return 0
    print("没能停止服务，请在任务管理器里结束 python / pythonw 进程。")
    return 1


if __name__ == "__main__":
    sys.exit(main())
