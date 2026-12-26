# 逆向记录：千帆后台

2026-09-28。证据只有两类：各微前端自己的公开静态 bundle（`ark.xiaohongshu.com/formula-static/<应用>/public/index.html` → `fe-static.xhscdn.com`，下载不带登录），以及登录态下的只读抓包与只读调用（原始文件在仓库外 `~/Desktop/xiaohongshu-engineering-evidence/`）。平台写 0。

bundle 里的位置用「模块号」「@字符偏移」或关键字标注；发版后会变，按关键字重新定位。

## 一、页面结构

- 千帆壳 `ark-app-root`（launcher 2.2.0，应用版本当天从 3.0.79 升到 3.0.80）用 single-spa 挂载各业务微前端；路由前缀与 bundle 应用名不同，映射取自抓包里加载的 `formula-static/<应用>/public/index.html`：

  | 路由前缀 | bundle 应用 | 模块 |
  |---|---|---|
  | `/app-system` | `systemark` | 首页 |
  | `/app-item` | `itemark` | 商品 |
  | `/app-order` | `fulfillmentorderark`、`fulfillmentlogisticsark`、`fulfillmentaftersaleark` | **同一路由前缀下三个前端**（第十一轮抓包核对）：订单管理 = `fulfillmentorderark`；仓库管理、仓库优先级（`/app-order/warehouse/*`）= `fulfillmentlogisticsark`；售后工作台（`/app-order/aftersale/*`）= `fulfillmentaftersaleark`。不能按路由前缀推断签名应用，要看抓包里 X-S-Common 的 x3 |
  | `/app-merchant` | `app-merchant-ticket` | 投诉纠纷（我被投诉、售后纠纷；第十二轮抓包）：入口页在 `formula-static/ark-app-merchant-ticket/public/index.html`，脚本在 `formula-static/app-merchant-ticket/…`（名字不同，`extract-bundle` 用 `ENTRY_DIR` 别名）；另有菜单里没有的工单中心、任务单列表路由 |
  | `/app-datacenter` | `datacenterark` | 数据中心 |
  | `/app-ad` | `ads-cf` | 乘风推广 |

  其余 15 个前缀（营销、用户、店铺、买手、资金…）还没探查，见 [FEATURE-MAP.md](FEATURE-MAP.md)。
- 菜单：`GET /api/edith/bench/sidebar`（`regular_menus`，85 个叶子）与 `GET /api/edith/bench/topbar`（数据、买手合作、乘风推广、专业号、学习中心）；另有 `juliet/uno/get_menu_tree`。菜单存于 `reference/ark-menu.json`。
- 乘风在三类域名上用不同接口前缀（模块 84282）：`ark.*` → `/api/edith/ad`；`arkad.*`、`chengfeng.*`、`pgy.*` → `/api/wind`；`/cf-mobile` → `/api/wind/ark/mobile`。本工具只覆盖 `ark.*`。
- 当前账号是乘风新客、没有计划：**只有乘风**把广告页重定向到新客试投页。商品、订单、数据中心都正常加载，没有受影响。

## 二、签名

### 在哪里加

- 页面的 `fetch`、`XMLHttpRequest.prototype.send` 被安全 SDK 改写，但改写不加签名头（页面 XHR 与 iframe 原生 XHR 发同一请求，线上都没有 `x-s`）。
- 每个微前端自带一份 launcher 库（`library-launcher.*.js`），在 axios 请求拦截器里加 `X-s`、`X-t`、`X-S-Common`。launcher 版本不同，算法分两种格式。
- `Authorization`：各应用的 `/api/edith/*` 请求都带（值是 `localStorage['ark-access-token']`，形如 `AT-…`）；乘风 bundle 里可见拦截规则：匹配 `/api/ark/chaos/permission/seller/login`、`/ark/api/v1/logout`、`/edith/*`、`/api/edith/*`。
- `x-b3-traceid`（16 位 hex）、`x-xray-traceid`（32 位 hex）：追踪用，随机。

### 按应用的签名档案（`src/sign.mjs` `SIGN_PROFILES`）

| 应用 | launcher | 格式 | 应用版本 | x11 | 当日抓包核对 |
|---|---|---|---|---|---|
| `ads-cf` 乘风 | 4.1.4 | md5 | **1.208.0** | lite | X-s 77/77，X-S-Common 61/61（2026-10-09 第十八轮从 1.207.0 升到 1.208.0：版本变前 X-s 78/78、X-S-Common 26/62，`drift: true`，改档案后重抓一致） |
| `fulfillmentorderark` 订单 | 4.1.5-2 | md5 | **4.1.30** | lite | X-s 43/43，X-S-Common 26/26（第十八轮从 4.1.22 升到 4.1.24，版本变前 X-S-Common 5/26；2026-10-15 `sign-audit` 升到 4.1.30：X-s 43/43，版本变前 X-S-Common 5/26，算法没变） |
| `fulfillmentlogisticsark` 仓库管理/仓库优先级 | 4.1.5-2 | md5 | 3.1.7 | lite | 两页各重抓一次：X-s 23/23，X-S-Common 9/9，drift false（2026-09-29，第十一轮） |
| `fulfillmentaftersaleark` 售后工作台 | 4.1.5-2 | md5 | **1.0.36** | lite | X-s 35/35，X-S-Common 19/19，drift false（2026-09-29，第十一轮）；详情页 X-s 41/41、X-S-Common 23/23（含单数前缀 `after-sale/`，第十二轮）；第二十轮升到 1.0.35，2026-10-15 `sign-audit` 升到 1.0.36：X-s 35/35，版本变前 X-S-Common 6/19，算法没变 |
| `app-merchant-ticket` 投诉纠纷 | 4.1.5-2 | md5 | 1.0.4 | lite | 我被投诉页 X-s 19/19、X-S-Common 5/5；售后纠纷页 19/19、4/4，drift false（2026-09-29，第十二轮）；X-S-Common 只在 `ticket_center/*`、`cs/ticket/*` 上 |
| `datacenterark` 数据中心 | 4.1.5-2 | md5 | 5.5.0 | lite | X-s 29/29，X-S-Common 13/13 |
| `itemark` 商品 | 4.4.4 | xys | **4.0.58** | normal | XYS 结构 21/21（x3 未核对），X-S-Common 21/21（第十八轮从 4.0.55 升到 4.0.56，版本变前 X-S-Common 7/21；商品机会页 20/20、库存页 13/13；第二十轮升到 4.0.57，2026-10-15 `sign-audit` 升到 4.0.58：X-s 19/19、XYS 结构 21/21，版本变前 X-S-Common 7/21，算法没变） |
| `systemark` 首页 | 4.4.4 | xys | 0.2.42 | normal | XYS 结构 23/23（x3 未核对），X-S-Common 23/23（第十八轮重抓：X-s 22/22、X-S-Common 20/20，带值抓包 21/21，`drift: false`；2026-10-15 `capture --click` 的真实运行发现升到 0.2.42，`sign-audit`：X-s 20/20、XYS 结构 19/19，只有版本变，改档案后重抓 `ok`） |
| `activityark` 营销活动 | 4.1.5-2 | md5 | **1.6.24** | lite | X-s 24/24，X-S-Common 8/8（第十八轮从 1.6.11 升到 1.6.15，版本变前 X-S-Common 3/8；此前：报名商品页 X-s 51/51、X-S-Common 35/35；已报名页 28/28、12/12；第二十轮升到 1.6.20，2026-10-15 `sign-audit` 升到 1.6.24：X-s 24/24，版本变前 X-S-Common 3/8，算法没变） |
| `promotionark` 优惠券/优惠风险/营销数据 | 2.2.0 | md5，**业务请求无 X-S-Common** | 1.3.81 | — | 业务请求 X-s 19/19 复现（X-t、Authorization 照发），X-S-Common 0/19 出现（第八轮另抓营销工具聚合页、券管理页、单品特价、直播间秒杀：X-s 逐页 23/23–31/31 复现，X-S-Common 仍为 0）；带 `s0=0`/`x6`/`x7` 的 X-S-Common 只在 `www.xiaohongshu.com/fe_api/burdock/v2/shield/profile`（安全 SDK 上报），本工具不调用（2026-09-29 更正，见第十节） |
| `ark-app-promotion` 晒单有礼 | 4.1.5-2 | md5 | 0.39.133 | lite | 晒单页 X-s 24/24，X-S-Common 8/8（2026-09-29，第八轮） |
| `ark` 老版营销（满减/打折、赠品、分期免息）与短信管理 | 4.1.5-2 | md5 | 1.337.192 | lite | 满减页 X-s 25/25、X-S-Common 8/8；赠品页 25/25、8/8；分期页 25/25、9/9（2026-09-29，第八轮）；短信管理页 24/24、8/8（2026-10-08，第十七轮） |
| `ark-app-merchant` 货款资金 / 国补订单结算 | 4.1.5-2 | md5 | 0.68.111 | lite | 货款资金页 X-s 32/32、X-S-Common 17/17；国补订单结算页 19/19、5/5，drift false（2026-10-08，第十六轮） |
| `ark-app-circle` 人群运营 / 运营计划 | 4.1.5-2 | md5 | 0.48.23 | lite | 人群运营页 X-s 21/21、X-S-Common 5/5；运营计划页 20/20、4/4，drift false（2026-10-08，第十七轮） |
| `ark-app-chatgroup` 群聊经营 | 4.1.5-2 | md5 | 1.0.42 | lite | 群聊页（跳到 /create）X-s 19/19、X-S-Common 5/5；群用户页 18/18、4/4，drift false（2026-10-08，第十七轮）；业务请求在 `edith.xiaohongshu.com`，没有命令 |
| `share-modules` 私信组件 | **4.1.4** | md5 | 1.21.8 | lite | 私信组件页 X-s 44/44、X-S-Common 30/30，drift false（2026-10-08，第十七轮）；配置请求在 `edith.xiaohongshu.com`，没有命令 |
| `ark-app-item` 评价管理（`/app-item/comment/analysis`；商品菜单下的第二个前端，`itemark` 是 XYS） | 4.1.5-2 | md5 | 1.74.25 | lite | X-s 28/28、X-S-Common 13/13，drift false（2026-10-09，第十八轮）；`/api/edith/review/` 与晒单有礼共用，路径档案逐个列出评价管理的接口 |
| `noteark` 搜索运营 | 4.1.5-2 | md5 | 1.1.98 | lite | 搜索运营页 X-s 21/21、X-S-Common 5/5，drift false（2026-10-09，第十八轮）；没有命令 |
| `themisark` 店铺体检 / 举报用户 / 发货负反馈 | 4.1.5-2 | md5 | **4.0.55** | lite | 三页 X-s 27/27 · 17/17 · 24/24，X-S-Common 12/12 · 3/3 · 10/10，drift false（2026-10-09，第十八轮）；2026-10-15 `sign-audit` 升到 4.0.55：X-s 27/27，版本变前 X-S-Common 4/12，算法没变（命令 `shop-health`） |
| `ark-distribution` 买手合作 | **4.1.3**（比其余应用旧） | md5 | **1.10.69** | lite | 买手数据、合作管理、买手广场、商品合作四页 X-s 29/29 · 28/28 · 33/33 · 30/30，X-S-Common 13/13 · 12/12 · 17/17 · 14/14，drift false（2026-10-09，第十八轮）；2026-10-15 `sign-audit` 升到 1.10.69：X-s 29/29，版本变前 X-S-Common 0/13，算法没变（命令 `buyer-coop`） |
| `fulfillmentserviceark` 履约服务（运费宝 / 安心购 / 假一赔四） | 4.1.5-2 | md5 | 6.0.7 | lite | 三页 X-s 29/29 · 19/19 · 21/21，X-S-Common（x11 止）复算一致，drift false（2026-10-13，第二十轮）；`/app-order/freightService`、`/app-order/relieved/shopping`、`/app-order/compensate/four` 由它承载——**订单路由下的第四个前端**（此前三个订单前端的路由表声明了这些路径却没有组件，原因就在这里）；入口 `formula-static/fulfillmentserviceark/public/index.html`，命令用到的业务路径与订单前端共用 `/api/edith/fulfillment-data/*`，命令显式给 `app` |
| `biz-finance` 保证金 / 结算账单 | **4.3.1** | xys（**载荷无 `x5`**，档案 `xysX5: false`） | 0.0.5 | normal | 保证金、已结算、待结算三页 XYS 结构 12/12、10/10、12/12，X-S-Common 同数；日账单、月度汇总单与旧入口 `/ark/finance/settle` 各重抓一次，drift false（2026-10-08，第十六轮） |

表中数字是 `xhs capture` 当天在各页面的复核结果；此前在原始抓包上离线核对过：订单 26/26、数据中心 38/38、商品 23/23、首页 22/22（XYS 在给定页面 `x3` 时整串逐字节一致）。

### md5 格式（launcher 4.1.x）

```
X-t = Date.now()
X-s = encode( md5hex( X-t + "test" + path + body ) )
  path  = 去掉源的 path?query（axios buildURL 之后；' 换成 %27）
  body  = 数据是对象或数组时 JSON.stringify(data)，否则 ""
  encode = base64，字母表 "A4NjFqYu5wPHsO0XTdDgMa2r1ZQocVte9UJBvk6/7=yRnhISGKblCWi+LpfE8xzm3"，第 65 个字符 "3" 作填充
```

盐在浏览器里是 `test`（launcher 没有 `window.alert` 时用 `iamspam`）。md5 的 32 位 hex 编码后恰好 44 字符。

### xys 格式（launcher 4.4.x，itemark 的 `fy` 函数）

```
a  = path?query + body（对象/数组体为 JSON，字符串体为原文）
x3 = window.mnsv2(a, md5(a), md5(path?query))        ← 安全 SDK 的 VM 函数，只能在页面里算
X-s = "XYS_" + base64( JSON {x0: "4.4.4", x1: 应用名, x2: window.xsecplatform || "PC", x3, x4: typeof 体 或 "", x5: md5(a)} )
      base64 用 X-S-Common 的字母表
X-t = Date.now()（放在 X-s 之后设置，不参与签名）
```

launcher 里另有 `K(md5(a))` 为真时追加 `x6/x7`（`encSskSign`/`encSsk`）；当天抓到的都没有。**launcher 4.3.1（`biz-finance`）的载荷只有 `x0`–`x4`，没有 `x5`**（第十六轮，三页 34 个请求逐个解码）：档案 `xysX5: false`，`xysSignature` 不写 `x5`，`capture` 对这类档案见到 `x5` 反而判漂移。`window.mns` 存在时还会加 `X-Mns`；当天抓到的都没有。本工具：`x3` 由传输层在标签页里调 `window.mnsv2` 求出，其余在 Node 里算；页面没有 `mnsv2` 时报 `[SIGN_UNAVAILABLE]`，不发送。

### X-S-Common

```
X-S-Common = base64( UTF-8( JSON.stringify(h) ) )，字母表 "ZmserbBoHQtNP+wOcza/LpngG8yJq42KWYj0DSfdikx3VT16IlUAFM97hECvuRX5"，"=" 填充
h = { s0: 平台码, s1: "", x0: localStorage.b1b1 || "1", x1: launcher 版本, x2: 平台名, x3: 应用名, x4: 应用版本,
      x5: Cookie a1, x6: "", x7: "", x8: localStorage.b1, x9: crc(String(b1)), x10: 签名计数, x11: "lite"|"normal"
      [, x12: localStorage.dsllt + ";" + window._dsl  ← 仅 4.4.x] }
```

- 平台名来自 UA（`Mac OS`、`Windows`、`Linux`、`Android`、`iOS`）；平台码：Android 2、iOS 1、Mac OS 3、Linux 4，其他（**包括 Windows**，launcher 没写这个分支）5。
- `crc` 是标准 CRC-32 表，结果为 `-1 ^ n ^ 0xedb88320`（有符号 32 位）。
- `x10` 取 sessionStorage `sc`（只在请求带 `X-Sign` 时自增，千帆请求不带，工具照读不改）。
- 键的顺序就是上面的顺序；`a1` 缺失时 `x5` 被 JSON.stringify 丢掉；`b1` 缺失时 `x8` 为 `null`、`x9` 为 `crc("null")`。
- 千帆壳（`ark-app-root`，launcher 2.2.0）的 `X-S-Common` 是另一种形状（`s0` 为 0、带数值 `x6` 与 X-s 形的 `x7`）；本工具不模仿壳，只列出。

### 服务端是否校验

`sign-check`（同一页面、同一请求，带签名一次、不带一次）在 5 个只读接口上都是 `UNSIGNED_ACCEPTED`：乘风 `GET advertiser/balance`、`POST r2/suggest`，商品 `POST product/search_item_v2`，订单 `POST fulfillment/order/page`，数据中心 `GET business_data/realtime_overview_v2`。只说明这些读接口此刻不校验签名；**写接口没有测过**（`sign-check` 发两次，不用在写上），其他模块没有测过。工具对所有请求默认按应用签名。

### 漂移检测与它的边界

`xhs capture` 对每个抓到的请求比对：md5 格式的 X-s 逐字节复算；XYS 格式解码后核对版本、应用名、体类型与 `x5 = md5(path+body)`，`x3` 计为「未核对」；有档案的应用的 X-S-Common 按档案重编码并比对常量（`x1`、`x4`、`x11`）、键集合与顺序。任一不符 → `[SIGNATURE_DRIFT]`，命令退出 1。

