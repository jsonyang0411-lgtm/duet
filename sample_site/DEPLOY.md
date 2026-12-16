# 选款网站部署说明

给部署的同事看：照着做就能把网站放到公网上。整份程序只有这一个文件夹，不需要仓库里别的东西。

## 0. Ubuntu 24.04 生产部署（P4 推荐）

目标规格：4 vCPU / 8 GiB / 80 GiB，无 GPU。生产进程固定为 **gunicorn 单进程、4 线程**，不能用多 worker：SQLite 写入要串行，`/admin/compare` 的临时对比内容也只留在当前进程。

### 0.1 首次安装

在仓库根目录执行：

```bash
sudo bash sample_site/deploy/setup-ubuntu.sh
```

脚本会安装 Python venv、gunicorn 和 sqlite3，创建 `samplesite` 系统用户，并把程序放到 `/opt/sample-site/sample_site`。它**不会覆盖**已有数据库或 `/etc/sample-site/site.env`。

- 数据：`/var/lib/sample-site/`，目录 0700，数据库由服务以 0600 权限创建。
- 配置：`/etc/sample-site/site.env`，root 所有、0600。首次安装时生成独立的随机 32 字节管理 Token 和后台登录口令，二者都从安全随机数生成，**脚本不打印明文**。
- 服务只监听 `127.0.0.1:8088`，公网入口由 Caddy 或 nginx 提供。

编辑 `SAMPLE_SITE_PUBLIC_URL` 后启动：

```bash
sudo nano /etc/sample-site/site.env       # 只改公网地址，不把文件内容贴到聊天或文档里
sudo systemctl enable --now sample-site sample-site-backup.timer
sudo systemctl status sample-site --no-pager
curl http://127.0.0.1:8088/healthz        # 应回 ok
```

部署模板位于 `sample_site/deploy/`：

| 文件 | 用途 |
|---|---|
| `sample-site.service` | `gunicorn -w 1 --threads 4`，运行 `sample_site.wsgi:application` |
| `sample-site-backup.service` / `.timer` | 每天安全热备 |
| `backup-sqlite.sh` | SQLite `.backup` 热备与 14 天清理 |
| `Caddyfile.template` | 域名自动 HTTPS / 无域名端口测试 |
| `nginx.conf.template` | nginx 备选，16M 请求上限、转发协议头、后台禁缓存 |
| `setup-ubuntu.sh` | 非破坏性初始化 |

### 0.2 域名自动 HTTPS（微信内打开强烈推荐）

1. 把 `xuan.example.com` 换成实际域名，DNS 指向服务器，安全组放行 80/443；域名备案按第 6 节处理。
2. `SAMPLE_SITE_PUBLIC_URL=https://xuan.example.com`。
3. 安装 Caddy，复制模板并替换域名：

```bash
sudo apt install caddy
sudo cp sample_site/deploy/Caddyfile.template /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile              # 替换 xuan.example.com
sudo systemctl reload caddy
curl https://xuan.example.com/healthz
```

模板没有访问日志，限制请求体 16M，`/admin` 禁止缓存。正式发链接前，先在公司微信里实际打开一次，确认没有域名警告页。

### 0.3 无域名纯端口测试（仅临时联调）

把 Caddy 模板第二段改成 `http://<SERVER_IP>:<HTTP_PORT>`，并将 `SAMPLE_SITE_PUBLIC_URL` 写成同一地址。开放的安全组端口只选实际测试端口，应用本身仍只绑定回环地址。

也可用 `nginx.conf.template`：替换域名和证书路径；无域名时按文件末尾注释改成测试端口。模板已包含 16M 上限、10 秒收包超时、`X-Forwarded-Proto`、`/admin` 禁缓存和关闭访问日志。

**裸 HTTP 只用于临时测试，不正式发给达人。** 测试完改回域名 HTTPS 并重启服务。

### 0.4 每日热备与恢复

```bash
sudo systemctl list-timers sample-site-backup.timer
sudo systemctl start sample-site-backup.service       # 手动验证一次热备
ls -l /var/lib/sample-site/backups/                   # 文件 0600、目录 0700
```

脚本使用 `sqlite3 .backup`，不用停服务，保留最近 14 天。备份含当时的完整收件信息，不得同步到公共网盘或群聊。恢复时先停止服务，把选定备份复制为 `/var/lib/sample-site/sample_site.db`，所有者改为 `samplesite:samplesite`、权限 0600，再启动服务。

### 0.5 店里 Windows 对接与 full 同步

1. 用安全方式把 `site.env` 里的管理 Token 转给运营（不要打印、发群或写进文档），写入：

   ```text
   C:\Users\<WINDOWS_USER>\.claude-relay\sample-site.token
   ```

   文件只放一行 Token，并限制为当前 Windows 用户可读。后台 `/admin` 登录使用另一个独立口令，不与管理 Token 混用。

