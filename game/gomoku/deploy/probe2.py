# -*- coding: utf-8 -*-
"""补充探测：docker / openresty / 1Panel 站点结构"""
import sys
import io
import os
import paramiko

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

HOST = os.environ.get("SITE_HOST", "118.89.166.194")
PORT = int(os.environ.get("SITE_PORT", "22"))
USER = os.environ.get("SITE_USER", "ubuntu")
PASSWORD = os.environ.get("SITE_PASSWORD")
if not PASSWORD:
    raise SystemExit("缺少环境变量 SITE_PASSWORD（服务器 SSH 密码）")

def main():
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=20)

    checks = [
        ("docker 容器(sudo)", "sudo -n docker ps -a --format '{{.Names}} | {{.Image}} | {{.Ports}}'"),
        ("openresty 应用目录", "ls /opt/1panel/apps/ 2>/dev/null; ls /opt/1panel/apps/openresty 2>/dev/null || echo 'no openresty app'"),
        ("1Panel 版本(sudo)", "sudo -n 1pctl version 2>/dev/null | head -5"),
        ("1Panel 监听端口", "sudo -n ss -tlnp | head -20"),
        ("apt nginx 可用性", "apt-cache policy nginx 2>/dev/null | head -4"),
        ("磁盘空间", "df -h / | tail -1"),
    ]
    for title, cmd in checks:
        stdin, stdout, stderr = client.exec_command(cmd, timeout=30)
        out = stdout.read().decode("utf-8", "replace").strip()
        err = stderr.read().decode("utf-8", "replace").strip()
        print("\n=== %s ===" % title)
        print(out or "(empty)")
        if err:
            print("[stderr]", err[:200])

    client.close()

if __name__ == "__main__":
    main()