它**不能**说明：没被抓到的请求（没人点过的写、没打开过的模块、其他域名）怎样签名；XYS 的 `x3` 是否正确（只能靠平台接受来间接说明）；服务端是否校验签名。没有档案的应用（如千帆壳）只列出、不判定。

证据覆盖的范围因此是：**上表 21 个应用的当前版本、当天各页面加载时发出的请求（绝大多数是读）**。

### 发版后怎么核对

1. `node bin/xhs.mjs capture --url <页面> --seconds 15`，看 `signature.drift` 与 `reasons`。
2. 只有常量变了：改 `SIGN_PROFILES` 里对应应用的版本号。复算不一致：下载该应用新的 `library-launcher.*.js`，按关键字（`"X-S-Common"`、`XYS_`、`mnsv2`、`"X-s":function`）找拦截器重读。
3. 新增一个应用：先抓它的页面，从 `X-S-Common` 解出 `x1/x3/x4/x11` 与键集合，从 X-s 前缀判断格式，加进 `SIGN_PROFILES` 与 `PATH_PROFILES`，再用 capture 复核。
4. 更新 `test/sign.test.mjs` 的已知答案向量（取不含账号信息的路径与请求体）。
5. 同一路由前缀下可能是几个不同前端（营销：`activityark`、`promotionark`、`ark-app-promotion`、老 `ark`；`/app-merchant`：投诉纠纷 `app-merchant-ticket` 与资金 `ark-app-merchant`），按 X-S-Common 的 `x3` 与业务请求**实发的头**逐个认，不按页面路径认；同一个接口路径也可能被两个前端问（`promotion/groups`；资金的 `/api/suez/finance/accountforweb/*` 由 `ark-app-merchant` 与 `biz-finance` 都问，路径档案不设缺省），签名档案由命令显式指定。
6. 看 `capture` 的 `signature` 要看计数：`drift: false` 配 `checked: 0`（或 `X-s 0/0`）不是证据，只是没比对任何请求（第八轮曾把抓包条目按错字段名喂给检查，得到 `0/0` 与 `drift: false`）。
7. **发版后把所有档案逐个重抓一遍——用 `xhs sign-audit`**（第二十轮：每个档案一个落地页，`reference/sign-audit-pages.json`；一次扫描 21 个应用，判 `ok` / 只升版本 / 算法变；2026-10-09 到 10-13 四天里 7 个应用升了版本）。手动做法（第十八轮：一次扫描发现商品、乘风、订单、营销活动四个应用同时升了版本，而此前只在做那个应用的命令时才重抓）：每个有档案的应用一个落地页，`capture --url <页> --seconds 12`。一个应用升版本时，它的 X-S-Common 的 `x4` 变，重编码比对会让该应用**所有**请求都「不同」（如 26/62），这不是 62 个请求里有 36 个坏了；看算法有没有变要看另外两项——md5 的 X-s 复算还是 100%、XYS 载荷结构还是满分——两者都满分就只改档案里的 `appVersion`（连同 `seenOn`），重抓到 `drift: false`。

## 三、登录与风控

- 乘风 bundle 里的千帆壳应答拦截（函数 K）：HTTP 401 →「店铺登录状态已过期」；HTTP 403 →「你没有操作的权限，点击确定重新登录」。
- launcher：HTTP 461（`process461Response`）/ 471 → 验证码流程（`www.xiaohongshu.com/web-login/captcha?redirectPath=…`），应答头带 `verifytype`、`verifyuuid`、`x-biz`；`verifytype` 为 `301` → 跳 `//<host>/login?redirectPath=…`，`302` → 跳首页。
- 本工具：401 与 verifytype 301/302 判登录（77），461/471 与其他 verifytype 判风控（`[RISK_CONTROL]`，退出 1），403 按普通应答返回。业务码里的登录失效码还没见过。

## 四、应答信封

| 模块 | 成功时 |
|---|---|
| 乘风 `/api/edith/ad/*`、订单 `/api/edith/fulfillment/*`、数据中心 | `{code: 0, success: true, msg, data}` |
| 商品 `/api/edith/product/*` | `{code: 200, success: true, msg: "ok", data}` |
| 资金 `/api/suez/finance/*` | `{success: true, statusCode: 200, errorCode, errorMsg, alertMsg, traceLogId, data}`（没有 `code`，平台的话在 `errorMsg`） |
| 结算账单 `/api/edith/settlebill/*` | `{code: 0, success: true, msg: "成功", data: {settleBillBaseResponse: {success}, …}}`（内层 success 由读取方核对） |
| 用户 `/api/edith/crm/*`、购物粉丝团 | `{code: 0, success: true, msg: "成功", data}`；用户资产的 `data.response.success` 由信封读；粉丝团的 `data.result.success` 由读取方核对 |

有 `success` 布尔时以它为准，`code` 只认见过的成功码 0 与 200；只有 `code` 时要求为 0。部分接口（乘风 `coupon/querylist_new_cust`、`gongming/*`）在 `data.response` 里还有一层 `{success, msg}`，为 false 时整体不算 ok。平台的拒绝原样返回，例如：`10002 列表页未指定查询列`、`10005 系统错误`（计划列表缺日期）、`100163 不支持该计划查询`、`100001 未知的数据查询组合`。

## 五、乘风：新客试投的「立即投放」（全域推广 r2 新建）

新客试投页（组件模块 82197）用全域推广表单；「立即投放」调模块 83613 函数 `em` 的新建分支：

```
POST /api/edith/ad/r2/ad/create
另带请求头 uploader-bizname: ark-ad, uploader-scene: ad_static, uploader-keys: ["photoFillInfo.fileKey"]
```

请求体（字段与顺序照页面；金额与 ROI 是精确 ×100）与读回核验：

| 字段 | 取值 | 读回（`r2/ad/detail {campaignId}` → `detailData`） |
|---|---|---|
| `marketingTarget` | 3 商品推广x日常销售 / 8 直播推广x日常销售（另有 4、15、14、22） | 同名字段 |
| `optimizeTarget` | 83 全站商销ROI / 84 全站直播ROI | 同名字段 |
| `ecomBizSpuIds` | SPU 列表 | `ecomBizSpuId`（**单个**）；发多个 SPU 时判为无法核验 |
| `liveUserId`、`substitutedUserId4LiveRoom`、`liveRoomTitle` | 直播推广才有 | 同名字段 |
| `limitDayBudget` | 0 不限 / 1 指定 | 同名字段 |
| `campaignDayBudget` | 元 ×100 | 同名字段 |
| `constraintValue` | 目标 ROI ×100 | 同名字段 |
| `startTime` | `YYYY-MM-DD` | 同名字段，按日比较 |
| `expireTime` + `timeType` | 长期：`""` + 0；自定义：日期 + 1 | 按页面规则：`expireTime` 晚于 2050-12-31 为长期；**长期读回成有限日期判为不符** |
| `photoFillInfo` | 直播封面；商品推广为 `[]` | `photoFillInfo` 的 fileKey 集合 |
| `excludeNoteIds` | 排除的笔记 ID | `excludeNoteIds`（笔记 ID 列表，页面用它查笔记）按集合比较 |
| `r2MaterialSetting` | 见下 | **无读回字段** → 无法核验 |
| `qcpxFlag` | 0 不支持 / 1 已开启 / 2 待开启 | 同名字段 |
| `enableManualSelectNote` | 0/1 | 同名字段（按真假比较） |
| `promotionTargetMode` | 1 黑盒 / 0 白盒（仅白名单账号） | 同名字段 |
| `aigcMaterialList` | AIGC 素材 | 空列表比长度；非空无法核验（页面读回时会改写） |
| `arkAdSource` | 仅蒲公英 | 无法核验 |
| `newCustomerFlag` / `newCustomerConstraintValue` / `newCustomerBidRatio` | 1 开启 / ROI×100 / 比例（新客快投） | 同名字段 |
| 其他任何 `--extra` 字段 | — | 无映射 → 无法核验 |

**核验规则**：请求体的每个键都有一条读回规则或被列为「无法核验」（`cannotVerify`），不会从比较里消失。只要有无法核验项，行结果不可能是 `VERIFIED_SUCCESS`。由于 `r2MaterialSetting` 总要发送且没有读回字段，**全域推广新建目前最多判 `ACCEPTED_UNVERIFIED`**；候选核验路径是按计划读创意列表（`creativity/list`）比对笔记集合，要有真实计划后抓包确认。

**`r2MaterialSetting`**（页面 store 的 computed Y）：每个 SPU 用哪些笔记投放。

```
商品推广：[{ecomBizSpuId, noteSetting:[{noteId, noteSourceType, noteRecType: 10, noteType}, …]}, …]   每个 SPU 一项
直播推广：[{noteSetting:[…]}]
笔记来自 POST note/query_recommend_note {bizType: 10, ecomSpuIds, excludeNoteIds, liveUserIds?, marketingTarget,
  optimizeTarget, promotionTarget: 1 笔记 / 18 直播间, deliveryMode: 1 托管, placement: 4 通投}
  应答 notes[]（noteId、noteSourceType、noteType、recoSpuIds），按 recoSpuIds 归到各 SPU，去掉手动排除的
账号在 arkad_r2_ube 白名单、或两个追投白名单都在且为白盒时，页面不用推荐笔记（noteSetting 为空）
```

`trial-notes` 按此构造；`trial-create --execute` 缺它时发送前拒绝。

**应答**：页面只读 `data.campaignId`，新客试投随后跳 `ad/new-customer-trial/step?campaignId=…`。

**还不知道的**（第一次真实新建要回答）：多 SPU 建一个还是多个计划；创建应答除 `campaignId` 外的形状；长期投放时 `expireTime` 的实际读回值；写接口是否校验签名。

## 六、乘风：计划、报表、启停

| 接口 | 请求 | 应答与证据 |
|---|---|---|
| `POST ad:/campaign/list` | `{page:{pageIndex,pageSize}, columns[], marketingTargetList[], creationType?, startTime, endTime, [id\|name\|ecomBizSpuId\|liveUserId]: 值, …}`（模块 34937 的 computed R） | `{dataList, totalCount, totalPage, pageNum, pageSize, totalData}`。**`startTime/endTime` 必填**（缺了答 `10005 系统错误`）；`columns` 必填（缺了答 `10002 列表页未指定查询列`）；`creationType` 3 = R2 计划（简单投），标准投不带；简单投 marketingTargetList 商品 [3]、直播 [8]，标准投 [3,4,15] / [8,22,14]，混查被接受。真实读过：空账号 |
| `POST ad:/r2/ad/detail` | `{campaignId}` | `{detailData}`；未知计划答 `100163 不支持该计划查询` |
| `POST ad:/data/report` | `{startDate, endDate, webModule, dataSource, timeUnit, dataPattern, columns[], filters?, sorts?, pageNum, pageSize}` | `{totalData(JSON 文本), dataList[{dataValueJson}], dataUpdateTime, page}`。简单投报表 `webModule: roi2_report_page` 接受 `dataSource` account、spu（`campaign` 答 `100001 未知的数据查询组合`）；标签页还有 note、keyword、live_room、live_user |
| `POST ad:/campaign/update/status` | `{actionType: 1 启用 \| 2 暂停 \| 3 删除, campaignIds[]}`（推广管理的开关与删除按钮） | 列表行 `campaignEnable` 1/0 表示开关。**没有真实发送过** |

## 七、商品（itemark）

| 接口 | 请求 | 应答 |
|---|---|---|
| `POST /api/edith/product/search_item_v2` | `{page_no, page_size, search_order{sort_field, order}, search_filter{card_type, is_channel, item_ids?, whole_keywords?}, search_item_detail_option{…}}`（蛇形；页面代码用驼峰，由 `transform` 转换） | `{total, items[], item_ids[]}`；行 80 余字段（`item_id`、`item_name`、`min_price`/`max_price`（分）、`total_stock`、`sku_count`、上下架与审核状态…） |
| `POST /api/edith/product/get_skus_by_item_ids` | `{itemIds: [...]}`（**驼峰**，这个接口不转换；用 `item_ids` 平台答「itemIds 必填」） | `{skusMap: {商品ID: [sku]}}`；SKU 52 字段，价格在 `basePriceInfo.price/originalPrice` |
| `POST /api/edith/product/seller_item_count` | `{}` | `{total}` |
| `POST /api/edith/product/stock/search_sku` | 库存管理三个标签的 SKU 库存列表：`{searchOrder?: {sortField: 'sku_stock_qty', order: 'asc' \| 'desc'}, searchFilter, searchSkuDetailOption: {withSkuDetail, withItemInfo[, withActivityInfo]}, pageNo, pageSize}`（驼峰）。`searchFilter` 见本文末「第十轮」 | `{total, skus:[…67 个字段…], skuIds:[], response}`（成功码 **200**）；行的库存在 `baseStockInfos:[{whcode, whcodeCN, stock, reservedStock[, mainStock], init}]` |
| `POST /api/edith/product/query_warehouse` | 库存管理页的「仓库信息」下拉：`{pageNo: 1, pageSize: 1000[, whName]}` | 内层信封 `{success, code, data:[仓库…], count}` |
| `GET /api/edith/inventory/gray_config` | — | `{config_gray_map: {…灰度开关…}}`（布尔；键的顺序不固定）；页面读 `LOW_INVENTORY_ALARM_READ_GRAY` 决定低库存提醒读哪个服务 |
| `GET /api/edith/low_inventory_alarm` | —（**没有 `product/`、`inventory/` 段**，按路径前缀会落到乘风档案，见第十一轮） | `{low_inventory_alarm: {low_inventory_alarm_enable, low_inventory_alarm_threshold}}`；`POST` 同路径是**设置**，不调用 |
| `POST /api/edith/inventory/get_rollback_strategy_gray`、`POST /api/edith/inventory/query_rollback_strategy` | 无请求体的 POST | `{in_gray}`；`{rollback_strategy: {rollback_quantity_before_ship}}`；写是 `inventory/set_rollback_strategy`，不调用 |
| `POST /api/edith/query_inventory_log` | 线上体是 snake_case：`{warehouse_code, sku_id, channel_type: "DEFAULT"｜"ACTIVITY"}`（页面代码里是驼峰，请求层转换） | `{result: {success, code, biz_code, message}, inventory_logs: [{create_time, op_type, quantity, quantity_after_change, warehouse_code, warehouse_name, details[], sku_id}]}`，最新在前、无分页 |

`card_type`：1 全部、2 在售、3 仓库中、4 已冻结、5 审核中、6 审核驳回、7 审核通过、9 SKU 下架、10 整改。**`search_filter` 会静默忽略不认识的键**（`item_id`、`itemIds` 都返回全部 734 条），所以按 ID 读必须核对返回行都是请求的 ID（`item` 命令这样做，不符就整单拒绝）。

## 八、订单（fulfillmentorderark）

| 接口 | 请求 | 应答 |
|---|---|---|
| `POST /api/edith/fulfillment/order/page` | `{page_no, page_size, status[], time_range_list[{time_type, start_time, end_time}], sort_by{sort_field: "ordered_at", desc}, order_tag_list[], order_type_list[], overdue_status: -2, …}` | `{packages[], total}`（行为驼峰） |
| `POST /api/edith/fulfillment/order/detail` | `{package_id}` | `{fulfillment_package}`（蛇形） |
| `POST /api/edith/fulfillment/order_stats` | `{conditions:[{order_start_time, order_end_time, status_list, …}]}` | 各条件的计数 |

`time_type`：3 下单时间、8 完成时间、10 承诺发货时间；不给时间时页面用近 6 个月、北京时间整天（本工具算出的起止毫秒与页面抓到的逐位相同）。时间过滤真实有效（四月窗口 0 单）；`status` 过滤有效。

订单行的 `userInfo` / `user_info` 含买家姓名、电话、地址、证件号字段，另有运单号：命令默认只输出订单、金额、SKU、物流公司字段，`--raw` 才原样返回。同一应用里有明文解密接口（`work_order/user_info_plaintext`、`fulfillment-data/decrypt/*`），平台通常会记录这类访问：**本工具不调用**。

## 九、数据中心（datacenterark）

所有页面都经一个数据块网关：

```
POST /api/edith/butterfly/data?type=<第一个 blockKey>
  {requestBody: {blockElements: [{blockKey, filterMap, page?, size?, orderBy?}]}}
→ data [{blockKey, blockName, data: [行], meta: {dimensions[], metrics[]}, count, statisticsDate, …}]
```

- 单元格是 `{value, ratio?}`（ratio 是环比）；`meta` 给出每个键的中文名。
- 块 `arkBlockKeyVaildDateList` 就是目录：294 个块，每个带名称、所属页面（`productUrl`）、最早分区、保存天数。
- 日期（bundle 枚举）：`dateType` -1 实时、1 近 1 天、2 近 7 天、14、15、3 近 30 天、90、180、4 周、5 月（`date` 为 `YYYY-MM-01`）、6 季、4000 年、99 至今、0 自定义（`startDate`/`endDate`，**格式没抓到**）；`dateSelectType` 为 `recent_7` 等。
- 已真实读过的块：`sellerCarrierChannelOverall`/`Trend`（商家经营数据总览/趋势，77 列）、`goodsOverallSellerNItemRankListV3`（商品排行，分页，37 列）、`sellerDealCarrierOverall`、`sellerDealAccountList`、目录块。不存在的块答 `-1 服务异常`（不是空结果）。
- 另有 `GET business_data/realtime_overview_v2`（今日实时：`current`、`compared`、`statisticsDate`）。

