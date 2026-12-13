# -*- coding: utf-8 -*-
"""站点部署：首页 + 游戏（/games/ 列表、五子棋、2048）。

用法：
    python deploy.py            # 全量部署（迁移旧目录 + 上传所有目标 + nginx 配置）
    python deploy.py home       # 只部署首页
    python deploy.py games      # 只部署游戏列表页
    python deploy.py gomoku     # 只部署五子棋
    python deploy.py go         # 只部署围棋
    python deploy.py xiangqi    # 只部署中国象棋
    python deploy.py g2048      # 只部署 2048
    python deploy.py agent      # 只部署 Agent 教程模块
    python deploy.py migrate    # 只做一次性迁移（移动旧目录 + 替换 nginx 配置）
"""
import sys
import io
import os
import time
import paramiko

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

HOST = os.environ.get("SITE_HOST", "118.89.166.194")
PORT = int(os.environ.get("SITE_PORT", "22"))
USER = os.environ.get("SITE_USER", "ubuntu")
PASSWORD = os.environ.get("SITE_PASSWORD")
if not PASSWORD:
    raise SystemExit("缺少环境变量 SITE_PASSWORD（服务器 SSH 密码）")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
GAME_ROOT = os.path.normpath(os.path.join(BASE_DIR, "..", ".."))

# 部署目标：本地目录 -> (远端目录, 文件列表)
TARGETS = {
    "home": (
        os.path.join(GAME_ROOT, "home"),
        "/var/www/home",
        ["index.html", "style.css", "home.js", "modules.json",
         "placeholder.css", "placeholder.js"],
    ),
    "gomoku": (
        os.path.join(GAME_ROOT, "gomoku", "web"),
        "/var/www/games/gomoku",
        ["index.html", "game.js", "style.css"],
    ),
    "go": (
        os.path.join(GAME_ROOT, "go", "web"),
        "/var/www/games/go",
        ["index.html", "game.js", "style.css", "teach.js"],
    ),
    "xiangqi": (
        os.path.join(GAME_ROOT, "xiangqi", "web"),
        "/var/www/games/xiangqi",
        ["index.html", "engine.js", "game.js", "style.css"],
    ),
    "games": (
        os.path.join(GAME_ROOT, "games"),
        "/var/www/games",
        ["index.html", "style.css"],
    ),
    "g2048": (
        os.path.join(GAME_ROOT, "2048", "web"),
        "/var/www/games/2048",
        ["index.html", "game.js", "style.css"],
    ),
    "agent": (
        os.path.join(GAME_ROOT, "agent"),
        "/var/www/home/agent",
        ["index.html", "style.css", "lesson-01.html", "lesson-02.html",
         "lesson-03.html", "lesson-04.html", "lesson-05.html",
         "lesson-06.html", "lesson-07.html", "lesson-08.html",
         "lesson-09.html", "lesson-10.html", "lesson-11.html",
         "lesson-12.html", "lesson-13.html", "lesson-14.html"],
    ),
}

# 占位模块页：模块 id -> 本地相对路径（部署到 /var/www/home/<id>/index.html）
MODULE_PAGES = {
    "tools": os.path.join("pages", "tools", "index.html"),
    "notes": os.path.join("pages", "notes", "index.html"),
    "links": os.path.join("pages", "links", "index.html"),
    "about": os.path.join("pages", "about", "index.html"),
}

# 笔记模块的额外静态资源（文章详情页、样式、脚本）
NOTES_ASSETS = ("notes.css", "notes.js", "article.html", "article.js")

OLD_GOMOKU_DIR = "/var/www/gomoku"
NEW_GOMOKU_DIR = "/var/www/games/gomoku"
SITE_NAME = "home"

NGINX_CONF = """server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    root /var/www/home;
    index index.html;

    location / {
        try_files $uri $uri/ =404;
    }

    location /games/ {
        root /var/www;
        try_files $uri $uri/ =404;
    }

    # 笔记站后端 API
    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # 隐藏后台入口（首页不放链接）
    location = /admin {
        return 301 /admin/;
    }

    location /admin/ {
        alias /var/www/admin/;
        try_files $uri $uri/ /admin/index.html;
    }

    location ~* ^/admin/assets/([A-Za-z0-9._-]+\\.(?:js|css))$ {
        alias /var/www/admin/assets/$1;
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    location = /modules.json {
        add_header Cache-Control "no-cache";
    }

    # 游戏资源：正则块优先于前缀块，必须显式指定 root，否则会退回站点默认 root
    # 不缓存（每次用 ETag 协商）：否则部署新代码后浏览器会继续跑旧 JS/CSS 达 7 天
    location ~* ^/games/.*\\.(js|css)$ {
        root /var/www;
        expires -1;
    }

    location ~* \\.(js|css)$ {
        expires -1;
    }
}
"""


def run(client, cmd, timeout=300, sudo=False):
    if sudo:
        cmd = "sudo -n bash -c %s" % repr(cmd)
    stdin, stdout, stderr = client.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode("utf-8", "replace").strip()
    err = stderr.read().decode("utf-8", "replace").strip()
    code = stdout.channel.recv_exit_status()
    return code, out, err


def step(client, title, cmd, timeout=300, sudo=False):
    print("[..] %s" % title)
    code, out, err = run(client, cmd, timeout=timeout, sudo=sudo)
    if code != 0:
        print("[FAIL] %s\n%s" % (title, (out + "\n" + err)[:800]))
        sys.exit(1)
    print("[OK] %s" % title)
    return out


