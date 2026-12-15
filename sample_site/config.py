"""Configuration, read from environment variables only (never from the repo)."""

import os
import re
import time
from dataclasses import dataclass, field
from typing import Callable, Mapping, Optional, Tuple

TOKEN_RE = re.compile(r"^[\x21-\x7e]{32,512}$")
# Example values shipped in the repo; a server must never run with them.
PLACEHOLDER_TOKENS = frozenset([
    "put-a-long-random-token-here-at-least-32-characters",
])
MIN_DISTINCT_TOKEN_CHARS = 8


def token_problem(token):
    """Why an admin token cannot be used, or "" when it is fine."""
    if not isinstance(token, str) or not TOKEN_RE.match(token):
        return "未设置、少于 32 个字符或含有空格等字符"
    if token in PLACEHOLDER_TOKENS or "put-a-long-random-token" in token:
        return "还是示例文件里的占位口令"
    if len(set(token)) < MIN_DISTINCT_TOKEN_CHARS:
        return "太简单（不同的字符少于 %d 个）" % MIN_DISTINCT_TOKEN_CHARS
    return ""


MOUNT_URL = re.compile(r"^(https?)://([A-Za-z0-9.\-]+(?::\d{1,5})?)((?:/[A-Za-z0-9._~\-]+)+)$", re.I)


class ConfigError(ValueError):
    """A configuration value is missing or invalid (message is for the operator)."""