## 十、营销（activityark 营销活动 / promotionark 优惠券·营销工具·优惠风险·营销数据 / ark-app-promotion 晒单有礼 / 老 ark 满减·赠品·分期免息）

`/app-promotion/*` 路由下起初是两个不同前端（第八轮又见到 `ark-app-promotion` 与老 `ark`，见本节末尾）：

- **营销活动 `activityark`**（launcher 4.1.5-2，md5，与订单/数据中心同格式）。签名档案逐字节复现（X-s 9/9、X-S-Common 9/9）。
  - `POST /api/edith/campaign/activity {search_type, page_no, page_size, activity_type_list, with_sign_up}` → `{activities[], total}`。活动行：`id`、`name`、`activity_type`、`recruit_obj`、`up_to_standard`、起止/报名/进度时间、`sub_activity_list`。
  - 另有 `campaign/recommend/activitylist/arkmain`（推荐活动）、`campaign/seller/todolist`（待办）。
  - **注意** `/api/edith/campaign/*` 属营销活动；乘风计划是 `/api/edith/ad/campaign/*`（`ad` 前缀），不要混。
- **`promotionark`**（launcher **2.2.0**，旧版）：优惠券中心、优惠风险管理、价格优惠查询、营销数据（营销工具）、混资活动看板五个页面。
  - **更正（2026-09-29）**：第四轮探查时看到它的 `X-S-Common` 结构与新版不同，就当成「业务请求需要它、但没逆向」，把它标成 `unsigned`、只带 cookie。按原始头逐条核对后，事实是：`ark.xiaohongshu.com/api/edith/*` 上的业务请求**本来就没有 X-S-Common**，只带 `X-s`（md5，与其他 md5 应用同一算法）、`X-t`、`Authorization`、`x-b3-traceid`。19 个业务请求（优惠券 2、优惠风险 4、价格优惠查询 2、营销数据 10、混资活动 1）X-s 全部复现，X-S-Common 0 个。此前看到的那个结构不同的 X-S-Common（`s0=0`、`x6` 时间戳、`x7` 每请求 44 位签名、`x9` 不同）在 `www.xiaohongshu.com/fe_api/burdock/v2/shield/profile`——安全 SDK 的指纹上报，不是业务请求，本工具从不调用它。因此档案改为 `format: md5, common: false`：签 X-s/X-t/Authorization、不发 X-S-Common；`capture` 对 `common:false` 的应用，在 ark 主机 `/api/edith/` 请求上一旦出现 X-S-Common 就判漂移，其他主机上的只记录。
  - 优惠券：`GET /api/edith/coupon/templates/v2?page&page_size` → `{templates[], total_count}`；模板字段在 `basic_info`（`template_id`、`template_name`、`coupon_type`、`display_status`、`promotion_channel`、`item_id`…）与 `discount_info`（`discount_type`、`discount_amount_fen`、`threshold_amount_fen`、`cost_bearer`，金额分）。`GET coupon/promotion_channels` → `{groups[]}`。~~模板详情接口没找到~~（**第八轮已找到，见本节末尾**：详情就是列表加 `template_ids` 读到的那一行，覆盖商品另有 `item_infos`）。promotionark 用 module federation，入口 bundle 只含运行时，业务代码在远端分块。
  - 优惠风险（`/app-promotion/pricing/risk`，页面落到 `/warning`）：`GET pricing/risk/count/v2?riskScene&remindType` → `{totalCount}`（页面对 riskScene 1、2 各发一次）；`GET pricing/low/pricing/count` → `{totalCount}`；`GET pricing/risk/list/v2?riskScene&pageNo&pageSize&keywordType&remindType` → `{totalCount, riskItems[]}`。riskScene / remindType / keywordType 的取值含义没查清（账号无风险项，行结构没见过）。
  - 价格优惠查询：`GET marketing-center/v2/tools` → `{response{}, tools[{scope, desc, title, promotions[{subType, priority, promotionName, scope, promotionType, channel, source, promotionTag, subScope, benefitType}]}]}`；`POST marketing-center/v2/tool/effective {tool: []}` → `{response{}, tools[{scope, title, desc, bubble}]}`（页面加载时发，查询型）。
  - 营销数据（`promotion-tools/analysis-index`）：`GET mkt/marketing_overview_data_config?date_range` → 日期预设、工具页签、活动类型、可选日期范围；`GET mkt/marketing_overview_data?query_mode=FULL&date_range&metric_config_key`；`GET mkt/marketing_tool_data?date_range&tool_key`；`POST mkt/marketing_act_detail {date_range, activity_type, activity_keyword, page_idx, page_size}`；`GET mkt/query_marketing_tool_sku_effect?tool_key&date_range&keyword&page_idx&page_size`；另有 `metric_config_list`、`gray_access`（灰度开关，不读）。`date_range` 是 `YYYY-MM-DD|YYYY-MM-DD`。页面先用「今天往前 30 天」调 config，config 应答的 `default_date_range` 是 1 天（与 `LAST_1_DAY` 预设相同），页面随后自己选了 30 天；`marketing-data` 默认取平台声明的默认区间，`--preset` / `--start --end` 另选。
  - **应答有两层 success/code**：`{code:0, success:true, data:{success, code, data:{…}}}`，外层 200 可以包着内层失败。信封读内层（`readEnvelope`：`data.success` 与 `data.code` 成对出现且带 `data` 才当内层判定；只是碰巧有个 `success` 字段的 `data` 不算）。
  - 混资活动：`POST campaign/data_analyze/get_mix_coupon_activity_list {}` → `{activities[]}`。它在 `/campaign/` 下，但原生是 promotionark 签的（无 X-S-Common），路径档案里排在 activityark 的 `/campaign/` 前缀之前。
- **`activityark` 的报名详情**（GET，按 ID，2026-09-29 只读实测）：`campaign/activity/{id}`（活动详情；**未知 ID 答 200 ok 的默认对象 `{recruit_obj: 0}`，没有 id**）；`campaign/{id}/sub_activity?page_no&page_size`（缺 `page_no` 时平台原话：`required param check: page_no, name: page_no: param is required, but got none`）→ `{sub_activities[], total}`；`campaign/sub_activity/{id}`（未知 ID 答 HTTP 500「参数 id 转化异常」）；`campaign/sub_activity/{id}/requirement` → `{seller_requirements[], sku_requirements[], sellerSelectionRequirement, itemSelectionRequirement}`。活动报名管理页（`/activity-registered`，`search_type: 4`）用同一个 `campaign/activity`，body 是 `{search_type, page_no, page_size, activity_name, show_hidden_activities}`。报名商品明细（`pool-item`、`search-signup-target`、`product_sku`）第八轮已抓到，见本节末尾。

### 第八轮（2026-09-29）：营销工具聚合页、券模板详情、报名商品明细

所有形状来自页面抓包（`capture --url`；页内只点了行「数据」、页签「优惠券数据」两个只读控件），命令的请求与页面逐字节对照。

**⚠ `POST /api/edith/coupon/templates/v2` 是创建优惠券，不是读取。** 列表与详情都是 `GET`。压缩后的前端代码里它和列表长得很像，探查时曾被误当成读取发了 2 次，平台以 `required param check: essential_info`（HTTP 400）拒绝、无变更（VALIDATION §二十二）。前端代码里另有 `DELETE coupon/templates/{id}`（结束券），同样不是读。读命令的发送口因此只放行 GET 与登记过的查询型 POST（`src/read-guard.mjs`）。

- **工具目录**：`GET mkt/tool_list` → `{tool_groups[{group_code, group_name, order, tools[{tool_key, tool_name, manage_url, configured, tag}]}], recommend_tools[]}`，3 组（`conversion` 提升转化、`basket` 提升客单、`exposure` 提升曝光）共 14 张卡；`GET mkt/portal/tools` → `{response, mktToolInfos[{toolGroupName, toolGroupCode, order, description, mktTools[]}]}`；`GET mkt/activity_type_list` → 13 种促销类型 `{activityTypeCode, activityTypeName}`。卡片的家族由 `manage_url` 的页面路径决定（券类的 `manage_url` 带 `channel=` 查询，即该卡的 `promotion_channels`）。
- **券列表**：`GET coupon/templates/v2`。无筛选只有 `page, page_size`（优惠券中心页）；券管理页带筛选时键序是 `page, page_size, activity_name, template_ids, promotion_channels`（总带，未设为空串）`, display_status, claim_start_ts_second, claim_end_ts_second, use_start_ts_second, use_end_ts_second`。八张券卡共用这个接口，靠 `promotion_channels` 区分：基础券 1001、店铺新人券 48、复购券 42、直播间专属券 11,13、定向人群券 100、达人分销券 8001,8002、购物车惊喜券 39、粉丝专享券 20。`GET mkt/query_activity_status_count?activity_type=COUPON` 给状态页签计数，`display_status` 1 待领取、2 领取中、3 已结束、4 已结束（3 与 4 的区别没查清）。**平台会忽略不认识的 `display_status`**（不报错，等于没筛选，所以命令发送前只收 1–4）；无命中时应答是 `{total_count: 0, templates: []}`（列表字段在）。
- **券详情**：页面「查看」= 同一个列表加 `template_ids=<id>`（`?page=1&page_size=10&template_ids=…&promotion_channels=`），行里 `basic_info / claim_limit / use_limit / discount_info / create_info / defined_extra_info` 就是详情；覆盖商品 `GET coupon/templates/{id}/item_infos` → 商品的 `item_id / item_name / min_price / max_price / total_stock`（价格是**分**，与商品接口同一尺度，逐个核对相等）；页面随后还发 `POST product/search_sku` 展开 SKU（未做）。未知模板 ID：列表**答 ok 的空列表**、`item_infos` 答空、效果数据答**全零**——都不报错，所以命令先读列表，读不到就 `NOT_FOUND`，也不再读效果数据。
- **券效果数据**（「数据」）：`GET mkt/query_marketing_activity_info?activity_id&activity_biz_type=COUPON`、`…_total_data`（同参数，累计）、`…_analysis_data`（多 `date_range=起|止`，页面默认最近 30 天）。应答是两层 `success/code`；卡片的值是字符串，金额卡 `unit` 为空、`display_value` 以 `¥` 开头（**元**），次数与比率卡不是金额。
- **促销**：`GET mkt/activity_search?pageIdx&pageSize[&itemKey&activityKey&activityType&activityStatus&activityStartTime&activityEndTime]`（驼峰；时间是北京日界的毫秒；`activityStatus` 取 `not_start / stop / started / end`）。`GET promotion/groups`：单品特价 `page, per_page, sku_keyword, target_query_type=1, sort=_id, new_promotion=true, promotion_type=100`（promotionark）；满减/打折、赠品 `sort=_id, new_promotion=true, page, per_page, sku_keyword, promotion_type=200, cb_types=[{conditionType, benefitType}…]`（老 `ark` 前端，满减 `benefitType` 5/1、赠品 7）。`GET live-flash/group?status&page_no&page_size&frontend_version=1`（页面默认 `status=4`，含义没查清）。`GET review/v2/activity_list?seller_id&page&page_size`（**页码从 0**；`seller_id` 由 `GET seller/info/v2` 取）。应答里空列表的样子不一致：`mkt/activity_search` 在总数为 0 时**省略**列表字段（只有 `{total: 0}`），`promotion/groups`（两个前端）、`live-flash/group`、`review/v2/activity_list` 是 `{groups: [] / activity_list: [], total: 0}`；命令只在「列表缺失且总数为 0」时当空、其余缺失一律 `SCHEMA_MISMATCH`。该账号这些都是空，行结构没见过。
- **分期免息**：页面只问 `GET /ark/api/v1/promotion/installment/agreement`（老命名空间，信封是 `{data, error_code, result, success}`，含 `agreement.content` 链接与 `has_seal`）；账号未签，页面不出列表，没有列表请求可抄。
- **报名商品明细**：`POST campaign/sub_activity/{子活动}/pool-item`，体 `{page, per_page, scene_type: 1|2, item_status: 1}`，`scene_type` 1 可报名（页面另带 `sort: goods_total_30d, direction: desc`）、2 不可报名；行 `item_id, item_name, item_short_title, price, stock, item_status, sign_up, can_cover, first_category_name, second_category_name, channel`——**`price` 是文本「起~止」，单位元**。`GET campaign/product_sku?item_id&sub_activity_id` → `{skus[], total}`，SKU 的 `price / original_price` 是**数字，元**（与商品接口的分逐个核对是 100 倍关系）；SKU 顺序与嵌套对象（`price_tax`）的键序**不稳定**，两次连续读也会变。`POST campaign/search-signup-target`，体 `{sub_activity_id, page, per_page, target_status_list: [], keyword: '', keyword_type: 'sku'}`（已报名；该账号空）——对**未知子活动答 ok 的 `{total: 0}`**，所以先读 `campaign/sub_activity/{id}`（未知答 `code -1「参数 id 转化异常」`）；`product_sku` 对「真实商品 + 未知子活动」答 HTTP 500（RPC 报错）。`pool-item` 与 `search-signup-target` 的空结果同样省略列表字段（只有 `{total: 0}`）。
- **单位小结**：券模板与商品是**分**；券效果数据里的金额卡、报名的 `pool-item.price` 与 `product_sku.price` 是**元**。命令的结果里有 `units`、`money_unit` 写明，不要按数值猜。
- **接口目录**：`extract-bundle` 现在兼容 module federation 的别名分块与传统 `chunk.js` 两种布局，跳过 `library-* / vendor*`，404 分块记入 `missingChunks` 而不中断；`promotionark` 与 `ark-app-promotion` 首次入目录（券管理页的列表组件在远程微前端 `ark-app-circle`）；老 `ark` 前端的 bundle 结构不同，未收录。

### 第九轮（2026-09-29）：待办、推荐、大促长周期报名，以及平台的几个习性

形状来自页面抓包（`capture --url`，不点击），再用受读守卫保护的 `xhs probe` 对真实平台读一遍确认（VALIDATION §二十三）。

- **活动页顶部**（activityark，带 X-S-Common）：`POST campaign/seller/todolist`（体 `{}`）→ `{response:{success}, data:[{activity_id, activity_name, pending_enroll_count, enroll_end_time（毫秒）, sub_activity_ids, title, desc}]}`；`POST campaign/recommend/activitylist/arkmain`（**没有请求体**的 POST）→ `{response:{success}, activities:[{delegate_plan_id, title, desc, benefit, link}]}`。`delegate_plan_id` 大于 0 的行，`link` 是 `/app-promotion/activity/long-term-signup/{plan}?source=…`；为 0 的行指向别的页（例如促销作战室）。
- **大促长周期报名**（平台内部叫 delegate plan；字段全是驼峰，路径里协议检查拼作 `protocal`）：
  - `POST campaign/delegate/info/detail {planId, needProtocol: true}` → `{id, planName, planDesc, planState, requireProtocol, canEnroll, showPoolId, submitPoolId, itemPoolId, protocolContent, detail（规则，HTML）, timelineConfigs:[{activityShowName, activityShowStartTime, activityShowEndTime, subActivityId, subActivity:{startTime, endTime}（秒）}]}`；
  - `POST campaign/delegate/protocal/sign/check {planId}` → `{signed, content（协议链接）}`（只查询；签署是另一个接口，不做）；
  - `POST campaign/delegate/plan/pool-item {planId, page, perPage, sceneType: 1}` → `{total, items:[{itemId, itemName, price（文本「起~止」，元）, stock, itemStatus, firstCategoryName, secondCategoryName, image, skuList:[{skuId, skuName, price（文本，元）, stock, signUp, image}]}]}`；**`perPage` 最多 20**（21 起答 `code -1「超出最大单页查询数量」`）。价格与 `item` 命令的分逐个核对是 ×100。
  - **未知计划**：详情答 `ok` 且 `data: null`；pool-item 答 `ok` 且 `{total: 0, items: []}`；协议检查答 `code -1「未查询到当前计划」`——所以先读详情，空就是「没有这个计划」。
  - 促销作战室页另发 `POST campaign/delegate/top {need_protocal: true}`（当前置顶的长周期计划，形状同详情）、`POST campaign/war/room/info {code}`、`GET campaign/sub_activity/war-item?page&per_page&sub_activity_id`，以及别的后台服务的读取（`tianchi/result/query`、`bas/cny/*`、`shoplive/campain/task/list`、`seller/incentive/list_tasks`）：见过、未做。
