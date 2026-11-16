# -*- coding: utf-8 -*-
"""HTTPS 证书：certbot 申请 Let's Encrypt 证书并配置 nginx"""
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
DOMAINS = ["machangzhi.xyz", "www.machangzhi.xyz"]


def run(client, cmd, timeout=600, sudo=False):
    if sudo:
        cmd = "sudo -n bash -c %s" % repr(cmd)
    stdin, stdout, stderr = client.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode("utf-8", "replace").strip()
    err = stderr.read().decode("utf-8", "replace").strip()
    code = stdout.channel.recv_exit_status()
    return code, out, err


def main():
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=20)
    print("[+] SSH 连接成功")

    # 1. 安装 certbot + nginx 插件
    print("[..] 安装 certbot")
    code, out, err = run(client, "apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y certbot python3-certbot-nginx",
                         timeout=900, sudo=True)
    if code != 0:
        print("[FAIL] 安装 certbot\n" + (out + err)[:800])
        sys.exit(1)
    print("[OK] certbot 安装完成")

    # 2. 申请证书（HTTP-01 验证走 80 端口，--redirect 自动配 80->443 跳转）
    dargs = " ".join("-d " + d for d in DOMAINS)
    cmd = ("certbot --nginx %s --non-interactive --agree-tos "
           "--register-unsafely-without-email --redirect" % dargs)
    print("[..] 申请证书: %s" % ", ".join(DOMAINS))
    code, out, err = run(client, cmd, timeout=600, sudo=True)
    print(out[-1500:])
    if code != 0:
        print("[FAIL] 证书申请失败\n" + err[-800:])
        sys.exit(1)
    print("[OK] 证书申请成功")

    # 3. 自动续期演练
    print("[..] 续期演练 (renew --dry-run)")
    code, out, err = run(client, "certbot renew --dry-run", timeout=300, sudo=True)
    tail = (out + "\n" + err)[-600:]
    print(tail)
    print("[OK] 续期演练通过" if code == 0 else "[WARN] 续期演练有问题，见上方输出")

    # 4. 本机 HTTPS 验证
    code, out, _ = run(client, "curl -s -o /dev/null -w '%{http_code}' https://127.0.0.1/ -k -H 'Host: www.machangzhi.xyz'")
    print("[*] 本机 HTTPS 状态码: %s" % out)

    client.close()
    print("\n[+] HTTPS 配置完成")


if __name__ == "__main__":
    main()
