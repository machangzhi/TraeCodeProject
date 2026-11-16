# -*- coding: utf-8 -*-
"""笔记站部署：Node 后端 + Vue 管理后台 + /notes/ 文章页 + nginx 反向代理。

用法：
    python deploy.py            # 全量部署（安装 Node/MySQL、建库、上传、systemd、nginx）
    python deploy.py backend    # 只更新后端代码并重启服务
    python deploy.py admin      # 只上传前端构建产物
    python deploy.py notes      # 只上传 /notes/ 页面与 modules.json
    python deploy.py assistant  # 只上传站长助理页面并刷新 nginx
    python deploy.py nginx      # 只重装 nginx 配置并重载
"""
import sys
import io
import os
import secrets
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
NOTES_ROOT = os.path.normpath(os.path.join(BASE_DIR, ".."))
GAME_ROOT = os.path.normpath(os.path.join(NOTES_ROOT, ".."))
SERVER_DIR = os.path.join(NOTES_ROOT, "server")
ADMIN_DIST = os.path.join(NOTES_ROOT, "admin", "dist")
HOME_DIR = os.path.join(GAME_ROOT, "home")
NOTES_PAGES = os.path.join(HOME_DIR, "pages", "notes")

REMOTE_SERVER = "/var/www/notes-server"
REMOTE_ADMIN = "/var/www/admin"
REMOTE_HOME = "/var/www/home"
REMOTE_NOTES = "/var/www/home/notes"
REMOTE_ASSISTANT = "/var/www/assistant"
ASSISTANT_DIR = os.path.join(NOTES_ROOT, "assistant")

NODE_VERSION = "v20.18.0"
NODE_DIR = "/opt/node-%s-linux-x64" % NODE_VERSION
NODE_MIRROR = "https://npmmirror.com/mirrors/node/%s/node-%s-linux-x64.tar.xz" % (
    NODE_VERSION, NODE_VERSION)