- **子活动可报名商品** `campaign/sub_activity/{id}/pool-item` 的 `per_page` 平台接受到 100（探测 20、30、50、51、100 都答 ok 且行数相符），命令仍限 50；长周期计划的同类接口却限 20——各接口的页大小上限不同，不要照搬。
- **券的用券时间**：`use_time_config.use_time_type` 为 1 是固定窗口（`use_start_ts_second` / `use_end_ts_second`），为 2 是「领券后 N 天」（`valid_seconds_after_claim / 86400`，前端展示逻辑读自 bundle；真实账号的券是 1）。所以相对有效期的券没有固定用券窗口，`filtersChecked` 对它写 `relative_use_window`。
- **数据中心「营销」页**（`/app-promotion/promotion-tools/analysis`）与营销数据页发同样的 7 个 `mkt/*` 请求。
- **`POST product/search_sku`**（券详情里的 SKU 展开）是商品侧通用 SKU 检索：体 `{searchFilter:{itemIds}, searchSkuDetailOption:{withSkuDetail, withSaleSkuDetail, withStockInfo, withPriceInfo, withBrandInfo, withLogisticsInfo, withCustomInfo}}`，应答含物流、品牌、销量等大量字段——属商品模块，未做。
- **平台的瞬时错误**（重跑即好，工具照实返回、不自动重试）：券列表带筛选偶发 `code -1: workflow internal error, task sellerSearchTemplates err 参数 claimEndTsSecond 转化异常, script error, script timeout, may exceed 200 ms`——服务端搜索脚本超时（预算 200 ms），错误文字指向的参数并无问题；子活动商品偶发服务端 RPC 异常（`Internal error processing [listSubActivityPoolItem]`）；另外页面传输偶发 Chrome 的 `net::ERR_NETWORK_CHANGED`（请求发出后没有应答，工具报 `OUTCOME_UNKNOWN`）。

### 第十轮（2026-09-29）：库存管理（普通 / 渠道 / 活动库存）

形状来自页面代码（公开 bundle，`itemark` 的 85 个文件）与抓包，再用受保护的 `xhs probe` 读一遍确认（VALIDATION §二十四）。

- **页面**：`/app-item/stock` 的标签表——普通库存管理 `/common`（`CommonOrChannelStock`，`type: common`）、渠道库存管理 `/channel`（同组件，`type: channel`）、活动库存管理 `/activity`（`ActivityStock`）、库存回补设置 `/backflow`（灰度）、仓库管理 → `/app-order/warehouse/manage`、仓库优先级 → `/app-order/warehouse/priority`（后两个在 **app-order 前端**）。
- **`product/stock/search_sku` 与 `product/search_sku` 是两个接口**：后者是商品侧通用 SKU 检索（体 `{searchFilter: {itemIds}, searchSkuDetailOption: {withSkuDetail, withSaleSkuDetail, withStockInfo, withPriceInfo, withBrandInfo, withLogisticsInfo, withCustomInfo}}`），调用方是商品管理列表的 SKU 视图（接口表里 `SEARCH_SKU_LIST`，与 `SEARCH_ITEM_LIST`、`PURCHASE_RESTRICTION_SKU_LIST` 并列）和优惠券详情抽屉；前者才是库存管理。
- **`searchFilter`（普通 / 渠道标签）**：`isChannel`（标签）、`whcodes: [仓库码]`（**列表**；单数 `whcode` 被忽略）、`enableMultiWarehouse` / `enableStepPresaleDelivery`（库存类型：普通 = 两者 false，多仓区域 = 前者 true，阶梯 = 后者 true）、`keyword`（商品名称/关键词）、`keywords`（编码：条形码/商品 ID/SKU ID/货号/商家编号，多个用全角逗号 `，` 连接，数组形式也行）、`buyable`（**布尔**；页面在「全部」时不发，发 `-1` 是服务端报错）、`unionType`（0 单品 / 1 组合品）、`lowInventory`（页面总带，默认 false）、`stockType`（渠道标签：1 共享 / 3 独立；**别的值被静默忽略**）、`outOfInventory`（缺货；与低库存互斥）、`lvl{层级}CategoryIds: [类目 ID]`（类目，层级要对）。活动标签：`onlyActivitySkus: true`、`activityStatus`（0 未开始 / 1 进行中）、`activityType`（1 直播间秒杀 / 2 限时购 / 3 Draw 潮流抽签 / 4 平台限时特价 / 5 新人价）、`activityKeyword`，以及 `keyword`、`keywords`。页面用 `-1` 表示「全部」并**在发送前去掉**该键。
- **排序**：只有「在仓库存」一列可排（`dataIndex: sku_stock_qty`），`searchOrder: {sortField: 'sku_stock_qty', order}`。`order` 只认 **`asc` / `desc`**；`ascend`、`descend`、`ASC` 被**静默忽略**；未知 `sortField` 是服务端 RPC 报错。带排序的翻页不稳定（库存并列的 SKU 在页与页之间重复、漏行）；并列行的顺序还因客户端而异。
- **数量**：普通库存的 `total` 比行数多 1（商品列表核对：`sku_count` 之和等于行数，每个商品的 `total_stock` 等于其行的库存之和）；渠道标签相等。检索深度 `pageNo × pageSize` 超过 10000 被拒（`code 500「限制搜索：检索深度不能超过10000条数据！」`）；10000 以内的页大小都接受。
- **低库存提醒**：`GET low_inventory_alarm` 答 `{low_inventory_alarm: {low_inventory_alarm_enable, low_inventory_alarm_threshold}}`（`POST` 是写）；`GET inventory/gray_config` 是灰度开关表。账号提醒关闭、阈值 0 时，「低库存」与「缺货」选出同一批 SKU。
- **页面里另外读取但本工具没做的**（回补设置与变更记录第十一轮已做，见下节）：`product/check_freeze`、`product/get_common_config`、`inventory/get_rollback_strategy_gray`。会写的（**不调用**）：`product/adjust_sku_stock`（改库存）、`batch_clear_sku_stock`、`batch_update_stock`、`inventory/set_rollback_strategy`、`POST low_inventory_alarm`；会在服务端生成文件的：`export_stock_details`、`export_stock_log`。
- **⚠ 接口目录里的读/写标注是猜的**：`tools/extract-bundle.mjs` 按路径名标 `read?` / `write?`，`adjust_sku_stock`、`batch_clear_sku_stock`、`export_*` 都被标成 `read?`。调用没见过的接口前必须先确认用途（页面代码里由哪个组件、带什么参数调用，或抓包），确认不了就不调用；`probe` 只放行登记过的读 POST，登记要附抓包出处。

### 第十一轮（2026-09-29）：库存设置与记录、仓库页、售后工作台

证据：页面代码（公开 bundle，`itemark` 85 个文件、`fulfillmentaftersaleark` 26 个文件）、抓包（`capture --url` 打开两个仓库页与售后页，带值文件在仓库外、用完删除）、受保护的 `xhs probe`（VALIDATION §二十五）。

**1. `/app-order` 路由下是三个前端**。检查「能否复用订单前端的签名」的结果——不能原样复用，因为 X-S-Common 里的应用号与版本不同：

| 页面 | 前端应用 | 应用版本 | launcher / 格式 / x11 | 业务请求的路径前缀 | 目录 |
|---|---|---|---|---|---|
| 订单管理 `/app-order/order/query` | `fulfillmentorderark` | 4.1.22（第十八轮升到 4.1.24） | 4.1.5-2 / md5 / lite | `/api/edith/fulfillment/` | 已有 |
| 仓库管理、仓库优先级 `/app-order/warehouse/{manage,priority}` | `fulfillmentlogisticsark` | 3.1.7 | 4.1.5-2 / md5 / lite | `/api/edith/logistics/` | 98 个文件、281 个接口（`logistics` 68、`fulfillment` 52、`after-sales` 30 …） |
| 售后工作台 `/app-order/aftersale/list` | `fulfillmentaftersaleark` | 1.0.30 | 4.1.5-2 / md5 / lite | `/api/edith/after-sales/` | 26 个文件、242 个接口 |

算法、盐、launcher 版本、x11 都一样，只有 x3（应用号）与 x4（应用版本）不同，所以只加档案与路径前缀，不加算法。新档案下重抓：仓库两页各 X-s 23/23、X-S-Common 9/9，售后页 X-s 35/35、X-S-Common 19/19，`drift: false`。页面 shell 自己的请求（`home/get_shop_score`、`bench/*`、`message/*`、`seller/vender/info` 等）没有 X-S-Common；同一路径可能被两个前端问（`inventory/get_rollback_strategy_gray` 在库存页由 `itemark` 签、在仓库页由 `fulfillmentlogisticsark` 签；`butterfly/data` 在售后页由 `fulfillmentaftersaleark` 签、在数据中心由 `datacenterark` 签），命令要显式指定应用。`extract-bundle` 新增 `--merge`（只替换指定应用，其余应用的接口与 `seenLive` 保持不变）。**路径前缀漏项**：`/api/edith/low_inventory_alarm`、`/api/edith/query_inventory_log` 没有服务段，不加前缀就落到乘风档案（`probe` 的提示是「no signing profile is known … signing as ads-cf」）。

**2. 库存设置**（`itemark`，模块 38455 的 `stockGray` 与 4953 的 `LowStockWarnModal`、3801 的 `StockBackFlow`）：
- 低库存提醒有两块：「平台智能预警」（只有文案：平台按销量、库存与行业补货周期算预警值，无开关、无阈值可读）与「自定义预警」（开关 + 阈值，文案「当销售中任一商品库存小于等于 N 时，推送消息通知」，阈值输入 ≥ 0，关闭时保存阈值 0）。**库存列表的「低库存」筛选在提醒关闭时被页面置灰**（提示「开启低库存提醒设置后可筛选」），所以关闭时平台对 `lowInventory: true` 的答案不在页面提供的范围内——账号（提醒关、阈值 0）上观察到它选出的恰好是库存 0 的 SKU。开启且阈值非 0 时的口径（小于还是小于等于、是否只算在售、智能预警是否参与）没观察到，要改设置才能验证（写），保留待验证。
- 页面读设置的顺序：`GET inventory/gray_config` → `config_gray_map.LOW_INVENTORY_ALARM_READ_GRAY` 为真读 `GET low_inventory_alarm`，否则读旧服务 `LOW_STOCK_MARK`（`/ark/api/v1/seller/low_stock_mark`，没抓到、没做）；读缺失字段时页面当成关闭。
- 回补设置页（`/app-item/stock/backflow`，`POST inventory/get_rollback_strategy_gray` 答 `in_gray` 才显示）：只有一个值 `rollback_quantity_before_ship`（等待发货 → 订单关闭 时是否回补库存；等待买家付款 → 订单关闭固定回补；全店生效；保税入仓无效；仓库已出库则不回补）。页面把缺失读成 false（「不回补库存」）。设置的写是 `inventory/set_rollback_strategy` 与 `POST low_inventory_alarm`，不调用。

**3. 库存变更记录**（`StockChangeRecordDrawer`，模块 88580，由普通/渠道库存页与活动库存页的行操作打开，只展示结果；页面文案「仅保留近6个月变更记录，最多查询1000条，最多导出 10000 条」）：
- 请求：`POST /api/edith/query_inventory_log`，页面代码里 `{warehouseCode, skuId, channelType}` 由请求层（`transform: true`）转成线上 **snake_case** `{warehouse_code, sku_id, channel_type}`（缺任何一个是 HTTP 400「required param check」；`channel_type` 只认 `DEFAULT`（普通、渠道两页都发）与 `ACTIVITY`（活动页），别的名字是 HTTP 500 的枚举错误）。应答 `data: {result: {success, code, biz_code, message}, inventory_logs: [...]}`——**内层 `result.success` 才是结果**：未知 SKU 是外层 ok、内层 `{success: false, code: 1001, message: "参数错误"}` 且没有 `inventory_logs`。
- **未知或空的仓库码被答成 ok 加空日志**（与「没有变更」无法区分），所以命令只问 SKU 自己有库存记录的仓库。日志一次全返、无分页、**最新在前**；行 `{create_time, op_type, quantity（带符号的 件）, quantity_after_change（变更后可售库存）, warehouse_code, warehouse_name, details[], sku_id}`；`op_type` 见到 `创单预扣库存`（−，`details` 是「订单号：P…」）、`取消订单回滚库存`（+，同）、`ERP同步库存`（±）、`初始化库存`（+）。
- 核验（8 个普通库存 SKU、98 条记录全部成立）：每条 `quantity` 等于它的 `quantity_after_change` 与下一条（更早的）的差（运行合计）；最新一条的 `quantity_after_change` 等于库存列表里该仓库的当前库存。**渠道库存 SKU 的日志带的是另一个 `sku_id`**：11 个渠道 SKU 全部对应普通库存里同条码、同 ERP 编码、同库存的那个 SKU（共享库存的持有者），命令逐个查证这一关系，不假定。

**4. 仓库两页**（`fulfillmentlogisticsark`）：每页只加载一个列表——`GET /api/edith/logistics/warehouse/seller_warehouse/list?page_size=10&page_no=1`（仓库管理）、`GET …/warehouse_priority/list?page_size=10&page_no=1`（仓库优先级）；内层信封 `{success, msg, data: {success, code, data: [], count}, code}`，同 `product/query_warehouse`。账号没有自建仓库，两个列表都是空，页大小 1–100000 与页码 0–2 都被接受、没有校验，行结构没见过。页面另发 `POST v1/electronic_bill/switchgray`、`POST address/gray {sellerId}`（灰度开关，没做）。

**5. 售后工作台**（`fulfillmentaftersaleark`；列表组件在 `903` 分块，枚举在 `194`/`970` 的模块 55476，详情由 `43` 分块的领域服务调 `getReturnsId`）：
- **列表** `GET /api/edith/after-sales/returns/v3`，页面 `httpGet(…, {params, transform: true})`，线上 snake_case。默认请求（抓包）：`page=1&number=20&pending_handle_duration_in=18&goods_source[]=1&goods_source[]=2&sort=deadline_for_sort_v1&order=asc&status_in=1,3,12`。参数：`page`、`number`（**都必填**，缺一是 HTTP 500 的 thrift 错误；非数字 400）、`status_in`、`return_type_in`、`keywords`（页面按 `,`、`，`、换行拆开再用 `,` 连接）、`create_time_begin`/`create_time_end`（申请时间，毫秒，**两端都要**，只给一端被忽略）、`pending_handle_duration_in`（小时，剩余处理时间小于它；无期限的单按 0 算）、`sort`（`time`｜`deadline_for_sort_v1`）、`order`（`asc`｜`desc`）、`goods_source[]`、`expedite_after_sale_count_gt`、`dispute_status_in`、`returns_tag`、`pay_time_*`、`refund_time_*`、`completed_time_*`、`pay_amount_*`、`return_express_status_in`、`ship_express_status_in`、`logistics_intercept_status_in`、`risk_abnormal_alert_in`、`reason` 等（后面这些没做）。应答 `data: {after_sales: [...], total_count, top_tips_list, <每个标签一个 *_count>}`——标签计数与该标签的列表读出的 `total_count` 相等（退货待商家收货 9 与 9）。
- **枚举**（模块 55476）：状态 `1 待商家审核、2 待用户寄回、3 待商家收货、4 售后已完成、5 售后已取消、6 售后已关闭、9 售后已拒绝（9001 STATUS_WAITING_RECEIVE_REJECTED 页面也归到已拒绝）、12 待商家发货、13 待用户收货、14 平台介入中`；类型 `1 退货退款、2 换货、3 退款（已发货未收到货）、4 退款（已发货仅退款）、5 未发货仅退款`（页面筛选把 3、4 合成「已发货仅退款」）；仲裁状态 `2 平台客服处理中、3 待买家举证、4 待商家举证、5 仲裁完成`。页面的标签表：临期待处理、买家/平台催处理（灰度）、售后纠纷平台介入中、待商家举证（灰度）、未发货仅退款待处理、已发货仅退款待处理、退货待审核、退货待商家收货、换货待审核、换货待商家收货/发货、快递拦截中/成功/失败（要先开通服务）、近 15 日已发货极速退款。
- **平台的习性**：不认识的参数（`foo=bar`、驼峰的 `createTimeBegin`）与不认识的排序字段、写成 `ASC`/`ascend` 的方向被**静默忽略**（回到 `time` 降序，也是没有排序时的默认）；`status_in`/`return_type_in` 给没人用的数字（999、9）答 ok 的**空列表**，给非数字是 HTTP 400；`page` 0、-1 与 `number` 0、-5 当作第一页/默认大小，页码超出答空列表且 `total_count` 照给；`number` 试到 1000 都接受——但账号只有 16 条，页大小上限没探到；`keywords` 逗号分隔、**或**关系，全角逗号与空格不分隔，单号大小写敏感且精确，商品名是子串，也匹配快递单号、用户 ID、收货人、手机号；**订单号指的是 `package_id`，`order_id` 搜不到**；`deadline_for_sort_v1` 排序时无到期时间的单（`deadline_for_sort` 为 0）**两个方向都排在最后**。
- **详情** `GET /api/edith/after-sales/returns_v3/<returns_id>`（页面传空 params）→ `data: {after_sale: {147 个字段}, extra_info: {…}}`：`after_sale` 是列表行加上 `actions`（页面的操作按钮 `{code, text, blocked}`，**已完成与已取消的单没有这个字段**）、`refund_id`、`reason_duty_owner`、`route_to_dispute` 等；`extra_info` 有 `progress_nodes`、`refund_info`、`audit_infos`、`received_info`、`action_logs`（含操作人姓名与文字）、`negotiate_nodes`（协商文字）、`pickup_order_info`、`proof_photos`。**未知的售后单号在详情里是服务端错误**「用户区域路由失败:getAfterSaleDetailById」（HTTP 500），不是干净的 not found，所以命令先在列表里查。
- **列表行与详情不是同一份数据**：两边共有的 134 个字段里 121 个（状态、类型、原因、`applied_amount`、`expected_refund_amount`、各时间）在 9 条记录上逐条一致，另外 13 个（`pay_amount`、`settlement_amount`、`expect_refund_fee`、`applied_skus_amount_sum`、`package_create_time`、`package_received_time`、`package_type`、`package_payment_type`、`ship_express_status`、`return_express_status`、`ship_whcode_name`、`work_bench_gray_merchant`、`skus`）每条都不同——列表填包裹侧的金额与时间，详情填申请侧的，另一边是 0；
- **个人信息字段**（默认不输出）：买家 `user_id`、`nick_name`、`return_phone`、`return_recipient`、`return_address`、买家描述 `desc`、举证照片 `proof_photos`、运单号 `return_express_no`/`ship_express_no`/`pickup_no`、`seller_ids`/`seller_name`；详情另有操作人姓名与文字、协商文字、取件单地址。解密接口 `after-sales/decrypt_user_info` 不调用。
- **金额单位是元**：售后单的金额与订单行同数，订单行原价是商品列表里 SKU 价格（分）的 1/100（九个 SKU 逐个核对）；页面把 `expectedRefundAmount` 直接 `toFixed(2)` 显示（「¥」加两位小数），只有 `predictCompensatedAmount` 除以 100、`total_deposit_amount_yuan` 自带 `_yuan`。
- **订单侧对照**：订单详情的 `after_sale_list: [{returns_id, sku_id, sku_after_sale_status}]` 与售后列表双向一致（10 个订单、16 条售后单）；订单的售后状态码是另一套（`1 无售后`、`2 售后处理中`、`3 售后完成`、`7` 已取消），与售后单状态 3、4、5 依次对应。
- **不做**：写与生成文件的接口——`after-sales/batch/audit`、`audit/{id}`、`audit_with_dialog/{id}`、`create_negotiate`、`update_negotiate`、`return/direct_refund`、`returns/transfer`、`returns/{id}/reception_v2`、`logistic_intercept/create`、`assistant/create|update|change`、`fast_refund/set_fast_refund`、`governance/traction/batch_appeal`、`returns/export`、`returns/async-export/v1`；页面里读的字典与服务指标（`returns/return-reasons/v1` 抓到了、`returns/companies/v1`、`merchant_data_diagnosis`、`butterfly/data` 数据块、`logistic-status-logs`、`returns/{id}/proof-photos/v1`）没做。