def connect():
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=20)
    print("[+] SSH 连接成功")
    return client


def ensure_nginx(client):
    code, _, _ = run(client, "command -v nginx")
    if code == 0:
        print("[OK] nginx 已安装")
        return
    step(client, "apt update", "apt-get update -y", timeout=600, sudo=True)
    step(client, "安装 nginx",
         "DEBIAN_FRONTEND=noninteractive apt-get install -y nginx", timeout=600, sudo=True)


def migrate_dirs(client):
    """旧目录 /var/www/gomoku -> /var/www/games/gomoku（幂等）。"""
    code, _, _ = run(client, "test -d %s" % OLD_GOMOKU_DIR)
    old_exists = code == 0
    code, _, _ = run(client, "test -d %s" % NEW_GOMOKU_DIR)
    new_exists = code == 0

    if old_exists and not new_exists:
        step(client, "迁移五子棋目录",
             "mkdir -p /var/www/games && mv %s %s" % (OLD_GOMOKU_DIR, NEW_GOMOKU_DIR),
             sudo=True)
    elif new_exists:
        print("[OK] 五子棋目录已在 /var/www/games/gomoku，跳过迁移")
        if old_exists:
            step(client, "清理旧目录", "rm -rf %s" % OLD_GOMOKU_DIR, sudo=True)
    else:
        # 全新服务器：直接建目标目录
        step(client, "创建游戏目录", "mkdir -p %s" % NEW_GOMOKU_DIR, sudo=True)


def upload_target(client, name):
    local_dir, remote_dir, files = TARGETS[name]
    step(client, "创建目录 %s" % remote_dir,
         "mkdir -p %s && chown -R ubuntu:ubuntu %s" % (remote_dir, remote_dir),
         sudo=True)
    sftp = client.open_sftp()
    for fname in files:
        local = os.path.join(local_dir, fname)
        remote = remote_dir + "/" + fname
        sftp.put(local, remote)
        print("[OK] 上传 %s -> %s" % (fname, remote))

    # 首页的占位模块页，按模块 id 上传到 /var/www/home/<id>/
    if name == "home":
        for module_id, rel in MODULE_PAGES.items():
            target_dir = remote_dir + "/" + module_id
            step(client, "创建目录 %s" % target_dir,
                 "mkdir -p %s && chown -R ubuntu:ubuntu %s" % (target_dir, target_dir),
                 sudo=True)
            remote = target_dir + "/index.html"
            sftp.put(os.path.join(local_dir, rel), remote)
            print("[OK] 上传 %s -> %s" % (rel, remote))

        # 笔记模块的额外资源
        notes_dir = remote_dir + "/notes"
        for fname in NOTES_ASSETS:
            sftp.put(os.path.join(local_dir, "pages", "notes", fname), notes_dir + "/" + fname)
            print("[OK] 上传 pages/notes/%s -> %s/%s" % (fname, notes_dir, fname))
    sftp.close()


def install_nginx_conf(client):
    # 备份旧配置（幂等：每次部署生成带时间戳的备份，供回滚）
    bak = "/etc/nginx/sites-available/gomoku.bak.%s" % time.strftime("%Y%m%d%H%M%S")
    run(client, "cp /etc/nginx/sites-available/gomoku %s 2>/dev/null || true" % bak, sudo=True)

    sftp = client.open_sftp()
    with sftp.open("/tmp/site.nginx.conf", "w") as f:
        f.write(NGINX_CONF)
    sftp.close()
    step(client, "安装 nginx 站点配置",
         "mv /tmp/site.nginx.conf /etc/nginx/sites-available/%s "
         "&& ln -sf /etc/nginx/sites-available/%s /etc/nginx/sites-enabled/%s "
         "&& rm -f /etc/nginx/sites-enabled/default "
         "&& rm -f /etc/nginx/sites-enabled/gomoku" % (SITE_NAME, SITE_NAME, SITE_NAME),
         sudo=True)
    step(client, "nginx -t 校验", "nginx -t", sudo=True)
    step(client, "重载 nginx", "systemctl reload nginx || systemctl restart nginx", sudo=True)


def verify(client):
    for path in ("/", "/modules.json", "/agent/", "/agent/lesson-01.html",
                 "/games/", "/games/gomoku/", "/games/go/", "/games/xiangqi/",
                 "/games/2048/"):
        code, out, _ = run(client, "curl -s -o /dev/null -w '%%{http_code}' http://127.0.0.1%s" % path)
        print("[*] curl %-18s -> %s" % (path, out))


def main():
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    if which not in ("all", "home", "gomoku", "go", "xiangqi", "games", "g2048", "agent", "migrate"):
        print(__doc__)
        sys.exit(1)

    client = connect()
    try:
        ensure_nginx(client)
        if which in ("all", "migrate"):
            migrate_dirs(client)
        if which in ("all", "home", "gomoku", "go", "xiangqi", "games", "g2048", "agent"):
            names = (("home", "agent", "games", "gomoku", "go", "xiangqi", "g2048")
                     if which == "all" else (which,))
            for name in names:
                upload_target(client, name)
        if which in ("all", "migrate"):
            install_nginx_conf(client)
            verify(client)
    finally:
        client.close()
    print("\n[+] 部署完成")


if __name__ == "__main__":
    main()
