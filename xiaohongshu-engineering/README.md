# xiaohongshu-engineering · 小红书千帆工具层

小红书千帆商家后台（`ark.xiaohongshu.com`）的命令行工具层：把后台页面自己发的请求，按页面本来的签名与参数复现出来，提供**可脚本化、可核验、默认只读**的商品、订单、售后、数据中心、营销、用户、资金与乘风推广命令。

> *A command-line tool layer for Xiaohongshu's seller console (千帆). It replays the requests the console's own pages send — with the same signing and parameters — and gives you scriptable, verifiable commands that are read-only by default.*

Node.js ≥ 22 · 零第三方依赖 · 169 个业务命令（101 读 / 68 写）· 140 个登记的写 · 4105 条离线测试（截至 2026-10-21）

调用方（运营人员、脚本或 AI agent）给定参数，工具发送请求并**如实**返回结果；选品、定价、预算、出价等业务决策、审批与调度放在调用方，工具里没有预算 / ROI 阈值、白名单或重复确认。

## 目录

- [它是什么，不是什么](#它是什么不是什么)
- [能做什么](#能做什么)
- [在一台新电脑上从零开始](#在一台新电脑上从零开始)
- [常用任务速查](#常用任务速查)
- [怎么读结果](#怎么读结果)
- [出问题时](#出问题时)
- [没有浏览器的机器](#没有浏览器的机器)
- [安全模型](#安全模型)
- [传输、登录态与签名](#传输登录态与签名)
- [仓库结构](#仓库结构)
- [文档导航](#文档导航)
- [开发与验证](#开发与验证)
- [使用须知](#使用须知)

## 它是什么，不是什么

- **是**：操作**你自己有权管理的店铺账号**的工具。命令一个对应一个后台功能，结果带统计日期、单位及其来源、筛选核验了多少、缺失与零的区别。
- **是**：一份**逆向证据 + 实现**。每个接口的用途先由页面代码与抓包确认，再登记进读 / 写守卫；签名算法按应用建档，发版后可一条命令自检。
- **不是**：爬虫。它只用你已登录的会话，不读取、不解密浏览器磁盘上的 Cookie 库与钥匙串，也不绕过平台的登录与风控验证。
- **不是**：运营策略。它不替你决定投多少、改什么价。

## 能做什么

千帆后台 85 个菜单入口都已探查；接口目录 4201 条，由各前端公开的 bundle 与抓包整理（[docs/ENDPOINTS.md](docs/ENDPOINTS.md)）。进度按四项**分开**记（接口目录、命令实现、真实读取、真实写入），不用接口数量代表完成度；每个入口当前的状态见 [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)。

| 模块 | 读（代表命令） | 写（代表命令） | 说明 |
| --- | --- | --- | --- |
| 商品 | `items` `item` `item-skus` `stock` `stock-log` `warehouses` `overview-products` `channel-items` | `item-price` `item-shelf` `stock-adjust` `stock-clear` `item-delete` `channel-item` | 价格、库存、上下架有真实验证；删除不可恢复；渠道商品（创建 / 改标题·导购短标题·售价 / 删除）只走页面传输；2026-10-19 经书面约定真实验证过：创建（`--shelf off` 与 `--shelf on`）、改标题、改导购短标题、改售价（单 SKU 与三个 SKU）、删除；改文字会触发约 1.5 分钟的重新审核，违禁词驳回与创建配额没有验证 |
| 订单 | `orders` `order` `shipping` `shipping-abnormal` `logistics-abnormal` `waybill` | `order-ship` `order-mark` `order-express-set` `pickup-cancel` | 买家信息默认不输出；发货类写目前只有离线实现 |
| 售后 | `aftersales` `aftersale` `aftersale-tracking` `aftersale-reasons` `disputes` | `aftersale-agree` `aftersale-reject` `aftersale-delay` `aftersale-negotiate` | 同意退款动钱、不可撤回 |
| 数据中心 | `shop-data` `item-data` `trade-data` `traffic-data` `search-data` `service-data` `goods-data` `note-data` `live-data` `market-data` `metric-notes` | — | 只读；趋势、窗口与口径写进结果 |
| 营销 | `activities` `activity` `coupons` `coupon` `promotions` `promotion-groups` `live-flash` `share-gift` `marketing-data` `pricing-risk` | `coupon-create` `coupon-edit` `coupon-end` `activity-enroll` `promotion-group-state` | 券、促销组、活动报名 |
| 用户 | `user-assets` `crowds` `fan-group` `operation-plans` `sms-templates` | `custom-crowd` `sms-template` `operation-plan` | `user-assets --reconcile` 用订单复算新客数字并逐项比对 |
| 资金 | `funds` `deposit` `settle-bills` | — | 提现、充值、导出一律不发 |
| 首页与店铺 | `home` `shop-health` `reviews` `item-opportunity` `demand-insight` | `review-reply` `review-template` `review-appeal` | |
| 买手 | `buyer-coop` `direct-plans` | `direct-plan` | 定向计划的创建 / 改 / 终止 / 删除与商品佣金：买手可见、对买手有约束力；目前只有离线实现与整条只读预检 |
| 乘风推广 | `account` `campaigns` `campaign` `ad-report` `ad-overview` `ad-notes` `trial-suggest` | `trial-create` `standard-create` `campaign-status` `campaign-edit` `campaign-batch-edit` `campaign-batch-status` | 创建即投放；真实验证最完整，含 HTTP 直连；批量改预算 / ROI（`campaign-batch-edit`）一个计划的请求 2026-10-21 经真实验证（一个请求里有多个计划没验证），批量暂停（`campaign-batch-status`）同日一个计划的请求也经真实验证 |
| 通用工具 | `doctor` `probe` `capture` `sign-check` `sign-audit` `session-export` `endpoints` `writes` `api` | | 见[开发与验证](#开发与验证) |

**写入验证**　各命令的离线测试范围与平台实际支持情况请分开核实。内部实盘记录和授权文件未随公开版发布。

## 在一台新电脑上从零开始

大约 10 分钟。**不需要 `npm install`**（零第三方依赖），也不依赖仓库以外的任何文件。

**你需要**

| 东西 | 说明 |
| --- | --- |
| Node.js ≥ 22 | `node -v` 能看到 `v22` 或更高（用 nvm、fnm、Homebrew 或官网安装包都行） |
| Google Chrome | 要**专门**开一个带调试端口的 Chrome，见第 3 步 |
| 千帆商家账号 | 能登录 `https://ark.xiaohongshu.com` 的账号 |

**1. 取代码**

```bash
git clone --single-branch --branch jst-xhs-cli https://github.com/jsonyang0411-lgtm/duet.git
cd duet/xiaohongshu-engineering
node -v                    # 必须 ≥ v22
node bin/xhs.mjs --help    # 能打印命令列表就说明代码和 Node 都没问题（不连浏览器、不发请求）
```

之后更新：`git pull`。

**2. 启动带调试端口的 Chrome（单独的用户目录）**

工具通过 Chrome 的调试端口读登录态、在千帆标签页里发请求，所以要用一个**专门的用户目录**启动一个 Chrome（新版 Chrome 不允许对默认用户目录开调试端口，这个目录也让它的登录态与你平时的 Chrome 分开）。注意 `*` 要加引号，否则 zsh（macOS 默认 shell）会报 `no matches found`：

```bash
# macOS
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 --remote-allow-origins='*' \
  --user-data-dir="$HOME/Library/Application Support/Google/Chrome-Debug"

# Linux
google-chrome --remote-debugging-port=9222 --remote-allow-origins='*' \
  --user-data-dir="$HOME/.config/Chrome-Debug"
```

```powershell
# Windows（PowerShell）
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --remote-allow-origins=* --user-data-dir="$env:USERPROFILE\Chrome-Debug"
```

端口不是 9222 时，设环境变量 `XHS_CDP_ENDPOINT`（如 `http://127.0.0.1:9333`）。这个 Chrome 要一直开着；用完关掉即可，登录态保存在上面的用户目录里。

> macOS 的命令实测过；Linux 与 Windows 的命令按各平台惯例写，没在这两个系统上跑过——Chrome 的路径与用户目录按你的机器调整，三个参数不变。

**3. 在这个 Chrome 里登录千帆**

在这个 Chrome 里打开 `https://ark.xiaohongshu.com/app-system/home`，用商家账号登录（短信验证码或扫码）。只需第一次登录；登录过期了再登一次。

也可以先跳过这一步直接跑第 4 步：工具会在这个 Chrome 里开一个后台标签页，停在登录页并报 `[NOT_LOGGED_IN]`（退出码 77）——切到那个标签页登录，再重跑即可。重复跑不会再开新标签页。

**4. 自检**

```bash
node bin/xhs.mjs doctor    # 不发平台请求
node bin/xhs.mjs account   # 乘风账户（只读，5 个请求）
```

- `doctor` 里 `"tab"` 的几种取值：`"on-site"` 且 `session.accessToken`、`session.a1` 都是 `true`——调试 Chrome 里有已登录的千帆标签页（只是「看起来登录了」）；`"none"`——还没有千帆标签页；`"login-page"`——有标签页但停在登录页，去登录。
- `account` 返回 JSON、退出码 0：**这才证明整条链路通了**（连上 Chrome、登录有效、签名被平台接受）。
- 没有千帆标签页也没关系：工具会自己在后台开一个并留着复用；已有的标签页只读取，不导航、不关闭。

**5. 第一次读**

```bash
node bin/xhs.mjs items --tab shelf --pages 1           # 在售商品
node bin/xhs.mjs orders --tab wait-delivery --pages 1  # 待发货订单（买家信息默认不输出）
node bin/xhs.mjs shop-data --date recent_7             # 数据中心：经营总览，近 7 日
```

**6. 第一次写：默认只预览，`--execute` 才发送**

```bash
node bin/xhs.mjs campaign-status --campaign-id <计划ID> --action pause            # 预览：不读、不发
node bin/xhs.mjs campaign-status --campaign-id <计划ID> --action pause --execute  # 发送一次，读回，判定
node bin/xhs.mjs writes                                                           # 本地列出全部登记的写：影响范围、撤销方式、读回命令
```

写命令会**真实改动**店铺数据：先预览，核对对象与读回结果。哪些写有真实验证、哪些只有离线实现，见上文「写入的验证状态」。

**7.（可选）确认安装完整**

```bash
npm test    # 3986 条离线测试，约半分钟，不连网络、不碰浏览器
```

想少打字可以建个别名：`alias xhs='node /path/to/xiaohongshu-engineering/bin/xhs.mjs'`。

## 常用任务速查

不确定用哪个命令时：`node bin/xhs.mjs --help` 列全部命令，`node bin/xhs.mjs <命令> --help` 看选项，[docs/FEATURE-MAP.md](docs/FEATURE-MAP.md) 按菜单入口查。

| 想做什么 | 命令 |
| --- | --- |
| 看在售商品、按关键词搜 | `items --tab shelf --keyword <词>`（`--all` 读完全部页） |
| 看商品的 SKU 与价格 | `item --item-id <商品ID>`（至多 20 个） |
| 看缺货 / 低库存 | `stock --out-of-stock`、`stock --low` |
| 看待发货订单 | `orders --tab wait-delivery` |
| 看一个订单 | `order --package-id <包裹号>` |
| 看待处理的售后 | `aftersales --tab pending`；单个：`aftersale --id <售后单号>` |
| 看近 7 日经营数据 | `shop-data --date recent_7` |
| 看首页待办 / 经营建议 | `home --view todos`、`home --view advice` |
| 看乘风计划 | `campaigns --kind standard`（简单投是 `r2`）；单个：`campaign --campaign-id <ID>` |
| 看乘风报表 | `ad-report --report standard --source campaign` |
| 暂停 / 启用 / 删除计划 | `campaign-status --campaign-id <ID> --action pause\|resume\|delete`（加 `--execute` 才发送） |
| 看货款资金 | `funds` |
| 复算新客数字 | `user-assets --type new --reconcile` |

## 怎么读结果

- **stdout 是一份 JSON，进度与提示在 stderr**（如 `[HTTP] …`、`[INCOMPLETE] …`）。`--out <文件>` 把 JSON 写到文件。
- **先看这几项**：`complete`（有没有读完整）、`problems`（没读完整或核验不过的原因）、列表的 `total` / `read`；带筛选的命令看 `filtersChecked`（每个筛选核验了几行：`verified` / `partial` / `unverified`）；数字类结果看统计日期、`units`（单位及其来源）与 `notes`。
- **缺失不等于 0**：平台没答的字段是 `null` 或被明确标为缺失；列表字段缺失是 `SCHEMA_MISMATCH`，不会被当成空结果。
- **写命令**：每一行有 `outcome`（`VERIFIED_SUCCESS` 才是完整成功；`ACCEPTED_UNVERIFIED`、`INDETERMINATE` 等表示平台接受了但读回没证实，要自己再核对）。
- **退出码**：`0` 成功；`1` 失败、结果不确定或风控（**写命令任何一行不是完整成功也是 1**）；`2` 参数错误或发送前的本地拒绝；`77` 登录问题；`130` 中断。

## 出问题时

| 你看到 | 原因 | 怎么办 |
| --- | --- | --- |
| `[CDP_UNREACHABLE] cannot reach the Chrome debugging endpoint …`（退出 1） | 调试 Chrome 没启动，或端口不是 9222 | 按上面第 2 步启动；端口不同就设 `XHS_CDP_ENDPOINT` |
| `[NOT_LOGGED_IN] … tab is on a login page`（退出 77） | 调试 Chrome 里没登录，或登录过期（新机器第一次运行必然如此） | 在**那个** Chrome 里登录千帆后重跑；工具开的后台标签页停在 `customer.xiaohongshu.com/login`，切过去登录即可。没登录时这条路径最多多等几秒（给页面完成登录跳转的时间） |
| `[NO_SITE_TAB] no … tab is open` | 用了 `--no-open` 且没有千帆标签页 | 去掉 `--no-open`，或自己打开一个千帆页面 |
| `[SIGN_UNAVAILABLE] could not compute the page signature` | 商品、首页的接口要页面里的安全 SDK 已加载 | 刷新千帆标签页（或打开一个加载完的千帆页面），重跑 |
| `[RISK_CONTROL]`（HTTP 461 / 471 或验证码页，退出 1） | 平台风控 | 停下，在浏览器里人工处理；工具不会重试、不会绕过 |
| `[OUTCOME_UNKNOWN] … may have reached the platform` | 请求发出了但没拿到应答，可能已生效 | **先读回确认**，不要直接重发 |
| `[READ_GUARD]` / `[WRITE_GUARD]`（退出 2） | 请求不在登记表里，守卫在发送前拒绝 | 这是守卫在起作用；新接口要先确认用途再登记（见[开发与验证](#开发与验证)） |
| `[USAGE] …`（退出 2） | 参数错误 | 按提示改，或 `<命令> --help` |
| `[SCHEMA_MISMATCH] …` | 平台应答的形状变了、字段缺失 | 不要当成空结果；用 `capture` 抓页面对照 |
| `[SIGNATURE_DRIFT]`（`capture` / `sign-audit`） | 前端发版，签名档案过期 | `node bin/xhs.mjs sign-audit`；只升了版本时改 `src/sign.mjs` 档案里的版本（[docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md) §二） |
| `[INCOMPLETE]`（stderr） | 列表没读完（页数上限等） | 加 `--all` 或看 `problems` |

## 没有浏览器的机器

只读命令可以不依赖浏览器：在**有登录态的机器**上导出一次会话文件，拷到别的机器用 `--transport http` 读。

```bash
# 有登录态的机器（调试 Chrome 在跑、已登录）
node bin/xhs.mjs session-export --file ~/xhs-session.json

# 没有浏览器的机器（把文件用安全的方式拷过去）
node bin/xhs.mjs items --transport http --session-file ~/xhs-session.json
```

也可以不用文件，直接给环境变量：`XHS_COOKIE='a1=…; access-token-ark.xiaohongshu.com=AT-…' node bin/xhs.mjs orders --transport http`。

- 会话文件含 Cookie 与 access token，等同凭据：放在仓库外、用完删除、不要发进任何群或仓库（`.gitignore` 已排除常见的文件名）。会话过期后要重新导出。
- 读命令都可以走这条路；写命令只有登记表里记录为「已在 HTTP 上验收」的 7 个（乘风计划的状态、预算、目标 ROI、日期、改名与简单投、标准投创建）可以，其余只走页面传输（某个写的验收运行除外：操作者显式 `--transport http --http-acceptance`，一次一个写）。首页「关键数据」这类强制页面签名（XYS）的接口，没有浏览器读不了。
- 工具**不会**自动读取、解密 Chrome 磁盘上的 Cookie 库——登录态只来自下面三种你明确提供的来源。

| 环境变量 | 作用 |
| --- | --- |
| `XHS_CDP_ENDPOINT` | 调试端口地址，默认 `http://127.0.0.1:9222` |
| `XHS_TRANSPORT` | `page`（默认）或 `http`，等同 `--transport` |
| `XHS_COOKIE` | 自备的登录 Cookie；另有 `XHS_A1`、`XHS_B1`、`XHS_B1B1`、`XHS_DSLLT`、`XHS_ACCESS_TOKEN`、`XHS_USER_AGENT`、`XHS_XSECPLATFORM` 提供签名输入（读取处见 `src/session.mjs`） |

## 安全模型

这个工具能真实改动店铺数据（有的涉及资金或买家可见），所以安全不靠「小心」，靠几道在发送前就生效的守卫：

- **读守卫**（`src/read-guard.mjs`）：读命令只发 GET，或**登记过**的查询型 POST（188 个，每个附页面抓包出处；另有 2 个按请求体判定的条件读，体必须严格等于登记值）。路径叫「改变」的 GET（`create_` / `delete_` / `export_` …）也不放行；其余发送前抛 `[READ_GUARD]`。探查用 `xhs probe`，同一道守卫，没有关掉它的旗标。不能凭路径「看起来像列表」就当作读——`POST coupon/templates/v2` 就是创建优惠券。
- **写守卫**（`src/write-guard.mjs`）：只发登记过的写——方法、路径、页面的体键与体形、影响范围（`internal` / `config` / `buyer-visible` / `buyer-contact` / `money`）、撤销方式、读回命令、证据、真实验证记录。不符发送前拒绝 `[WRITE_GUARD]`。
- **写流程**（`src/write-plan.mjs`）：预览 → 发送前复核 → **只发一次、不自动重试** → 写后读回 → 逐字段判定。判定词：`VERIFIED_SUCCESS`、`OBSERVED_DESIRED_STATE`、`ACCEPTED_UNVERIFIED`、`CHANGED_WITH_SIDE_EFFECT`、`FAILED`、`INDETERMINATE`、`STATE_CONFLICT`、`NO_CHANGE_NEEDED`。发送的每个字段要么有读回规则，要么列为「无法核验」，无法核验的行不会被判成功。回执不可信时先独立读回，不按回执重发。
- **如实报告**：带筛选的列表命令报告筛选**核验了多少**（`filtersChecked`），平台静默忽略的筛选在返回的行上核对；列表 / 计数字段缺失是 `SCHEMA_MISMATCH`，不当成空或 0；数据中心的数字带统计日期、单位及其来源、窗口口径。
- **凭据**：只用三种明确授权的来源——运行中的 Chrome-Debug（经调试端口）、`session-export` 导出的会话文件、`XHS_COOKIE` 等环境变量。默认只在内存里用于当次请求；落盘只有两个入口（会话文件、含凭据 / 买家信息的 `--out`），都是 0600；错误与提示打印前经 `src/redact.mjs` 脱敏。
- **个人信息**：订单与售后里的买家姓名、电话、地址、证件默认不输出，买家信息解密接口不调用；资金应答里的收款身份、账号 ID 默认不输出（`--raw` 才有并标敏感）。
- **登录与风控**：只有明确证据（登录页、HTTP 401、平台原话）才判登录失效（退出码 77）；HTTP 461 / 471 与验证码页判风控并停下，**不绕过**。
- **点击式抓包**（`capture --url … --click`）：只在工具自己新开的标签页里点；点击开始后页面的每个请求先在浏览器里暂停，只放行 GET 与登记过的读 POST，其余在离开浏览器之前被 `BlockedByClient` 拦下，并只按名字列出。

## 传输、登录态与签名

**两条传输**，命令层不关心用哪条：

| 传输 | 怎么发 | 适用 |
| --- | --- | --- |
| `page`（默认） | 请求在千帆标签页里用页面自己的 XHR 发出，带页面的 Cookie、Referer、Origin | 全部命令；写命令默认只走这条 |
| `http`（`--transport http`） | 本进程用 `node:https` 直发，签名在本进程里算 | 读命令；写命令只对登记表里有 HTTP 验收记录的写开放；XYS 应用的写只有验收运行放行且是无签名发送，实测被平台拒绝，实际只走页面 |

**签名**：各业务前端的 axios 拦截器给请求加 `X-s` / `X-t` / `X-S-Common`，工具按应用建档（`src/sign.mjs` 的 `SIGN_PROFILES`，目前 24 个应用）：md5 格式的 `X-s` 在本进程里复算，XYS 格式的结构复算、其中 `x3` 只能由页面里的 `window.mnsv2` 算，所以 XYS 应用的 HTTP 直连是免签名发送（强制 XYS 的接口仍需要浏览器）。

**发版会让签名漂移**：前端每隔几天升一次版本。`xhs capture` 对每个抓到的请求比对本工具的签名，差异报 `[SIGNATURE_DRIFT]`；`xhs sign-audit` 逐个应用重抓落地页并说明是只升了版本还是算法变了。签名结论只说证据覆盖的范围：已建档的应用、当前版本、抓到的请求。

## 仓库结构

```text
bin/xhs.mjs          CLI 入口
src/                 核心：传输（transport / http / cdp）、签名（sign）、读写守卫、写流程、脱敏与安全文件
src/commands/        命令，一个文件一个命令
src/ark/ src/ad/     各模块的请求构造、解析与口径（千帆各前端；乘风推广）
tools/               开发工具：接口抽取、变异检验、整条写命令的只读演练、功能地图渲染 …
test/                离线测试（node:test；不连网络、不碰浏览器）
reference/           接口目录、模块计划、功能状态、指标字典等维护的数据
docs/                架构、逆向证据、验证记录、路线图、功能地图
```

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [docs/COMMANDS.md](docs/COMMANDS.md) | 命令与结果契约：用法、传输与登录态、结果结构、退出码 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 传输、签名与分层；各层的职责与边界 |
| [docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md) | 逆向证据：签名算法、各应用档案、发版后怎么核对 |
| [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)、[docs/MODULE-MAP.md](docs/MODULE-MAP.md) | 菜单入口 → 接口证据 → 命令 → 验证状态（生成的，不要手改） |
| [docs/ROADMAP.md](docs/ROADMAP.md) | 阶段目标、验收条件与下一步 |
| [docs/ENDPOINTS.md](docs/ENDPOINTS.md)、[docs/SITE-INVENTORY.md](docs/SITE-INVENTORY.md) | 接口目录（按微前端，由 bundle 生成）与原站功能范围核对 |

## 开发与验证

```bash
npm test                                   # 离线测试，不连网络、不碰浏览器
npm run render:feature-map                 # 重新生成功能地图（改了 reference/ 之后；菜单或命令未归类会报错）
node bin/xhs.mjs sign-audit                # 发版后：逐个重抓所有签名档案的落地页
node tools/mutate.mjs --src <源文件> --test <测试文件>   # 变异检验：测试没发现的改动就是幸存者
node tools/dry-execute.mjs <写命令> <选项>  # 把写命令带 --execute 整条跑一遍，但传输只放行读
node tools/recheck-empty-reads.mjs         # 重新问一遍从没见过有数据的读命令
node tools/extract-bundle.mjs --app <应用> # 从公开 bundle 抽取接口目录
```


- **新增一个写** = 同一次改动里登记（写守卫）+ 命令 + 测试 + 加进 `test/write-guard.test.mjs` 的 `WRITE_COMMANDS`；**新增一个读 POST** 要在同一次改动里登记并写明它复制的页面抓包出处。
- **接口目录里的读 / 写标注是按路径名猜的，不是证据**：调用没见过的接口前，先读页面代码、看抓包，确认用途；确认不了就不调。
- **账号标识、店铺名、商品标题、余额与经营数字、买家信息不入库**；抓包原始文件与下载的 bundle 放在仓库外；测试与注释里的示例值一律用虚构值。
- 回复与文档用中文；代码、路径、提交信息保持原样。

## 使用须知

- 仅用于操作你自己有权管理的店铺账号。写入类命令会**真实改动**店铺数据（部分涉及资金、买家可见或不可撤回），请先预览，并核对读回结果。
- 本项目是对平台前端行为的逆向实现，与小红书官方无关；平台前端发版可能让签名或接口失效，使用前后请用 `sign-audit` 自检。
- 遇到登录失效或风控，工具会停下并如实报告，不会重试或绕过；请遵守平台规则。
- 许可证：尚未添加；在添加之前，默认保留所有权利。
