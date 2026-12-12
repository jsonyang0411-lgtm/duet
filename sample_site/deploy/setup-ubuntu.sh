#!/usr/bin/env bash
# Ubuntu 24.04 installer.  Existing site.env and /var/lib/sample-site data are never replaced.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
    printf '%s\n' 'Run with sudo: sudo bash sample_site/deploy/setup-ubuntu.sh' >&2
    exit 1
fi

APP_DIR=/opt/sample-site
ENV_DIR=/etc/sample-site
DATA_DIR=/var/lib/sample-site
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PACKAGE_SRC="$SRC_DIR/sample_site"

if [[ ! -f "$PACKAGE_SRC/wsgi.py" ]]; then
    printf '%s\n' 'Run this script from the repository; sample_site/wsgi.py was not found.' >&2
    exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y python3 python3-venv sqlite3

if ! id samplesite >/dev/null 2>&1; then
    useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin samplesite
fi
install -d -m 0755 "$APP_DIR" "$APP_DIR/sample_site"
install -d -m 0700 -o samplesite -g samplesite "$DATA_DIR" "$DATA_DIR/backups"
install -d -m 0700 "$ENV_DIR"

# Install code only.  No database, uploaded catalog, or existing environment file lives here.
tar --exclude='__pycache__' --exclude='*.pyc' -C "$PACKAGE_SRC" -cf - . | tar -C "$APP_DIR/sample_site" -xf -
chmod 0755 "$APP_DIR/sample_site/deploy/backup-sqlite.sh"

if [[ ! -x "$APP_DIR/.venv/bin/python" ]]; then
    python3 -m venv "$APP_DIR/.venv"
fi
"$APP_DIR/.venv/bin/python" -m pip install --upgrade pip
"$APP_DIR/.venv/bin/python" -m pip install 'gunicorn>=23,<24' 'Pillow>=10'

# Create independent secrets once, atomically and without printing them.
if [[ ! -f "$ENV_DIR/site.env" ]]; then
    umask 077
    ENV_TMP="$(mktemp "$ENV_DIR/.site.env.XXXXXX")"
    python3 - "$ENV_TMP" <<'PY'
import os
import secrets
import sys

path = sys.argv[1]
lines = [
    "SAMPLE_SITE_ADMIN_TOKEN=" + secrets.token_urlsafe(32),
    "SAMPLE_SITE_ADMIN_WEB_PASSWORD=" + secrets.token_urlsafe(32),
    "SAMPLE_SITE_DB=/var/lib/sample-site/sample_site.db",
    "SAMPLE_SITE_HOST=127.0.0.1",
    "SAMPLE_SITE_PORT=8088",
    "SAMPLE_SITE_PUBLIC_URL=https://xuan.example.com",
    "SAMPLE_SITE_TRUST_PROXY=1",
    "SAMPLE_SITE_RETENTION_DAYS=90",
    "",
]
with os.fdopen(os.open(path, os.O_WRONLY | os.O_TRUNC, 0o600), "w", encoding="utf-8") as fh:
    fh.write("\n".join(lines))
os.replace(path, "/etc/sample-site/site.env")
PY
fi
chown root:root "$ENV_DIR/site.env"
chmod 0600 "$ENV_DIR/site.env"

install -m 0644 "$PACKAGE_SRC/deploy/sample-site.service" /etc/systemd/system/sample-site.service
install -m 0644 "$PACKAGE_SRC/deploy/sample-site-backup.service" /etc/systemd/system/sample-site-backup.service
install -m 0644 "$PACKAGE_SRC/deploy/sample-site-backup.timer" /etc/systemd/system/sample-site-backup.timer
systemctl daemon-reload

cat <<'EOF'
安装完成；已有 site.env 和数据库未改动。
1. 编辑 /etc/sample-site/site.env，填 SAMPLE_SITE_PUBLIC_URL（不要查看或打印其中的密钥）。
2. 启动：systemctl enable --now sample-site sample-site-backup.timer
3. 配置 Caddy 或 nginx（模板在 /opt/sample-site/sample_site/deploy/）。
4. 用 /healthz 检查，再按 DEPLOY.md 做 4 项上线验收。
EOF
