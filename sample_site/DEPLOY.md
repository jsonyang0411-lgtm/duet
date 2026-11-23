# 选款网站部署说明

给部署的同事看：照着做就能把网站放到公网上。整份程序只有这一个文件夹，不需要仓库里别的东西。

## 1. 这是什么

达人（博主）打开运营发给她的专属链接，在手机上挑样品帽子（款式、颜色、尺码），填收货信息，提交。

```
达人的手机 ──HTTPS──▶ 选款网站（这台服务器） ◀──HTTPS── 运营的 Mac（定时来取）
```

- 网站只等别人来访问，**从不主动连接任何地方**：运营的 Mac 在内网里，由 Mac 定时来网站取新提交的选款（管理接口，要管理口令）。
- 商品目录、图片、专属链接都由 Mac 通过管理接口放上来，服务器上不用手动维护。
- 数据都在一个 SQLite 文件里（里面有达人的收货地址和手机号，按敏感数据对待）。Mac 取走并确认存好以后，网站上的这份只留省市和手机尾号 4 位（不留名字、区县、街道）；超过保留天数（默认 90 天）还没处理的也会自动清成这样。**这只管网站自己的数据库文件**：清理以前做的备份里还是完整的（见第 10 节）。
- 达人自己再打开链接，页面上也只显示「尾号 0000 · 浙江省杭州市」这样的一行；改选款时手机号和详细地址要她再填一次（链接可能被转发）。

## 2. 需要什么

- 一台 Linux 服务器（1 核 1G 足够），Python 3.9 或更新版本，**或者** Docker。
- 不用装任何 Python 包（只用标准库）。磁盘约 50 MB。
- 入站：80 和 443 端口（给 HTTPS）。出站：不需要（Caddy 申请证书时要访问 Let's Encrypt）。
- 一个域名，最好是公司已有备案域名下的子域名，比如 `xuan.公司域名.com`（原因见第 6 节）。

## 3. 设置（环境变量）

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `SAMPLE_SITE_ADMIN_TOKEN_FILE` | 是（推荐，或用下一项） | — | 放管理口令的文件（只有运行网站的用户能读） |
| `SAMPLE_SITE_ADMIN_TOKEN` | | — | 直接写口令（不推荐：进程环境里谁都容易看到）。两项都填时用这一项 |
| `SAMPLE_SITE_PUBLIC_URL` | **要填** | 按请求的域名拼 | 网站的公网地址，如 `https://xuan.example.com`。填了 https 才发 HSTS、链接才一定是 https |
| `SAMPLE_SITE_DB` | | `./data/sample_site.db` | 数据库文件（自动建，权限 600） |
| `SAMPLE_SITE_HOST` | | `127.0.0.1` | 监听地址。前面有 Caddy/nginx 时保持默认 |
| `SAMPLE_SITE_PORT` | | `8080` | 监听端口 |
| `SAMPLE_SITE_TRUST_PROXY` | | `0` | 前面有反向代理时设 `1`：只有从本机 / 内网地址（就是反向代理）来的请求，才认它带的 X-Forwarded-For 等（用来限流） |
| `SAMPLE_SITE_RETENTION_DAYS` | | `90` | 收货信息最多保留几天 |
| `SAMPLE_SITE_BRAND` | | `ACE7CN` | 页面顶上的品牌名 |

管理口令至少 32 个字符、不能有空格、至少 8 种不同的字符；示例文件里的占位写法和 `xxxx…`、`abcabc…` 这种都会被拒绝，网站不启动。生成一个：

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
```

## 4. 启动方式 A：直接用 Python（systemd）

```bash
sudo useradd --system --home /opt/sample_site --shell /usr/sbin/nologin samplesite
sudo cp -r sample_site /opt/sample_site          # 只拷这个文件夹
sudo mkdir -p /opt/sample_site/data && sudo chown samplesite: /opt/sample_site/data && sudo chmod 700 /opt/sample_site/data
# 管理口令放在单独的文件里
sudo mkdir -p /etc/sample_site
python3 -c "import secrets; print(secrets.token_urlsafe(32))" | sudo tee /etc/sample_site/admin_token >/dev/null
sudo chown root:samplesite /etc/sample_site/admin_token && sudo chmod 640 /etc/sample_site/admin_token
sudo cp /opt/sample_site/site.env.example /etc/sample_site.env
sudo chmod 600 /etc/sample_site.env && sudo nano /etc/sample_site.env   # 填公网地址；口令那一行留空
```

`/etc/systemd/system/sample_site.service`：

```ini
[Unit]
Description=ACE7CN sample picking site
After=network.target

