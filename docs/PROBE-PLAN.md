# 登录后的签名探针与抓包计划

> 状态（2026-09-29）：已执行完，结果见 [VALIDATION 第四至六节](VALIDATION.md)和 [captures/](captures/)。保留作抓新页面时的操作参考，不是待办。

目的：每个站点登录后，先回答两个问题，再开始写具名命令。

1. 服务端是否强制校验页面签名（`a_bogus` 等）？决定纯 HTTP 直连有没有可能，页面内请求是默认，不受这个结论影响。
2. 原生页面实际发的请求长什么样？阿明表给了路径和字段名，但参数取值、分页方式、应答信封要以抓包为准。

全部是只读，平台写 0。

## 步骤（每个站点一遍）

```bash
# 0. 登录状态
node bin/dy.mjs doctor

# 1. 抓原生页面自己加载的请求（只记名字）
node bin/dy.mjs capture --site qianchuan --reload --seconds 20

# 2. 需要看取值时，写到仓库外的文件（值不进终端、不进仓库）
node bin/dy.mjs capture --site qianchuan --reload --seconds 20 --with-values --out ~/Desktop/douyin-engineering-evidence/qianchuan-home.json

# 3. 挑抓到的一个只读 GET，对比带签名与不带签名
node bin/dy.mjs sign-check --site compass --path /compass_api/... --query '{...}' --execute
#    POST 形式的只读接口（千川列表多为 POST）要加 --read-only 声明它不改任何东西
node bin/dy.mjs sign-check --site qianchuan --path /ad/ecom/marketing/api/v1/promotion/ad/list --method POST --body '{...}' --read-only --execute
```

`sign-check` 的判定只针对那一个接口、那一次：

| 判定 | 含义 |
|---|---|
| `UNSIGNED_ACCEPTED` | 不带签名时，HTTP 状态、业务码、结构（键与列表长度）都一样 |
| `UNSIGNED_DIFFERS` | 不一样：被拒、空列表、或结构不同。空列表也算不同——格式完整的空结果最容易被误读成「没有数据」 |
| `NOT_SIGNED_BY_PAGE` | 页面 SDK 没给这个路径加签名，问题不适用 |
| `INCONCLUSIVE` | 有一次没拿到应答，或没在线上看到请求，或 iframe 请求也被签了 |

## 每个站点的候选只读接口

从阿明表里挑参数最少的；实际以第 1 步抓到的为准。

| 站点 | 候选 | 备注 |
|---|---|---|
| `qianchuan` | `POST /ad/ecom/marketing/api/v1/promotion/ad/list` | 需要 `aavid`（广告账户号）与 `X-CSRFToken`（`csrftoken` cookie），先抓包看原生怎么带 |
| `compass` | `GET /compass_api/app/homepage_ms/shop_core_index` 一类首页指标 | 首页加载时自己会请求，抓包即可拿到参数 |
| `fxg` | `GET /product/tproduct/list` | 商品列表，分页参数以抓包为准 |
| `buyin` | `GET /index/getUser` 或 `api/promotion/getList` | 先选不扣额度的；**不要**用 `contact/contact_info`（按次扣额度） |
| `haohuo` | `GET ec.snssdk.com/product/getstock?id=<商品ID>` | 公开商品页，不需要登录；需要一个商品 ID |

## 记录

结果写进 [VALIDATION.md](VALIDATION.md)：时间、站点、接口路径、判定、平台写 0。只记名字与结构，不记账号、店铺名、商品标题与经营数字。抓包原始文件放在仓库外的 `~/Desktop/douyin-engineering-evidence/`。