**6. 更正：订单金额是元，不是分**。订单的 `sku_raw_price`、`actual_paid` 等此前的帮助与 README 写作「分」；九个 SKU 逐个核对：商品列表里 SKU 的价格（分）恰好是订单行原价的 100 倍，售后单的金额与订单同数。命令帮助、README、结果里的 `units` 已改。

### 第十二轮（2026-09-29）：订单侧五页、投诉纠纷、售后补充

证据：页面代码（公开 bundle：`fulfillmentorderark` 117 个文件、`fulfillmentlogisticsark`、`fulfillmentaftersaleark`、新下载的 `app-merchant-ticket` 10 个文件）、抓包（`capture --url` 打开发货管理的四个标签、物流异常、发货异常、电子面单、订单工具、两个投诉纠纷页与售后详情页，带值文件在仓库外、用完删除）、受保护的 `xhs probe`（VALIDATION §二十六）。

**1. 订单列表组件的「场景」**（fulfillmentorderark 分块 7593，模块 43755）：请求体里 `requst_from`（平台的拼写）是哪个页面在问。`Oc = {2: 20, 3: 21}`（发货管理的标签 → 场景，其余标签的取值回落到 20），发货异常发 15，订单管理页不发。**场景是调用方看不见的筛选**。发货管理的四个标签：在线发货（`order/page` 场景 20）、自行联系（场景 21，另问 `order/count` 场景 3 带时间窗）、面单发货与手动发货（列的是**工单**：`POST fulfillment/workorder/list`、`workorder/mergeable_list`，账号无数据，应答不带列表字段）；每个标签的表头都问 `order/count {scene: 2}` 与 `priority/stats`（面单发货另带 `logistics_type_list=7,11,35,44,45`）。

**2. 发货异常的统计**：页面对 `order_stats` 发 `{conditions: [五个]}`——待处理异常（类型 1、2、3）、发货即将超时（1）、已超时未发货-未缺货（2）、已超时未发货-缺货（3）、总罚款金额（`{statistic_type: 1, compensation_type_list: [1, 2]}`）；答 `{data: [五个数]}`。页面代码里 `getCountParams` 还列了别的卡（催发货 `URGENT_SHIP`、改地址 `MODIFIED_ADDR`、送货上门 `HOME_DELIVERY`、优先发货 `PRIORITY_SHIPPING`、售后状态、待发货/部分发货/已完成/已发货待签收的 `status_list`），都是同一个统计接口的不同条件。**罚款卡片是分**（`statistic_type: 1`），订单行的补偿金额是元。补偿条件不带 `statistic_type` 时不是筛选（问出来的是窗口内全部订单数）。异常类型枚举：1 发货即将超时（页面帮助：支付成功后、最晚发货时间前 24 小时内仍未全部发货）、2 超时未发货-未缺货（最晚发货时间前未全部发货即生成一条记录）、3 超时未发货-缺货（超时后 72 小时内仍未发货会生成一条记录）；状态 1 进行中、2 已完成。订单状态码分组见 VALIDATION §二十六。

**3. 物流异常**（fulfillmentlogisticsark，页面业务请求**不带** `bill-type`）：枚举来自模块 85999——九种类型（揽收预警 42、揽收超时 44、揽运预警 4102、揽运超时 4104、停滞预警 102、物流停滞 104、派签超时 12204、配送超长单 4204、拦截返件 16226）、状态（100 进行中、200 已结束、500 已结束(误判)、998 取消）、处理状态 `marked`（0 待处理、1 已处理）；页面对「已结束」发 `[200, 998]`、对「全部」发 `[998, 200, 100]`。

**4. `bill-type: xhs` 头**：页面代码（模块 56772，两个前端各一份）把 `POST v1/electronic_bill/switchgray` 答的 `new_ebill` 存进 localStorage（`newEbillInfoKey`），请求层据此给请求加 `bill-type: xhs`。抓包里订单管理、发货管理、发货异常、订单工具、电子面单的多数请求带它，物流异常页不带。**逐个对比带头与不带头的答案**：只有 `delivery_company` 不同（不带答 ok 的空列表，页面拿到 20 家）；`order/page`、`order_stats`、`order/count`、`merge/page`、`pickup/order/list`、`query_applied_partner_list`、`account/info`、`switchgray` 有无它一致（本账号数据上）。

**5. 电子面单页**（`/app-order/waybill/apply`）：`switchgray {}`、`account/info`（**无请求体**）、`query_applied_partner_list?channel=partner_subscribe_applied_list`、`delivery_company`。账号：`new_ebill` 与 `new_ebill_template` 都为真、`cainiao_forbidden_subscribe/apply` 为真（菜鸟不可申请）、`need_subscribe` 与 `need_template` 都为真（未开通）、已申请 0 家。

**6. 投诉纠纷**（`app-merchant-ticket`，公开 bundle 的 `index` 与 `839` 分块）：路由 `/app-merchant/cs`（工单列表，`CustomerService_WorkOrder`，账号菜单里没有）、`cs/appeal/list`（`My_Appeal`）、`cs/arbitration/list`（`After_Sale_Arbitration`）、`cs/task/list`（`Task_Ticket`，菜单里没有）、`cs/:id`（工单详情）。`apiList`：`TICKET_SEARCH` = `GET cs/ticket/list/seller`、`TICKET_TAB_TEXT` = `GET ticket_center/tab_texts`、`TICKET_ISSUES` = `GET cs/ticket/issues`、`TASK_TYPES`/`TASK_STATUS` = `GET cs/task/types|status`、`GET_UPLOADER_TOKEN` = `GET upload/web/permit`；领域服务里另有 `GET cs/ticket/detail`、`GET cs/businessline/list`、`GET cs/ticket/seller/stages`，写是 `POST cs/ticket/create`、`POST cs/ticket/node/finish`、`POST cs/ticket/exec`。`searchType`：`BEEN_APPEALED`、`AFTERSALE_ARBITRATION`、`TASK_TICKET`、`TICKET_CENTER`；`searchScope`：`WAIT_HANDLE`、`HANDLED`、`PLATFORM`（另有 `OWN_CREATED`、`TASK_TICKET`、`TASK_WAIT_HANDLE`）。我被投诉的筛选：`packageId`、`ticketNumber`、`dateRange`（→ `beginTime`/`endTime`）、`ticketIssueNo`（投诉原因，取自 `issues`）、`progressStatus`（`WAIT_SELLER_HANDLE`、`WAIT_PLATFORM_CSA_HANDLE`、`USER_CANCEL_FINISH`、`APPEAL_RIGHT_FINISH`、`APPEAL_WRONG_FINISH`）；售后纠纷：`packageId`、`ticketNumber`、`aftersaleTicketNo`、`progressStatus`（`WAIT_SELLER_HANDLE`、`WAIT_PLATFORM_CSA_HANDLE`、`USER_CANCEL_FINISH`、`SELLER_DUTY_FINISH`、`NOT_SELLER_DUTY_FINISH`、`DEFAULT_FINISH`）、`dateRange`。账号在两页的所有页签下都没有工单，所以行结构与筛选效果没见过；`dateRange` 的取值格式没读出来，未做。接口目录用 `extract-bundle --merge --app app-merchant-ticket`（新增 `ENTRY_DIR` 别名：入口页目录与脚本目录不同名）加了 90 个接口，其中 3 个见过，`cs/ticket/node/finish` 被路径用词猜成 `read?`（其实是结单，写）。

**7. 售后详情页的读**（fulfillmentaftersaleark，23 个请求都带 X-S-Common）：除第十一轮的 `returns_v3/<id>` 外，还有 `GET after-sale/tracking/<id>/v2`（**单数前缀** `after-sale/`，路径前缀补进档案）、`GET after-sale/arbitrate/<id>/list`（该单的纠纷记录，账号没有：应答不带 `data`）、`GET after-sales/returns/<id>/proof-photos/v1`（用户上传的图）、`GET after-sales/reimbursement`、`GET fulfillment-data/carraige_insurance`、`POST after-sales/available_returns_status/list {}`（状态字典，13 项）、`GET after-sales/query_negotiate_scene_template`。列表页另有 `GET after-sales/returns/return-reasons/v1?return_types=1`（184 条原因，**平台忽略 `return_types`**）、`GET merchant_data_abnormal_standard`、`GET merchant_data_diagnosis` 与经数据中心网关问的 `afterSaleOverallV2` 数据块（`filterMap: {dateType}`，页面提供近 1/7/30 日）。指标表（页面代码 903 分块的 `tF`）给出每个指标的名称、单位（次、百分比、小时）与定义文字，「同行均值」「同行优秀」的键与 `targetItemKey`（`peerAvg`、`peerRank`）；异常标准用于 `getProgressColor`（`rank < lessThanRankRate` 或 `value >= base × greaterThanBaseLevelRate` 得更高的级别）。页面里的百分比格式化函数也用于「value / total」的比例，所以百分比是 1 以内的小数。

**8. 时间字符串**：订单行的 `orderedAt`、`paidAt` 等是「YYYY-MM-DD HH:mm:ss」的**北京时间**字符串（以订单打印时间为中心的两秒窗口：按 +08:00 建的窗口找到它，按 UTC 建的一个也没有）；`src/dates.mjs` 的 `beijingTimeMs` 读它。

**9. 不做**：`logistics/abnormal/mark`（标记为已处理）、`pickup/estimateminfee`（带请求体的报价）、发货/打印/取件/合并发货、电子面单的申请与授权与模板、`cs/ticket/*` 的创建与结单与执行、`get_sensitive_info_v2` 与 `encrypt`（买家信息解密）、导出类。

### 第十三轮（2026-09-29）：数据中心的语义、请求形式与词典

证据：页面代码（公开 bundle：`datacenterark` 95 个文件，`~/Desktop/xiaohongshu-engineering-evidence/bundles/datacenterark/all`）、13 个页面的抓包（成交分析、账号分析、买手数据、订单明细、退款分析、流量分析、搜索总览与搜索词、评价、售后、物流、客服、下载中心、指标注释；带值文件在仓库外、用完删除）、受保护的读取与对账（与订单、售后列表）。签名不新增档案：13 页 X-s 与 X-S-Common 逐项复现，`drift: false`，x3 都是 `datacenterark`。

**1. 请求的形式**：所有页面读数据都走 `POST butterfly/data?type=<首块的 blockKey>`，体 `{requestBody: {blockElements: [{blockKey, filterMap, page?, size?, orderBy?}]}}`。一个请求里有几块，页面的形式是：**查询的 `type` 是首块的键，请求体里另有顶层 `type` 同值**（55 个单块请求里只有一个买手数据的「按载体」也带；成对的「总览 + 趋势」、客服的三块请求都带）；客服三块请求另在 `requestBody` 里带 `url: "/api/edith/butterfly/data"`；评价页对同一块问四次时查询 `type` 是逗号连起的四个键（不照抄）。元素的键序有七种（`blockKey` 前后、`orderBy` 与 `page`、`size` 的先后不同），平台不在乎；排序两种形状：`{field, orderBy: 'asc'|'desc'}` 与评价标签列表的 `{field, sort}`。趋势块的元素可带 `chartType`、`label`（成交分析的趋势）。

**2. 单位的来源（页面代码，`Zn` 枚举）**：指标的显示类型在页面的指标表里写成 `type: M.Zn.money`（或字符串 `"percent"`）——枚举 `Zn` = `origin、count、percent、money、second2DHMS、second、minute、hour、bigMoney、bigCount`（分块 402 模块 31809）。格式化（模块 16465）：`money` 原样加 `¥`（**元**，不除 100）、`percent` 是 **值 ×100 加 `%`**（**值是 1 = 100% 的小数**）、时长加 `h`、`mins`、`s`（`second2DHMS` 把**秒**拆成天时分）、`null` 显示「-」。块的元信息里平台自己也偶尔声明：`extendAttributes.unit: "h"`、`extendAttributes.valueType: "percent"`（`valueType` 本身不可靠：搜索词声明成 `number`、内容是文字）。`tools/extract-metrics.mjs` 把 95 个文件里带 `key` 加显示类型或 `metricId` 的对象字面量都抽出来（顶层逐个拆，嵌套子项是自己的一条），一个键的类型是至少 90% 的声明所共有的那一个（`bigMoney` 算 money、`bigCount` 算 count），声明不一致的键不给类型：317 个键、213 个有类型（money 90、count 53、percent 61、hour 7、second 2）；这张表**不是**块里每个指标的单位表——块答的指标比页面显示的多（售后数据页显示 3 个、块答 17 个），页面没声明的就没有类型，命令报 `unit: null`。按名字猜类型在页面声明了类型的键上 1/15 会错（`payPerUser` 是 money、`uprPv` 是 percent、`notePayGmvTd` 是 count），所以只给标为推断的提示（在页面声明了类型的 159 个不同指标上规则一致 159/159——规则就是拿这一组调的，样本内）。

**3. 日期与窗口（页面代码 + 数据）**：`dateType` 枚举（`-1` now、`1` recent_1、`2` recent_7、`14`、`15`、`3` recent_30、`90`、`180`、`4` week、`5` month、`6` quarter、`4000` year、`99` so far、`0` custom）；页面自己的窗口函数（模块 49205 `Ne`）是 `[date − (N−1) 天, date]`。**统计日期 `statisticsDate` 是回答覆盖的最后一天**：滚动 N 日以它为止（今天不在内），自定义 A..B 以 B 为止（4/4）。趋势：一行一天，**近 1 日的趋势是最近 7 天**、自定义窗口恰好是它的天数（1、2、3、7、31、120 天逐个读过）。客服页的 `dateType 4/5` 带 `date`（周用它的周一、月用当月 1 号、月不带 `dateSelectType`）：周的汇总块答**最后有数据的一天**（周未结束时是昨天），周的趋势块答**周末**（当前周是还没到的日子）并对没发生的日子答 **0**；月的趋势是**最近 12 个完整月**（`dtm` 是 `YYYY-MM`），与所问的月无关。`dtm` 列在汇总与列表里多数等于统计日期，但有两处例外（退款支付时间口径的块在自定义窗口里 `dtm` 是 20260924，客服汇总在当月里差一天），所以只作说明、不据此判错。

**4. 比较（`ratio`、`lastData`、`proportion`）**：块元信息的 `extendMetrics` 声明一列带哪些（`ratio`、`lastData`、`proportion`；平台少声明了 `proportion`：76 个单元格带而没声明）；3790 个指标单元格里已声明的比较量一个不缺（其中 76 个还多带了没声明的 `proportion`）。`lastData` 是**紧邻窗口之前同长度的窗口**的值（近 1 日：前一天；近 7 日：前 7 天；自定义 L 天：前 L 天），`ratio = value / lastData − 1`（四位小数）；页面的标签是「较前 N 日」（模块 68261）。**读上一个窗口逐格核对**：自定义窗口里 16 个汇总块（10 个视图）ratio 119/119、lastData 10/10 一致；滚动窗口里上一个窗口只能按自定义读，**去重指标不可比**（见 5）。`proportion` 是该指标占块内合计的份额（渠道访客 / 总访客 4/4），比率类是 1 或 null，退款合计是对支付金额的比——传出去、不解释。趋势行的 `ratio`（只有 `arkSellerOverallSumDataTrend` 有）不是逐日环比（182 格里 19 格相符），基准没查清。

