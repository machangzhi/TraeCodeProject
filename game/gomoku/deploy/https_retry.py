# -*- coding: utf-8 -*-
"""重试 certbot 申请"""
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

def run(client, cmd, timeout=600, sudo=False):
    if sudo:
        cmd = "sudo -n bash -c %s" % repr(cmd)
    stdin, stdout, stderr = client.exec_command(cmd, timeout=timeout)
    return (stdout.channel.recv_exit_status(),
            stdout.read().decode("utf-8", "replace").strip(),
            stderr.read().decode("utf-8", "replace").strip())

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=20)

cmd = ("certbot --nginx -d machangzhi.xyz -d www.machangzhi.xyz --non-interactive "
       "--agree-tos --register-unsafely-without-email --redirect")
print("[..] 重试申请证书...")
code, out, err = run(client, cmd, timeout=600, sudo=True)
print(out[-1800:])
if err:
    print("[stderr]", err[-400:])
print("[DONE] exit=%d" % code)
client.close()