SERVICE_NAME = "notes-admin"
DB_NAME = "notes_db"
DB_USER = "notes"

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

    # 站长助理（登录后使用）
    location = /assistant {
        return 301 /assistant/;
    }

    location /assistant/ {
        alias /var/www/assistant/;
        index index.html;
        add_header Cache-Control "no-cache";
    }

    location = /modules.json {
        add_header Cache-Control "no-cache";
    }

    # 游戏资源：正则块优先于前缀块，必须显式指定 root，否则会退回站点默认 root
    location ~* ^/games/.*\\.(js|css)$ {
        root /var/www;
        expires 7d;
        add_header Cache-Control "public";
    }

    location ~* \\.(js|css)$ {
        expires 7d;
        add_header Cache-Control "public";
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


def upload_tree(client, local_dir, remote_dir, skip=("node_modules", "dist")):
    """把本地目录递归上传到远端（远端目录已存在）。"""
    sftp = client.open_sftp()
    for root, dirs, files in os.walk(local_dir):
        dirs[:] = [d for d in dirs if d not in skip]
        rel = os.path.relpath(root, local_dir).replace("\\", "/")
        target = remote_dir if rel == "." else remote_dir + "/" + rel
        try:
            sftp.stat(target)
        except IOError:
            sftp.mkdir(target)
        for fname in files:
            sftp.put(os.path.join(root, fname), target + "/" + fname)
    sftp.close()


def ensure_node(client):
    code, out, _ = run(client, "test -x /opt/node/bin/node && /opt/node/bin/node -v")
    if code == 0:
        print("[OK] Node 已安装：%s" % out)
        return
    step(client, "安装 xz/curl", "DEBIAN_FRONTEND=noninteractive apt-get install -y xz-utils curl",
         timeout=600, sudo=True)
    step(client, "下载 Node %s" % NODE_VERSION,
         "curl -fsSL %s -o /tmp/node.tar.xz" % NODE_MIRROR, timeout=600)
    step(client, "解压 Node", "tar -xJf /tmp/node.tar.xz -C /opt", timeout=600, sudo=True)
    step(client, "链接 Node", "ln -sfn %s /opt/node && ln -sf /opt/node/bin/node /usr/local/bin/node "
         "&& ln -sf /opt/node/bin/npm /usr/local/bin/npm && ln -sf /opt/node/bin/npx /usr/local/bin/npx"
         % NODE_DIR, sudo=True)
    code, out, _ = run(client, "/opt/node/bin/node -v")
    print("[OK] Node 版本：%s" % out)


def ensure_mysql(client):
    code, _, _ = run(client, "command -v mysql")
    if code != 0:
        step(client, "apt update", "apt-get update -y", timeout=600, sudo=True)
        step(client, "安装 MySQL",
             "DEBIAN_FRONTEND=noninteractive apt-get install -y mysql-server",
             timeout=900, sudo=True)
    step(client, "启动 MySQL", "systemctl enable --now mysql", sudo=True)
    code, out, _ = run(client, "mysql --version")
    print("[OK] %s" % out)


def read_env(client):
    code, out, _ = run(client, "cat %s/.env 2>/dev/null" % REMOTE_SERVER)
    env = {}
    if code == 0:
        for line in out.splitlines():
            if "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


def has_column(client, table, column):
    sftp = client.open_sftp()
    with sftp.open("/tmp/notes-check.sql", "w") as f:
        f.write("SELECT COUNT(*) FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA='%s' AND TABLE_NAME='%s' AND COLUMN_NAME='%s';\n"
                % (DB_NAME, table, column))
    sftp.close()
    _, out, _ = run(client, "sudo -n mysql -N < /tmp/notes-check.sql")
    return out.strip() not in ("", "0")


def run_sql(client, title, statements):
    sftp = client.open_sftp()
    with sftp.open("/tmp/notes-migrate.sql", "w") as f:
        f.write(statements)
    sftp.close()
    step(client, title, "mysql < /tmp/notes-migrate.sql", sudo=True)


def ensure_db(client, env):
    db_pass = env.get("DB_PASSWORD") or secrets.token_hex(16)
    sql = "\n".join([
        "CREATE DATABASE IF NOT EXISTS %s DEFAULT CHARACTER SET utf8mb4 "
        "DEFAULT COLLATE utf8mb4_unicode_ci;" % DB_NAME,
        "CREATE USER IF NOT EXISTS '%s'@'localhost' IDENTIFIED BY '%s';" % (DB_USER, db_pass),
        "ALTER USER '%s'@'localhost' IDENTIFIED BY '%s';" % (DB_USER, db_pass),
        "CREATE USER IF NOT EXISTS '%s'@'127.0.0.1' IDENTIFIED BY '%s';" % (DB_USER, db_pass),
        "ALTER USER '%s'@'127.0.0.1' IDENTIFIED BY '%s';" % (DB_USER, db_pass),
        "GRANT ALL PRIVILEGES ON %s.* TO '%s'@'localhost';" % (DB_NAME, DB_USER),
        "GRANT ALL PRIVILEGES ON %s.* TO '%s'@'127.0.0.1';" % (DB_NAME, DB_USER),
        "FLUSH PRIVILEGES;",
        "",
    ])
    sftp = client.open_sftp()
    with sftp.open("/tmp/notes-db.sql", "w") as f:
        f.write(sql)
    sftp.close()
    step(client, "创建数据库与账号", "mysql < /tmp/notes-db.sql", sudo=True)
    step(client, "执行建表脚本", "mysql < %s/sql/init.sql" % REMOTE_SERVER, sudo=True)

    # 兼容旧库：逐列检查后补齐，SQL 经文件传输执行以避开 sudo 下的引号转义
    if not has_column(client, "users", "status"):
        run_sql(client, "迁移：users 增加 status 字段",
                "ALTER TABLE %s.users ADD COLUMN status "
                "ENUM('active','frozen') NOT NULL DEFAULT 'active' AFTER role;\n" % DB_NAME)
    else:
        print("[OK] users.status 字段已存在")

    if not has_column(client, "users", "token_version"):
        run_sql(client, "迁移：users 增加 token_version 字段",
                "ALTER TABLE %s.users ADD COLUMN token_version INT UNSIGNED NOT NULL "
                "DEFAULT 0 AFTER status;\n" % DB_NAME)
    else:
        print("[OK] users.token_version 字段已存在")

    if not has_column(client, "articles", "status"):
        run_sql(client, "迁移：articles 增加 status 字段",
                "ALTER TABLE %s.articles ADD COLUMN status "
                "ENUM('draft','pending','approved','rejected') NOT NULL DEFAULT 'draft' "
                "AFTER tags;\n" % DB_NAME)
        run_sql(client, "迁移：按旧 published 回填文章状态",
                "UPDATE %s.articles SET status = IF(published = 1, 'approved', 'draft');\n" % DB_NAME)
        run_sql(client, "迁移：建立状态索引",
                "ALTER TABLE %s.articles ADD INDEX idx_status_created (status, created_at);\n" % DB_NAME)
    else:
        print("[OK] articles.status 字段已存在")

    if not has_column(client, "articles", "review_note"):
        run_sql(client, "迁移：articles 增加 review_note 字段",
                "ALTER TABLE %s.articles ADD COLUMN review_note VARCHAR(200) NOT NULL "
                "DEFAULT '' AFTER status;\n" % DB_NAME)
    else:
        print("[OK] articles.review_note 字段已存在")

    if has_column(client, "articles", "published"):
        run_sql(client, "迁移：移除旧 published 字段",
                "ALTER TABLE %s.articles DROP COLUMN published;\n" % DB_NAME)
    else:
        print("[OK] articles.published 已移除")
    return db_pass


def upload_server(client):
    step(client, "创建后端目录",
         "mkdir -p %s && chown -R ubuntu:ubuntu %s" % (REMOTE_SERVER, REMOTE_SERVER), sudo=True)
    upload_tree(client, SERVER_DIR, REMOTE_SERVER)
    print("[OK] 后端代码已上传")


def write_env(client, db_pass):
    env = read_env(client)
    jwt_secret = env.get("JWT_SECRET") or secrets.token_hex(32)
    # 模型 Key 优先取本机环境变量，其次沿用服务器上已有的值
    api_key = os.environ.get("DEEPSEEK_API_KEY") or env.get("DEEPSEEK_API_KEY") or ""
    content = [
        "PORT=3000",
        "DB_HOST=127.0.0.1",
        "DB_PORT=3306",
        "DB_USER=%s" % DB_USER,
        "DB_PASSWORD=%s" % db_pass,
        "DB_NAME=%s" % DB_NAME,
        "JWT_SECRET=%s" % jwt_secret,
    ]
    if api_key:
        content.append("DEEPSEEK_API_KEY=%s" % api_key)
        if env.get("DEEPSEEK_MODEL"):
            content.append("DEEPSEEK_MODEL=%s" % env["DEEPSEEK_MODEL"])
        if env.get("DEEPSEEK_BASE_URL"):
            content.append("DEEPSEEK_BASE_URL=%s" % env["DEEPSEEK_BASE_URL"])
    content.append("")
    text = "\n".join(content)
    sftp = client.open_sftp()
    with sftp.open(REMOTE_SERVER + "/.env.tmp", "w") as f:
        f.write(text)
    sftp.close()
    step(client, "写入环境变量",
         "mv %s/.env.tmp %s/.env && chmod 600 %s/.env && chown ubuntu:ubuntu %s/.env"
         % (REMOTE_SERVER, REMOTE_SERVER, REMOTE_SERVER, REMOTE_SERVER), sudo=True)


def install_deps(client):
    step(client, "安装后端依赖",
         "cd %s && PATH=/opt/node/bin:$PATH /opt/node/bin/npm install --omit=dev "
         "--no-audit --no-fund --registry=https://registry.npmmirror.com" % REMOTE_SERVER,
         timeout=600)


def install_service(client):
    unit = """[Unit]
Description=Notes admin API
After=network.target mysql.service

[Service]
Type=simple
User=ubuntu
WorkingDirectory=%s
EnvironmentFile=%s/.env
ExecStart=/opt/node/bin/node src/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
""" % (REMOTE_SERVER, REMOTE_SERVER)

    sftp = client.open_sftp()
    with sftp.open("/tmp/notes-admin.service", "w") as f:
        f.write(unit)
    sftp.close()
    step(client, "安装 systemd 服务",
         "mv /tmp/notes-admin.service /etc/systemd/system/%s.service" % SERVICE_NAME, sudo=True)
    step(client, "启动服务",
         "systemctl daemon-reload && systemctl enable %s && systemctl restart %s"
         % (SERVICE_NAME, SERVICE_NAME), sudo=True)

    # 等服务真正监听后再检查（避免 restart 后立刻探测造成误判）
    deadline = time.time() + 20
    code, out, _ = 1, "", ""
    while time.time() < deadline:
        code, out, _ = run(client, "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/health")
        if out == "200":
            break
        time.sleep(1)

    if out != "200":
        code, logs, _ = run(client, "journalctl -u %s -n 30 --no-pager" % SERVICE_NAME, sudo=True)
        print("[FAIL] 后端未就绪\n%s" % logs)
        sys.exit(1)
    print("[OK] 后端健康检查通过")


def upload_admin(client):
    step(client, "重建后台目录",
         "rm -rf %s && mkdir -p %s && chown -R ubuntu:ubuntu %s"
         % (REMOTE_ADMIN, REMOTE_ADMIN, REMOTE_ADMIN), sudo=True)
    upload_tree(client, ADMIN_DIST, REMOTE_ADMIN, skip=())
    print("[OK] 后台前端已上传")


def upload_assistant(client):
    step(client, "重建助理目录",
         "rm -rf %s && mkdir -p %s && chown -R ubuntu:ubuntu %s"
         % (REMOTE_ASSISTANT, REMOTE_ASSISTANT, REMOTE_ASSISTANT), sudo=True)
    upload_tree(client, ASSISTANT_DIR, REMOTE_ASSISTANT, skip=())
    print("[OK] 站长助理页面已上传")


def upload_notes(client):
    step(client, "创建笔记目录",
         "mkdir -p %s && chown -R ubuntu:ubuntu %s" % (REMOTE_NOTES, REMOTE_NOTES), sudo=True)
    sftp = client.open_sftp()
    for fname in ("index.html", "article.html", "notes.css", "notes.js", "article.js"):
        sftp.put(os.path.join(NOTES_PAGES, fname), REMOTE_NOTES + "/" + fname)
        print("[OK] 上传 %s -> %s/%s" % (fname, REMOTE_NOTES, fname))
    sftp.put(os.path.join(HOME_DIR, "modules.json"), REMOTE_HOME + "/modules.json")
    sftp.close()
    print("[OK] 上传 modules.json")


def install_nginx(client):
    bak = "/etc/nginx/sites-available/home.bak.%s" % time.strftime("%Y%m%d%H%M%S")
    run(client, "cp /etc/nginx/sites-available/home %s 2>/dev/null || true" % bak, sudo=True)

    sftp = client.open_sftp()
    with sftp.open("/tmp/site.nginx.conf", "w") as f:
        f.write(NGINX_CONF)
    sftp.close()
    step(client, "安装 nginx 站点配置",
         "mv /tmp/site.nginx.conf /etc/nginx/sites-available/home "
         "&& ln -sf /etc/nginx/sites-available/home /etc/nginx/sites-enabled/home "
         "&& rm -f /etc/nginx/sites-enabled/default "
         "&& rm -f /etc/nginx/sites-enabled/gomoku", sudo=True)
    step(client, "nginx -t 校验", "nginx -t", sudo=True)
    step(client, "重载 nginx", "systemctl reload nginx || systemctl restart nginx", sudo=True)


def verify(client):
    checks = [
        ("GET", "/notes/"),
        ("GET", "/notes/article.html"),
        ("GET", "/admin/"),
        ("GET", "/assistant/"),
        ("GET", "/api/health"),
    ]
    for method, path in checks:
        code, out, _ = run(
            client, "curl -s -o /dev/null -w '%%{http_code}' -X %s http://127.0.0.1%s" % (method, path))
        print("[*] %-5s %-22s -> %s" % (method, path, out))
    code, out, _ = run(
        client, "curl -s -X POST http://127.0.0.1/api/auth/login "
        "-H 'Content-Type: application/json' -d '{\"username\":\"nobody\",\"password\":\"x\"}'")
    print("[*] POST /api/auth/login -> %s" % out[:160])
    code, out, _ = run(
        client, "curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1/api/assistant/chat "
        "-H 'Content-Type: application/json' -d '{\"sessionId\":\"x\",\"message\":\"hi\"}'")
    print("[*] POST /api/assistant/chat（未登录）-> %s（应为 401）" % out)


def main():
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    if which not in ("all", "backend", "admin", "notes", "assistant", "nginx"):
        print(__doc__)
        sys.exit(1)

    client = connect()
    try:
        if which == "all":
            ensure_node(client)
            ensure_mysql(client)
            upload_server(client)
            db_pass = ensure_db(client, read_env(client))
            write_env(client, db_pass)
            install_deps(client)
            install_service(client)
            upload_admin(client)
            upload_notes(client)
            upload_assistant(client)
            install_nginx(client)
            verify(client)
        elif which == "backend":
            upload_server(client)
            write_env(client, read_env(client).get("DB_PASSWORD") or secrets.token_hex(16))
            install_deps(client)
            step(client, "重启服务", "systemctl restart %s" % SERVICE_NAME, sudo=True)
            verify(client)
        elif which == "admin":
            upload_admin(client)
            verify(client)
        elif which == "notes":
            upload_notes(client)
            verify(client)
        elif which == "assistant":
            upload_assistant(client)
            install_nginx(client)
            verify(client)
        elif which == "nginx":
            install_nginx(client)
            verify(client)
    finally:
        client.close()
    print("\n[+] 部署完成")


if __name__ == "__main__":
    main()
