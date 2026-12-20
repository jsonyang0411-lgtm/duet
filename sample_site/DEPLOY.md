# 选款站部署与恢复

[站点与接口](README.md) · [Ubuntu 安装脚本](deploy/setup-ubuntu.sh) · [服务配置](deploy/sample-site.service)

## 1. 选择部署方式

生产推荐 Ubuntu 24.04。按第 2–4 节安装后接第 6 节。使用 Docker 时看第 3、5、6 节。首次生成凭据、上线、重启和恢复生产数据前须取得授权。

| 方式 | 上游地址 | 数据位置 |
| --- | --- | --- |
| Ubuntu | `127.0.0.1:8088` | `/var/lib/sample-site/sample_site.db` |
| Docker Compose | `site:8080`，仅容器网络 | `site-data` 卷的 `/data/sample_site.db` |

## 2. 安装 Ubuntu 服务

在仓库根目录运行 `sudo bash sample_site/deploy/setup-ubuntu.sh`。脚本安装程序到 `/opt/sample-site/sample_site`，创建 `samplesite` 用户，保留已有数据库和配置。Gunicorn 使用单进程、4 线程，SQLite 写入和后台临时对图依赖单进程。

## 3. 配置地址和凭据

- Ubuntu 编辑 `/etc/sample-site/site.env`，设 `SAMPLE_SITE_PUBLIC_URL` 为实际 HTTPS 地址。配置归 root，权限 0600。首次安装缺少该文件时，脚本会生成 API 令牌和独立的后台登录口令。
- 手工配置参考 [site.env.example](site.env.example)。API 令牌可从 `SAMPLE_SITE_ADMIN_TOKEN_FILE` 指向的受限文件读取。登录 `/admin` 使用 `SAMPLE_SITE_ADMIN_WEB_PASSWORD`。不要把口令、完整链接或收件信息写进仓库、群聊和日志。

## 4. 启动 Ubuntu 服务

```sh
sudo systemctl enable --now sample-site sample-site-backup.timer
sudo systemctl status sample-site --no-pager
curl http://127.0.0.1:8088/healthz
```

本机应返回 `ok`。升级前先备份，更新程序后在获准窗口重启服务，确认站点正常再同步目录。

## 5. Docker 备选

在 `sample_site/` 下按 [Compose 示例](docker-compose.example.yml) 准备 `docker-compose.yml`、`Caddyfile`、`site.env` 和 `admin_token.txt`。令牌文件归 UID 10001，权限 0400。保留数据卷，配置好域名后运行 `docker compose up -d --build`。

当前 [Dockerfile](Dockerfile) 未安装 Pillow。需要后台以图找款时优先选 Ubuntu。容器部署另行安排卷内数据库的热备。

## 6. 配置 HTTPS

域名指向服务器，开放 80 和 443。Ubuntu 选 [Caddy](deploy/Caddyfile.template) 或 [nginx](deploy/nginx.conf.template)，替换域名和证书配置，保留 16 MB 请求上限、转发协议头和后台禁缓存设置。Docker 使用 [容器版 Caddyfile](Caddyfile.example)，保留全局与站点两段配置，该示例上限为 3 MB。

选款链接含令牌。关闭完整请求地址的访问日志，避免代理错误日志记录链接。检查公网 `/healthz` 和手机微信打开效果。裸 HTTP 仅用于临时联调。

## 7. 对接 Windows 助手

1. 将 API 令牌安全写入 `%USERPROFILE%\.claude-relay\sample-site.token`，只允许当前用户读取。向同目录 `config.json` 合并下列字段，替换域名、用户名和运营方标识，保留原有平台、图库和审批设置。

```json
{
  "sample_site": {
    "url": "https://xuan.example.com",
    "token_file": "C:/Users/<用户名>/.claude-relay/sample-site.token",
    "owner": "main",
    "catalog": {"source": "full"}
  },
  "agent": {"site_poll_minutes": 0}
}
```

2. 准备已同步的 `kb/products.json` 和完整的帽子图库。在仓库根目录运行 `python -X utf8 tools\claude_relay\sample_site.py catalog --dry-run`，核对款数、颜色图、双平台映射和独享款排除。
3. 获批后去掉 `--dry-run` 上传图片、全量目录和视觉索引。首次接入先保持轮询关闭，确认同步后再将 `agent.site_poll_minutes` 设为 `3` 并按授权重启助手。已有站点沿用原轮询配置。

## 8. 上线前 4 项验收

用虚构资料、测试账号和隔离环境。下列数量按默认 `agent.site_tiers`，有自定义时以实际配置为准。

- [ ] C 档链接最多选 5 顶，分组与搜索正常，页面不露内部编码。
- [ ] A 档链接上限值为 99，页面只显示已选数量，能看到对应款式。超过默认 5 顶自动发送上限的链接先交店主审批。
- [ ] 后台能搜索、以图找款并生成链接，测试图能看到相似款对比。
- [ ] 提交后检查一次轮询内能否拉回、店主是否收到寄样与通知确认卡、处理完成后网站收件信息是否脱敏。

## 9. 备份与恢复

Ubuntu 用 [定时器](deploy/sample-site-backup.timer) 每天执行 [SQLite 热备](deploy/backup-sqlite.sh)。用 `sudo systemctl list-timers sample-site-backup.timer` 查计划，备份放在 `/var/lib/sample-site/backups/`，脚本按 14 天清理。备份可能含完整收件信息，目录权限 0700，文件 0600。

恢复前在隔离目录验证备份并核对最新提交。获准后停写，保留原库及其 `-wal`、`-shm` 文件，避免与还原库混用。将核实过的备份恢复到对应数据位置。Ubuntu 下数据库归 `samplesite:samplesite`，权限 0600。启动后核对健康状态、目录版本和未确认的选款单，避免重复建单。