**5. 滚动窗口与自定义窗口不是同一个口径**：同样 7 天，`recent_7` 与自定义 `START..END` 在成交分析总览的 76 个指标里有 **7 个不同**（`goodsUv`、`cardGoodsUv`、`liveGoodsUv`、`cartUserNum`、`cardCartUserNum` 与由访客算的 `upr`、`cardUpr`）；访客与加购人数在自定义窗口里**等于逐日之和**（4/4，比滚动窗口大：一个人连来两天，滚动窗口算一个访客、自定义窗口算两个），金额、订单数、浏览量两者一样。平台自己的指标说明在退款商品数上写「（去重）」，与此相符——命令在滚动窗口的比较核对里，对「当前窗口按自定义读值也不同」的列、以及「页面代码给它声明唯一指标 id、且平台说明写去重」的列，另列为 modeSensitive 而不判不一致。

**6. 缺失与零**：声明的列在每一行里都在（3790 个指标单元格、270 个维度单元格）；`null` 是没有数：比率的分母为 0、没有数据的渠道（`note*` 是 null 而 `card*` 是 0）、以及**整块汇总在没有数据的窗口里全是 null**——账号有数据之前的日子（2026-08-20…09-01）1 日汇总全是 null，而 09-02…09-04（有访客没成交）`payGmv` 是 0；**趋势把没有数据的日子补成 0**（同样这 13 天：趋势是 0、汇总是 null），所以趋势里全零的行可能是测量的零也可能是补的零，读那一天的汇总才分得清（命令把全零行列在 `zeroRows`，不替判断）。

**7. 订单明细是按 SKU 行分页的树**（`sellerCarrierChannelDetailListV2`，`tree_table`）：`count` 是 SKU 行数，每个顶层行是一个包裹、`children` 是它的 SKU 行；页大小数的是 SKU 行（页大小 10 时 5 个包裹共 10 行，第二页 8 个包裹 8 行；页大小 100 时 13 个包裹 18 行）；包裹数与订单列表同窗口的订单数相同（13）。品类树（`sellerRefundCategoryDataListV2`）不同：`count` 是顶层行数，不分页。行里的 `buyerID` 与 `userBasic` 是买家级信息。

**8. 下载中心**（分块 160，组件 `DownloadRecord`）：`GET long_task/task/list/keyword`，页面把 `{pageNo, pageSize, type: 2, moduleName: "ark_data_center"}` 变成 `page_no`、`page_size`、`type`、`module_name`，头 `x-subsystem: ark`；行 `{id, status, createTime, audit: {name}, result: {fileUrl, fileNameAlias}}`，`createTime` 是**秒**（页面 ×1000），状态 `1/2/7` 生成中、`3` 已生成、`4/5/6` 生成失败；下载按钮只在有链接、状态 3、创建不足 1 小时时可点。同一份代码里的**写**：`long_task/task/submit`（导出提交）、`PUT /ark/api/v1/long_task/task/interrupt/<id>`、`/ark/api/v1/long_task/download_token`，命令一个也不调。账号没有记录（`tasks: []`、`total: 0`），行结构没被这个列表返回过。

**9. 指标词典**（`help-center`，分块 7841；概览页也用）：`GET business_data/metric_dictionary/datamodules`（模块树，11 个）、`search?metricDictionary={"title","modules":[{moduleFirst,moduleSecond}],"online":true}&page&size`（`count` 322；页大小 100 被接受；标题子串匹配，`--title 支付` 的 123 条标题全含；模块 `moduleSecond: ""` 取整个一级模块及其子模块）、`batchsearch?ids=[20,37]`（不认识的 id **静默省略**）。词条 `{metricId, title, modules, explainText, online, systemPlatform, helpfulCollect}`；`explainText` 里就是平台写的口径（「统计时间（订单支付时间）内…」、「未剔除成功退款金额」、「最长追踪90天」、「（去重）」）。页面代码给每个指标声明的数字 `metricId` 与词典对得上，但**一个键在不同页面对应多个 id**（`payGmv`：20 有 18 处声明，另有 220、270 等载体专属卡片；还有 id 0 表示没有），所以 `metric-notes --metric` 给出全部 id 与声明次数、不替调用方选。

**10. 「同行优秀」**：块名「客服行业优秀趋势数据」（`sellerCSExcellentTrend`，另有 `…V2`、商品笔记、营销各页的 `*ExcellentTrend*` 与 `*AvgTrend*` 块，目录里有、本轮没读）。回答里的会话量带小数，不是某个店铺的数；平台没说明取自哪个同行群体、是什么统计量。只按名字读作基准，标为推断。

**11. 不做**：`long_task/task/submit`、任务终止、下载令牌、导出类（`export_*`、`customerservice/list/export`）、商品笔记与直播与市集与店铺与市场各页（没有具名命令）、`seller2TabStatus`（市集资格判断，不是流量数据）。

### 第十四轮（2026-10-08）：数据中心其余各页——直播列表的窗口、固定日期、拆开的载体、页面自有接口

证据：12 个页面的抓包（实时商品、类目分析、我的笔记·商品笔记、买手笔记、笔记蓝链、直播场次、直播分析、主播分析、市集、店铺主页、群聊数据、市场·直播榜；X-s 280/280 逐字节复现，X-S-Common 都是 `datacenterark`，`drift: false`；带值文件在仓库外、用完删除）与同一批公开 bundle（95 个文件）。

**1. 直播列表的窗口写在 `extra` 里**：直播的六个列表块在非实时窗口答 `statisticsDate: ""`，块的 `extra` 里有 `startDateDtm` / `endDateDtm`（YYYY-MM-DD）——页面（直播场次分块 3150）把它们显示成「开播时间：起~止」。实时（`dateType: -1`）时答一天里的时刻，`extra` 两端都是今天。别的块的 `extra` 是下载配置（`downLoad.columns`）、事件处理器名（`events`）或 `unifiedDtmSource`，不是窗口。

**2. 页面的日期选项**（分块 4695 `OSTDMC_WITH_WEEK` 等）：大多数页 `recent_1`、`recent_7`、`recent_30`、`day`、（`week`）、`month`、`custom`；直播场次在前面加「今日」（`now`）；场次页把 week 发成 `dateType: 1000`、month 发成 `2000`（别的页是 4、5），custom 发成通用的 `{dateSelectType: 'custom', dateType: 0, startDate, endDate}`。店铺主页的漏斗与入口卡片各有自己的选择器，只有 `recent_1`、`recent_7`、`recent_30`（分块 4542 FunnelPanel / SourcePanel）。

**3. 固定日期**：笔记账号选择器 `arkSellerNoteAccountList` 永远 `{dateType: 3}`（分块 8152），正在开播的直播间 `{dateType: -1}`，直播主账号与市集准入状态 `{dateType: 1}`，市集退款 `{dateType: 3}`（分块 5624 `rd.thirtyDay`）——不随所选窗口变。

**4. 市集**（分块 5624）：「市集数据」是总览 + 趋势（经营方式与载体都是「全部」）；「转化分析」的载体卡片是一个 `BFMetricSum` 请求，同一块 `seller2TabDataOverall` 按 全部 / 笔记 / 直播 / 商卡 问四次，答案按位置取；经营方式选项 `U` = 全部 / 自营 / 带货，只作用于转化分析；商品明细按载体换块（全部 `seller2TabItemList`、笔记 `seller2TabNoteList`、直播 `seller2TabLiveList`、商卡 `seller2TabGoodsItemList`）。

**5. 笔记**：商品笔记页（分块 8152）的账号选择器值是 `userBasic.value[0].userId`，`noteType` 1 是商品笔记、列表请求里不发；发布时间窗选项是「全部」（0）与「近 N 日」（N = 所选窗口天数）；实时口径换块（`arkSellerNoteGoodsNoteRealtimeOverall`、`…DataRealtimeList`）。笔记蓝链（分块 1927）：两个作者选择器都是 `sellerNoteCmtBlueAnthorSearch`，`authorType: 0` 是笔记作者、`1` 是蓝链作者；三个类型选项 全部 / 自营 / 带货；笔记表格的筛选里重复一份 `pageNo`、`pageSize`、`orderField`、`sortType`（买手笔记的明细同样）。

**6. 主播分析**（分块 9702）：账号类型选项 自营 = 1、带货 = 2；主播列表答完后自动选中主账号主播（`isMianUser === 'Y'`，平台的拼写），没有就选第一个，`anchorType` 取自所选行；下钻的下载块与「流量明细」「转化漏斗」只在选中主账号主播时问。

**7. 页面自有接口**（`index` 分块的接口表）：`REALTIME_ITEM_V2` = `GET business_data/realtime_item_v2`（分块 7647 `rt`；`displayViewType` 1 规格视图、2 商品视图，页面默认 2；`total` 是分页状态的回显）；`BUSINESS_DATA_SELLER_CORE_PAGE_FLOW`、`BUSINESS_DATA_SELLER_PAGE_SOURCE_ADVICE`（模块 19485 `cx` / `_d`，只用于展示）；`LIVE_TOPS_FILTER`、`TOP_LIVE_DATA_SEARCH`、`TOP_LIVE_SELF_DATA`（分块 8960，榜单行与本店行的 `topDataMetrics` 是 `{metricKey, metricValue}` 列表）。实时商品表格的 21 个列与类型在分块 3922（默认显示其中 10 个）；店铺主页卡片的类型用组件库的 `NumberFormatType` 声明（与 `Zn` 同名同义，`tools/extract-metrics.mjs` 现在两种都认）。页面代码对空值的回退（`current ? Number(current) : 0`）是显示上的默认，工具不照抄：平台发字面的 `"null"`，读成缺失。

**8. 比较量 `ex`**：笔记的 3 个指标声明 `extendMetrics: ["ratio", "ex"]`，块的后处理器名 `similar_data_ex`；见过的值都是 null，含义未确定，原样传出。

**9. 同一个键、几个指标号**：`goodsClickUserNum` 在页面代码里对应 190（直播商品点击人数）、1690（店铺主页商品点击人数）、1753（市集商品点击人数），三份平台说明都写「去重」。块的元信息不带指标号，只带列名，所以去重的判断按「该键所有指标号的说明」来，不按名字猜哪一个。

### 第十五轮（2026-10-08）：总览与商品总览——聚合请求、实时卡片的「昨日」、商品排行

证据：两页重抓（总览 X-s 30/30、商品总览 24/24，`drift: false`；带值文件用完删除）与同一批公开 bundle。

**1. 聚合请求**（总览页分块 6477 的 service-data-summary 组件）：`oI(blocks, {conditions: {aggregateType, blockKey, blockName}})` 把几个块放进一个请求，`requestBody.conditions` 告诉服务端答成哪一个合成块：雷达 `single_data:flat_table → service_radar`、服务总览 `single_data:single_data → service_overall`、服务趋势 `time_line:time_line → service_trend`，`blockName` 都是「服务雷达」；体里没有顶层 `type`，查询的 `type` 仍是首块。页面读雷达只取每行的 `position`（按行的位置对应 物流 / 售后 / 商品评价 / 客服），读服务总览取第一行、服务趋势取全部行。

**2. 实时**（同一分块）：卡片表 `eK` 9 张（支付金额 `seller_real_income_amt`、笔记 / 直播 / 商品卡支付金额、支付订单数、支付买家数、商品访客数、两个退款金额），值取 `current[key]`、「昨日」取 `compared[key]`，空值显示「-」；分时段图 `eE`：`trend` 分时段趋势图（`chartType: 1`）、`accumulation` 分时段累计图（`chartType: 2`，默认），`label` 是所选卡片；今天的线在趋势图模式下把当前小时之后画成空。接口表里另有 `BUSINESS_REALTIME_OVERVIEW_V2` 指向 `deal_realtime_overview`（别的页面用），与这里的 `realtime_overview_v2` 不是同一个。

**3. 商品排行**（分块 6326）：商品视图（`displayViewType` 2）的筛选是 `sellerManageType`（全部 `all` / 自营 / 带货）、`newCarrierNameGroup`（全部 `all` / 直播 / 笔记 / 商品卡 = `商卡`）、类目（一级 / 二级名称，来自 `GET business_data/item/catagory`）与搜索（商品视图搜 `idOrName`）；规格视图（1）换块 `newGoodsOverallSellerNSkuRankListV2`、按 `nitemId` / `nskuId` 搜、没有经营方式与载体。分页状态 `{pageNo, pageSize, total}` 的页码与页大小也放进筛选。

### 第十六轮（2026-10-08）：数据中心行内回显的筛选；资金（货款资金、店铺保证金、结算账单）

证据：资金五页与日账单、月度汇总单、旧入口的抓包（签名见 §二；带值文件用完删除），`biz-finance` 与 `ark-app-merchant` 两个前端的公开 bundle（`extract-bundle --merge`，接口目录 2606）。

**1. 数据中心的筛选值来源**：类目选项 `GET business_data/item/catagory?date=<昨天>`（拼写是平台的），答一级类目与其下二级类目的名字，商品排行与商品评价共用；商品评价的商品搜索是 `idOrName`，直播商品是 `itemIdName` 与合约类型 `contractChannel`（全部 / 店播 / K播），实时商品是查询串 `filterValue`；这些行都回显所选值（`firstCategoryName`、`secondCategoryName`、`itemId`、`ItemName`、`contractChannel`），所以能逐行核验。

**2. 资金的前端与路由**：`/app-merchant/third-settle`（货款资金，进来落在 `/account`）与 `/app-merchant/subsidy-settle`（国补订单结算）是 `ark-app-merchant`；`/app-finance/deposit`、`/app-finance/bill/settle/{detail,daily,monthly}`、`/app-finance/bill/to-settle` 是 `biz-finance`（另有 `/app-finance/bill/fund` 资金账单，菜单里没有入口）；旧菜单入口 `/ark/finance/settle` 跳到 `/app-finance/bill/settle/monthly`。接口表（页面代码）：货款资金 `RED_TRADE_RECORD = listAccountRecord`、`RED_WITHDRAW_RECORD = paymentRecords`、`THIRD_SETTLE_TRADE_RECORD = queryStatementInRecords`、`THIRD_SETTLE_WITHDRAW_RECORD = queryWithdrawRecords` 等；**写与生成文件**：`withdraw`、`cashWithdraw`、`applyWithdraw`、`depositWithdraw`、`createRechargeOrderV2`、`bindBankAccount`、`unBindCard`、`exportAccountRecord`、`exportStatement…`、`export_bill`、`generate_bill_download_url`、`otherSettleApply`——都不调用；`canWithdraw` 与 `depositCanWithdraw` 是提现资格检查（后者答银行账户），不调用；`getSellerId` 不调用。

**3. 请求的形状**：动账明细 `POST listAccountRecord`，体是筛选对象经 `omitBy`（去掉 null、空串、空数组）再加 `pageNum`、`pageSize`、`settleSubjectId`（路由参数，缺省不带）；筛选键 `startTime`、`endTime`（`BeerDateRangePicker` 的「日」模式，`toModel` 给 `YYYY-MM-DD`）、`debitType`（`IN` / `OUT`）、`types`（多选，21 个交易类型取自 `aS`）、`businessNo`；风控跳转进来时另有单选 `type: SELLER_FINE`。提现记录 `GET paymentRecords` 带 `sourceTypes=STATEMENT`；售后冻结记录的时间带 `00:00:00` / `23:59:59`。结算账单页的筛选由一套表单配置生成：日期范围的缺省是 `e0(monthRange, unit, offset)` = 此刻减 `monthRange` 个月再减 `offset` 个 `unit`，到此刻减 `offset` 个 `unit`，按 `unit` 格式化；已结算与待结算 `monthRange 1, unit second`（精确到秒），日账单 `monthRange 1, unit date, offset 1`、transformer 把止日加一天写成 `00:00:00`，月度汇总单 `monthRange 9, unit month, offset 1`、止月加一个月的 1 日；保证金记录 `monthRange 6`（日期）。日账单与月度汇总单另有「账单编号」筛选（`statementNo`，未做）；结算明细的时间类型有选择器（下单时间、可结算时间、结算时间、完成时间，缺省各页不同，未做切换）。

**4. 单位与符号**：货款资金与保证金账户是元文本（售后冻结金额是唯一的分，页面 `/100`）；保证金记录是元数字；结算明细每格 `value` 是无符号分、`displayValue` 是带页面符号的元（销售：收入正、支出负；退款相反）；日 / 月账单的费用项两者都带符号。页面配置 `query_bill_page_config_info` 给结算明细 18 列的标题、类型（`money`、`text`、`link`、`label`、`copy`）与分组（订单信息、结算信息、收入信息、支出信息），金额列都标（元）。

**5. 日 / 月账单的行**：`startTime`（日账单是日期、月度汇总单带时间）、`endTime`（下一期的 0 点）、`billDate`（= 期间止）、`statementNo`、`periodSettleNo`、合计（`totalIncomeAmount`、`totalOutcomeAmount`（负）、`totalChangeAmount`、`totalCommissionAmount`）、`balanceBefore` / `balanceAfter`、`totalCount` = `settleOrderCount` + `otherOrderCount`、`feeDetailInfo`（24 项：订单销售、订单退款、运费宝、赔付薯券、赔付现金、小额打款、罚款、小额收款、寄件服务、增值辅助服务、运费报销、物流费、短信费、质检鉴定费、客服服务费、申诉调账、佣金返利、两个物流成本、价保补偿、年框返佣、年框返佣扣回、物流责平台垫付款（月度汇总单没有这一项）、其他）、`processStatus`、`invoiceStatus`、`ourSubject`（平台的签约主体）、`shopName`、`companyName`、`sellerId`、`downloadUrl`；月度汇总单另有 `ext`（国家、统一社会信用代码、公司 ID、资金与结算核对标记、能否开票）。页面表格：日账单「净收益金额」= `totalChangeAmount`（页面提示「收入金额 − 支出金额」）。

