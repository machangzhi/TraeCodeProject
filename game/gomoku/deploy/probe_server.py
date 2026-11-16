# -*- coding: utf-8 -*-
"""五子棋部署：SSH 到腾讯云服务器，探测 1Panel/OpenResty 环境"""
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

def run(client, cmd, use_sudo=False):
    if use_sudo:
        cmd = "echo '%s' | sudo -S bash -c %s" % (PASSWORD, repr(cmd))
    stdin, stdout, stderr = client.exec_command(cmd, timeout=30)
    out = stdout.read().decode("utf-8", "replace").strip()
    err = stderr.read().decode("utf-8", "replace").strip()
    return out, err

def main():
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    print("[*] 连接 %s@%s:%d ..." % (USER, HOST, PORT))
    client.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=20)
    print("[+] 连接成功")

    checks = [
        ("系统信息", "uname -a"),
        ("1Panel 版本", "1pctl version 2>/dev/null || echo 'no 1pctl'"),
        ("1Panel 目录", "ls /opt/1panel/ 2>/dev/null || echo 'no /opt/1panel'"),
        ("站点目录", "ls /opt/1panel/www/sites/ 2>/dev/null || echo 'no www/sites'"),
        ("openresty 应用", "ls /opt/1panel/apps/ 2>/dev/null || echo 'no apps'"),
        ("docker 容器", "docker ps --format '{{.Names}}  {{.Image}}  {{.Ports}}' 2>/dev/null || echo 'no docker'"),
        ("80 端口监听", "ss -tlnp 2>/dev/null | grep -E ':80\\b|:443\\b' || echo 'no 80/443 listener'"),
        ("防火墙 ufw", "sudo -n ufw status 2>/dev/null || echo 'ufw check needs sudo'"),
    ]
    for title, cmd in checks:
        out, err = run(client, cmd)
        print("\n=== %s ===" % title)
        print(out or "(empty)")
        if err and "password" not in err.lower():
            print("[stderr]", err[:300])

    # sudo 免密测试
    out, err = run(client, "sudo -n whoami")
    print("\n=== sudo 免密测试 ===")
    print(out or ("失败: " + err[:200]))

    client.close()

if __name__ == "__main__":
    main()