@dataclass
class Config:
    admin_token: str
    db_path: str = "./data/sample_site.db"
    host: str = "127.0.0.1"
    port: int = 8080
    public_url: str = ""
    # The site as it is also served under a path of another site's domain, whose reverse proxy passes the path on
    # unchanged: "https://form.example.com/yang".  Empty: served at its own root only.
    mount_url: str = ""
    retention_days: int = 90
    trust_proxy: bool = False
    brand: str = "ACE7CN"
    # Injected clock (tests move time forward); seconds since the epoch.
    clock: Callable[[], float] = field(default=time.time, repr=False)
    # Rate limits as (max events, window seconds), per client IP.
    rate_page: Tuple[int, int] = (300, 300)
    rate_asset: Tuple[int, int] = (3000, 300)
    rate_post: Tuple[int, int] = (30, 600)
    rate_admin_fail: Tuple[int, int] = (10, 60)
    # Body caps in bytes.
    max_form_bytes: int = 32 * 1024
    max_catalog_bytes: int = 2 * 1024 * 1024
    max_image_bytes: int = 400 * 1024
    max_admin_json_bytes: int = 64 * 1024
    # Purge job interval (seconds); the job also runs lazily on requests.
    purge_interval: int = 3600
    # A request body must arrive within this many seconds in total (else 408).
    body_deadline: float = 10.0
    # Submissions per client (IP, IPv6 /64) per general link: (count, seconds).
    general_per_client: Tuple[int, int] = (3, 86400)
    # Optional independent password for the internal web UI; the API token is the fallback.
    admin_web_password: str = ""

    def __repr__(self):  # never print the admin token
        return "Config(db_path=%r, host=%r, port=%r, public_url=%r)" % (
            self.db_path, self.host, self.port, self.public_url)

    def validate(self):
        """Raise ConfigError when a value cannot be used."""
        problem = token_problem(self.admin_token)
        if problem:
            raise ConfigError(
                "管理口令（SAMPLE_SITE_ADMIN_TOKEN_FILE 或 SAMPLE_SITE_ADMIN_TOKEN）%s，拒绝启动。可以用 "
                "`python3 -c \"import secrets; print(secrets.token_urlsafe(32))\"` 生成一个。" % problem)
        url = (self.public_url or "").strip()
        if url:
            if not re.match(r"^https?://[A-Za-z0-9.\-]+(:\d{1,5})?(/[A-Za-z0-9._~\-/]*)?$", url):
                raise ConfigError("SAMPLE_SITE_PUBLIC_URL 格式不对，应当像 https://xuan.example.com")
            self.public_url = url.rstrip("/")
        mount = (self.mount_url or "").strip().rstrip("/")
        if mount and not MOUNT_URL.match(mount):
            raise ConfigError("SAMPLE_SITE_MOUNT_URL 格式不对，应当像 https://form.example.com/yang（域名后面要带路径）")
        self.mount_url = mount
        if not (1 <= int(self.retention_days) <= 3650):
            raise ConfigError("SAMPLE_SITE_RETENTION_DAYS 要在 1 到 3650 之间")
        if not (0 <= int(self.port) <= 65535):
            raise ConfigError("SAMPLE_SITE_PORT 不是有效的端口")
        brand = (self.brand or "").strip()
        if not brand or len(brand) > 30 or any(ord(c) < 32 or ord(c) == 127 for c in brand):
            raise ConfigError("SAMPLE_SITE_BRAND 要是 1 到 30 个字符")
        self.brand = brand
        if self.admin_web_password and len(self.admin_web_password) < 8:
            raise ConfigError("SAMPLE_SITE_ADMIN_WEB_PASSWORD 至少 8 个字符")
        return self

    @property
    def https(self):
        return self.public_url.startswith("https://")

    def mount(self):
        """``mount_url`` in parts: (path "/yang", host in lower case, is it https); ("", "", False) without one."""
        found = MOUNT_URL.match((self.mount_url or "").strip().rstrip("/"))
        if not found:
            return "", "", False
        return found.group(3), found.group(2).lower(), found.group(1).lower() == "https"

    @classmethod
    def from_env(cls, env: Optional[Mapping[str, str]] = None):
        """Build a Config from environment variables (see DEPLOY.md)."""
        env = os.environ if env is None else env
        token = (env.get("SAMPLE_SITE_ADMIN_TOKEN") or "").strip()
        token_file = (env.get("SAMPLE_SITE_ADMIN_TOKEN_FILE") or "").strip()
        if not token and token_file:
            try:
                with open(token_file, "r", encoding="utf-8") as fh:
                    token = fh.read().strip()
            except OSError as exc:
                raise ConfigError("读不了 SAMPLE_SITE_ADMIN_TOKEN_FILE 指向的文件（%s）" % exc.__class__.__name__)

        def _int(name, default):
            raw = (env.get(name) or "").strip()
            if not raw:
                return default
            try:
                return int(raw)
            except ValueError:
                raise ConfigError("%s 要是整数" % name)

        def _bool(name):
            raw = (env.get(name) or "").strip().lower()
            if raw in ("", "0", "false", "no", "off"):
                return False
            if raw in ("1", "true", "yes", "on"):
                return True
            raise ConfigError("%s 只能是 0 或 1" % name)

        def _rate(name, default):
            # "COUNT/SECONDS".  Behind a port mapping or NAT every visitor has the gateway's address: the limits "per
            # client" are then the whole site's, and the defaults (one visitor's) turn real visitors away.
            raw = (env.get(name) or "").strip()
            if not raw:
                return default
            found = re.match(r"^(\d{1,9})/(\d{1,9})$", raw)
            if not found or not int(found.group(1)) or not int(found.group(2)):
                raise ConfigError("%s 要写成 次数/秒数，如 3000/300" % name)
            return int(found.group(1)), int(found.group(2))

        web_password = (env.get("SAMPLE_SITE_ADMIN_WEB_PASSWORD") or "").strip()
        web_file = (env.get("SAMPLE_SITE_ADMIN_WEB_PASSWORD_FILE") or "").strip()
        if not web_password and web_file:
            try:
                with open(web_file, "r", encoding="utf-8") as fh:
                    web_password = fh.read().strip()
            except OSError as exc:
                raise ConfigError("读不了 SAMPLE_SITE_ADMIN_WEB_PASSWORD_FILE 指向的文件（%s）" % exc.__class__.__name__)
        cfg = cls(
            admin_token=token,
            db_path=(env.get("SAMPLE_SITE_DB") or "").strip() or "./data/sample_site.db",
            host=(env.get("SAMPLE_SITE_HOST") or "").strip() or "127.0.0.1",
            port=_int("SAMPLE_SITE_PORT", 8080),
            public_url=(env.get("SAMPLE_SITE_PUBLIC_URL") or "").strip(),
            mount_url=(env.get("SAMPLE_SITE_MOUNT_URL") or "").strip(),
            retention_days=_int("SAMPLE_SITE_RETENTION_DAYS", 90),
            trust_proxy=_bool("SAMPLE_SITE_TRUST_PROXY"),
            brand=(env.get("SAMPLE_SITE_BRAND") or "").strip() or "ACE7CN",
            admin_web_password=web_password,
            rate_page=_rate("SAMPLE_SITE_RATE_PAGE", cls.rate_page),
            rate_asset=_rate("SAMPLE_SITE_RATE_ASSET", cls.rate_asset),
            rate_post=_rate("SAMPLE_SITE_RATE_POST", cls.rate_post),
            general_per_client=_rate("SAMPLE_SITE_GENERAL_PER_CLIENT", cls.general_per_client),
        )
        return cfg.validate()