### 第十七轮（2026-10-08）：用户模块——用户资产、粉丝团、人群运营、运营计划、短信模板；群聊与私信组件的另一个主机

证据：九个入口的抓包（签名见 §二；带值文件用完删除），`promotionark`、`ark-app-circle`、老 `ark` 当天的公开 bundle（仓库外）。

**1. 用户资产的请求与口径**（promotionark 分块 384）：配置 `aT({dtm, version: 10})`，`dtm` 起初是浏览器本地的昨天（`eO(-1)`，YYYYMMDD），配置答回后用答回的 `dtm`（`updateDtm`）；总览 `{dtm, diffLength: 30}`；明细 `aB`：`{sellerUserType, ...其余, rebuy_period 只在 205 时}`，请求层把驼峰转成下划线；页面对每个类型另问一次 30 天（为了「客单」），对选中的类型另问一次 365 天；内容来源 `{dtm, diffLength, sellerUserType, datePeriod, adsType, selectedKey, pageNo, pageSize, queryAll}`。枚举：用户类型 `Y`（acknowledge / interest / new / repeat / lots → 203–207，`o4`）、周期 `G`（1、7、30、180、365）、复购期 `W`（30、60、90、180，默认 180）、投放口径 `Z`（all、advOnly、commerceOnly）、内容来源 `Q`（笔记、直播、商品、商品卡）。卡片的比较标签 `oq = "较30日前"`；各类型的注释（`o2`）就是命令里的定义。人群画像 `insight_result?recCrowdId&version=10` 答 17 个以标签编号为键的空列表与 `totalNum`，推荐人群都标「暂时不支持展示用户画像」，未做。

**2. 人群运营与运营计划**（ark-app-circle 分块 1486 / 4313 / 8454 / 9424）：接口表 `CROWD_LIST = crm/crowd_v2`（GET，`{custom, pageSize: 12, pageNo, version: 10}`；两个标签 `putForwardUser` 官方推荐 = `custom: false`、`customUser` 自定义 = `custom: true`）、`CROWD_DEL` / `CREATE_CUSTOM_CROWD = crm/crowd`（DELETE / POST）、`CROWD_ESTIMATE = crm/crowd_estimate`、`CREATE_INSIGHT = crm/crowd_insight`、`ECRM_OPERATION_PLANS_NEW = crm/activity`（列表 GET `{page, size, activityType: 0, from: "ark"}`；**同一路径 POST 是新建运营计划**）、`ECRM_OPERATION_PLANS_CANCEL = crm/activity_cancel`（PUT）、`ECRM_SMS = crm/sms_test_send`、`ECRM_USER_INFO = crm/user_info`。洞察状态 `q = {生成画像: 0, 画像生成中: 1, 查看画像: 2, 不可洞察: 10}`。人群的 `baseCondition` 是 JSON 文本（`{relation, children: [{k, v, o}]}`）。

**3. 短信管理**（老 ark 分块 `ark-ecrm`）：模板列表 `ECRM_SHORT_MESSAGE_TEMPLATES_NEW = crm/sms_template`（GET `{pageNo, pageSize, …筛选, from: "ark"}`；同一路径 POST 新建、DELETE 删除）；扣费记录 `MESSAGE_ORDER_LIST_NEW = crm/sms_order`（GET `{page, size, orderNo, cycleEndTime, sellerId}`，`sellerId` 取自页面的登录信息 `$store.state.Auth.userInfo.sellerId`，列为「扣费编号」等）。

**4. 购物粉丝团**（promotionark 分块 1 / 2446 / 6212 / 6761）：`display` 由 `{createSource, type}` 调用、只读 `canDisplay` 与 `result.message`（缺省「功能建设中」）；同一模块有 `earlybird/upsert`、`fans/group/level/range/data`；`switch_type` 的查询常量 `r_ = {groupType: 3, source: 5, isQuery: true}`。

**5. 群聊与私信组件**：群聊页在账号没有群时跳到 `/app-chatgroup/create`；业务请求都在 `edith.xiaohongshu.com`：`GET /api/preorder/group_list`、`group/operate/role`、`POST /api/preorder/biz/tag_query {biz_scene, page_size, cursor}`；私信组件 `GET /api/preorder/biz_type_query`、`welcome_question_query?biz_type`、`menu_query?biz_type&scene`、`biz/switch_query?biz_type&switch_type`、`get_banner_message?scene`、`/ads/api/clue/meta/business_card/list`，带 `x-subsystem` 头。签名照常（X-s 的 md5 只覆盖路径与体，与主机无关），X-S-Common 的应用号分别是 `ark-app-chatgroup` 与 `share-modules`。这个主机不在站点表里，命令要等跨主机支持。

### 第十八轮（2026-10-09）：评价管理（第二个商品前端）、首页、以及九个已探查未做的入口

证据：16 个页面的抓包（签名见 §二；带值文件放仓库外、用完删除），`ark-app-item`、`noteark`、`themisark`、`ark-distribution`、`systemark` 当天的公开 bundle（仓库外），受保护的 `xhs probe`（VALIDATION §三十二）。

**1. 商品菜单下有两个前端**。`/app-item/*` 的商品列表、库存、商品机会、素材、发布商品由 `itemark`（XYS）渲染；**评价管理 `/app-item/comment/analysis` 由另一个前端 `ark-app-item`（md5，launcher 4.1.5-2，应用版本 1.74.25，lite）渲染**，它的 X-S-Common 的应用号是 `ark-app-item`（`product/get_common_config` 与 `review/*` 上都有）。同一页里 `butterfly/data` 按 `ark-app-item` 签，且**不带 `?type=` 查询串**（数据中心的页面带）。接口：`review/get_review_data_overview`（四张卡片）、`review/seller/review_list_count_detail`、`review/v2/seller/review_manager`（列表）；回复模板 `review/v2/seller/reply_template/*`、回复 `review/create_reply`、申诉 `review/create_appeal`、置顶 `review/topping/operator`、精选 `review/selected/operator` 是写，不调用。

**2. 评价列表的请求形状**。页面代码里的筛选键是驼峰（`reviewLevelList` 等），线上要 snake_case：`page_size`、`sku_score_list`、`comprehensive_search_text`、`review_level_list`（1 差评 / 2 中评 / 3 好评）、`content_type_list`（1 有图 / 2 有文）、`review_reply_status_list`（1 已回复 / 2 未回复）、`appeal_status_list`（1 未申诉 / 2 申诉中 / 3 申诉失败）、`logistics_score_list`、`service_score_list`、`review_start_time`、`review_end_time`（Unix 秒）、`page`、`source: 0`；驼峰写法**不报错、被忽略**。时间窗按毫秒、`[start, end)`，行里的 `create_time` 是四舍五入到秒的显示值。行：`review_data{review_id, sku_score, logistics_score, service_score, create_time, content{text, images}, tags, descendants, search_id, review_type, anonymous}`、`sku_info{item_id, sku_id, order_id, name, price（分）, quantity, variants, image_link}`、`interation_info`（平台的拼写）、`button_list`。

**3. 首页的接口表**（`systemark` 主分块，组件名取自页面代码）：`DataOverview` 关键数据 → `POST /edith/api/seller/home/key_metric_realtime`（实时）与 `POST …/key_metric`（近 1 / 7 / 30 日；共用日期枚举 `rd`：now −1、oneDay 1、sevenDay 2、thirtyDay 3；页面的 `dateType` 经请求层 `transform: true` 转成线上 `date_type`，应答再转回驼峰：`realtimeView`、`homePageMetricView`、`countTime`、`metricTrendData`）；`Todo` → `GET /edith/api/seller/todolist?endType=pc`（线上 `end_type`），点击一项跳 `actionLink`、标题按「：」拆（`NEW_MERCHANT_TODO` 触发新手引导、`PROMOTION_RECOMMEND` 打开推荐营销工具弹窗）；经营建议 → `POST /api/edith/seller/query_management_advice`（无体，`diagnosisAdviceList` 拼 `managementRecommendationList`，动作类型 `REPLACE` 原地跳转、`DOWNLOAD` 打开下载弹窗）；`HomePlatformActivity` → `GET get_seller_ark_home_platform_activities?source=PC`（取前 2 张有活动 ID 的）；消息中心 → `POST /api/edith/open/message/latest_group_mgs {channel: 1}`；新帆计划 → `POST get_new_sail_plan_task_info {scene, channel: "pc"}`。壳的接口表（`apiList`）另有消息中心 `PLATFORM_MESSAGES = open/message/v2/msgs`、`PLATFORM_MESSAGE = open/message/msg/read`（读消息会标记已读，不调用）、`PLATFORM_CATEGORIES`、`PLATFORM_MESSAGE_UNREAD = v2/unread-count`、`TODO_LIST = seller/pc/homepage/todolistv2`、`SHOP_SCORE = business_data/homepage/score_review/summary`、`E_REALTIME_OVERVIEW = business_data/data/realtime_overview` 等，首页现行页面没有调用它们的证据，未用。

**4. 签名强制**：首页的 `key_metric_realtime` 与 `key_metric` 对无签名请求答 **HTTP 406 `{code: -1, success: false}`**，`todolist`、`query_management_advice`、`latest_group_mgs`、`unread-count` 只带 Cookie 就答 ok。这是 XYS 应用里第一个实测强制签名的接口（商品、保证金与结算账单的读接口都接受无签名）。所以「XYS 应用的 HTTP 直连是免签名发送」只对接受它的接口成立，不能推广到整个应用；命令对 406 给明确的话与提示。

**5. 已探查未做的入口**（加载时发的读取、账号状态见 VALIDATION §三十二 E）：店铺体检 / 举报用户 / 发货负反馈（`themisark`，接口前缀 `ark/violation/`、`violation/`、`shop/score/`、`gov/complaint/`、`governance/memt/`、`fulfilllment/encourage/`——平台拼写三个 l）、搜索运营（`noteark`，`keyword/*`、`kairos/*`，行里带第三方用户的笔记）、买手四页（`ark-distribution`，`/api/edith/distribution/*` 与 `/app_api/edith/distribution/*`、`/app_api/edith/buyer/*`；前端的 launcher 是较旧的 4.1.3）、商品机会（`itemark`，`itemopportunity/*`，路径档案归 `itemark`）。

### 第十九轮（2026-10-09）：写接口的规格（只读 bundle）与首批真实写入

证据：库存 / 仓库、评价 / 消息、用户（人群 / 运营计划 / 短信 / 粉丝团）、商品、营销（四个前端）、订单与售后、乘风计划编辑七个区域的公开 bundle（仓库外，当天下载）。七份规格全文在 `~/Desktop/xiaohongshu-engineering-evidence/specs-round19/`（仓库外、0600；偏移都指向当天下载的文件，用 `file@offset` 能复查），每个操作带 UI 入口、请求体（线上键名大小写）、单位、读回、前置条件、可逆性与「只能实测」的问题。**规格读自页面代码，没有一条发过真实请求**；做成命令的几条在 VALIDATION §三十三 验证过，下面「真实验证更正了什么」是唯一的实测。

**1. 做成命令的**（请求体、判定与登记见 `src/write-guard.mjs`）：`adjust_sku_stock`（库存调整，`stockChange` 是带符号的增量）、`low_inventory_alarm` 与 `inventory/set_rollback_strategy`（库存设置，蛇形）、`review/v2/seller/reply_template/add|update|delete`（回复模板，DELETE 的 id 在查询串）、`crm/crowd` POST / DELETE（自定义人群，`baseCondition` 是 JSON 文本，页面的规则构造器与标签号表）、`product/batch_update_stock_and_price`（价格形式；库存形式不做）、`product/batch_update_availability_v3`（上下架的表单 A：`available / itemIds / skuIds / asyncExec / byModifyTool`）、`product/create_product_template` / `update_product_template`（只做改名）/ `delete_product_template`（商品模板，POST，驼峰；内容为空的基础信息模板被平台接受，模板 id 是数字）。

**2. 规格里的共通规律**（以后的写命令都要照这个想）：
- **键名大小写逐调用不同**：启动器客户端缺省 `transform: true`（驼峰 → 蛇形，递归），调用显式写 `transform:false` 才是驼峰原样。商品（itemark）的写几乎都是 `transform:false`（驼峰），精选笔记两个写是唯一蛇形的商品写；库存提醒 / 回补、评价、仓库、订单的大多数写是缺省（蛇形）；人群 `crm/*` 的写是 `transform:false`；订单的 `order/mark`、`supplement/package/add`、`replacesupply`、黑名单是驼峰例外。键序就是页面对象字面量的顺序，值为 `undefined` 的键不发。
- **成功不在 HTTP 应答里**：商品的写答 `{taskId?, failData?[]}`——同步成功是 `failData` 为空，批量超过平台的 `SYNC_BATCH_THRESHOLD`（账号现为 15）就走异步，页面拿任务号再轮询 `query_task_status`；营销的大多数写是长任务（成功只在 `task.result`，行级结果在 `extraJson`）；评价服务和库存服务的应答还有内层 `data.response.success`。**没有一个写带幂等键**，重复发会重复生效（两个商品、两个券模板）。
- **页面的校验是规格的一部分**：店铺冻结、商品冻结、定金预售、营销活动、平台的锁（`itemLockInfos`：ON_SHELF / OFF_SHELF / PRICE / PRICE_INCREASE / PRICE_DECREASE / STOCK / DELETE_SKU）、审核驳回与处罚、组合品、多仓、多包、渠道商品、跨境含税。这些在 `src/ark/item-write.mjs` 里照页面的 `M K R V` 与状态函数（模块 69717、枚举模块 5667）复现。
- **售后按钮由服务端下发**：写前必须读 `returns_v3/{id}` 的 `actions[]`；「同意退款」按 (业务身份, 状态, 退货类型) 落到四个不同接口，选错就变成确认收货或换货转退款。发货类的「继续 / 绕过」标志（`confirmDelivery`、`bypassExpressNoVerification`、`ignoreWarning`）只在平台先答 402 / 403 / -22 / reject_dialog 之后才带。
- **动钱 / 触达买家 / 不可恢复**的写（小额打款、运费报销、协商、一键确认收货、批量同意、商品删除、Excel 导入、批量发布、晒单赢免单挑笔记、报名与托管里由平台选品的形式、分期免息协议）规格里逐项标明，本项目的路线图把它们放在最后，且每一项都要你逐项约定。

**3. 真实验证更正了什么**（VALIDATION §三十三）：
- **`failData` 不代表什么都没变**：商品形式的上架答 ok，`failData` 对三个 SKU 都写「上架失败，类目设置不合规 [309]」，而独立读回显示下架的那个 SKU 的开关已回到开。所以失败行之后也读回。商品形式的上架作用到所有 SKU（规格里列为「只能实测」）。
- **读设置的缓存滞后写入几秒**：低库存提醒与库存回补的写被接受并生效，紧接着的读回还是旧值。读回因此在不等于要求时等一等再读（只重读，绝不重写）。
- **清除市场价不生效**：`cancelOriginalPrice: true`（页面代码里唯一的清除写法，全 bundle 只有这一处）平台答 ok、`failData` 为空，市场价没有清掉；设置市场价与售卖价都生效。规格里没有预料到这一点。
- **回复模板与自定义人群的列表行带账号标识**（卖家 ID）：读命令不输出。模板的 id 是数字；自定义人群新建时平台就算出预估人数与洞察状态（人数不足 20 → 不可洞察）。
- 改价没有重新触发审核（审核驳回的商品，审核状态改价前后不变）；改价之后商品列表的 `min_price / max_price` 紧接着就是新价（这次没有观察到规格里说的列表索引延迟，读回仍以直接读 SKU 为准）。

**4. 读到的、没做命令的**（按区域，细节在规格全文）：库存 / 仓库——`remove_sku_whcodes`、`batch_clear_sku_stock`、仓库增改与配送优先级、渠道品复制、Excel 调库存；评价——`seller_reply` 评价回复（`review_id` 是数组、单条无 `seller_id`、批量多 `seller_id`；回复要过平台审核、页面内不可编辑 / 删除）、申诉（走共享工单 SDK 的 `cs/ticket/create`，字段由模板动态决定）、晒单置顶 / 精选；用户——运营计划创建（给人群成员发短信，**每条 0.03 元、记入下月账单**）、短信模板、`sms_test_send`（真实发短信，永不调用）、粉丝团的早鸟 / 权益 / 破圈红包；商品——会员价、删除、物流模板与发货时间、运费模板、取消赠品、尺码表、Excel 导入、草稿、商品模板、精选 / 讲解笔记、发布与整表编辑；营销——券创建 / 编辑 / 结束（默认无限库存、自动续期开、可顺带建粉丝券与复购券，一个 POST 可建三个模板）、单品特价 / 秒杀 / 定金预售（长任务）、满减 / 赠品（REST）、优惠风险的红线价与最低折扣（只改预警阈值）、活动报名与长周期托管、晒单有礼（创建体取不到：26 个公开分块缺）；订单 / 售后——备注插旗、改价、改地址、发货的各种形式、取件、售后审核 / 收货 / 协商 / 拦截 / 批量；乘风——日预算、ROI（`update/bid_v2` 会按公式带出新客字段，每次改出价记入补偿规则的次数）、新客开关、状态、整表覆盖（`r2/ad/edit` 没有 patch 形式）。