2. 在 `C:\Users\<WINDOWS_USER>\.claude-relay\config.json` 合并以下配置（保留原有平台、独享款和图库配置）：

   ```json
   {
     "sample_site": {
       "url": "https://xuan.example.com",
       "token_file": "C:\\Users\\<WINDOWS_USER>\\.claude-relay\\sample-site.token",
       "catalog": {"source": "full"}
     },
     "agent": {
       "site_poll_minutes": 3,
       "site_tiers": {
         "dy": {"coop_a_min": 50000, "coop_b_min": 5000, "low_max_sales": 250000, "mid_max_sales": 1000000,
                "low_items": 5, "mid_items": 14, "high_items": 99},
         "xhs": {"coop_a_min": 50000, "coop_b_min": 5000, "low_max_sales": 500000, "mid_max_sales": 1000000,
                 "low_items": 5, "mid_items": 14, "high_items": 99},
         "default_items": 5,
         "auto_ok_max_items": 5
       }
     }
   }
   ```

   `site_tiers` 可以整段不写，上面就是默认值。三档怎么分（`site_tier_check`）：

   | 档位 | 条件 | 能选几顶 |
   |---|---|---|
   | A 档 | 近 30 天在我们店的净成交 ≥ `coop_a_min` 元（聚水潭「我的达人」的合作数据） | `high_items`，99 = 不限，页面不显示上限 |
   | B 档 | 净成交 ≥ `coop_b_min`，或者她自己的平台销量（抖音近 30 日销售总额 / 小红书直播场均）≥ `low_max_sales` | `mid_items` |
   | C 档 | 其余，以及查不到数据的 | `low_items` |

   平台销量再高（≥ `mid_max_sales`），没在我们店卖出过也只到 B 档，Agent 会提醒店主「要不要破例给 A 档由老板定」。合作成交读不到时最高推荐到 B 档。顶数超过 `auto_ok_max_items` 的链接不自动发，先出确认卡给店主。

3. 先只读试生成，核对款数、颜色图、双平台映射及独享款排除；**不要跳过 dry-run**：

   ```bat
   python -X utf8 tools\claude_relay\sample_site.py catalog --dry-run
   python -X utf8 tools\claude_relay\sample_site.py catalog
   ```

   正式同步会上传目录、图片和 96 维视觉索引。full 不需要聚水潭排行调用，但仍需要已同步的 `kb/products.json` 和完整 hat-index。

4. `site_poll_minutes` 为 0 时关闭。确认前 3 步后再设为 3 并重启 Agent watcher；此后新提交才会自动拉回。网站回执只在这份提交处理完成后发送。

### 0.6 上线前 4 项验收

- [ ] 手机微信打开 **C 档 5 顶**专属链接：最多只能选 5 顶；货盘 / 上新 / 全店图库分组和搜索正常，页面不露内部编码。
- [ ] 手机微信打开 **A 档不限**专属链接（顶数 99）：底栏只写「已选 N 顶」、不显示上限，且能看到该档位应有的高阶款。
- [ ] 手机或电脑登录 `/admin`：全图库搜索正常；上传一张测试帽子图能得到 Top-8 相似度对比；能一键生成新链接。
- [ ] 提交 1 条虚构测试选款单：店里 Agent 在 3 分钟内拉回，并在店主微信里出现「建寄样单 + 通知群 / 私聊」二合一卡；处理完成后网站明文收件信息被清理。

以下旧章节保留作通用配置、隐私和兼容性说明；生产部署以本节的 8088、单进程 4 线程和 14 天备份为准。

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
- 核心页面只用 Python 标准库；96 维图库对比需要 Pillow。第 0 节脚本会把 gunicorn 和 Pillow 装进 venv；直接运行系统 `app.py` 时，Ubuntu 可安装 `python3-pil`。磁盘另需预留目录图片空间。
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
| `SAMPLE_SITE_MOUNT_URL` | | 不填 | 网站同时挂在别人域名的一个路径下时填那个地址，如 `https://form.example.com/yang`（对方的反向代理把 `/yang/...` 原样转过来，不去掉前缀）。填了以后，从这个路径进来的页面里的地址、跳转、Cookie 都带上前缀，经它建的链接也是这个地址；网站自己的地址照常能用 |
| `SAMPLE_SITE_TRUST_PROXY` | | `0` | 前面有反向代理时设 `1`：只有从本机 / 内网地址（就是反向代理）来的请求，才认它带的 X-Forwarded-For 等（用来限流） |
| `SAMPLE_SITE_RATE_PAGE` | | `300/300` | 同一个访客地址打开页面的上限，写成 `次数/秒数` |
| `SAMPLE_SITE_RATE_ASSET` | | `3000/300` | 同一个访客地址取图片、样式的上限（把全部款式滑一遍约一千张图） |
| `SAMPLE_SITE_RATE_POST` | | `30/600` | 同一个访客地址提交表单的上限 |
| `SAMPLE_SITE_GENERAL_PER_CLIENT` | | `3/86400` | 同一个访客地址在一个通用链接上能提交几份 |
| `SAMPLE_SITE_RETENTION_DAYS` | | `90` | 收货信息最多保留几天 |
| `SAMPLE_SITE_BRAND` | | `ACE7CN` | 页面顶上的品牌名 |

**访客都从同一个地址进来时要调大上面四个上限。** 服务器在端口映射 / NAT 后面、网站看到的访客地址全是网关那一个时（在服务器上 `ss -tn sport = :端口` 看到的对端都是同一个内网地址），这些「每个访客」的上限就变成全站合计：三四位达人同时把款式滑一遍，图片就开始报 429；一个通用链接一天只收得下 3 份。这种情况按全站的量来写，如 `SAMPLE_SITE_RATE_ASSET=150000/300`、`SAMPLE_SITE_RATE_PAGE=6000/300`、`SAMPLE_SITE_RATE_POST=600/600`、`SAMPLE_SITE_GENERAL_PER_CLIENT=300/86400`。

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
- **备份最多留 14 天，更早的删掉**（生产环境直接使用第 0.4 节的 `sample-site-backup.timer`，不要另建一份重复任务）；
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