[Service]
User=samplesite
Group=samplesite
WorkingDirectory=/opt/sample_site
EnvironmentFile=/etc/sample_site.env
Environment=SAMPLE_SITE_TRUST_PROXY=1
ExecStart=/usr/bin/python3 /opt/sample_site/app.py
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/opt/sample_site/data

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now sample_site
sudo journalctl -u sample_site -f      # 看到 "sample site listening on http://127.0.0.1:8080" 就好了
```

本机试跑（不装服务）：`cd sample_site && SAMPLE_SITE_ADMIN_TOKEN_FILE=/path/to/token python3 app.py`。

想用 gunicorn / waitress 也可以（不是必须）：在文件夹里 `gunicorn -w 2 -b 127.0.0.1:8080 wsgi:application`。**不要**打开它们的访问日志（`--access-logfile`），见第 9 节。

## 5. 启动方式 B：Docker

```bash
cd sample_site
cp docker-compose.example.yml docker-compose.yml
cp Caddyfile.example Caddyfile            # 把里面的 xuan.example.com 换成你的域名，别的不动
cp site.env.example site.env && chmod 600 site.env   # 填 https 公网地址；口令那两行不用管
python3 -c "import secrets; print(secrets.token_urlsafe(32))" > admin_token.txt
sudo chown 10001 admin_token.txt && sudo chmod 400 admin_token.txt   # 容器里运行网站的用户是 10001
docker compose up -d --build
docker compose logs -f site
```

这样起来的是网站 + Caddy（自动申请和续期 HTTPS 证书）。口令以 Docker secret 的方式给到容器（`/run/secrets/admin_token`），不进镜像、不进环境变量。数据在 Docker 卷 `site-data` 里（容器内 `/data/sample_site.db`），容器以非 root 用户运行；两个容器的日志都按 10 MB × 3 个文件轮换。

只要网站、自己配反向代理时：`docker build -t sample-site . && docker run -d --restart unless-stopped --env-file site.env -e SAMPLE_SITE_TRUST_PROXY=1 -e SAMPLE_SITE_ADMIN_TOKEN_FILE=/run/secrets/admin_token -v "$PWD/admin_token.txt:/run/secrets/admin_token:ro" -v sample-site-data:/data -p 127.0.0.1:8080:8080 --log-opt max-size=10m --log-opt max-file=3 sample-site`。

## 6. 域名和 HTTPS（重要）

- **必须 HTTPS**，并且填好 `SAMPLE_SITE_PUBLIC_URL`。网站自己只说 HTTP，前面放 Caddy（最省事，自动证书）或 nginx。
- **反向代理的这几项设置要留着**：
  - 先把整个请求收完再交给网站、收请求最多等 10 秒（Caddy 例子里的 `servers { timeouts … }` 和 `request_buffers`；nginx 的 `proxy_request_buffering on`、`client_body_timeout`、`client_header_timeout`）。去掉的话，有人故意很慢很慢地发数据，就能占满网站的处理线程，正常的达人打不开页面。网站自己也会在 10 秒内收不完时回 408，但前面挡住最稳。
  - 不记访问日志、错误日志不带请求地址（Caddy 例子里的 `log default { exclude … }`、站点里不加 `log`；nginx 的 `access_log off`）：链接里有达人的专属口令。
- nginx 的写法：

  ```nginx
  server {
      listen 443 ssl http2;
      server_name xuan.example.com;
      ssl_certificate     /etc/ssl/xuan/fullchain.pem;
      ssl_certificate_key /etc/ssl/xuan/privkey.pem;
      access_log off;                 # 链接里有达人的专属口令，不要记访问日志
      error_log /var/log/nginx/xuan-error.log crit;   # 低于 crit 的错误行会带上请求地址
      client_max_body_size 3m;
      client_body_timeout 10s;
      client_header_timeout 10s;
      location / {
          proxy_request_buffering on;  # 收完整个请求再交给网站
          proxy_pass http://127.0.0.1:8080;
          proxy_set_header Host $host;
          proxy_set_header X-Forwarded-For $remote_addr;
          proxy_set_header X-Forwarded-Proto $scheme;
      }
  }
  server { listen 80; server_name xuan.example.com; return 301 https://$host$request_uri; }
  ```

- **服务器在中国大陆**：域名必须先完成 ICP 备案，否则云厂商会直接拦掉。最简单的是用公司已经备案的域名开一个子域名（如 `xuan.公司域名.com`），子域名不用另外备案。
  备案是挂在云厂商（接入商）上的：服务器要是开在另一家云，一般要先在那一家做「接入备案」（新增接入，几天到几周），没做完以前那一家照样会拦。最省事的是服务器就开在域名备案的那一家（拿不准就在那家云的备案页面里查一下这个域名）。
- **大陆的服务器上 Docker 拉不到镜像**（Docker Hub 在大陆常常连不上，`docker compose up -d --build` 卡在拉 `python:3.12-slim` 或 `caddy:2`）：给 Docker 配上云厂商自己的镜像加速地址再试；或者不用 Docker，走第 4 节的方式 A（系统自带的 Python 3.9+ 和 systemd，什么都不用下载），前面用发行版自带的 nginx（上面那一段写法），证书用云厂商免费的证书或 certbot / acme.sh。
- **微信内置浏览器**：没备案的、新注册的、被投诉或被标记过的域名，在微信里打开会被拦或弹「非官方网页」提示，达人很可能就不点了。所以：
  - 用备案过的老域名（公司主域名的子域名最好）；
  - 不要经过别的域名跳转（不用短链接、不套第三方跳转）；
  - **正式发给达人前，自己先在微信里把链接发给同事点开试一下**，能直接打开、没有警告页再用。
- **服务器在香港等境外**：不用备案，但大陆访问慢一些，也更容易碰到微信的拦截提示，不推荐。

## 7. 检查是否正常

```bash
curl https://xuan.example.com/healthz                       # 回 ok
curl -H "Authorization: Bearer $(sudo cat /etc/sample_site/admin_token)" https://xuan.example.com/admin/api/status
# 回 {"ok": true, "catalog": {...}, "links": {...}, "submissions": {...}, ...}
```

打开 `https://xuan.example.com/` 应该只看到一句「请使用运营发给您的专属链接」。

## 8. 部署好以后交给运营的

1. 网站的公网地址（如 `https://xuan.example.com`）；
2. 管理口令。

**口令走私聊（当面、加密通讯或口头），不要发在群里、邮件里或文档里。** 两位运营各自把它写进自己 Mac 的配置（怎么写、之后怎么用：仓库根目录的 `sample-site.md`；两个人共用一个网站时各自在配置里写不同的 `owner`）。

## 9. 日志和隐私

- 网站自己的日志不写收货人、电话、地址、抖音号，也不写链接里的口令（写成 `/s/…`），不写访客 IP。网站处理请求时也不带着进程的环境变量（管理口令不会出现在请求里）。
- 反向代理的日志会把完整链接（含口令）写进去：照第 6 节的写法关掉（Caddy 不加站点的 `log`、保留全局的 `exclude`；nginx `access_log off`、error_log 用 `crit`）。
- Docker 的日志按第 5 节的例子轮换，不会一直变大。
- 数据库文件里有收货信息，权限是 600，只给运行网站的用户读。Mac 确认以后，网站会把数据库文件和它旁边的 `-wal` 文件里的旧内容一起清掉。

## 10. 备份

整个网站的数据就是那一个 SQLite 文件。

```bash
# 不停服务也能安全备份（需要 sqlite3 命令；Debian/Ubuntu: apt install sqlite3）
sqlite3 /opt/sample_site/data/sample_site.db ".backup '/root/backup/sample_site-$(date +%F).db'"
# Docker：docker compose stop site，再拷卷里的 sample_site.db，再 start
```

**备份里是做备份那一刻的完整数据**：那时还没被 Mac 取走确认的选款，备份里就有达人的完整姓名、手机号和地址，网站之后清掉了，备份里也不会跟着清。所以：

- 备份放在只有管理员能读的地方；
- **备份最多留 7 天，更早的删掉**（例如每天备份的那条命令后面加 `find /root/backup -name 'sample_site-*.db' -mtime +7 -delete`）；
- 不备份也行：Mac 那边取走以后就有完整记录了，网站上的只是暂存。

## 11. 换管理口令

1. 生成新口令（第 3 节的命令），写进口令文件（`/etc/sample_site/admin_token` 或 Docker 的 `admin_token.txt`）；
2. 重启：`sudo systemctl restart sample_site` 或 `docker compose up -d --force-recreate site`；
3. 把新口令私聊给两位运营，让他们改进各自 Mac 的配置。

旧口令在重启那一刻就失效。达人手里的专属链接不受影响。

## 12. 升级

用新的 `sample_site` 文件夹覆盖程序文件（`data/` 目录不要动），然后重启服务（Docker 是 `docker compose up -d --build`）。数据库会自动沿用（旧的数据库也会自动补上新加的列）。

2026-11-18 的版本：目录里每款可以多几张图（商品主图、模特图，`images`），页面上一款一组能左右划的图。**先升级网站，再让运营更新 Mac**：
旧网站收到新 Mac 传的目录不会出错，只是不显示这些图（它们传上来又被当成没人用的图清掉，Mac 每次刷新目录都会再传一遍）；
新网站收到旧 Mac 的目录和以前一样。页面的样式和脚本文件地址带版本号，升级以后达人打开就是新的，不用清缓存。

2026-11-19 的版本：照货盘上架的目录（Mac 的 `catalog.source: huopan`）每款带货盘图上的序号（`no`），上新图的款带分组
（`group`）；页面上每款写「货盘 05」、上新的另成一组，顶上有一个按序号或款名找款的框（多两个文件 `static/huopan.css`、
`static/huopan.js`，只有这样的目录的页面才用）。**同样先升级网站，再让运营换来源**：旧网站收到这样的目录不会出错，
只是不显示序号和框；别的目录的页面和以前一个字节都不差。