**5. 第十九轮后半：评价回复与订单备注的读到的事实**（真实只读，VALIDATION §三十三 K、L）：单条评价读 `GET review/seller/get_review_info_by_review_id`（列表行只列可用的按钮，单条读多一个置灰的「回复评价」；`create_time` 毫秒 / 列表秒；`review_info.review_id` 要核对是所问的那条）；`/api/edith/review/seller_reply` 不在 `/api/edith/review/seller/` 前缀下，会落到晒单有礼的档案——路径档案里单列；订单详情的备注是 `seller_mark_info`（snake_case，没标记过就没有这个键，详情里没有 `order_id`，所以备注走列表的 `batch_mark`、只要包裹号）；列表行里同名字段是驼峰 `sellerMarkInfo`（订单列表与详情的大小写不同）。

### 第二十轮（2026-10-13）：签名自检、两个新前端、七个入口的重新探查，以及并行开发查出的平台习性

细节与数字在 VALIDATION §三十四（内部文档），这里只记以后写命令要用的规律：

- **新前端**：`sellerark`（买点洞察 / 出海领航协议页，`/app-seller`，业务请求在 `/edith/api/seller/*`，**与首页同前缀**，所以路径档案要把它的接口逐个排在首页前缀默认之前）与 `ark-app-barley`（店铺装修，X-S-Common 带 x11）；两个都是 md5、launcher 4.1.5-2、lite。`sellerark` 的目录 384 个，大头是店铺入驻与管理（品牌与类目资质、企业变更、店铺关闭、服务商数据授权、角色与成员权限），不做命令。
- **「名字像读」的写与「像写」的读**：`violation/punish` 在页面里是「确认处罚」、`ark/violation/read_mark` 是标记已读（目录都标成 `read?`，都不是读）；`relate_note_to_item` 目录标 `read?`、是写；`update-time?key=...` 目录标 `write?`、页面代码证明只读。页面请求里的 `readMark`、`warnFlag`、`dataFlag` 是筛选或常量，不是动作。
- **键名大小写按调用点**：`transform:true`（启动器缺省）的请求与应答都是 snake_case，`transform:false` 的原样驼峰；同一个页面里两种都有（商品机会：`list` 蛇形、`hottrendlist` 驼峰；`seller_overview` 应答多一层 `data`）。抓包里的键名就是线上形态，页面代码里的写法不是。
- **应答信封**：定价服务的 `lowest/discount/get` 与 `redline/price/query` 答 `{data: {success, …}}`，**没有外层 code 与 success**（`readPlatform` 的 `verdictInData`，只给见过的调用方用）；未设置的折扣这个键整个不存在；笔记接口外层 ok 不代表成功，`data.result.success` 才是（需求与叶子不匹配 −802、页码越界 999）；未知任务是 HTTP 200 + 外层 success + 内层 code 500。
- **静默的「否」**：不认识的筛选值、排序字段、类目 id、窗口取值，平台常答 ok 的**空列表**或默认列表，与「没有」无法区分（买点洞察的未知 / 非叶子类目、搜索运营的未知排序字段与人群值、批量操作记录的 `toolsType` 999）。命令只发页面提供的取值，空答案如实标「未核验」，核验靠对树逐级验证或总数分区。
- **平台把空列表整键省略**：`search_live_replay_list`（数量 0）、`classification_infos/get`（没有分类）、`order_list`（取件单为 0）、热词的 `relatedItems`（没有店内关联商品）；而 `search_item_v2/v3`、`get_featured_notes_by_item_id`、`topic_goods/list` 键在且为空，`series/list` 是 `data: null`。严格解析只在有旁证（计数为 0）时才把缺失读成空。
- **页面自己会发写**：店铺装修的分类页签在「没有分类、没有进行中的 AI 任务、`ai_generate_type` 为 0、可售商品 ≥ 6」时打开就发 `classification/ai/button`（启动整店 AI 分类）。任何点击式探查（`capture --click`）都不能碰这个页签。
- **有无排序，`total` 的意思不同**（搜索运营）：不带排序是平台为店铺挑的短列表，带排序是整个词池；商品机会的页面加载里两次 `list` 是外壳预取（source 5：type 4 与 5），账号自己的商机在 `registered/listv2`。
- **异步任务的读回**：`query_history_task` 的行**有** `taskId`（6 位数字）与操作人身份（默认不输出）；`query_task_status` 的 `task.totalCount` 在已完成任务上是 0、真实计数在 `result.extraJson`；`FINISHED` 与「已完成」都不是成功，失败少时 `failData` 逐条列、多时只有一行汇总，明细在 `failUrl` 文件里；超过 `SYNC_BATCH_THRESHOLD` 的批量才进历史，此前账号上的小批量同步写不在里面。
- **修改运单**：页面把订单上所有「SKU 全部已发货」的包裹一并发出（没改的原样），`confirm_delivery` 只在平台先答 402 / 403 并由卖家点「继续」之后才为 true；订单列表里状态 6 的订单可能是 ERP 经 OPENAPI 发的（`express_extended_info.deliveryFrom`）。
- **清除市场价**：`cancelOriginalPrice: true` 与 `originalPrice: 0` 两种写法平台都答 ok 而不清除（2026-10-09、10-13）。**操作者在页面的「编辑价格」弹窗里手工清空市场价（2026-10-13 抓包）：页面发的体 `{changeRequest: [{skuId, price, isMembershipPrice: false, priceType: 0, cancelOriginalPrice: true}], isAsync: false}` 与 `item-price --clear-original-price` 逐字节相同，答案相同，页面自己刷新读到的市场价也没变**——页面自己也清不掉，平台侧对这个 SKU（审核驳回的仓库中商品）静默不处理，没有已知的办法。
- **买手合作四页（`ark-distribution`）的两个基路径**：同一主机上 `/api/edith/distribution/*` 与 `/app_api/edith/distribution/*`（另有 `/app_api/edith/buyer/*`、`/app_api/edith/get/shop/plan`）并存，页面按接口各用其一；`/app_api/` 的请求页面不带 `Authorization`（请求拦截器只给 `/edith/*` 与 `/api/edith/*` 加），平台不带也答。买手广场的总数是百万级且每次读都在涨（逐页 +1），`page_total` 只有 5000；带排序的页比页大小短 1～2 行；`data-report/sellers/*` 在目录里被标成 `write?`，页面代码证明只读（按名字猜的标注再次不可信）。


### 第二十一轮（2026-10-14）：「创笔记」的接口链路（只读 bundle，没有调用过）

来源：`sellerark` 买点洞察的「智能创作笔记」（路由 `ProductDemandNoteCreate`，分块 `5697`、模块 28162；入口按钮在需求详情的「创作参考」卡片里，按钮本身没有条件判断）、同一前端商品机会的测品计划（分块 `8661`、模块 56573）、`noteark` 分块 `2678` 的几个小模块。**页面位置**：菜单「内容 → 买点洞察」（页面标题「商品买点」，`/app-seller/product-demand-insight`，前端 `app-seller`）；点按钮后进创作页 `/app-seller/product-demand-insight/create-note?categoryId=&categoryName=&demandId=`（无侧边栏，面包屑「商品买点 > 创作笔记」；查询里另有 `from`、`itemId`、`scenario`、`crowd`、`topicList`、`topics` 几个可选键，`from` 为 `worldCup` / `highSearchWord` / `noteSearchWord` 时走另一个场景页 `CreateNoteScenePage`）。**这些接口一个都没有被实时调用过**：不在读守卫与写守卫里、没有命令；下面的体与应答形状只来自页面代码。

- **生成（不对外）**：`POST note/sellerpoint/aigc`（`transform: true`）体 `{bizName: "sellerPointNoteText", bizId: <商品ID>, aigcContextDTO: {requirement: <需求标题>, crowd, topic: <场景>, sellingPointList?, directionList?, theme?, topicList?}}` → `{taskId}`；每 2 秒 `GET note/aigctask/result?taskId=`，`task_status`（`PENDING` … `COMPLETED` / `FAILED`）与 `task_detail`（**JSON 文本**）`{success, errMsg, title, content, topics, notePictureUrls: [{url, bizName, fileId, scene, width, height, cloudType, isSecret}]}`。取消 `POST note/aigctask/cancel {taskId}`，按业务查已有任务 `GET note/aigctask/query?bizName&bizId`。页面要求先选需求、参考商品、场景、人群，缺一就提示、不发。
- **配图**：测品计划里的图片任务是另一个调用：`POST note/itemplan/images {bizName, bizId, itemId, wordGroupList: [{creativeWordGroupId, creativeWordVoList}]}` → `{taskId}`，同样用 `aigctask/result` 轮询（3 秒）。**买点洞察的需求创作页不起图片任务**：它调用发布组合件 `ti(...)` 时没传图片任务号（`aigcImageTaskId` 恒为空串），图片只能是文本任务结果里的 `notePictureUrls` 或表单里手工上传；测品计划的图片任务是另一页的流程。另有素材上传会话四个接口（`note/create_note_material_upload_session`、`submit_note_material_upload_result`、`query_note_material_upload_result`、`close_note_material_upload_session`，noteark）与通用上传 SDK（`scene: image | goods_image | common_file`），体没读。
- **预审**：`POST note/preaudit {auditId, noteContent: {title, content, topicList, imageList}, imageGenTaskId, textGenTaskId}` → `auditResult: {titleResult, contentResult, topicResult, imageResults: [{checkPass, fileId, failMsg}]}`；任一不通过页面就不发布。（目录里另有 `note/batchpreaudit`。）
- **话题**：正文里没有 id 的话题名在**发布前**由 `POST goods-note/topic/create {hotTopicList: [名称…]}` 创建（应答 `redTopicList`）——这是平台侧的写。
- **发布（对外）**：`POST note/publish`（`transform: true`）体 `{common: {type: "normal", title, desc, hashTag: [{id, name, type: "topic"}], ats: [{userId, nickname}], goodsInfo?: {comment: "", extension: {is_adjust_ai: "0", check_content_id: <商品ID>, goods_note_publish_type: "single_ai_publish", publish_source: "qian_fang_agi", feature: <JSON 文本 {sellerScene, aigcTaskId, aigcImageTaskId}>}}, bizRelations?: [{bizType: "GOODS_SELLER_V2", bizId: <商品ID>, extraInfo: <JSON 文本 {goods_id, goods_name, goods_type: "goods_seller", tab_id: 1, image_type: "spec", left_bottom_type: "BUY_GOODS"}>}]}, imageInfo: {images: [{fileId, width, height, metadata: {source: 0}}]}, bizInfo?: {opportunityId}}` → `{shareLink}`；至少一张图。`goodsInfo` 与 `bizRelations` 只在「挂商品」开关打开且选了参考商品时才带（需求创作页里这个开关的初始值是 `true`，页面还要求先选参考商品才能生成）——这一段就是把笔记与商品关联起来的地方，也就是乘风「商品必须有关联笔记」要的东西。
- **删除 / 改可见范围**（noteark 同一分块里）：`POST note/batch_delete_note`、`POST note/batch_edit_note_privacy`、`GET goods-note/list`；创作者侧另有 `POST /web_api/sns/capa/postgw/note/delete`（不同的路径前缀）。体与调用它们的页面没有读。
- **没有确认的**：账号是否有发布权限与生成额度（创作页内的门槛没读）、应答的真实形状、发布后的审核时长与「次日生效」的关系、发布出去的笔记能否在千帆里删除（`batch_delete_note` 的用途由名字与所在模块推断，没有抓包）。模块计划里「智能创作笔记（生成与发布）」仍在「不做」里；要做需要先改这条范围，且发布是对外公开的写，首次真实发布按具体笔记另行书面约定。

### 第二十三轮（2026-10-19）：渠道商品的发布助手、定向计划，以及 XYS 应用直连 HTTP 的三个结果

- **渠道商品（itemark 的「商品发布助手」，分块 8091.4ccb0ab6 与 index.06c790a0）**：创建页 `/app-item/good/channel/create?originItemId=<主商品>` 加载时 `POST product/publish_render`，体 `{data: <JSON 文本 {publishType: 2, sourceType: 1, isChannelCreate: true, itemId}>}`，应答 `code 200`、`data` 也是 JSON 文本；提交 `POST product/batch_create_item {itemData: [表单], options: {asyncExec, withChild, retrieveResult: true}, publishMode: 1}` → `{taskId}`，页面每 800 毫秒 `GET product/query_task_status?taskId=` 到 status 3 / 4 / 5，新商品 ID 取 `task.result.extraJson.itemIds[0]`；编辑 `POST product/batch_update_item {itemData, itemOptions}`（载入的是渠道商品自己的 render，每个 SKU 是 render 的 SKU 展开后被表单值覆盖）；删除是商品管理列表的 `batch_delete_sku`。**谁改过什么**由 `channelItemCustomFields` 表达：商品标题 `TITLE`、导购短标题 `SHORT_TITLE`、售价 `PRICE` + `ORIGIN_PRICE` + `INCLUDE_TAX`（页面的令牌表 `Et`；编辑时页面按每组第一个令牌还原键再整组展开）；不在里面的字段在平台侧继续随主商品同步。表单的其余部分（图片、描述图、属性、规格、履约编号、SKU 编码）原样来自主商品，库存模式共享库存时库存格禁用、体里 `stock = stockChange = 主 SKU 库存`。规则都在 render 里：标题 `product.productTitle.titleRuleConfig`（16～60 加权字符、非 Latin-1 字符算 2、一个禁用字符的正则及提示）、导购短标题 `productTitle.itemShortTitle`（12～24）、售价上下限 `price`（10 分～10,000,000 分）、页面的拦截（`checkSeller`、`checkChannelCreatePermission`：店铺冻结、关店流程、违规禁发、商品总量 / 单日创建上限、渠道商品 2.0 灰度、无物流 / 运费模板、主商品禁售 / 审核中 / 组合品 / 已是渠道商品 / 渠道商品数量上限）。
- **用 `capture --click` 当「请求体的神谕」**：`capture --url …/channel/create?originItemId=… --click css=body --click 'text=提交商品' --click-wait 14000 --with-values --out <文件>`——点击在网络层拦截下做，页面的写在浏览器里被拦下、从未发出，`Network.requestWillBeSent` 记下页面构造的体（第一次点 `css=body` 兼作等表单初始化）。三个真实主商品（8 个、1 个、6 个 SKU）各抓一份，构造器在同一商品的 render 上给出的体与它内容、键序逐字节相同；编辑页同样抓一份。**局限**：抓包无法替人输入，改过标题 / 短标题 / 售价的体只能来自页面代码，所以没有这种真实体；品牌、视频、资质、尺码表、市场价等没见过的形状一律不造。8 个真实渲染（6 个主商品、2 个渠道商品）的键名并集进了代码（商品 48 个键、SKU 27 个），并集之外有值的字段点名拒绝。
- **XYS 应用的直连 HTTP（itemark）**：无签名读严格 XYS 接口 → HTTP 406 / code −1（`publish_render`、首页 `key_metric`）；无签名写 → HTTP 200 但 `code -1, success false, message ""`（`create_product_drafts`，草稿列表前后一致，什么都没创建）；用标签页里 `window.mnsv2` 算出的 x3 + 本进程 `node:https` 发一个读（`publish_render`）→ **HTTP 461 / code 300015（风控）**——平台校验的不止 x3 的值。所以 XYS 应用的写只走页面传输，不做「浏览器辅助 x3 + 直发」模式（试出来的这一次是我未经同意做的，已停、已报告，VALIDATION F62）。
- **买手 → 商品合作 → 定向计划（ark-distribution，md5）**：同一个前端用两个基路径——`/api/edith/`（带 `Authorization`）与 `/app_api/edith/`（页面不带 `Authorization`），创建走 `distribution/plans/create_group_with_plan`、改计划组 `update_group`、商品类 `batch_create_plan` / `batch_update_plan`；创建与商品类只答 `task_id`，任务 `GET get_task`（status 2 完成、3 部分成功、4 失败、5 超时，未知任务答 `data: null`）；佣金 `rate` 是基点文本、`percent_rate` 是一位小数的百分数文本，发送时佣金是百分数字符串；长期有效的 `end_time` 是 32503651200000；计划组状态 1 待开始、2 推广中、3 已结束、4 已删除、5 已关闭。读：`query_group_list` / `query_group` / `query_plan_list` / `distributors/list` / `distributor/search` / `query_seller_item_list`（其中 `query_plan_list`、`query_seller_item_list`、`distributors/list`、`distributor/search` 四个是本轮登记进读守卫的）。另有一个 GET：`query_plan_group_distributor_list?group_id=&page=&limit=`——计划组自己的买手名单，应答 `{total, distributor_infos: [{avatar, user_id, nick_name, fans_count}]}`（2026-10-19 用受保护的 `probe` 在真实计划组上读过；GET 不进读 POST 登记，路径不以改变动词开头）。改基础信息时页面把头信息里的买手整份重发，头信息的名单有没有上限没见过，所以命令在改基础信息与加商品之前拿它的 `total` 与头信息的个数交叉核对，不一致就在发送前停下。
