# 验证记录

最新增量：2026-10-10 凌晨（第四十四节）：乘方升级与切回第一次真实执行——两条工具自建、暂停、开始日在将来的全域 · 控成本测试计划：升级成商品乘方计划（三次）、在乘方计划上改预算 / 改 ROI / 改名、切回全域、两条乘方计划一个请求删除；12 个业务写全部读回确认，计划全程是关，原有 98 条计划逐条没变。此前：2026-10-10 凌晨（第四十三节）：`qc-overall-upgrade` 并入 main——两条新写命令 `qianchuan plan-upgrade-overall`（全域 · 控成本计划原地升级成商品乘方计划）与 `plan-downgrade-uni`（切回全域），以及 `plan-switch` / `plan-budget` / `plan-roi` / `plan-delete` 对乘方计划改发账户所用的那张乘方表的请求体；全部离线，平台请求 0，业务写 0；命令到 382 条（261 读、121 写）。同夜：README 改成一百来行的首页，原来那份搬到 `docs/REFERENCE.md`；不带历史的快照推到了私有 GitHub 仓库（见 HANDOFF 第一节）。此前：2026-10-09 夜（第四十二节）：`read-fast` 并入 main（离线，对平台没发请求）：共用列表读取器可以同时保持几个翻页请求在途，`compass product-list --all` 在页面传输上默认 4 个，新命令 `dy overview products` 登记；与 `read-output` 的四处文字冲突两边都保留，读取器把页按页码顺序、一次一页交给 `onPage`，所以 `--format ndjson` 与并发翻页同用时行仍按页码顺序写；基线夹具重录了一个摘要；三张变异表（124、107、118 个）除一个已记的等价变异外全杀；九处帮助里「线上没验过」的说明按第三十一至四十一节更正；整套 8841 条（8840 通过、0 失败、1 跳过，408 个测试文件）。此前：2026-10-09 夜（第四十一节）：并发翻页与跨站商品总表（分支 `read-fast`：`compass product-list --all` 默认 4 个在途、抖店与选品器放大的页大小、新命令 `dy overview products`）在并入之前从分支头的干净导出做了线上只读核对——三个站同时读，一次运行 17 秒读完并按商品 ID 合并，每个来源的行与单命令逐行相同；罗盘并发读与一页接一页读出的行和顺序完全相同；另在并入后的 main `70bed55` 上把两个场景的计划表按 `--format ndjson` 读了一遍（98 行，每行带所在列表）；全部只读，业务写 0。此前：2026-10-09 夜（第四十节）：`qc-overall-scene`（`uni-campaigns --scene uni|overall|all`）、`read-output`（所有列表命令的 `--fields` 与 `--format ndjson`）和 `test-harden-load` 并入 main（离线，对平台没发请求）：基线夹具重录了两个 `uni-campaigns` 场景的 stdout 摘要，千川第四批里三条调 `readList` 的命令按列表输出的合同处理，整套 8621 条（8620 通过、0 失败、1 跳过，396 个测试文件）。此前：2026-10-09 晚（第三十九节）：乘方计划表进了计划列表（`uni-campaigns --scene overall|all`，一次读出账户的 98 条推商品计划）与列表输出的两个选项（`--fields`、`--format ndjson`）在并入之前从各自分支头的干净导出做了线上只读核对，都与预期一致；场景拦截在一条工具新建的测试计划上做了一次真实回归（新建并暂停、改结束日、删除，业务写 4 个，全部确认成功），98 条现有计划逐条没变；同晚 main 到 `d9abb28`（并入千川十条命令与新电脑上手手册，380 条命令，整套 8370 条）。同日傍晚：批量建计划与 HTTP 写入探针（第三十八节）。

每节写明：时间、对象、做了什么、平台写入次数、结论与边界。只记名字与结构；账号、店铺名、商品标题、经营数字不入库。

## 一、离线测试（2026-09-28）

`npm test`：42 条全部通过（第四节之后）；第七节后 52 条，第八节后 73 条，第九节后 148 条（含用本地 HTTP 服务器和注入的 `fetch` 跑的传输与命令测试），第十节后 196 条。覆盖请求构造、应答信封与登录判定、分页规则、判定词汇总、签名对比判定、抓包归并（只留名字）、命令行参数与退出码（预览不连浏览器、参数错误 2、调试端口不可达 1）、接口目录抽取。此后的数字不在这里续写，各节写各自的；最近一次整套测试是两个分支并入之后的 6871 条（6870 通过、0 失败、1 跳过，290 个测试文件，第二十四节第 10 点）；`ad55d91` 上是 6697 条（6696 通过、0 失败、1 跳过，277 个测试文件；第二十三节第 8 点另记了 `31184a1` 上的 6376 条）。

## 二、公开登录页上的传输层验证（2026-09-28，未登录，平台写 0）

对象：Chrome-Debug（Chrome 153.0.8010.37，调试端口 9222）里已打开的罗盘登录页 `compass.jinritemai.com/login`、抖店登录页 `fxg.jinritemai.com/login/common`。

1. `doctor`：罗盘、抖店两个标签都判为 `login-page`，页面 SDK `bdms`、`glue` 存在、`fetch` 被改写；千川、百应、好货没有标签。没有打开任何标签页、没有发平台请求。
2. `sign-check --site compass --login-page --path /ecomauth/loginv1/sso_mode --query '{"login_source":"compass","bus_type":"1","entry_source":"0"}' --execute`：
   - 带签名的一次：线上多出 `verifyFp`、`fp`、`a_bogus`；
   - iframe 原生 XHR 的一次：`iframeXhrNative: true`，线上一个参数都没多；
   - 两次都是 HTTP 200、`code 0`、结构相同 → `UNSIGNED_ACCEPTED`。

结论与边界：

- 页面内请求会被页面 SDK 签名，iframe 原生 XHR 不会——`sign-check` 的两条路径都按设计工作。
- 只说明登录页的公开接口 `sso_mode` 不校验签名；**业务接口是否校验仍未知**，登录后按 [PROBE-PLAN.md](PROBE-PLAN.md) 测。
- 两次请求都是登录页自己就会发的公开只读请求。

## 三、抓包、自动开标签页与一处误判（2026-09-28，未登录，平台写 0）

1. **`capture`**：在罗盘登录页被动监听 8 秒，0 个请求（登录页此时没有轮询）。随后监听 10 秒、期间从同一标签页用 `api` 发一次 `sso_mode`：抓到 1 个请求，查询参数名含页面补上的 `a_bogus`、`verifyFp`、`fp`，只记了名字。同一标签页上两个 DevTools 连接可以并存。
2. **误判已修**：那次 `api` 把 `code 0` 的 `sso_mode` 应答报成了 `[SESSION_EXPIRED]`（退出 77）。原因：登录页判定把 `/ecomauth/loginv1/…` 也算作登录页，且没有区分「被跳转到登录页」与「请求本身就是登录相关接口」。改为：路径段恰好是 `login` 才算登录页；只有应答地址与请求地址不同（发生了跳转）时才看它是不是登录页。有回归测试；复测退出 0。
3. **自动开标签页**：好货没有标签页时，`api --site haohuo` 在后台打开了 `haohuo.jinritemai.com/ecommerce/trade/detail/index.html`（没带商品 ID），等页面稳定后发请求；`doctor` 读到该页同样加载了 `bdms`、`glue`。这个标签页留着复用。
4. **跨源读取被 CORS 拦下**：从好货页面请求 `ec.snssdk.com/product/getstock?id=0…`（阿明同款参数，商品 ID 用无效的 0），带凭据与不带凭据两次都是 `net::ERR_FAILED; CORS MissingAllowOriginHeader`。请求发出去了，应答被浏览器拦下，页面拿不到。阿明的这个模块另有扩展后台可以代发跨源请求，不受 CORS 限制，本项目没有。改动：跨源请求默认不再带凭据（与 fetch 默认一致，`--credentials include` 可改），网络失败时报出 Chrome 给的原因（`networkFailure`）。好货的 `ec.snssdk.com` 接口需要另想办法（在 `ec.snssdk.com` 同源页面里发，或对公开接口直连），做好货模块时再定；只测了 `id=0` 这一种输入。

## 四、登录后的抖店抓包、签名测试与一次被页面登出（2026-09-28 15:20–15:30，只读，平台写 0）

操作者在 Chrome-Debug 里登录了抖店（从百应跳转进入）。

1. **首页抓包**（刷新操作者的抖店标签，20 秒）：372 个请求、222 个接口；抖店自己的 40 个接口里 19 个带 `a_bogus`。页面业务代码给请求加 `__token`（32 位）、`_bid`（子应用标识，如 `ffa_order`、`ecom_market_shop`）、`_lid`、`appid=1`，营销类还有 `_`（毫秒时间戳）与 `s`（每次不同的数字，作用未知）；写类请求带 `x-secsdk-csrf-token` 头，令牌来自 `HEAD /getSecsdkCsrfToken`。
2. **菜单**：`api --site fxg --path /byteshop/menu/list/v2` 带签名 `code 0`，拿到当前后台 314 个菜单入口（原始应答在仓库外证据目录）。
3. **签名测试 · 商品列表** `GET /product/tproduct/list`（`page=0&pageSize=5&tab=onSale…`，不带 `__token` 等页面参数）：`UNSIGNED_ACCEPTED`，两次都是 HTTP 200、`code 0`、结构相同（每页 5 条）。
4. **功能页抓包**：新增 `capture --url`（后台新开标签、先开监听再打开页面、录完关闭）。依次打开商品管理、库存管理、单品直降、满减、拼团、优惠券、商机中心、订单管理、订单报备、营销工具首页。前 8 页正常；汇总（只含名字）见 [captures/fxg-2026-09-28.md](captures/fxg-2026-09-28.md)。页面实际调用的业务接口里只有 3 个在阿明 2026-06 表中出现，其余都是那版没有的。拼团入口跳到了营销首页。
5. **被页面登出**：打开**订单报备**（`/ffa/govern-order-report/order_entry`）时，页面在自己的业务请求之前 POST 了 `fxg-sso` 与 `doudian-sso` 的 `/aff/logout/`，又 GET 了 `/ecomauth/loginv1/logout`，期间有验证码服务的上报请求；之后本站请求答 `st 10008「账号未登录」`，随后打开的营销工具首页落到登录页，`api` 读商品计数答 `code 10008「登录信息已失效，请重新登录~」`（工具正确判为 77）。原因不明（页面自身的单点登录逻辑或风控都有可能），事实是「打开这个页面会把抖店会话登出」。罗盘会话未受影响。
   - 改动：`10008` 记为抖店「未登录」码；`LOGOUT_PAGES` 列出该页，`capture --url` 默认拒绝打开（`--allow-logout-page` 可强制）；`capture` 发现页面调了任何 `logout` 接口时报 `[LOGOUT_CALLED]` 并退出 77，批量抓包据此停止。
6. **签名测试 · 罗盘首页核心指标** `GET /compass_api/shop/common/homepage/core_index_v3`（参数照抄页面）：`UNSIGNED_ACCEPTED`，两次应答字节数相同。

结论与边界：测过的两个业务读接口（抖店商品列表、罗盘首页核心指标）服务端都不强制校验 `a_bogus`，抖店商品列表也不要求 `__token` 等页面参数。「不带签名」的请求仍在浏览器里、带着登录 cookie 发出，所以这只说明签名不是硬性门槛；是否会被风控另算，写接口未测。

## 五、罗盘 37 页抓包、拦截写请求的机制验证、凭据清理（2026-09-28 15:34–15:58，只读，平台写 0）

1. **罗盘**：首页 + 导航里 36 个功能页（交易、直播、短视频、商品卡、搜索、达人、商品、营销、体验、人群、市场），全部 `capture --url`，没有页面调用登出接口、没有落到登录页。导航来自 `business_api/home/top_navigation_info`（93 个入口）。汇总见 [captures/compass-2026-09-28.md](captures/compass-2026-09-28.md)：页面调用的业务接口里 22 个在阿明 2026-06 表中，281 个不在。
2. **`capture --block`**：拦截匹配的请求、完整记录后让它失败（`Fetch.failRequest`），请求到不了平台。用只读接口验证两次：
   - `sso_mode`：`api` 收到 `net::ERR_BLOCKED_BY_CLIENT.Inspector`，拦截记录与网络事件看到的参数一致；此时罗盘已登录，页面 SDK 对这个路径不再签名（未登录时签过，见第二节）。
   - `core_index_v3`：拦截记录里有 `verifyFp`、`fp`、`a_bogus`，与网络事件一致——拦截点在页面签名之后，截到的就是真正要发出的请求，可以用它学习写请求的格式。**更正（第八节第 8 项）**：它只拦命令连着的那一个标签页、URL 匹配的请求、命令运行期间，不能概括成「点保存必然零写入」。
3. **凭据清理**：拦截层能看到 `Cookie` 头，页面级抓包看不到。改为记录前丢掉 `Cookie`、`Authorization`、`x-secsdk-csrf-token`、`x-csrftoken`、`x-tt-token` 的值（只留长度）；证据目录里已有的 54 个文件中 800 个这类值一并清掉。那次带 Cookie 的测试文件已删除。
4. **抖店重新登录后**：`aggsProductCount` 答 `code 0`，会话恢复。

## 六、千川 17 页、百应 19 页抓包与签名测试（2026-09-28 15:49–16:15，只读，平台写 0）

1. **千川**：用操作者千川标签的地址（带广告账户号，只在运行时读取、不入库）打开首页与 16 个功能页（标准推广、全域推广、素材库、数据、人群、定向包、自动规则、批量任务、一键起量、两个新建页的表单）。没有登出、没有落到登录页；`/uni-prom/overall` 实际落在 `/overall-prom`，`/creation/uni-prom-product` 落在 `/uni-creation/product`。业务接口统一在 `/ad/api/...`，查询带 `aavid`、`gfversion`；应答 `{data, status_code, message}`，`status_code` 在末尾——汇总工具原来只看开头 400 字符、读不到，已改为先完整解析、失败再看首尾。汇总见 [captures/qianchuan-2026-09-28.md](captures/qianchuan-2026-09-28.md)。
2. **签名测试 · 千川标准推广计划列表** `POST /ad/api/pmc/v1/list_ads_required`（请求体照抄页面，`--read-only`）：`UNSIGNED_ACCEPTED`；页面只给它加了 `a_bogus`。两次应答都只有 239 字节，看起来是空列表，所以这条证据偏弱：只说明不带签名没有被拒。
3. **百应**：首页与菜单（`/api/permission/menu`，129 个入口）里 18 个功能页。每页都拦截 `contact/contact_info`（按次扣额度）、`kolSquare/invite/shopApply`、`bidding/event/promotion/apply`（对外动作）：18 页都没有自动调用它们（拦截 0 次），没有登出。汇总见 [captures/buyin-2026-09-28.md](captures/buyin-2026-09-28.md)。
4. **签名测试 · 百应推广商品列表** `GET /api/promotion/getList?page=1&pageSize=20&status=0&sample_style=0`：**`UNSIGNED_DIFFERS`**。带签名 HTTP 200、`code 0`；不带签名 HTTP 200、**正文为空（0 字节）**。百应强制校验签名，拒绝时不报错、给空正文——正是「格式正常的空结果」，`sign-check` 按结构不同判为不同。百应只能页面内请求。
5. 抓包全程拦截与凭据清理照第五节执行。

四个后台的签名测试汇总（每项只是一个接口、一次）：

| 后台 | 接口 | 判定 |
|---|---|---|
| 抖店 | `GET /product/tproduct/list` | `UNSIGNED_ACCEPTED` |
| 罗盘 | `GET /compass_api/shop/common/homepage/core_index_v3` | `UNSIGNED_ACCEPTED` |
| 千川 | `POST /ad/api/pmc/v1/list_ads_required` | `UNSIGNED_ACCEPTED`（空列表，偏弱） |
| 百应 | `GET /api/promotion/getList` | `UNSIGNED_DIFFERS`（不带签名得空正文） |

## 七、第一批只读具名命令（2026-09-28 16:20–16:50，只读，平台写 0）

新增 `dy <站点> <命令>`：`qianchuan uni-campaigns`、`qianchuan campaigns`、`compass core-index`、`fxg products`、`fxg orders`、`buyin promotions`。请求照抄原生页面（第四到六节的抓包）；共用 `readJson`（登录失效 77、平台拒绝带原话退出 1、非 JSON 与百应空正文单独报）与分页规则。离线测试 52 条（含假传输层的命令测试）。

真实运行（结果存仓库外证据目录，下面只记条数）：

| 命令 | 结果 |
|---|---|
| `qianchuan uni-campaigns` | 24 个计划，2 页读完（`totalNum` 24）；账户号取自操作者的千川标签页 |
| `qianchuan campaigns` | 当前账户、页面默认筛选下，直播、商品两种目标都答空列表（不等于账户没有标准推广计划） |
| `compass core-index` | 16 个指标，13 个有上期对比 |
| `fxg products --limit 60` | 读了 60 条；702 是接口报告的总数（与 `aggsProductCount` 的「在售」一致），当时没有逐条读完（完整分页见第八节） |
| `fxg orders --limit 30` | 读了 30 条；278 是接口报告的总数。首跑发现订单号列全空——列表的 `order_id` 是空串、订单号在 `shop_order_id`，已改并加测试，复跑 5 条都有值（完整分页见第八节） |
| `buyin promotions` | 当前店铺、普通计划、状态 0–4 下都答空列表（`total` 0；不等于店铺没有任何推广计划） |

千川另查明两点（**两点都在第八节更正**：24 个是「推商品 › 商品自选 › 控成本投放」；启停开关 `adOptType` 与计划状态 `adDeliveryName` 一直在应答里）：
- `list-optional`（取计划的更多列）要带 `list-required` 返回的 `sessionId`。用命令里的嵌套请求体得到的会话去调，答 `3001「会话缓存信息已失效」`；原生页面在「推商品」下用扁平请求体（`site_promotion_allshop_list`、`uniPromShopView: 2`）拿到的会话能用。两种请求体对应不同视图（前者 24 个计划，后者 1 个），`uni-campaigns` 读到的 24 个计划对应页面上哪个视图还没确认。
- 计划的投放状态（启用/暂停）没有出现在任何已抓到的应答里（只在前端代码与筛选条件 `NotInEcpAdStatuses` 里出现），`uni-campaigns` 不输出状态。

另外，这一节的罗盘核心指标只在「今天」上与页面同请求；历史日期当时仍发 `date_type=1`，第八节查明平台对 1 忽略日期、答的是今天的数。

「只读已验证」只给了与原生页面发同一请求、读到了实际数据的命令：罗盘核心指标（与页面请求相同，没有另外的独立核对）、抖店商品（总数另由计数接口核对一致）与订单（与页面请求相同）。千川与百应的列表为空或与页面视图的对应关系未确认，不算。

## 八、只读收尾：应答契约、千川视图与状态、完整分页、罗盘日期与单位、第二批只读命令（2026-09-28 17:05–17:50，只读，业务写 0）

每项分「已证实 / 未证实 / 代码改动」。条数与 ID 可以明文；金额、成交等经营数字只比较、不入库，原始应答在仓库外证据目录 `read2/`、`qianchuan/views-*.json`、`compass-day-1.json`。

### 1. 列表把结构异常吞成空结果

**问题**（离线复现）：五条列表命令都用 `Array.isArray(x) ? x : []`，平台答成功码但列表字段缺失或变成对象时，命令退出 0、`rows: []`、`complete: true`，把接口变化报成「账户没有数据」。

**各接口已观察到的契约**：

| 接口 | 非空 | 空 |
|---|---|---|
| 抖店商品 `GET /product/tproduct/list` | `data` 数组、数字 `total`，行带 `product_id` | **没见过**：翻到末尾之后答 `code 500「商品查询失败」`（平台错误，不是空列表）；`product_id` 查询参数被忽略，造不出空结果 |
| 抖店订单 `GET /api/order/searchlist` | 同上，订单号在 `shop_order_id` | 翻到末尾之后 `data: []`，仍带 `total` |
| 百应 `GET /api/promotion/getList` | 没见过 | `data: []`、`total: 0`（状态 0–4 都是） |
| 千川全域 `list-required`（页面同款扁平请求体） | `data.adInfos` 数组、`adGoodsMap` 对象、`pagination.totalNum`（字符串） | `adInfos: []`、`totalNum: "0"` |
| 千川标准推广 `list_ads_required` | 没见过 | `adInfos: []`，`pagination` 没有 `totalNum`（请求体带 `discardTotalNum`） |

**代码改动**：`src/read.mjs` 新增 `objectField` / `rowsField` / `totalField`，每条命令导出自己的应答检查（`productPage`、`orderPage`、`promotionPage`、`planPage`…）。列表字段缺失、为 null、为对象或别的类型，行缺 ID，按契约应有的总数缺失或不是计数，都报 `[SCHEMA_MISMATCH]` 退出 1；分页器收到非数组也拒绝。行内的附属列表同样不再补空：订单缺 `product_item` 时 `items: null`，千川计划在商品映射里没有条目时 `products: null`。`readList` 按行 ID 查重，跨页出现同一 ID 时列出 `duplicateIds` 并判为不完整。离线测试覆盖每条命令的「缺失 / 对象 / null / 合法空」四种应答与总数异常。真实复跑五条命令，合法空应答都照常退出 0。

### 2. 千川：24 个与 1 个各是哪个视图

**已证实**（在工具自己开的后台标签里切换页面页签，记下每个视图页面自己发的 `list-required` 与它答的计划 ID，再与屏幕上的 ID 对照）：

| 页面视图 | 页面请求（扁平体） | 答 | 屏幕 |
|---|---|---|---|
| 推商品 › 商品自选 › 控成本投放 | `mar_goal 1`、`uniPromShopView 1`、`smartBidType 0`、`dataSetKey product_roi2_promotion` | `totalNum 24` | 「共24条计划」，第一页 10 个 ID 与应答一致 |
| 推商品 › 商品自选 › 放量投放 | 同上，`smartBidType 7` | 1（1876578292033632） | 同一 ID |
| 推商品 › 全店托管 › 放量投放 | `uniPromShopView 2`、`smartBidType 7`、`dataSetKey site_promotion_allshop_list` | 1（1876499997080579） | 同一 ID |
| 推商品 › 全店托管 › 控成本投放 | `uniPromShopView 2`、`smartBidType 0` | `totalNum "0"` | 空 |
| 推直播间 | 不发表格请求 | — | 空表 |

- 前端枚举：`MarGoal` 1 推商品、2 推直播间；`SmartBidType` 0 控成本（CUSTOM）、7 放量（NO_BID）、106 MAXCV；`UniPromShopView` 0 全部、1 商品自选、2 全店托管。
- 上一轮命令用的嵌套请求体（`SophonxDataSetKey site_promotion_list`）来自推直播间的「播前」小组件（前端 `UniLiveBeforeLiveTab`：MarGoal 2、控成本、排除 delete / frozen / system_disable / time_done、近 7 天），不是计划表格的请求。它改成 MarGoal 1 后答的 24 个，与新命令「商品自选 › 控成本投放」的 24 个 ID 集合完全相同。上一轮看到的「推商品」1 条，是「全店托管 › 放量投放」。
- 推直播间：页面先调 `get-uni-prom-has-pc-delivery`，本账户对 marGoal 2 两种出价都答 `hasPcDelivery: false`，前端据此直接清空表格、不发请求（代码 `tt`）。所以推直播间的表格请求在本账户上看不到。
- 层级与范围：推商品下 2 × 2 个视图，本账户 26 个计划 = 24 + 1 + 0 + 1，四个视图互不重叠。状态筛选用页面的 `ad_status_filter_type 0`（前端枚举「全部」；另有「含已删除」30）。
- 页面记住上次的视图：存在浏览器 localStorage（`promotion_v2_ad_list_uni_query_usbt / umg / ovt`、`UNI_PROM_LAST_TAB_<账户>`），同一浏览器配置的千川标签共用；切换期间没有看到把视图偏好写到服务端的请求。我的切换改动了这几个键：结束时删掉了我点「全店托管」时新建的 `UNI_PROM_LAST_TAB_<账户>`，另外三个键与开始时相同（7 / 1 / product），重开后落在「商品自选 › 放量投放」，与开始时一致。落地的子页签在两次打开之间仍会变（一次落在全店托管），不完全由这几个键决定。

**未证实**：推直播间的表格请求（要有直播计划的账户）；列表日期窗口是否影响列出哪些计划（只影响指标列时应不影响，未测）。

**代码改动**：`qianchuan uni-campaigns` 改为按视图读取，每个视图用页面同款扁平请求体，默认四个视图各出一个 listing（`view`、`bid`、`request` 标明视图），`--view product|shop|all`、`--bid custom|nobid|all` 收窄；日期窗口默认今天（页面默认）；`--goal live` 拒绝并说明原因。

### 3. 千川：启停状态从哪里来

**已证实**（前端 uni-pmc 包 + 应答 + 页面）：

- **启停开关 = `adOptType`**：行开关组件的值是 `adOptType === 0`；`operation.optStatusOperation.editable === false` 时开关锁定，提示用它的 `msg`，否则提示「计划开启中，点击暂停」/「计划已暂停，点击开启」。拨动后前端把回写的 `adOptType`、`adDeliveryType`、`adDeliveryName` 拷回这一行。枚举：-1 Unknown、0 Enable、1 Disable。字段在 `list-required` 的应答里，上一轮说「没有出现在任何应答里」不对，旧命令还把 `adDeliveryName` 当成 `delivery` 输出了而没说明。
- **计划状态列 = `adDeliveryType` / `adDeliveryName`**：平台综合出的投放状态，不是开关。枚举 `AdDeliveryType`：0 DeliveryOk（投放中）、2 Audit、3 Reaudit、5 Disable、6 CampaignDisable、7/8 预算下线、41 OfflineAudit、42/43 预算与余额下线、51 Frozen、52 SystemDisable、54/55 全域相关禁用、56 NoMaterials、110/111 账户预算……
- **审核**：`adDeliveryType` 2 / 3 / 41；**冻结**：51，原因在 `frozenReasonType`。
- **投放诊断**：`roi2EffectiveDelivery`，只在 `list-optional` 里：0 未知状态、1 有效投放中、2 未有效投放、3 未投放。成本保障（行上的「保」）在 `list-optional` 的 `compensateStatusInfo`。
- 合并：页面在 `list-required`（`needRequestOptional: true`）后用应答的 `sessionId` 调 `list-optional`，模块号随出价方式不同；命令照做并按计划 ID 合并。
- 实测：26 个计划全部 `adOptType 0`、`adDeliveryType 0「投放中」`、开关可操作；页面上 1876578292033632 的开关画成 `ovui-switch--checked`。诊断：1876578292033632「有效投放中」、1876499997080579「未有效投放」，与页面行上的标签相同；24 个控成本计划的 `list-optional` 不带诊断字段，页面行上也没有诊断标签。

**未证实**：「关」「审核」「冻结」「预算不足」在应答与页面上的实例——本账户没有这样的计划，只有前端枚举。补证据需要一个暂停着的计划（操作者手动暂停一个，或按 [WRITE-PLAN](WRITE-PLAN.md) 约定一次写入）。标准推广计划是否用同样的字段：没有见过非空列表。

**代码改动**：计划行新增 `status`：`switch`（on / off / unknown）、`adOptType`、`switchEditable`、`switchLockedBecause`、`delivery`、`deliveryType`、`deliveryTypeName`、`frozenReasonType`、`diagnosis`（`list-optional` 没答时为 null，即未知）。不从预算或消耗推断。`budgetYuan` = `budget` ÷ 100000（页面「每日预算」的元数 × 100000 = `budget`，只核对过一个计划）。

### 4. 抖店：完整分页核对

| 命令 | 结果 | 独立核对 |
|---|---|---|
| `fxg products --page-size 100` | 702/702，8 页，702 个不重复 ID，全部 status 0 / check_status 3 | `aggsProductCount` 的「在售」相等 |
| `fxg orders --page-size 50` | 278/278，6 页，278 个不重复 ID，按创建时间从新到旧 | `order/tabcnt` 的「全部」相等 |

更正第七节：当时的 60/702 与 30/278 只是读到的条数与接口报告的总数，这次才逐条读完。

### 5. 罗盘：日期参数与单位

**已证实**：

- 前端 `date_type` 枚举：1 实时、2 日、3 周、4 月、20 近1天、21 近7天、23 近30天、100 大促、999 自定义等；页面「近1天」发 `date_type=20`、`begin_date = end_date = 2026/09/27 00:00:00`（在自己的后台标签里点「近1天」抓到）。
- 同一天 2026-09-27 的四种组合与页面自己的「近1天」应答对比：

| date_type | 结果 |
|---|---|
| 1（旧命令对任何日期都发这个） | 16 个指标里 14 个不同 |
| 2 | 整张指标卡与页面应答完全相同 |
| 20 | 完全相同 |
| 999 | 指标值相同，其他比较字段不同 |

- **`date_type=1` 忽略日期**：2026-09-20 与 2026-09-27 配 1 都答了与今天实时完全相同的卡片（16/16）。所以旧命令 `--date <过去某天>` 实际返回的是今天的数——这是个错误，已改。
- 单位（2026-09-27，页面显示与应答逐项对比，只比比值）：unit 3 是分，页面显示「¥」= 值 ÷ 100（7 个金额指标）；unit 5 是计数，相等；unit 4 是小数，页面显示 ×100 %；unit 6 没有值，页面显示「-」；unit 1 是文字（`value_str`）。
- 「较上周期」= `out_period_ratio`（= 值 ÷ 上期值 − 1，页面用上下箭头表示正负，只显示大小，12 个有值指标全部对上）；`last_period_change` = 值 − 上期值，单位与指标相同，不是百分比。实时时页面把 `last_value` 标为「昨日」。

**未证实**：昨天以外的单日只核对了平台自身（2026-09-20 用 2 与 27 日答的不同），没有在页面上选那一天对照；近7天、周、月、自定义等范围类型没做；实时的「昨日」是全天还是同一时段，未核对。

**代码改动**：`compass core-index` 今天发 1、过去某天发 2；`--date-type` 只接受 1（仅今天）、2（仅过去某天）、20（仅昨天），其他组合发送前拒绝（退出 2）。每行输出 `unit`（fen / ratio / count / none / text）、`unitCode`、`value`、`lastValue`、`change`（值 − 上期值）、`changeRatio`（较上周期）；卡片里没有的指标列在 `missing`、`present: false`，不补 0。

### 6. 千川标准推广与百应的空列表

- 千川标准推广：直播、商品两个目标，页面默认筛选（`ad_status_filter_type 0` 等）下都答空列表，没有 `totalNum`（命令输出 `total: null`，不是 0）。只能说「当前账户、已测筛选下返回空列表」。非空行的字段、分页、状态字段未验证。
- 百应普通推广计划：状态 0–4、`sample_style 0` 都答 `data: []`、`total: 0`。只能说「当前店铺、普通计划、已测筛选下为空」；非空行字段与分页未验证；专属、定向、阶梯计划没有用命令读过。

### 7. 第二批只读命令

请求都照抄已有抓包，逐个在真实账号上与页面自己的显示或应答核对：

| 命令 | 结果 | 核对 |
|---|---|---|
| `fxg stock` | 730/730，730 个不重复 ID；包含全部 702 个在售商品，另 28 个 status 1 / check_status 1 | 库存页「共730条」相同；页面第一页 10 个商品 ID 与命令前 10 行同序。该列表要 100 条一页时实际按 50 条一页答（翻页仍一致），命令上限改为 50。POST 请求的 `x-secsdk-csrf-token` 头由页面 SDK 自己补上，页面放在请求体里的 `__token` 不需要 |
| `qianchuan materials --type video` | 1/1 | 视频库「共 1 条记录」 |
| `qianchuan materials --type image` | 200/200，10 页，最后一页 `hasMore: false`，200 个不重复 ID | 图片库「共 200 条记录」相同。`pageSize 100` 答 `status_code 2001「服务器开小差」`，50 可以，命令上限 50；页面自带的 `qc-auth` 等头不需要 |
| `qianchuan audience-packages` | 空列表（`totalNum "0"`） | 页面「暂无可选的定向包」。只见过空应答 |
| `compass refund`（默认近7天，2026-09-21–27） | 6 个退款阶段卡片 + 退款原因表 5 行 | 阶段卡片与页面同一窗口的应答逐字节相同；原因表的指标格全部相同，只有商品图片地址与商品当前状态不同；`--days 1`（20）与 `--date 2026-09-27`（2）答的卡片与原因表相同 |

退款页的单位用第 5 项核对过的同一套单位码，没有在退款页上逐项对照显示。

### 8. `capture --block` 的表述更正

之前 README、帮助文字与第五节写「操作者在页面上点保存，平台写 0」，说得过头。它只拦：命令连着的那一个标签页、URL 含指定文本的请求、命令运行期间。保存时如果还调了别的路径、在别的标签页或命令结束后操作，这些请求照常到达平台；跨进程 iframe 与 worker 未验证。改动：帮助与 README 改写；`--block` 时输出 `notBlocked`，列出窗口内该标签页发出、没有被拦的全部非 GET 请求。在罗盘首页（工具自己的后台标签）拦 `core_index_v3` 试了一次：拦下 2 个（子串匹配把 `summary_core_index_v3` 也拦了），`notBlocked` 有 28 个（埋点、SDK、配置、`select_sso`），说明只打开页面就有大量非 GET 请求。写入准备见 [WRITE-PLAN.md](WRITE-PLAN.md)。

### 9. 平台实际读写次数

- **业务写：0**。没有发出任何改计划、预算、开关、库存、商品、订单、推广的请求；没有点过开关、按钮或保存。
- 工具发出的读请求（具名命令与 `api`）：抖店 35、千川 29、罗盘 21、百应 5，共 90。其中 1 次答平台错误（抖店商品翻到末尾，code 500）、1 次答 `status_code 2001`（千川图片素材 `pageSize 100`）。
- 在工具自己开的后台标签里打开页面：千川全域推广 7 次（另有 1 次千川首页）、素材库与定向包 3 次、罗盘首页 3 次（含 1 次 `capture --block`）、抖店库存页 1 次；每次页面加载都会发它自己的一批请求（包括埋点、SDK、配置类的非 GET 请求），与操作者打开页面相同。点过的只有视图页签：千川的推商品 / 推直播间、商品自选 / 全店托管、控成本 / 放量，罗盘的「近1天」。
- `capture --block` 拦下并让它失败：2 个罗盘首页自己的读请求。
- 浏览器本地状态：千川页面的视图偏好（localStorage）被切换改动后已恢复（第 2 项）。
- 没有导航或关闭操作者的标签页；工具自己开的后台标签都在各次运行结束时关闭。

## 九、HTTP 直连（`--transport http`）与会话（2026-09-29 09:52–10:06 北京时间，只读，业务写 0）

用户授权（2026-09-29）：使用当前已登录、用于本项目的抖店、罗盘、千川、百应会话，只请求对应平台、本账号的数据；会话来源优先用指定 Chrome-Debug 里对应站点的登录态，或用户提供的本地会话文件；不扫描无关浏览器配置、账号或其他项目的凭据；凭据不上终端、不入库、不发给无关服务；会话文件仅当前用户可读写；遇到验证码、明确风控或登录失效停止探测并报告，不自动重试。过程中没有任何操作被自动审批拒绝。

代码基线：`900f8af` 之上的工作区（本节提交前）；离线测试 148 条。原始输出在仓库外 `~/Desktop/douyin-engineering-evidence/http-2026-09-29/`（含逐请求账本 `requests.jsonl`）。下面只记名字、条数、ID 与差异路径，不记经营数字。

### 1. 会话导出

`dy session export --site qianchuan,compass,fxg,buyin`（不发平台请求，不开标签页）：经 `Network.getCookies` 按各站点自己的地址取 Cookie。

| 站点 | Cookie 条数 | 其中会话 Cookie | 最早到期 | 上下文 |
|---|---|---|---|---|
| 千川 | 45 | 3 | 2026-10-01 07:46Z | 账户号、页面版本 |
| 罗盘 | 38 | 1 | 2026-10-01 06:32Z | — |
| 抖店 | 38 | 5 | 2026-10-01 07:13Z | — |
| 百应 | 45 | 1 | 2026-10-01 07:20Z | — |

文件 `~/.douyin-engineering/session.json` 为 0600，目录 0700，在仓库之外；输出只有上面这些计数。到期时间只是 Cookie 自己的，不代表服务端会话还有效。

### 2. 对账方法与「独立运行」

同一账号（同一 Chrome-Debug、几分钟内导出的会话）、同日期、同筛选、同分页参数，先用页面传输取一次，再用 HTTP 传输取一次，用 `tools/compare-outputs.mjs` 对账：ID 匹配后逐字段比较，只输出差异的路径、种类、行数和 ID，不输出值。**所有 HTTP 运行都设了 `DY_CDP_ENDPOINT=http://127.0.0.1:9`（关闭的端口），任何偶然连浏览器的动作都会立刻报 `CDP_UNREACHABLE`**；它们全部正常完成，所以「有效会话文件即可完全独立运行」在这些命令上成立。运行间隔 800 毫秒（`DY_HTTP_MIN_INTERVAL_MS`）。账号一致性：这一节的运行没有做身份核对（当时工具没有账号绑定检查）；依据是会话来自同一个标签页，且两条链路读到同一批账户数据（商品 ID、总数、计划 ID）。换一份别的账号的会话文件不会被工具发现。第十节起有核对方案与 `session identity`，但至今没有对平台运行过。

### 3. 三个优先接口

| 命令与筛选 | 页面 | HTTP | 结果 |
|---|---|---|---|
| `fxg products --page-size 50 --max-pages 3` | 3 | 3 | 总数 702；150 行、150 个不重复 ID，ID 与顺序全同，14 个投影字段全同 |
| `fxg products --page-size 20 --limit 20 --raw` | 1（另 1 次页面对照） | 1 | 20 行 × 192 字段，字段名全同；差异只在 `img`（9 行）和 `market_advertisement_exposure.enrollable_resources` 的长度（8 行）。**页面对页面**（相隔几分钟）同样在 `img`（7 行）、`pics[]`（9 行）、`enrollable_resources`（5 行）上不同：图片地址是 CDN 镜像主机名轮换（路径相同），营销资源列表随时变，都不是传输造成的 |
| `compass core-index --date 2026-09-28`（`date_type` 2，完整的过去日，不受实时漂移影响） | 1 | 1 | 16 个指标（14 个有值）的值、单位、上期值、变化、较上周期全同 |
| `compass core-index --date 2026-09-28 --raw` | 1 | 1 | 整个应答 385 个节点全同 |
| `qianchuan uni-campaigns --page-size 10 --start 2026-09-29 --end 2026-09-29`（四个视图） | 11 | 首跑 12，最终代码 7 | 24 / 1 / 0 / 1 共 26 个计划，每个视图的总数、分页、ID 全同，启停、投放状态、预算、商品全同；唯一差异：`status.diagnosis` 在页面链路有值的两个计划（1876578292033632、1876499997080579）上，HTTP 为「未知」（见第 6 项） |

千川 HTTP 首跑的 12 个请求 = 1 次防伪令牌握手（答 200，**没有发令牌**，不带令牌照常）+ 6 次 `list-required` + 5 次 `list-optional`；`list-optional` 五次都是 HTTP 200、0 字节。改代码后（HTTP 下不再发 `list-optional`）最终 7 个请求。

### 4. 其余命令

| 命令与筛选 | 页面 | HTTP | 结果 |
|---|---|---|---|
| `fxg orders --page-size 20 --limit 20` | 1 | 1 | 20 行全同；总数 280（昨天 278，新订单） |
| `fxg stock --page-size 50 --limit 50` | 1 | 2（令牌握手 + POST） | 50 行全同；总数 730；**抖店的握手发了令牌**（没有「未发令牌」的提示），令牌是否必需没有单独试 |
| `compass refund --date 2026-09-28` | 3 | 3 | 6 个阶段卡片全同；当天原因表为空，空对空 |
| `compass refund --days 7`（2026-09-22 至 09-28） | 3 | 3 | 6 个阶段、原因表 5 行，全同 |
| `qianchuan materials --type image --page-size 50 --limit 50` | 1 | 1 | 50 行全同（图片总数由 `hasMore` 决定，`total` 为 null） |
| `qianchuan materials --type video --page-size 50 --limit 50` | 1 | 1 | 1 条，全同 |
| `qianchuan campaigns`（默认目标） | 1 | 2（握手 + POST） | 空列表全同（证据弱） |
| `qianchuan audience-packages` | 1 | 1 | 空列表全同（证据弱） |

### 5. 百应单独评估

`api --site buyin --path /api/promotion/getList --query '{"page":1,"pageSize":20,"status":0,"sample_style":0}' --transport http --execute`（1 个请求）：HTTP 200，`content-type: application/json`，**0 字节**，没有业务码，没有重定向。与第六节（浏览器内无签名请求得 0 字节）一致，所以这条不是 Cookie-only 可用。据此 `buyin promotions` 列入 `HTTP_UNSUPPORTED`，`--transport http` 在发送前拒绝并说明原因；`api --transport http` 仍可发。用页面出签名、本地发送的混合方式没做（本轮不要求）。

### 6. 千川 `list-optional`：为什么空正文

HTTP 下 `list-optional` 得 200、0 字节，需要辨明是页面签名还是 Node 客户端的差异。探针（一次性脚本，未入库）：用页面传输先取一个新的 `sessionId`（`list-required`，页面签名），再用**页面自己的无签名原生 XHR**（iframe，`iframeXhrNative: true`，线上没有 `a_bogus`）请求 `list-optional`：同样 HTTP 200、0 字节（2 个页面请求）。所以 `list-optional` 强制页面签名，`list-required` 不强制，与 Node 无关。处理：HTTP 下不发 `list-optional`，结果里 `optional: "not asked over HTTP: list-optional needs the page signature"`，诊断标签保持「未知」。

### 7. `gfversion` 是否必需

在 `--view shop --bid nobid`（1 个计划）上，会话里省略 `gfversion`、以及写成错误的 `0.0.0.1`，各 2 个请求（握手 + `list-required`）：都答 200，返回同一个计划。所以会话里的 `gfversion` 不是必需的（至少对 `list-required`）；账户号才是真正依赖的。

### 8. `--session-from chrome`

`fxg orders --page-size 1 --limit 1 --transport http --session-from chrome`（1 个请求）：`transport.session.source` 为 `chrome`，38 条 Cookie，结果正常；会话文件的修改时间与大小前后不变（没有被写）。

### 9. 会话失效时的应答（把每个 Cookie 的值换成等长乱码，名字与属性不变，临时文件用完删除）

| 站点与命令 | 应答 | 工具的处理 |
|---|---|---|
| 抖店 `fxg orders` | `code 10008 「登录信息已失效，请重新登录~」` | `SESSION_EXPIRED`，退出 77（已知码 + 平台原话） |
| 罗盘 `compass core-index` | `st 100704 「服务器错误」` | 不是登录话术，按规则不判 77：`PLATFORM_ERROR`，退出 1，附平台原话 |
| 千川 `qianchuan audience-packages`（两次） | HTTP 403，9 字节非 JSON（`Forbidden`） | 首次报成 `SCHEMA_MISMATCH`；改后报 `HTTP_STATUS`：`HTTP 403 — "Forbidden"; the body is not JSON`，退出 1 |

所以 HTTP 模式下罗盘、千川的失效会话不会自动得到 77。这是乱码 Cookie 的反应，**自然过期的会话在这两个站上的应答没有观察过**。百应没测（无签名时无论会话如何都是空正文）。会话有效的 78 个请求（82 个减去这一项故意的 4 个）里没有出现登录失效、验证码、风控或限流，没有重试。

### 10. 代码审查（`code-review`，high）与处理

9 条发现，逐条核对后：

| # | 发现 | 处理 |
|---|---|---|
| 1 | 与 CLAUDE.md「请求一律在页面里发、不读 Chrome 的 Cookie 库、改纯 HTTP 先有 sign-check 证据」冲突 | 成立：约定文字已按用户本次授权更新（默认仍是页面；HTTP 是显式选择，会话经 CDP `Network.getCookies` 取，仍不读 Cookie 库；HTTP 形态以逐命令对账为准，需要签名的列入 `HTTP_UNSUPPORTED`） |
| 2 | fetch 本地拒绝非法头值（无 `cause` 的 TypeError）被当作「已发出」 | 修：这类错误是「没发出」，不计数、不入账本，报错文字不复述值（Node 对含换行的头值报错会引用原值，已实测） |
| 3 | 裸 HTTP 401 判 77 | 修：项目规则是只有登录页 / 平台原话才判 77，裸 401 / 403 改报 `HTTP_STATUS`（exit 1）；有业务码且带登录话术的仍是 77 |
| 4 | 风控词含「风控」「限流」「安全验证」，单对象业务错误会被误判成整站风控 | 修：收窄到请求级话术（过于频繁、频率过高、请求被限流、触发风控、检测到异常访问、人机 / 滑块验证等），并加反例测试 |
| 5 | 会话文件里站点条目为 null 时崩溃 | 修：丢弃并告警；`sites` 不是对象则拒绝 |
| 6 | `session export` 重写文件时静默丢掉读不懂的条目 | 修：先告警，结果里 `droppedFromExistingFile` |
| 7 | 节流在无 Cookie 检查之前、jar 查询两次 | 修：先查 Cookie 再节流；节流仍用真实时钟（有意） |
| 8 | 会话文件 stat 三次 | 修：`O_NOFOLLOW` 打开 + `fstat` 校验 + 从同一描述符读，一次 |
| 9 | `api` 预览不校验 `--transport` | 修：预览与真实运行同一套校验 |

### 11. 平台实际请求次数

`DY_REQUEST_LOG` 账本，共 **82 个平台请求**（页面传输 32，HTTP 传输 50），全部有应答；80 个 200，2 个 403（第 9 项故意的千川乱码会话）。GET 40、POST 36、HEAD 6（防伪令牌握手）。按站点：抖店 16、罗盘 18、千川 47、百应 1。所有 POST 都是读列表接口（`list-required`、`list-optional`、`list_ads_required`、`stock/manage/list`），没有写接口。

| 命令 | 页面 | HTTP |
|---|---|---|
| `fxg products` | 5 | 4 |
| `fxg orders` | 1 | 3（1 次对账、1 次 `--session-from chrome`、1 次乱码会话） |
| `fxg stock` | 1 | 2 |
| `compass core-index` | 2 | 4（对账、`--raw`、乱码会话、最终代码复验） |
| `compass refund` | 6 | 6 |
| `qianchuan uni-campaigns` | 11 | 23（首跑 12、最终 7、`gfversion` 两次各 2） |
| `qianchuan campaigns` | 1 | 2 |
| `qianchuan materials` | 2 | 2 |
| `qianchuan audience-packages` | 1 | 3（1 次对账、2 次乱码会话） |
| `api`（百应） | 0 | 1 |
| 探针（`list-optional` 无签名，页面传输） | 2 | 0 |

会话导出 0 个平台请求（只经调试端口）；没有打开、导航或关闭任何标签页；没有点击页面；业务写 0。

### 12. 未验证

- 自然过期的会话在罗盘、千川、百应上的应答；会话文件的实际寿命。
- 真实的验证码 / 风控 / 限流应答（从未出现）；风控标记来自已知形态，没有样本。
- 抖店防伪令牌是否必需；`Set-Cookie` 轮换对旧 Cookie 的影响。
- 分页深处：抖店商品第 4 页起、订单第 2 页起、库存第 2 页起、图片素材第 2 页起没有用 HTTP 读；罗盘「今天」的实时值没有对账（值会漂移）；退款近 1 / 30 天。
- 千川标准推广、定向包、百应推广在本账户上是空列表，HTTP 与页面「都空」只能说明接受了请求。
- 账号身份核对（见第 2 项；方案与离线实现见第十节和 [IDENTITY-PLAN](IDENTITY-PLAN.md)；本节写成时未对平台运行，其后第十一节对四个站点各跑了一次，只有 `OBSERVED`，期望核对仍未在真实平台上做）；多账号会话文件。
- 页面出签名、本地发送的混合方式；HTTP 上的任何写请求。

## 十、HTTP 收尾：发送状态、令牌步骤、身份核对方案（2026-09-29，全部离线，平台请求 0）

代码基线：`8f95eab` 之上的工作区。这一节没有向任何平台发请求、没有连浏览器；身份接口的证据来自对证据目录里 2026-09-28 原始抓包的离线扫描（只输出接口路径、字段名和布尔比较，不输出值）。离线测试 148 → 196 条（新增：`http-stages` 22、`identity` 26，另有旧测试按新约定更新）。

### 1. 发送状态误判（`src/http-transport.mjs`）

**缺陷**：`#exchange` 把 `fetch` 和读响应体放在同一个 `try/catch`，`#failure` 又把「没有 `cause` 的 `TypeError` / `RangeError`」一律归为「本地拒绝、未发出」。读体阶段抛出这种错误时，响应头早已到达，请求早已送达，却被报成 `NOT_SENT`、不计数、不入账本。

**用本地服务器实测 undici 在响应头之后的失败**（不凭猜测分类）：

| 情形 | 抛出 | `cause` |
|---|---|---|
| 连接在体中途被断（无论有无 `content-length`） | `TypeError` | 有，`UND_ERR_SOCKET` |
| 体停住直到超时 | `DOMException`，名字 `TimeoutError` | 无 |
| 体不是合法 gzip | `TypeError` | 有，`Z_DATA_ERROR` |

真实的 undici 大多带 `cause`，但无 `cause` 的情形同样会出现（`TimeoutError`；自定义流、包装的 `fetch`），所以不能靠错误形状判断「发没发出」。

**修复：分界是「有没有 Response」，不是错误的形状。**

| 情形 | `sent` | 计数与账本 | 命令报错 |
|---|---|---|---|
| 发送前被本地拒绝（`localRefusal`：头名 / 头值含 NUL、CR、LF 或 >U+00FF 的字符、头值不是字符串，GET / HEAD 带体；再照 `fetch` 的做法先构造一次 `Request`，它抛错也算；URL 带用户名密码是用法错误） | false | 不计、不入账本 | `NOT_SENT` |
| 连接没建成（`ECONNREFUSED`、`ENOTFOUND`、证书错误等 `NOT_DELIVERED` 码） | false | 不计 | `NOT_SENT` |
| `fetch` 抛别的错（含无 `cause` 的 `TypeError`）、超时、中止 | **true**（可能已发出，结果未知） | 计数，账本 `status: null, answered: false` | `NO_ANSWER` |
| **有 Response，体读不完**（连接被断、体读取超时、解码失败、超过大小上限、流错误） | **true** | **响应头到达时就计数并写账本**（`status` 为真实状态、`answered: true`），体读坏了再追加一条 `event: "body-incomplete"` 的说明行（不算请求） | **`ANSWER_INCOMPLETE`**（退出 1）：`the platform answered HTTP 200 but the answer could not be read completely (…); the request reached the platform` |

- 「本地拒绝」由发送前的正向判断得出，`fetch` 自己抛的其他 `TypeError` 不再被推断为未发出（宁可多报「可能已发出」，也不能对写入说「没发出」）。为了让这个正向判断覆盖 `fetch` 会拒绝的一切，发送前多做一步：用与 `fetch` 相同的参数构造一次 `Request` 再丢弃，构造时抛错才是「没发出」。报错文字只写头的名字或 `fetch rejected it`，不复述值（Node 对含换行的头值报错会引用原值）。
- **记账不等体读完**：账本行在响应头到达时就写（代码审查指出：之前在体读完之后才写，体读期间被 Ctrl-C 的运行会丢掉一个已送达请求的记录）。
- 结果里 `incomplete: { reason, bytesRead, errorText?, limit? }`，`reason` 为 `connection-lost`、`timed-out`、`aborted`、`undecodable`、`unreadable`、`too-large`；不返回读了一半的文本。响应头里的 `Set-Cookie` 照常生效。
- **墙照样是墙**：状态 429、验证头、验证域名跳转是从状态和头判的，体读坏了也报 `RISK_CONTROL`（76），不降成 `ANSWER_INCOMPLETE`。
- 重定向只看头：体不读（可能停住），直接释放。
- `api` 对读不完的应答报 `[OUTCOME_UNKNOWN] the request reached the platform (HTTP 200) but the answer could not be read completely (…); … Read the object back before sending again.`，结果里 `sent: true, answered: false, httpStatus, incomplete`，没有 `response`。
- 不重试、不回退：测试里服务器只见到一次请求，调试端口指向关闭的端口也没有被碰。分页在读坏的那一页停止，不返回前面页的部分结果，失败提示里的请求数包含被截断的那一次。
- `networkCode` 只认字符串（`DOMException.code` 是数字 23，之前会被当成错误码）。

### 2. 防伪令牌步骤与业务请求的阶段语义

之前令牌请求（`HEAD /getSecsdkCsrfToken`）失败时，结果被平铺成业务请求的结果：`sent: true`、`status` 是令牌请求的状态，`api` 会把它当成业务请求的 `httpStatus`。

现在：

- 令牌步骤把业务请求拦下时，结果是 `{ sent: false, stage: 'csrf-handshake', error: '… so the request itself was not sent', handshake: <令牌请求自己的结果> }`。**业务请求没有发出**，顶层没有 `status`。
- 令牌步骤成功时，业务结果照旧，另有 `handshake: { status, tokenIssued }`（只在这次运行第一次取令牌时有；令牌在一次运行内复用）。
- `readJson`：所有报错都写明「anti-forgery token step; the request itself was not sent」——令牌请求发不出去是 `NOT_SENT`（并说明请求本身也没发出），没有应答是 `NO_ANSWER`，撞墙是 `RISK_CONTROL`（76），被重定向到登录页是 `SESSION_EXPIRED`（77）。
- `api`：结果 `sent: false, stage: 'csrf-handshake', httpStatus: null`，令牌请求的状态、重定向、是否有应答单列在 `handshake` 里，退出码 1 / 76 / 77；令牌请求本身发不出去则抛 `NOT_SENT`。令牌步骤成功之后业务请求丢了应答，是 `[OUTCOME_UNKNOWN]`，令牌步骤单列在 `handshake`。
- 计数与账本：令牌请求是平台请求，计入 `platformRequests`，同时单计 `csrfHandshakes`；账本里 `purpose: "csrf-handshake"`，没发出的业务请求没有账本行。失败提示：`this run had sent 1 platform request when it stopped (1 of them an anti-forgery token request)`。所以「令牌请求的状态」永远不会被算成「业务请求的状态」。

### 3. 身份核对方案

方案全文见 [IDENTITY-PLAN](IDENTITY-PLAN.md)。要点：

- 四个概念分开：会话来源、声称（保存的 `aavid`）、平台返回、用户期望；只有「平台返回」对照「用户期望」才叫核对过，**保存 `aavid` 不代表身份已验证**。
- 真实抓包（2026-09-28）里四个站点各有只读身份接口：抖店 `shopInfo`、罗盘 `get_account_info`、千川 `user/info`、百应 `getUser`。跨站核对（布尔比较）：**7 个店铺 ID 字段同值**；登录用户 ID 在罗盘 / 千川 / 百应同值；千川 `advId` 等于同一次请求的 `aavid` 参数，也等于抖店 `listTractionItems` 里的 `aavid`；店铺名字符串四站相同（只作参考）。
- 只有罗盘的 `get_account_info` 页面不签名；其余页面都签名，但页面签名不等于服务端强制（千川 `list-required` 就是页面签而服务端不强制），所以**全部标为「HTTP 下是否应答：未验证」**，百应很可能只能走页面。（本节写成时的判断；同日 11:15 的真实验证已更正：四个接口在无页面签名的 HTTP 下都答，包括百应 `getUser`，见第十一节。）
- 实现（离线，用注入的传输测试，26 条）：`src/identity.mjs`、`dy session identity`、每次**普通**运行 `transport.identity: NOT_CHECKED` 与 `session status` 的声称标注（`session identity` 自己的传输不输出这一块）。裁决 `OBSERVED` / `MATCH` / `MISMATCH`（**79**，77 只给登录没了的明确证据）/ `UNVERIFIABLE`（1，绝不当通过）；登录失效与风控墙立即停，**已经问到的站点照常输出**；ID 只显示末三位；来自环境变量的期望不适用于所选站点时略过并明说，旗标则是用法错误。
- 千川身份请求带着声称的 `aavid`：平台回「同一个」不是独立证据（报告写 `platformAnswer: same / different / none` 并附说明，不写「已确认」），`different` 判 `MISMATCH`。
- 本节写成时**没有对平台运行过** `session identity`；同日 11:15 已对四个站点各跑一次，见第十一节。

### 4. 代码审查（`code-review`，high）与处理

对本轮改动再做一次独立审查，9 条发现，逐条核对后全部成立：

| # | 发现 | 处理 |
|---|---|---|
| 1 | 环境变量里常驻的 `DY_EXPECT_*` 会让 `--site` 收窄的运行报「没输入过的旗标」的用法错误 | 修：环境来源的期望不适用于所选站点时略过并明说（`ignoredExpectations`），旗标来源的仍是用法错误 |
| 2 | 身份不符退出 77，与 CLAUDE.md「77 只给登录失效的明确证据」冲突 | 修：新增退出码 **79**（避开淘系项目已用的 69 / 75 / 78）；`UNVERIFIABLE` 仍是 1 |
| 3 | 计数与账本在读完响应体之后才写，体读期间被中断会丢一个已送达请求的记录 | 修：响应头到达时就计数、写账本，体读坏了再追加 `event: body-incomplete` 说明行 |
| 4 | 千川身份请求带着声称的 `aavid`，平台回显的 `advId` 不是独立证据，`confirmedByPlatform` / `--expect-aavid` 会显得循环 | 修：改为 `platformAnswer: same / different / none` 并附说明；`different` 判 `MISMATCH`；方案里写明这一循环与独立证据的来源 |
| 5 | 去掉「无 `cause` 的 `TypeError`」推断之后，`fetch` 发送前的其他拒绝会被算成「可能已发出」；`localRefusal` 遇到非字符串头值自己会抛错 | 部分采纳：不恢复启发式（对写入说「没发出」比说「可能发出了」危险），改为发送前照 `fetch` 构造一次 `Request` 做正向判定；`localRefusal` 对非字符串头值报名而不崩 |
| 6 | 后面的站点撞墙 / 登录失效时，前面站点已收集的报告丢失 | 修：停下时输出已收集的报告，`stopped` 写明停在哪、`notAsked` 写明哪些没问，退出码取停止原因 |
| 7 | `session identity` 自己的结果里 `transport.identity` 写 `NOT_CHECKED`，与命令的裁决矛盾 | 修：该命令的传输不输出这一块 |
| 8 | 超过 2^53 的数字型 ID 被悄悄丢掉，报告只说「没有字段」 | 修：读取返回问题清单，报告里写 `unusable` 与原因 |
| 9 | 令牌步骤停止的判定在 `readJson` 和 `api` 各写一份，规则会漂移 | 修：抽成共用的 `tokenStopKind`，两处只负责翻译（表驱动测试钉住一致性；`api` 也补上了非登录页重定向） |

修复之后又审了一次（同样 `code-review` high），9 条，全部成立（第 7、8 条部分采纳）：

- 停止时 76 / 77 盖过前面站点已发现的 79 → 退出码取最紧急的：**76 > 79 > 77 > 1**。
- 会话文件缺某个站点的 Cookie 时，本地的 `NOT_LOGGED_IN`（什么都没发）不是平台说登录失效的证据，却中止了其余站点 → 只记该站点 `UNVERIFIABLE`，其他站点照常问；平台自己说登录失效才停。
- 中途的用法错误让已收集的报告丢失 → 已有报告时保留，`stopped` 写明。
- `pick` 把 `0` / `'0'` 当作有效 ID → 零是匿名或未设置的会话，判为不可用（两个站也不能靠「都是 0」互相印证）。
- 环境里一个格式不对、又与所选站点无关的 `DY_EXPECT_*` 也让运行报用法错误 → 只有所选站点里有能核对它的才是用法错误，否则略过并明说。
- 文档里的账本字段还是旧的（`incomplete: true`）→ 已改为 `event: body-incomplete` 说明行。
- 发送前用 `Request` 预校验与 `localRefusal` 有重叠 → 保留（Node 的 `fetch` 内部先构造的就是同一个 `Request`，不会更严；`localRefusal` 提供精确的报错），报错文字改成 `the Request could not be built`。
- `readJson` 里残留的 `label` 别名 → 清理；令牌步骤停止的分类已共用（`tokenStopKind`），两处只是把同一个分类翻成报错或结果。
- 令牌请求块里 `answered: true` 紧挨着外层 `sent: false`，消费者分不清可用的令牌应答和重定向 → 块里加 `stop` 种类（`no-answer` / `wall` / `login` / `redirect` / `status`）。

### 5. 平台请求与浏览器

本节 0 个平台请求，0 次连接浏览器，0 次写会话文件；测试用本地服务器和注入的 `fetch`，调试端口指向关闭的端口。

### 6. 仍然保留的限制（本节没有改变任何一条）

- 只是抽样：抖店商品只用 HTTP 读过前 3 页 × 50（702 条里的 150 条），订单、库存、图片素材各只读过 1 页；罗盘核心指标只对了 2026-09-28，「今天」的实时值没对；退款没试近 1 / 30 天。
- 空列表：千川标准推广、定向包、百应推广计划在本账户上都是空的，「页面与 HTTP 都空」只说明请求被接受，非空行的字段、分页、状态都没见过。
- 千川全域计划的诊断标签（`list-optional`）强制页面签名，HTTP 下不发、显示「未知」；推直播间没做。
- 百应推广计划强制页面签名，`--transport http` 发送前拒绝；「页面出签名、本地发送」没做。
- 会话：自然过期的应答、真实的验证码 / 限流应答、抖店防伪令牌是否必需、会话寿命，都没有观察过。
- 身份：见 [IDENTITY-PLAN 第七节](IDENTITY-PLAN.md)。
- HTTP 上的写请求没有设计也没有验证；本节的发送状态与令牌步骤规则是为它准备的，不是它的验收。

## 十一、身份接口的真实只读验证（2026-09-29 11:15–11:16 北京时间，只读，业务写 0）

代码基线：`5166edc`。这一节随同一次提交只改了 `IDENTITY_SOURCES` 的证据标记（`http: 'unverified'` → `'answered'`）、`session identity` 的帮助文字和一条测试断言，196 条测试全过。范围是你批准的：四个站点各用页面传输和 HTTP 传输问一次身份接口，合计最多 8 个主动身份 GET；HTTP 只用现有会话文件并把 CDP 指向关闭的端口；复用现有标签页；页面自行产生的请求单独记录；遇验证码 / 限流 / 明确登录失效立即停；不重试、不回退、不写。逐站结果与后续方案见 [IDENTITY-PLAN 第八、九节](IDENTITY-PLAN.md)；本节记做法、账目、发现、记录里的更正和限制。原始输出（命令报告、账本、被动监听结果、汇总）在仓库外 `~/Desktop/douyin-engineering-evidence/identity-2026-09-29/`。

### 1. 做法

- 两个辅助脚本不进仓库，副本（含第 6 点说的字段名修正；真跑时用的是修正前的版本）放在证据目录的 `scripts/`：`identity-harness.mjs` 在子进程里调用**真实的 CLI**（`main()`，与 `bin/dy.mjs` 相同的调用），并在两个传输类的 `request()` 外包一层只读旁路——结果原样返回，另在内存里用同一个 `readEnvelope` 和 `IDENTITY_SOURCES[站点].read` 读出 ID；`identity-verify.mjs` 编排两个阶段（页面 → HTTP）、启动被动监听、做比较和泄漏扫描。8 个 GET 都是命令自己发的，旁路不发请求。
- **完整 ID 只在内存里**：子进程经一条额外的管道（fd 3）把读到的 ID 交给编排进程；编排进程只输出布尔值和计数。命令自己的报告只有末三位，末三位不作为一致的证明。
- **泄漏扫描**：带着真实值去扫本轮写出的全部文件（命令报告、账本、监听结果、汇总）和子进程的输出，共 20 个：0 处含完整 ID。扫描器先在离线演练里用一个故意泄漏的假 ID 试过，确实扫得出。
- **离线演练**：真跑之前用假平台（made-up ID）演练三种情形——全部一致；一个站点不一致、一个站点空应答；阶段一遇到登录失效应答（第二阶段必须不运行，实测退出 77 后停下）；以及故意泄漏。这一步没有向平台发请求，目的是不让脚本自己的错误耗掉那 8 个请求。
- **不给期望**：没有 `--expect-*`，环境里没有任何 `DY_*` 变量（检查过）。所以八个应答只能是 `OBSERVED`，不会出现 `MATCH`。
- **页面阶段**：`session identity --transport page --no-open`，四个标签页都在站内，不新开、不导航、不刷新。每个标签页上挂一个被动监听（`capture`，不带 `--block` / `--url` / `--reload`，只听不发）记录页面自己的请求。
- **HTTP 阶段**：`session identity --transport http --session-file ~/.douyin-engineering/session.json`，`DY_CDP_ENDPOINT=http://127.0.0.1:9`。对照：该端口 Node 探测 2 毫秒 `ECONNREFUSED`；同一变量下 `dy doctor` 立即 `[CDP_UNREACHABLE]`，退出 1。会话文件 09:53 导出，请求时 83 分钟，四个站点的 Cookie 都没有过期。
- 编排脚本内置一道保险：证据目录里已有账本就拒绝再跑，防止重复花掉那 8 个请求。

### 2. 结果

八个应答全部 HTTP 200、业务码成功，没有验证码、限流、登录失效，没有触发任何停止条件。两个阶段命令的总裁决都是 `OBSERVED`，退出码 0。

| 站点 | 接口 | 页面传输 | 页面加的参数（浏览器实际发出的查询键，除我们自己带的） | HTTP 传输 | 可用身份字段 | 裁决 |
|---|---|---|---|---|---|---|
| 抖店 | `GET /shopuser/cb/price/shopInfo`（`_bid`、`appid`） | 200，JSON 82 B，`code 0` | `a_bogus`、`fp`、`verifyFp` | 200，82 B，`code 0` | `shopId` | `OBSERVED` |
| 罗盘 | `GET /ecomauth/loginv1/get_account_info`（`login_source`） | 200，473 B，`code 0` | **无** | 200，473 B，`code 0` | `shopId`（`account_id`）、`userId`（`uid`） | `OBSERVED` |
| 千川 | `GET /ad/api/v1/account/user/info`（`aavid`、`gfversion`） | 200，8560 B，`status_code 0` | `a_bogus`、`fp`、`verifyFp` | 200，8560 B，`status_code 0` | `shopId`、`advertiserId`、`userId` | `OBSERVED`；声称 `platformAnswer: same`（请求带着它，回显，不是独立证据） |
| 百应 | `GET /index/getUser`（无查询参数） | 200，1540 B，`code 0` | `a_bogus`、`fp`、`verifyFp` | 200，1540 B，`code 0` | `shopId`（`shop_id`）、`userId`（`login_user_id`） | `OBSERVED` |

- 所有 ID 字段都是字符串型，没有超过 2^53 的数字，`unusable` 全空。命令自己算出的跨站一致性：店铺 ID 四站 `agree: true`，登录用户 ID 罗盘 / 千川 / 百应 `agree: true`，两条传输各一份。
- 页面与 HTTP 的键路径与类型集合：抖店（6 个）、罗盘（16 个）、千川（85 个）完全相同；百应 66 个路径相同、键**出现的顺序**不同，字节数相同。
- 命令报告里 `sessionSource`：页面阶段是 `page tab`（操作者自己的标签页），HTTP 阶段是 `file` / 来源 `chrome-cdp`，导出于 09:53，年龄 83 分钟。

### 3. 页面与 HTTP 的完整 ID 比较（内存，布尔）

- 8 个字段对（抖店 `shopId`；罗盘 `shopId`、`userId`；千川 `shopId`、`advertiserId`、`userId`；百应 `shopId`、`userId`）：**全部 `equal = true`**，没有一方缺字段。
- 8 条应答（4 站 × 2 传输）的店铺 ID 只有 1 个取值；6 条应答的登录用户 ID 只有 1 个取值；2 条应答的广告账户 ID 只有 1 个取值。
- 千川的声称：页面阶段取自标签页地址、HTTP 阶段取自会话文件，两者相等；两次平台返回都等于各自的声称——回显，限制不变，不写「已确认」。

### 4. 请求记账

| 项 | 数 |
|---|---|
| 主动身份 GET | **8**（页面 4，账本 `transport: page`；HTTP 4，账本 `transport: http`），全部 200，全是 GET |
| 防伪令牌握手 | 0（GET 不取令牌） |
| 自 HTTP 直连验证以来累计平台请求 | 第九节 82 + 本节 8 = **90**（页面 36、HTTP 54）；第十节 0 |
| 业务写 | 0 |
| 本机对照（不涉及平台） | `dy doctor` 对关闭端口 1 次；Node 探测端口若干次；本地假代理实验 |

页面自己发出的请求（被动监听记录，不是本工具发的，也没有被拦截）：

| 站点 | 页面阶段窗口内该标签页请求总数 | 我们的身份 XHR | 页面自己的 | 其中非 GET | 说明 |
|---|---|---|---|---|---|
| 抖店 | 2 | 1 | 1 | 1 | 埋点 POST |
| 罗盘 | 5 | 1 | 4 | 0 | 首页核心指标等 4 个 GET（业务域名） |
| 千川 | 18 | 1 | 17 | 14 | GET 3（预算、规则）；POST 14：统计查询 6、`copilot` 队列整理 1（业务域名），埋点 5、站内消息 1、问卷 1 |
| 百应 | 3 | 1 | 2 | 2 | 指标上报 POST 2 |
| 合计 | 28 | 4 | **24** | 17 | 14 个发往业务域名，10 个发往业务域名之外（埋点、站内消息、问卷） |

- 页面阶段窗口 35 秒；**HTTP 阶段窗口 20 秒，四个标签页 0 个请求**（页面空闲）。页面自己的请求出现在页面阶段，是否由我们的 XHR 触发无法从记录判断；它们是页面平时的后台行为，这里只是如实记账。埋点 POST 没有记到应答状态（信标）。
- 我们发的身份 XHR 在每个标签页的监听里恰好出现一次，页面自己没有请求过同一条身份路径。

### 5. 发现

1. 四个身份接口在没有页面签名的 HTTP 下都答，且与页面应答同 ID——包括页面会给它们加 `a_bogus`、`fp`、`verifyFp` 的三个（抖店、千川、百应）。每个接口 1 次观察。
2. **百应的签名强制是按接口的**：`getUser` 无签名照答，`getList` 无签名仍是 200、0 字节（第九节）。「百应强制签名」要改写成「已知 `getList` 强制、`getUser` 不强制」；`buyin promotions` 仍 `HTTP_UNSUPPORTED`，证据没变。
3. 罗盘 `get_account_info` 页面确实不签名，与 2026-09-28 抓包一致。
4. 缺页面自带参数（`__token`、`_lid`、`s`、`_`）时四个接口照常应答；千川这次两条传输都带了 `gfversion`，不带没试。
5. 店铺 ID 跨站同值再次成立（8 条应答），「以店铺 ID 为主要期望」有实测支撑；抖店的身份接口读不到登录用户 ID。
6. 83 分钟的会话文件仍被四个站点接受；自然过期的应答仍没观察过。

### 6. 记录里的更正与缺口

- **旁听器取签名参数名时字段名写错了**（读了 `params`，实际是 `addedParams`），汇总里只有 `observed: true`。参数名改用被动监听器抓到的浏览器实际请求还原（上表）。`observed` 只表示「这次请求被网络事件匹配到」，**不表示被签名**：罗盘就是 `observed: true` 而没有加任何参数。所以「页面是否签名」以浏览器实际发出的查询键为准。脚本里的字段名已改，但这次运行没有为此重发请求。
- 汇总里关闭端口的错误码记成 `TypeError`（`fetch` 的包装类型），端口拒绝连接由 Node `net` 探测单独证明（`ECONNREFUSED`）。
- **代理实验**：第一版把假代理放在被 `spawnSync` 阻塞的进程里，对照无效；重做后未设 `NODE_USE_ENV_PROXY` 的一组仍显示本机 DNS 直接失败（没有去找代理），「置 1」的正对照组也没有命中假代理（原因没有查明），所以只保留半个观察，并把「两条传输的出口网络路径是否相同」列为未确认（[IDENTITY-PLAN 第七节](IDENTITY-PLAN.md)第 8 条）。
- 百应两份应答起初被我的比较判为「结构不同」，逐项对出来只是键出现的顺序不同。

### 7. 仍然保留的限制

- 一个账户、一个会话、每个接口一次；不是压力测试，也不是对稳定性的保证。
- **期望核对没有在真实平台上跑过**：没有独立的期望，按约定不能拿刚读到的身份当期望，所以没有 `MATCH`，也没有 `MISMATCH` / 79。（后续：`MATCH` 在 2026-10-01 的第二批千川验收里第一次出现在真实平台上，期望来自一份历史基线而不是用户手给的值，见第二十三节第 1 点；`MISMATCH` 仍没见过。）
- 千川的 `aavid` 证据限制不变（请求带着声称的 `aavid`，回显不独立）；没有找到不带 `aavid` 的千川身份请求。
- 自然过期、切换账号、多店铺、一个用户名下多家店铺时这些接口怎么答，没有观察过。
- 页面与 HTTP 的出口网络路径没有确认相同。
- 前面各节的限制（HTTP 抽样页数、空列表、千川诊断标签缺失、百应 `getList` 不支持、HTTP 写入未做）一条没变。


## 十二、`--expect-*` 前置身份核对（方案 B，2026-09-29；离线实现、独立审查，一次意外的连接见第 4 点）

代码基线：合并提交 `f81865f`（分支 `wp-1-identity-precheck` 的 `da8de6d` 与审查后的修复 `862eb2d`）。这一节的实现与测试全部离线：**没有为它发过平台请求**；第 4 点是审查过程中一次不该发生的连接。方案原文与实现状态见 [IDENTITY-PLAN 第九节 B](IDENTITY-PLAN.md)。

### 1. 做了什么

- 具名命令、`api --execute`、`sign-check --execute` 给了该站点能核对的 `--expect-shop-id` / `--expect-user-id` / `--expect-aavid`（或 `DY_EXPECT_*`）时，在命令自己的请求之前先发一个只读身份 GET（`IDENTITY_SOURCES`），对照期望：`MATCH` 才继续；不符退出 79，问不出来退出 1，命令自己的请求都不发；76 / 77 照旧。没给期望：什么都不问，运行与之前逐字节相同（17 个无期望场景，父提交与新提交的 stdout、stderr、退出码、HTTP 请求头、账本逐字节对照，0 差异）。
- 实现在 `src/identity-guard.mjs`，由 `makeTransport` 调用（期望在打开任何东西之前解析；核对失败先关传输再抛错）；`TRANSPORT_OPTIONS` 带三个旗标，所以带传输的命令都有；`session identity` 用 `guard: false` 退出（它就是核对）。两个传输的 `request()` 多一个 `purpose`（账本标签，身份请求写 `identity-precheck`），`describe()` 在核对通过时报 `{ verdict: MATCH, checked, endpoint, via }`，不写值。
- 核心层改动一并提交并写明：`src/transport.mjs`、`src/http-transport.mjs`（`purpose`、`identityCheck`）、`src/transports.mjs`（`makeTransport`）、`src/identity.mjs`（空的环境变量按格式不对处理；负数的原因写对）。

### 2. 独立审查与处理

首版由另一个 agent 对抗审查（只读，另有变异测试），13 条发现，逐条核对后的处理：

| # | 发现 | 处理 |
|---|---|---|
| 1 | **major**：`api` + 千川，核对问的是会话 / 标签页里存的 `aavid`，请求实际操作的却是它自己 query / body 里的 `aavid`，`--expect-shop-id S` 会通过而请求以另一个店铺的账户发出；无 `aavid` 时的提示指向 `api` 没有的 `--aavid` | 修：核对问请求里的 `aavid`（query、JSON、表单，按文本读）；不是数字是用法错误；提示改为 `--query` |
| 2 | major（测试）：`guard: false`、直接调 `ctx.makeTransport`、别名自建 `PageTransport` 都能绕过核对而测试不报；结构测试只扫 `export async function run` | 修：行为测试把每条具名命令跑一遍（另一个登录 → 79 且只见身份请求，新命令要补最小参数才能进这个测试）；扫描全部命令模块 |
| 3 | major（测试）：测试用 `env: {}` 时 CDP 端点是默认的 9222，一次回归就会连上操作者的 Chrome | 修：新测试都带关闭的端口；整套测试预加载 `test/hermetic.mjs`，只允许回环、永远不许 9222（第 4 点的直接后果） |
| 4 | `sign-check --execute` 自己发请求、不核对，且静默忽略 `DY_EXPECT_*` | 修：它先跑核对（`capture` 不发自己的请求，帮助里写明不适用） |
| 5 | 按站点缓存的一次运行内 MATCH 会给同一次运行里的第二个传输 / 期望 / 账户一个没问过的通过 | 修：删掉缓存（分页循环共用一个传输，本来就只问一次） |
| 6 | 「期望店铺和用户、读不到用户」没有测试（去掉 `cmp.missing.length` 全套不报） | 修：补测试 |
| 7 | 提示无条件写「只发了身份请求」，连接没建成时什么都没发 | 修：按 `t.requests` 选句子 |
| 8 | 平台原话（`PLATFORM_ERROR` 的 msg）原样进错误，可能带回账户 / 店铺 ID | 修：6 位以上的数字串遮掉 |
| 9 | 设了但为空的 `DY_EXPECT_*` 被当成「没有期望」，`DY_EXPECT_SHOP_ID="$SHOP"` 而 `$SHOP` 没设会悄悄关掉核对 | 修：能核对该字段的站点上是用法错误 |
| 10 | 会话文件缺该站点 Cookie 时退出 77（与无期望时相同），方案写的是 UNVERIFIABLE、退出 1 | **保留实现**（与所有命令一致，没有请求发出），方案文字改为以实现为准，补测试固定这个行为 |
| 11 | 分层：`identity-guard.mjs`（核心层）import 了 `commands/qianchuan/common.mjs`；现在没有环，但 `common.mjs` 将来 import 传输模块就成环 | **未改**（该文件当时在被千川模块改动）：整合时把 `qianchuanContext` / `accountQuery` 移到核心模块，见 HANDOFF |
| 12 | 页面传输内部没有测试（账本标签、`describe()`、失败时关连接、千川 + 页面上下文） | 修：用注入的假连接测真实的 `PageTransport` |
| 13 | 文档、提示、注释没同步 | 修：README、IDENTITY-PLAN、ARCHITECTURE、`usage()`（退出码 79）、`errors.mjs`、`ledger.mjs`、镜像提示按传输给出 `--transport http --session-file` |

### 3. 测试与变异

离线测试 199 → 227（`test/identity-guard.test.mjs` 28 条，`test/identity.test.mjs` 与其余不变）。变异测试：审查者在死端点的 scratch 副本里对首版试了四十多种变异，**10 种全套测试没抓到**（去掉部分缺失判定；去掉缓存与缓存键；只在 MISMATCH 时关传输；页面传输不带账本标签；页面 `describe()` 不读核对结果；三个命令传 `guard: false`；一个命令直接调 `ctx.makeTransport`）。修复后把同一批变异对准新代码重跑（缓存没了，两种缓存变异不再适用），再新增 12 种（`api` 千川问会话账户、忽略 body 里的 `aavid`、空变量当没有期望、不遮数字、提示写死、`sign-check` 不核对、预览不校验旗标、镜像提示不带传输、不关传输、新目录里命令别名绕过……）：**共 57 种，全部被抓到**（第一遍 54 种，另 3 种因代码改动需重新对准锚点，再跑后同样被抓到）。审查产物（探针脚本、变异表）在 scratchpad，不入库。

### 4. 意外的一次连接（审查 agent 违反了「不碰真实 Chrome / 平台」，2026-09-29 13:17:26 起数秒）

- **经过**：审查 agent 为验证结构测试会不会漏检，在 scratch 副本里做了一个让 `fxg stock` 自己 `new PageTransport` 的变异体，然后跑全套测试。`contracts.test.mjs` 与 `read-commands.test.mjs` 里 `fxg stock` 的用例以 `env: {}` 调 `main`，CDP 端点解析成默认的 `http://127.0.0.1:9222`（进程环境里的 `DY_CDP_ENDPOINT` 对它们不起作用），于是连上了操作者的 Chrome-Debug。
- **可能的后果（没有确认）**：连上 CDP 并列出标签页；抖店标签页在，所以更可能复用它、经它发出 `POST /stock/manage/list` 的只读列表请求，上限约 95 个（`contracts` 里 3 次运行每次最多 15 页，`read-commands` 里 `--page-size 2` 最多 50 页）；变异体的传输没有账本，工具侧没有记录，平台侧计数无法核对。**没有涉及任何写接口。**
- **事后检查**（只用 `dy doctor`，不发平台请求）：四个站点的标签页都仍在各自的站内页面上（抖店 `/ffa/mshop/homepage/index`），没有多出标签页，没有验证页或登录页；之后的真实读取没有出现 76 / 77。这只能说明没有可见的后果，不能证明没有请求发出。
- **处理**：审查 agent 之后把所有 scratch 副本的默认端点改成死端口，变异表在这个环境下重跑（本节第 3 点的表都来自重跑）；`test/hermetic.mjs`（`9ace508`）让 `npm test` 里任何对非回环主机或 9222 端口的连接直接失败（子进程加载它自己检查过；整套测试在它之下通过）。
- **教训**：「真实平台读取由主 agent 串行安排、子 agent 不得接触」这条规则靠子 agent 的自觉挡不住测试里的默认端点；现在由测试预加载兜底。

### 5. 平台请求

WP-1 的开发与验证：0 个（第 4 点是意外，不计入「工具发出的请求」，但如实记在这里）。业务写 0。

### 6. 仍然保留的限制

- 真实平台上的 `MATCH` / `MISMATCH` / 79 没有跑过（需要你独立给一个店铺 ID；不能拿刚读到的当期望）。（后续：第二批千川验收里 `MATCH` 跑过，期望来自历史基线，见第二十三节第 1 点；`MISMATCH` / 79 仍没见过。）
- 每次带期望的运行多 1 个只读 GET；核对与后面的请求不是原子的。
- 自然过期时身份接口怎么答、多店铺 / 切换账号，仍没观察过；千川 `aavid` 的回显限制不变。
- 方案 A（导出时记录身份）仍只有方案。

## 十三、第一波：83 条只读命令（2026-09-29，全部离线；平台请求 0，业务写 0）

代码基线：`3413a4b` … `1afdfd1`（模块提交、共享改动、注册与文档提交，见 `git log`）。这一节的实现与测试全部离线：**没有为它发过平台请求**；第 6 点记了一次被拒绝的真实抽样尝试。

### 1. 做了什么

- 八个 agent（抖店 A / B、千川 A / B、罗盘 A / B、百应 A / B）各写自己的文件范围（互不重叠），证据来自仓库外的抓包（只经结构工具读）和本地前端代码库（公开静态脚本）。每个模块：实现 → 两位独立审查（证据视角、契约视角，各带变异测试）→ 逐条复现再修复。工作流 32 个 agent、0 个出错、约 2 小时 21 分。
- 结果：抖店 17、千川 11、罗盘 39、百应 16 条只读命令，已注册（具名命令共 93 条）；README 表与总图第九节每条各一行，页面传输「未抽样」、HTTP「未验证」。
- 我做的共享改动（各自一个提交，带测试）：`readJson` / `readEnvelope` 的 `nested`（状态在 `data` 里的网关）和 `okCodes`（成功码不是 0；只认 JSON 数字、且所有文字字段都没话或只有 `success`）；`readList` 在行数多于应答自己的总数时不再报 `complete: true`（`totalExceeded`）；四个较早的千川命令在建传输之前校验 `--aavid`，并有一个测试覆盖全部千川模块；千川账户上下文移到 `src/qianchuan-account.mjs`（核心层不再 import `commands/`）；`test/identity-guard.test.mjs` 的行为测试现在也把这 83 条各跑一遍（另一个登录 → 79，且平台只见身份请求）。
- 一个测试的偶发失败已修：`http-transport` 里「被拒绝的连接不计数」在并发负载下 60 次里失败 4 次（`server.close()` 之后旧的 keep-alive 连接被复用，请求「已发出」是对的），改成对一个没用过的关闭端口测，80 次 0 失败。

### 2. 各模块

| 模块 | 命令 | 测试 | 审查发现 | 变异 |
|---|---|---|---|---|
| 抖店 A（商机中心、营销） | 11 | 56 | 11（2 重要） | 40+ 全部被杀；11970 次改坏应答的模糊运行 0 崩溃 |
| 抖店 B（目录、计数、诊断） | 6 | 61 | 8（都是次要） | 67，66 被杀，1 个等价变异 |
| 百应 A（已投放商品、数据看板） | 6 | 102 | 10 | 30 全部被杀；对抓包应答第一行 / 最后一行逐路径改坏，修复前 249 处照常退出 0，修复后 46 处（都是数字列表里一个元素变成 null，作为已知保留项） |
| 百应 B（找达人、榜单、同行、机构、达人库、样品） | 10 | 85 | 10（1 阻断） | 修复前 19 个「丢 `close()` / 校验后建传输」变异全部存活，修复后 67 个只剩 1 个等价变异 |
| 千川 A（账户、报表、计划详情、诊断） | 5 | 59 | 12（2 重要） | 107，106 被杀，1 个等价变异 |
| 千川 B（投放辅助与小型列表） | 6 | 97 | 见其交接（审查者的驱动修复前 8 / 49 存活，自动扫描 22 / 391 存活） | 修复后 570 全部被杀 |
| 罗盘 A（首页、交易、退款表格、结算） | 22 | 91 | 15（1 阻断） | 71 全部被杀；120 个改坏应答的变体全部 `SCHEMA_MISMATCH` |
| 罗盘 B（商品卡、商品、搜索、市场榜单） | 17 | 130 | 12（1 阻断、4 重要） | 73 全部被杀，审查者原表修复前 12 个存活 |

### 3. 审查反复找到的缺陷类（每一类在多个模块出现；写进第二波的要求里）

1. **清理没有被测试观察到**（八个模块都有）：去掉任何一个命令的 `t.close()`，原来的测试仍全过。现在假传输记「开了几个、关了几个」，每次运行（成功、`SCHEMA_MISMATCH`、平台报错、登录、风控墙、用法错误）都断言「开的都关了」，用法错误断言「一个都没开」。
2. **参数校验晚于 `makeTransport`**：用法错误会先打开标签页或读会话文件。已全部前移，并有测试。
3. **原型键查表**（`x in table`、`table[key]`，键是 `constructor` / `toString` / `__proto__`）：曾经发出页面从没发过的请求，或把函数当名称。改 `Object.hasOwn`。
4. **描述字段类型变了被悄悄写成 null**：抓包里每个实例都有的字段现在缺失或类型不对一律 `SCHEMA_MISMATCH`；只有抓包里见过缺席的才可选。
5. **总数与行数矛盾**：一页行数多于应答自己的总数，曾经报 `complete: true`。各模块本地已判 `SCHEMA_MISMATCH`，共用的 `readList` 现在也不报完整。
6. **空形状被当成数据**：罗盘 A 的空卡片 `data:[{}]` 得到 `rows: []` 退出 0（阻断）；罗盘 B 的 `{unit: 6, value: 0}`（「无值」）被读成 0（阻断，抓包里有 62 个这样的格子，52 个曾被投影成 0）；千川 A 的 `StatsData {}`。
7. **夹具里两个字段取同一个值**：审查者把同一个 helper 里的两次字段读取对调，测试仍绿（千川 B 的 22 / 391）。夹具改成每个字段各有不同的值，布尔标志用真值表行，并断言夹具自己能区分它们。
8. **写成事实的推断**：百应 B 的「两个创作者流字段名相同」错了（达人广场的结算 GPM 区间 20 / 20 读成 null；两个流的键大小写不同，阻断）；抖店 A 的「网关把 ID 转成字符串」不成立；抖店 B 的「`onsale` 等于列表总数」只对 2026-09-28 的一次实机读取成立；罗盘 B 的「`duration` 按毫秒」错了（值是小数秒）。都已改成只写观察到的。
9. **泄漏**：百应 A 把自己店铺在同行榜里的名次当夹具值写进两处断言（审查者在内存里比对抓包发现，已换成编造的数）；罗盘 B 有两处来自抓包的真实价格文字在注释、帮助、夹具里（已换）；罗盘 A 的两次探针把真实值打印到了它自己的终端（没有写进任何文件，已用 grep 逐个核对）。我另用 `leakscan` 把新增 / 改动文件里 5 位以上的数字串和 3 字以上的中文引号串与全部抓包比对：命中的只有平台自己的登录失败码、一天的秒数和页面的列 / 卡片标签，没有账号值。**这个扫描看不到 5 位以下的数和推导出来的值**，那部分靠各模块自己的比对和「夹具一律编造」的约定。

### 4. 请求与证据的范围

- 每条命令只发页面在抓包里发过的请求形状（窗口、枚举、页大小都以抓包为界，不启用的选项在各交接里列成「要补抓」的清单）；请求与抓包逐键对照，唯一的有意差别是页面自己加的日志串、签名、防伪头和 `_lid` 一类。
- **只有空结果证据的命令**：`fxg marketing-moneyoff`、`marketing-product-activities`、`marketing-multi-deduction`，`buyin sample-orders`，`qianchuan boost`、`auto-rules`、`batch-tasks`。它们的空结果只对本次请求成立，不能读成「店里没有」。
- 单位：罗盘首页核心指标以外的单位、千川余额与预算的单位、抖店各计数的单位、百应价格与佣金率的单位，都没有和页面显示对照，原样传递并在帮助里写明「未验证」。

### 5. 仍然保留的限制

- **83 条命令的页面与 HTTP 真实抽样一条都没有做**；「HTTP 未验证」是事实：百应按接口强制页面签名（无签名的 200 空体读成 `SCHEMA_MISMATCH`，不读成空列表），千川 `report` 是否强制 `qc-auth` 头未知，抖店 POST 读先取防伪令牌。
- 契约按单个账号、单次抓包的形状收紧：真实平台上出现没见过的形状时命令会报 `SCHEMA_MISMATCH`（不返回数据），那是要重新抓包看形状的信号，不是要放宽检查的理由。
- 三条百应推荐流命令（`authors-search`、`authors-square`、`authors-live`）只发页面自己的首次请求，平台是否记「已展示」未证实，所以不在第一批真实抽样里。
- 实时命令（罗盘首页三条）读的是运行中累计值，两次运行相隔几秒就会不同，抽样只比结构。
- `qianchuan industry-tags` 的包（在 scratchpad 里）没有经过审查，没有入库，转下一批。

### 6. 平台请求与一次被拒绝的尝试

- 开发与审查阶段：平台请求 0、业务写 0。
- 2026-09-29 15:17 我尝试用 `tools/live-sample.mjs` 的前身（串行执行器）对抖店 17 条命令各跑一次页面、一次 HTTP（计划 35 步，预算写在计划里）。**auto 模式分类器以「生产读取」为由拒绝了，什么都没有运行**（没有产生证据目录、账本）。按规则不拆小、不换路径重试；执行器与计划生成器已放进 `tools/live-sample.mjs`（默认只打印计划，`--go` 才发请求），由你决定：自己运行，或用 `/permissions` 加范围规则。计划共 162 步（80 条命令 × 页面 / HTTP，加两个取参数用的种子读取；三条推荐流命令不在内），每步有请求数上限，遇到 76 / 77 / 79 立即停止。**后续**：你加了范围规则之后，同一份计划已按上面的做法跑完，结果见[第十六节](#十六第一次真实平台抽样2026-09-29-下午只读业务写-0209-个平台请求没有验证码--限流--登录失效--身份不符)。

## 十四、写入底座：四轮独立审查与修复（2026-09-29 至 10-01，全部离线；平台请求 0，业务写 0）

代码：`src/write-plan.mjs`、`src/write-command.mjs`、`src/identity-guard.mjs`、`src/transport.mjs`、`src/http-transport.mjs`、`src/request.mjs`、`bin/dy.mjs` 与 26 个测试文件；分支 `w0-write-base`，第一轮 `d550264`、第二轮 `a1dc1a0`、第三轮 `7173c8a` 合并进 main。第四轮在分支 `w0-round4`（从 main `6607e18` 起），新增 `src/write-transports.mjs`，改动还涉及 `src/sites.mjs`、`src/risk.mjs`、`src/args.mjs`、`src/cli.mjs`、`src/commands/api.mjs`、`src/commands/sign-check.mjs`、`src/qianchuan-account.mjs` 与 20 余个测试文件。

| 轮次 | 独立审查的发现 | 修复 |
|---|---|---|
| 一 | 1 个 blocker（逐目标归因在真实发送链路上是死的）、6 个 major、9 个 minor、8 个存活变异 | 11 个提交 |
| 二 | 0 个 blocker、4 个 major（多请求「没发出」的洞、异步 `matches` 读成永远为真、千川账户守卫只看一处、真实写入之后结果可能打印不出）、12 个 minor、9 个真实的测试缺口 | 22 个提交，测试 347 → 384，190 个变异全被抓 |
| 三 | 三个视角（发送状态与判词、守卫与传输、模块作者误用与测试）：0 个确认的 blocker，约 15 个 major，共同主线是「让至多一次真实写、`send()` 说的就是 `sendWrite` 做的，变成结构性的，而不是靠模块自觉」；另发现两处回归（`--out` 失败让所有命令退出 0、`capture --with-values` 的值被打到终端）和一处 main 上已有的缺陷（`api --body` 把 19 位 ID 静默舍入） | 见下 |
| 四 | 同样三个视角对第三轮之后的 `31adb1e` 独立复审：0 个 blocker，确认 9 个（8 个 major：管道关闭吞掉退出码与写的结果、`send()` 吞掉业务拒绝、读回独立性靠模块接线、同一浏览器两个千川账户标签由列表顺序决定账户、页面传输看不见验证跳转、公开的 `purpose: 'write'` 标签被当成写的豁免、`sign-check` 遇墙仍发第二个请求、静态扫描被普通写法绕过）和 35 个 minor / 注记；对当时注册的 39 个写命令逐条驱动；变异实验里有存活（225 个里 11 个、整套测试下 15 个）是测试缺口 | 见下 |
| 四·复审 | 两个独立复审（重现与绕过、回归）对第四轮的修复（`613ce9b`）：0 个 blocker，1 个 major（R4R-01：运行时记号里的 `execute` 取自模块交给 `makeWriteTransport` 的 `opts`，给 `execute` 设了默认值的模块在没带 `--execute` 的调用里写出去），若干 minor | 见下「第四轮复审之后的二次修复」 |

**第三轮的修复**：第二个 `sendWrite` 在发送前被拒；`send()` 必须返回 `sendWrite` 的那个对象；绕过 `sendWrite` 经同一传输发出的请求被记录并读成「可能已发出」；`sendWrite` 只能在 `send()` 里调用；hook 拿到冻结副本；`located` / `noChange` 严格布尔；读回必须真的问过平台；`describeRequest` 与发出的请求逐键比较（只报键名）；`api --execute` 对千川核对每一处 `aavid` 并拒绝舍入的大整数；`--out` 失败只对写命令与 `api --execute` 打印结果、其他命令退出 1；`PageTransport` 关闭与并发的边角；静态扫描覆盖工厂造的命令。

**数字**：全套测试 2102 条（干净检出 main 加分支）全过；修复者的变异实验 1010 个应用、1003 个被抓，未抓的 7 个是等价变异或对照；12 次全套与 40 次对时间敏感的 8 个文件并行压力（机器负载 32–62）全过；对主工作区 442 个条目（97 个写模块、215 个读命令、8 个工厂）的兼容检查：分支合并前后失败的是同样 2 个（各自环节在制的测试），没有模块被基座弄坏；之前一份旧副本上 9 个被基座弄坏的测试是基座的问题（五个来自 `sentRequest` 泄漏令牌、两个来自占位符与 multipart 的严格比较、一个来自 `note` 规则、一个来自扫描），已修基座、没有改模块。

**第四轮的修复**（每个修复都有一条在 `6607e18` 上红、在修复提交上绿的测试，和至少一个变异）：

- **运行时记号代替模块接线与扫描（G4-01、F-02、F-01、SV-09、F-04）**：`makeWriteTransport` 造的传输在 `src/write-transports.mjs` 的 WeakMap 里登记为「写传输」（不是传输上的属性，模块设不出来），登记带着这次调用有没有 `--execute`（二次修复 R4R-01 起取自调度器记下的命令行，不取自模块手里的 `opts`）、读回是否要「独立」；`sendWrite` 不是写传输、或这条传输是为没带 `--execute` 的调用造的，就在询问传输之前拒绝（判为「没发出」）；`sendWrite` 把这次写用的传输交给运行，读回前基座把它并入要检查的传输，所以不写 `transport: t` / `attempts` 的命令也一样：读回没问过平台，不采用（`ACCEPTED_UNVERIFIED`）；发送前重读没走过要发的传输，拒发（整批 `FAILED` / `notSent`）。`recordDirectRequests(t)` 不带选项时登记成「独立」、且是给预览用的（二次修复 R4R-01 起它不能写；基座自己的测试说 `{ execute: true }`，放宽读回独立性说 `independent: false`）。`send()` 里自己的请求的豁免改用只有 `sendWrite` 持有的私有记号，公开的 `purpose: 'write'` 标签不再是钥匙。静态扫描升级成词法分析（字符串 / 模板 / 正则里的 `/*` 不是注释），加网络名、伪造名、`execute` 白名单与 import 闭包，作为第二道防线。
- **结果、退出码与说明**：管道另一端关闭（EPIPE）不再把退出码变成 1、写过的运行的结果改打到 stderr（SV-01、G4-10）；`send()` 吞掉业务拒绝、没点名的目标不再读成「已受理」（SV-02）；命令在写之后崩溃时 stderr 说「可能已经到达平台」（SV-03）；已发出的写的行不再写「没发出」、没有目标会被写的预览说出来（SV-05、SV-07）；`stop.writeSent`（SV-06）；`sentAsDescribed`、`responseUnreadable` 进命令的结果（F-07）；`sendWrite` 的 `timeoutMs` 校验（SV-10、F-09）；每个输出有上限、运行的 anomalies 也打到 stderr（SV-12、F-10）；`send()` 忘了 `await` 时运行等那个请求结束再判，晚到的墙仍是这次运行的停止（F-05）；`--out` 不覆盖已有文件、不等于 `--agreement`（F-11、G4-14）；计划声明了 `idInRequest` 时，任意长度的 ID 都进陌生 ID 守卫（F-12）。
- **守卫与传输**：同一个浏览器里两个以上千川标签对应不同账户时，写命令没有 `--aavid` 就被拒（G4-02）；页面传输的 XHR 自己跟随重定向，验证跳转按最终 `responseURL` 判墙（G4-03）；连接失败后丢弃连接、已核对过身份的传输关闭后不再重连（G4-04、G4-05）；千川账户守卫读字符串里的 JSON、`api --execute` 带身份核对时请求里至少一处 `aavid`（G4-06、G4-07）；`api --body` / `--query` 拒绝 JSON 不会原样发出的数字，路径与请求 URL 出不了站点的源（G4-08、G4-09）；抖店 SSO 主机上的标签按登录标签处理、别的 DevTools 客户端占着的标签不选（G4-11）；`sign-check` 对已签名请求遇墙 / 登录问题（76 / 77）不再发第二个请求、只收能读两次的请求（GET；POST 要 `--read-only`；PUT / PATCH / DELETE 拒绝）、两个请求进 `DY_REQUEST_LOG`（F-03、G4-13）；选项解析拒绝同一个选项给两次且值不同、拒绝值是另一个选项（G4-14 的另一半）。
- **测试缺口**（F-08、SV-11、G4-12）：`{errorCount: 1}` 不带明细、`errorCount: ""`、8 位陌生 ID 边界、回显型身份核对下的账户守卫、32 位 agreement ID、`jsonSafe` 深度、`'PARTIAL'` 与 `'UNCERTAIN'` 的先后、`verify()` 收到的目标、删除的缺席读回、被监视字段的文字比较、页面传输的标签与安全行为（后台标签、不碰操作者的标签、Cookie 只发给标签自己的源、`--no-open`、`--execute=false` 是预览）都补上了测试。

**第四轮的数字**：全套测试 5670 条（`6607e18`）→ 5765 条，全过（1 条跳过，与之前相同）；修复者的变异实验 256 个应用、251 个被抓，未抓的 5 个，全是等价变异（F-05 里等待取最长还是最短的超时：同一时刻最多只有一个没结束的请求；G4-08 里四个：整数的指数形式只可能写成 `e+`、符号在非零数上必然相同、指数在有效数字相同时必然相同、零的两种写法比较结果相同）；对注册表的检查（在全套测试上挂观察代码的一份副本里）：107 个写命令里 106 个在套件里把写交给了登记过的传输（`fxg price-set` 没有执行路径），记号与重读闸门对注册命令拒绝 0 次、「读回没被采用」0 次；调度器对每个写命令各跑 `--help`、无参数、`--execute`（换成什么都不答的假传输）：退出 0 / 2 / 2，没有 `[INTERNAL]`，没有写请求；没有写命令模块需要改。

**第四轮复审之后的二次修复（R4R-01，major）**：两个独立复审对第四轮修复（`613ce9b`）重新重现了第四轮的每一条发现（原来的重现全部消失）、又换形状攻击，没有 blocker，找到一处运行时记号的洞：`makeWriteTransport` 用 `opts.execute === true` 给传输登记「为带 `--execute` 的调用造的」，而 `opts` 是模块交给它的、模块自己能改的普通对象。模块若给 `execute` 设了默认值（`opts.execute ??= true`、`const execute = opts.execute ?? true` 再 `{ ...opts, execute }`、`{ execute = true } = opts`、`{ ...opts, execute: true }`）并把它同时交给 `makeWriteTransport` 和 `runWritePlan`，在**没带 `--execute` 的调用里真的写出去**：读回后 `VERIFIED`、退出 0、没有 anomaly（`finishWrite` 拿到的是同一个 `execute`，对照不出差别）；静态扫描只读 `execute:` 对象键，这些写法一条都没抓到。没有任何一个现有写命令这样写（55 处 `makeWriteTransport` 调用全传 `opts`），但第四轮文档说的「不管源码长什么样都发不出去」对这个形状不成立。复审者的实验（made-up 命令走真实的 `main()`，命令行不带 `--execute`）：`613ce9b` 上 S1、S2、S5、S9 各发出 1 个写请求；`6607e18` 上 S1、S2、S4、S5、S9。

**修复**（`30564bc` 与 `aa09254` 两个 fix 提交，其余是测试与文档提交）：`src/write-transports.mjs` 新增 `declareInvocation(ctx, { execute })` / `invocationOf(ctx)`——调度器对命令行的记录，按 `ctx` 存放、冻结、只写一次（`execute` 必须正好是 `true`）；`main()` 在模块运行之前按解析后的选项记一次；`makeWriteTransport` 给传输登记的 `execute` 读这条记录，**收到的 `ctx` 没有记录（手造的、复制的）就在造传输、读任何东西之前拒绝**（`WRITE_PLAN_INVALID`，退出 2）；`finishWrite` 在「运行被执行、而调度器记下的命令行没带 `--execute`」时往结果与 stderr 写一条 anomaly；`recordDirectRequests(t)` 不带选项登记的是给预览用的传输（原来默认 `execute: true`，是敞开的），`writeBrandOf` 给出冻结的副本；为没带 `--execute` 的调用造的传输，在 `send()` 运行期间连绕过 `sendWrite` 的、会改东西的请求也在到达传输之前拒绝（`aa09254`：原来只有 `sendWrite` 看这个登记，一个自己决定执行、又用 `t.request` 直接发 POST 的模块，在预览调用里照样写得出去，只是被记成「可能已发出」）；静态扫描补上：`makeWriteTransport` 的第二、第三个参数必须就是 `opts` 和 `ctx`，不得给 `execute` 赋值或设默认值（含 `??=` `||=` `&&=`、带引号的键、解构默认值、对局部 `execute` 的后来赋值；给局部 `execute` 或解构默认值写 `false` 不算，给 `.execute` 赋任何值都算），局部 `execute` 声明必须是选项本身，`makeWriteTransport` 不得换名字或拿引用用，`declareInvocation` 加进命令不得出现的名字；这些调用形状的规则对命令顺着 import 进来的每个模块都适用，不只是命令自己。自己手造 `ctx` 来测命令的三处测试设施（`test/write-helpers.mjs` 的 `dispatched`、`qianchuan-report-direct.mjs` 与 `qianchuan-tools2-cleanup.test.mjs` 的直跑）改成做 `main()` 做的那一步；没有写命令模块被改，没有模块测试的断言被改（只有这三处设施各加了一行）；基座自己的测试里，把一个给预览用的传输当写传输的三处（`write-brand`、`write-command`、`write-structure` 里各有用裸 `recordDirectRequests(t)` 或空选项的地方）改成明说 `{ execute: true }`。

**二次修复的数字**：全套测试 5765 → 5774 条，全过（1 条跳过，与之前相同）；新增 9 条运行时测试（`test/write-invocation.test.mjs`：复审者的 S1 / S2 / S4 / S5 / S9 / S10 形状通过真实调度器在预览里发不出去、带 `--execute` 时照常写、诚实命令的预览不变、手造与复制的 `ctx` 被拒、记录只写一次且冻结、`recordDirectRequests` 的默认、登记是冻结副本、绕过 `sendWrite` 的直接写在预览调用里被拒、`finishWrite` 的 anomaly），另有扫描的 40 个新夹具（3 个旧夹具改成了新的调用形状）；这 9 条运行时测试在 `613ce9b` 上红 7 条（另 2 条是对照：诚实命令的预览、带 `--execute` 照常写），在第一个修复提交 `30564bc` 上还红 1 条（绕过 `sendWrite` 的直接写），从 `aa09254` 起全绿；复审者自己的重现脚本（`sloppy-default.mjs`）在 `613ce9b` 上 S1、S2、S5、S9 写出去，在修复之后全部被拒、对照 S3 仍是预览退出 0。变异实验（运行时 28 个、直接写的拒绝 7 个、扫描的规则 39 个、`makeWriteTransport` 别名规则 6 个、登记语义重新指向现在的代码 4 个、扫描的「伪造」名字 5 个，共 89 个应用、89 个被抓；第一轮留下的 249 个变异在最终代码上重跑，244 个被抓，未抓的还是原来那 5 个等价变异）：第一遍跑出的存活是「带着旧标志的传输再次登记时没有装上包装层」（把测试里的 `recordDirectRequests(t)` 改成 `{ execute: true }` 之后，第一轮那个杀它的测试变成了等价变异，已补断言）、「再次登记不得第二次包装」（原来就没有测试）、`declareInvocation` 的对象检查（WeakMap 本来就抛 TypeError，改成钉住消息）、`invocationOf` 的对象检查（WeakMap 对非对象答 undefined，冗余，已删）、`let` / `var` 的局部声明、`&&=`、裸标识符的比较、只给一个参数的调用，都补了夹具或删掉了冗余，最后一轮全部被抓；另有一个等价变异没有算进去（局部声明的值捕获为空时当作选项：合法代码里捕获不会为空）。对注册表的检查（在全套测试上挂观察代码的一份副本里，5773 条全过）：107 个写命令在套件里都经真实调度器作为预览跑过、106 个带 `--execute` 跑过（`fxg price-set` 没有执行路径），登记的 `execute` 与命令行不一致 0 次、没有记录 0 次，记号与重读闸门对注册命令拒绝 0 次、「读回没被采用」0 次；调度器对每个写命令各跑 `--help`、无参数、`--execute`（换成什么都不答的假传输）：退出 0 / 2 / 2（107 个），没有 `[INTERNAL]`，没有写请求；把这个分支试着并进比它新 12 个提交的 main（`5a52049`，在一份副本里，main 本身没动），除了 `test/qianchuan-material-tag-create.test.mjs` 里第四轮加的一个测试与 main 的 `2dfa2e7` 在同一处有文本冲突（合并时手工取两边）之外没有别的冲突，合并后全套 5872 条全过，新增的扫描规则对 main 上新增的写命令没有误报。

**没做、已记录**：写入发出之后进程被信号结束时没有结果（当时 SIGINT 之外的 SIGTERM / SIGHUP 连一句话也没有；之后 `src/interrupt.mjs` 随 `capture --block-writes` 并入 main，`bin/dy.mjs` 对这些信号说一句 `[INTERRUPTED]` 再退出；写入底座的快照（SV-04、G4-16 的快照那一半）随后接上，写请求在途时多一行，见第二十五节——它只覆盖「写请求交给传输到答案到手」这一段，读回、出结果期间和没有结果 JSON 的限制仍在）；退出 1 既盖「肯定失败」也盖「可能已写」（没有单独的退出码，第四轮在 stderr 与 `stop.writeSent` 里补了说明）；`send()` 之外的准备步骤里发的写请求、GET 形状的写和绕过传输的页面求值分不出来（F-13）；一次运行只保证一个写请求，并发的多次运行不受这条约束（F-14）；`send()` 没做任何请求就返回时 `platformWrites` 仍保守地记 1（F-15）；基于词的停止（限流、验证、登录话术）会把只针对一个对象的业务拒绝读成整次运行的墙（G4-15，偏安全的方向，有意保留）；`'deleted'` 这个字面文字既是删除的哨兵又是合法的请求值（SV-08：27 个命令模块共用这个字面值，换成显式标记要动每一条删除命令，不是底座一轮能做的；SV-13 里「删除靠 `verify()` 的缺席判定」是同一条的另一面，读回独立性那一半已由运行时记号解决）；词法扫描仍然只是第二道防线；文档与 MODULE-MAP 里的等级表述（F-06）不归底座，留给总图的维护者。**二次修复之后，仍缺的是对它的复审**：`declareInvocation` 的记录、`makeWriteTransport` 对没有记录的 `ctx` 的拒绝、`recordDirectRequests` 的新默认和扫描新增的规则还没有被别的眼睛审过；运行时记号防的是写得松的模块，不是存心伪造的模块（一个模块自己 import `declareInvocation` 对自造的 `ctx` 声明、或对传输调 `recordDirectRequests(t, { execute: true })`，运行时拦不住，只靠扫描点名）。

## 十六、第一次真实平台抽样（2026-09-29 下午，只读，业务写 0；209 个平台请求，没有验证码 / 限流 / 登录失效 / 身份不符）

代码：`tools/live-sample.mjs`（计划与串行执行器）；结果与请求账本在仓库外 `~/Desktop/douyin-engineering-evidence/live-sample-2026-09-29/`（每条命令一个结果文件、`requests.jsonl`、`matrix.json`）。第十三节第 6 点记的那次尝试被 auto 模式拒绝；你加了范围规则之后按下面的做法跑完。

### 1. 做法

- 对第一波新增的 83 条读命令里的 80 条（三条百应推荐流命令副作用未证实，没有跑），每条**页面传输一次**（你 9222 上已登录的站点标签页，页面 SDK 签名）、**HTTP 传输一次**（`DY_CDP_ENDPOINT` 指向关闭的端口，会话文件是 09:53 导出的，七个小时后仍有效）；串行，每步之间停 2.5 秒，不重试、不回退；有依赖的命令（抖店三条商机命令要商机卡片里的类目、`stock-diagnose` 要一个库存商品、`campaign-detail` 要一个计划）从前一步的结果文件里在内存中取参数。没有带 `--expect-*`，所以身份只是「观察到」，不是核对通过。
- 控制台与本记录只有退出码、请求数、HTTP 状态和顶层键名；没有任何值。

### 2. 结果（每条命令各一次观察）

| 站点 | 命令 | 页面通过 | HTTP 通过 | HTTP 被拒 |
|---|---|---|---|---|
| 抖店 | 17 | 17 | 17 | 0 |
| 千川 | 11 | 11 | 10 | 1（`campaign-detail`：HTTP 200 空体） |
| 罗盘 | 39 | 39 | 31 | 8（`card-rank`、`content`、`rank-talent`、`rank-video`、`search-terms`、`settlement-summary`、`trade`、`trend`） |
| 百应 | 13（另 3 条推荐流没跑） | 13 | 8 | 5（`authors-rank`、`crm-authors`、`delivered-products`、`institutions`、`peer-shops`） |
| 合计 | 80 | 80 | 66 | 14 |

- **「通过」的含义**：一次运行退出 0，应答满足命令自己的契约检查（列表、总数、行 ID、类型）。没有逐字段对账，单位与页面显示没有对照，所以不能读成「数字对」。
- 66 条命令在页面和 HTTP 下都答，说明这些接口不强制页面签名；其中有 POST 读（先取防伪令牌，一次运行 2 个请求，例如抖店商机卡片）。
- 14 条被拒的 HTTP 形态：平台答 `当前环境存在风险，请稍后重试`（12 条）、`code 11001 当前网络不稳定，请稍后再试`（2 条：`card-rank`、`search-terms`）或 HTTP 200 空体（`campaign-detail`），而同一条命令走页面都通过：它们需要页面的签名或环境。已列入 `HTTP_UNSUPPORTED`（`--transport http` 发请求之前就退出 2 并说明原因）。每条只有一次观察，没有重探（这类话术是风控味的，不该为了「再确认一次」去撞它）。

### 3. 这次抽样找出来的问题（都已修，有测试）

1. 我的计划工具给四条声明了 `--max-pages` 却拒绝它的命令（`fxg categories`、`freight-templates`，`buyin data-selection`，`qianchuan report`）也传了它：用法错误，没有发出请求；工具已改，并加了一条测试把每个计划步骤过一遍命令自己的用法检查。
2. **百应 `delivered-products` 的契约对真实的一行太严**：可选容器 `traction_rights_info` 在真实行里只带部分列（抓包的行是四列都带）。已改成容器必须是对象、每一列各自可选（缺的为 null），补了测试；修后页面再跑一次通过。
3. 平台的 `当前环境存在风险` 现在被 `risk.mjs` 读成墙（真实运行会以退出 76 停下）；本次抽样时它还不被认识，所以工具在遇到它之后继续跑了后面的步骤（5 条百应、8 条罗盘的 HTTP 读各撞了一次）——没有后果可见，但按项目约定应当停。这也说明抽样工具只认 76 / 77 / 79，平台用别的话说「有风险」时它不会停。
4. `campaign-detail` 的取参数路径写错（结果里计划在 `listings[0].rows[0]`），修后重跑：页面通过，HTTP 是 200 空体。

### 4. 仍然保留的限制

- 每个观察只有一次：应答里的数、行数与页面显示没有对照；空账户没有的形状（非空的标准推广、定向包、百应专属 / 定向 / 阶梯计划）仍没有实例。
- 三条推荐流命令没有抽样；`MATCH` / `MISMATCH` 没有在真实平台上跑过（没有给期望）。
- HTTP 上的结果是「在这个账户、这个会话、这一刻」的：`HTTP_UNSUPPORTED` 是一次观察的结论，之后如果平台的签名策略变了要重新抽样。

## 十七、Codex 接手：千川计划 CRUD 接入与创建检查（2026-09-30）

本轮先完成代码和离线测试，随后用户授权真实测试计划方案；真实创建、暂停、改名、预算、ROI、删除及清理记录见本节末尾和 [证据明细](QIANCHUAN-EVIDENCE-2026-09-30.md)。

- 基线 `029da23`；接手时 24 个跟踪文件修改、216 个未跟踪文件。原千川 23 条注册命令，本轮接入前任 10 条在制命令后为 33 条（21 读、12 写），全项目 121 条。
- 修复 `ADVERTISER_ROLE_INTERNAL_ACCOUNT` 缺失导出（前端 `InternalAccount=104`，uni-creation `index~95.ad45bf2f.js @58787`），让此前无法加载的千川创建测试展开；同步账户启动请求及账户角色字段的旧测试预期。
- 商品/直播创建接通 `readSubmitGates`，创建前和发送前分别读取限制及风控。商品店铺限制遵循前端 `index~105.85ebdcd0.js @49521` 的 ShopForbid / 零售账户 / 内部账户条件；直播不问该商品检查。明确风控拒绝立即停止（76），包括无显示文案的拒绝；异常结构不作为通过。
- 修正直播创建的后续操作提示：只给暂停路径，不再给只支持推商品的删除命令。
- 新增 6 项创建检查测试和 8 项正式 CLI 集成测试；补全身份总扫描的合法参数。既有千川 709 项测试展开并修复后，加 14 项及真实 `desc=[]` 回归 1 项为 724；再加 docs / live-sample / identity-guard 42 项，**766 / 766 通过**。
- 最终全库 `npm test`：**3369 个结果，3344 通过、25 失败**。全部失败归属接手前的抖店（16）和百应（9），逐文件清单见接手记录；其中订单备注测试文件仍无法加载，所以结果数不是所有潜在测试用例的完整数量。
- 注册表、README、MODULE-MAP 逐命令一致，Markdown 链接检查通过；生产 CLI 集成不注入命令表，覆盖 7 条计划写命令的预览、单次执行、读回及 HTTP 拒绝。
- 接手指纹对照证明没有修改其他模块的在制源文件/测试。本轮依赖前任的未跟踪文件，未创建 Git commit 或推送。

真实验收：测试计划 `1877723005380652` 创建、暂停、改名、改预算、改 ROI、删除均独立读回成功，最终已删除；8 次业务写请求中另有 2 次明确拒绝，未自动重试。前后原有 26 条计划的指定列表字段一致。详见 [验收明细](QIANCHUAN-EVIDENCE-2026-09-30.md) 和 [脱敏结果/指纹](sources/qianchuan-crud-verification-2026-09-30.json)。

证据限制：原生请求来源等级保留 B / C，与工具真实执行分开；只验一条未来开始的商品控成本计划，不代表放量、直播、启动、批量、素材标签或 HTTP 写入通过。（后续：启动、批量、素材标签的创建与删除在第二十一节验过；其余素材写命令第二批见第二十三节；放量、直播的创建与 HTTP 写入仍没有。）新注册字典读取未做本轮页面/HTTP 抽样。QC-01～QC-18 的未完成子项、示例和下一步证据要求见 [千川 CRUD](QIANCHUAN-CRUD.md)。不能据这次离线通过宣称整个千川模块全量完成。


## 十八、千川基础定向包与自动规则 CRUD（2026-09-30）

- 新增 10 条注册命令（3 读、7 写），千川 43 条，全项目 131 条；请求证据为 B 级原生前端代码，详见 [工具交付与偏移](QIANCHUAN-TOOLS.md)。
- 新增 34 项测试，覆盖正式 CLI、精确字段与数字类型、默认预览、HTTP 写拒绝、一次发送、非完整列表拒绝、重复/不精确 ID、并发定义/绑定变化、部分绑定失败、丢答读回、风控停止、修改副作用。
- 千川专项及 docs/live-sample/identity：**800/800**；全库 **3403 个结果，3378 通过、25 失败**，失败文件/分布与前一阶段相同，全部为原有抖店/百应问题。
- 全库结构检查曾发现读写共用文件里包含读取传输创建；已拆成 `tools-read.mjs` 和 `tools-crud.mjs`，没有放宽检查或给新代码加豁免。
- 真正发到平台的只有 2 个 GET：定向包创建预览（空列表、PREVIEW_ONLY、0 写）和自动规则空列表读取（每页 50）。均页面链路，身份 NOT_CHECKED；未做新增 HTTP 抽样，也未真实执行工具对象写入。
- 更新替换完整规格；不支持字段本地拒绝。定向包只核对包及关联集合，关联计划的实际定向同步仍未逐项核实；规则复杂 ROI 等范围仍待扩展。旧测试计划的真实验收不能转移到这些新命令。
- 最终日志和脱敏摘要：[最新接手](HANDOFF-2026-09-30.md)、[工具验证索引](sources/qianchuan-tools-verification-2026-09-30.json)。

## 十九、定向包真实验收、Tools 协议修复与规则查询（2026-09-30）

用户明确授权继续开发、真实测试与抓包。两条独立基础定向包均已清理，最后一条创建、修改、删除三步 `VERIFIED_SUCCESS`，无关联计划。真实测试暴露并修复回执 ID、字段规范化、Tools body 账号、cookie CSRF 和首页缺少旧工具防伪 SDK 的差异。失败请求、首次捕获的不确定计数及完整边界见 [工具记录](QIANCHUAN-TOOLS.md)。

新增 3 条查询，千川 46 条（27 读、19 写），全项目 134 条（109 读、25 写）。原生账户升级策略已禁止新建自动规则，工具默认预览及写前检查均反映该限制；规则 0 次业务写。对象搜索与账户运行记录真实只验到空列表，单规则/非空记录仍未覆盖。

可复核摘要、文件 SHA-256 和最终检查见 [本轮索引](sources/qianchuan-tools-live-verification-2026-09-30.json)。原始资料不入库。测试命令延续最新交接中的专项和全库流程。

最终专项 818/818；全库 3421 个结果、3396 通过、25 项原有百应/抖店失败。与本轮基线比较，其他模块源码与测试未改；`git diff --check` 通过。

## 二十、千川读命令的第二次真实抽样（2026-09-30 中午，只读，业务写 0；55 个平台请求，没有验证码 / 限流 / 登录失效）

做法同第十六节：`node tools/live-sample.mjs --site qianchuan --go`，每条读命令页面传输一次、HTTP 传输一次（`DY_CDP_ENDPOINT` 指向关闭的端口，会话文件是前一天导出的，27 小时后仍有效），串行、间隔 2.5 秒、不重试；写命令由工具按 `--execute` 选项自动挡在外面，需要真实对象的读取（规则详情、定向包详情与关联计划）另行挡住并写明原因。结果与请求账本在仓库外 `~/Desktop/douyin-engineering-evidence/live-sample-2026-09-30/`。

- **结果**：40 个步骤（20 条命令）全部退出 0、应答满足各命令自己的契约检查；HTTP 与页面都答，只有 `campaign-detail` 只有页面步骤（它在 `HTTP_UNSUPPORTED` 里）。这是结构级抽样：没有逐字段对账，单位没有与页面显示对照，每条只有一次观察。
- **新变成「已抽样」的读命令**：`custom-crowds`、`districts`、`industry-tags`（Codex 的三个字典）、`material-detail`、`material-tags`、`material-atlases`（素材环节）；其余 14 条是第一波和 Codex 已有的（自动规则列表 / 可用性 / 对象搜索 / 运行记录、授权抖音号、余额、批量任务、起量、预算、诊断、引导商品、配额、报表），本次重新抽样都通过。README 与 MODULE-MAP 第九节里原先写「未抽样」的六行已改。
- **仍然没有**：规则详情、定向包详情与关联计划（需要显式选定的真实对象）；所有写命令（除 Codex 在第十七至十九节记录的、用户逐项约定的真实验收外，其余从未真实执行）。（后续的真实写入：第二十一节；第二批见第二十三节。）

**补记（同日夜，只读，业务写 0；约 10 个平台请求）**：`uni-live-campaigns` 补了真实读取。页面传输默认参数 1 次（两个视图各一页）、HTTP 页大小 10 / 50 / 100 各 1 次：都被平台接受，账户没有推直播间计划，所以两个视图 `total` 0、完整，has-delivery 的三个标志（控成本、放量、乘方直播）都是 false，没有验证码 / 限流 / 登录失效。此前的一次 HTTP 读取里 `--page-size 5` 被平台以 `3001「pageSize is invalid」` 拒绝；页面的分页器（`qc/uni-pmc`）提供的是 10 / 20 / 50 / 100，命令现在只发这四个值，其余是用法错误（退出 2，不发请求）。只试过 5，没有试过别的值，帮助与错误信息都按这个事实写。空列表只证明请求被接受；直播行的各字段仍没有真实行验证。

## 二十一、千川计划写命令的第一次完整验收（2026-09-30 22:59–23:19 北京时间；用户逐项约定的对象，13 次业务写，全部独立读回）

**约定**（用户 2026-09-30「全部同意」，随后为验收脚本单独加了权限规则）：两条由工具自己新建、未来开始（2026-10-07）的商品控成本测试计划 A、B（商品各一、日预算 300、ROI 2.5、结束日 2026-10-08），在它们上做暂停 / 启动 / 改名 / 改预算 / 改 ROI / 改结束日 / 开 AIGC / 批量改预算，最后批量删除；另在标签库为空时新建并删除一个空素材标签。执行方式是 `tools/acceptance-qc-run1.mjs`：只做约定的步骤，串行，每一步都是已注册命令的 `--execute`，只发一次、不重试，遇到 76 / 77 / 79 立刻停，遇到不认识的结果停下、不自动清理；先读四个计划视图作基线，新建的计划 ID 不得在基线里。

| 步骤 | 命令 | 业务写 | 结果 |
|---|---|---|---|
| 1 | `plan-create-uni-product`（A：`1877769640020075`） | 1 | VERIFIED_SUCCESS（12 个平台请求，含创建前检查与读回） |
| 2 | `plan-create-uni-product`（B：`1877769646614538`） | 1 | VERIFIED_SUCCESS |
| 3 | `plan-switch` A,B → 关（批量） | 1 | 两个目标各一个 VERIFIED_SUCCESS（一个请求） |
| 4 | `plan-switch` A → 开 | 1 | VERIFIED_SUCCESS（平台预检通过，读回为开） |
| 5 | `plan-switch` A → 关 | 1 | VERIFIED_SUCCESS |
| 6 | `plan-rename` A | 1 | VERIFIED_SUCCESS |
| 7 | `plan-budget` A 300→400 | 1 | VERIFIED_SUCCESS |
| 8 | `plan-roi` A 2.5→2.6 | 1 | VERIFIED_SUCCESS |
| 9 | `plan-edit-schedule` A 结束日 →2026-10-09 | 1 | VERIFIED_SUCCESS |
| 10 | `plan-edit-aigc` A 开 | 0 | `NO_CHANGE_NEEDED`：A 新建后 AIGC 已经开着，命令没有发写请求 |
| 11 | `plan-budget` A,B →500（批量） | 1 | 两个目标各一个 VERIFIED_SUCCESS |
| 12 | `plan-delete` A,B（批量） | 1 | 两个目标各一个 VERIFIED_SUCCESS |
| 13 | `material-tag-create`（空标签，标签库原为空） | 1 | VERIFIED_SUCCESS |
| 14 | `material-tags`（读） | 0 | 退出 0 |
| 15 | `material-tag-delete` | 1 | VERIFIED_SUCCESS |

**中途停下一次**：第一次运行停在第 10 步——脚本只认 VERIFIED_SUCCESS，把「无需写入」读成意外（按设计不重试、不自动清理）。先只读核对：A、B 与约定逐项一致（A 已改名、400、2.6、结束日 2026-10-09、已暂停；B 为新建时的样子、已暂停），A 详情读到 AIGC 已开（`autoManage.enableAigcCreative` true，权限标志 `allowed` true）。于是只改脚本不碰平台：「无需写入」（退出 0、写 0、每个目标都是 NO_CHANGE_NEEDED）只对这一步算已知结果；新增 `--resume <A>[,<B>] --after <步骤>`，续跑前要求两个计划在账户里、与约定的前序步骤留下的状态逐项相同（名称、类型、出价方式、预算、ROI、起止日、已暂停，不符则一条都不发，报出的只有 ID 和字段名），并要求其余 26 条计划与**第一次创建之前**保存的四个列表逐条相同（写前核对）；第 11–15 步由续跑完成。脚本 30 条测试、33 个变异全被抓。

**独立核对**（验收之后另行读取，不靠脚本自己的结论）：标签库总数 0；A、B 的详情读到已删除（`adDeliveryType 4`）、预算读到 500（批量改预算在删除前生效）；原有 26 条计划（四个视图）的指纹（名称、类型、出价方式、预算、预算模式、ROI、起止日期、商品、开关）与首次创建前保存的四个列表逐条相同，也没有多出的计划。记录：`~/Desktop/douyin-engineering-evidence/w4-plan-test/acceptance-qc-run1-*.json`（两次运行各一份，0600，仓库外）。

**新增的事实**：① 新建的商品控成本计划 AIGC 动态创意本来就是开启的，且编辑权限标志为 true（此前抓到的唯一一条计划是 false）——所以 `plan-edit-aigc` 的写请求在工具新建的计划上验不了；② 对未来开始的新建计划，启动通过平台预检，读回为开；③ 批量写（`plan-switch`、`plan-budget`、`plan-delete`）是一个请求带两个目标，平台按目标给判词，工具逐目标读回；④ 创建一条计划的一次运行要 12 个平台请求（创建前检查、提交、读回），暂停 / 改名 / 改预算 / 改 ROI 各 4–5 个，改结束日 3 个。（① 的后续：第二批用 `--aigc off` 新建测试计划，`plan-edit-aigc --to on` 的写请求第一次真实发出并 VERIFIED_SUCCESS，见第二十三节。）

**限制**：`plan-edit-aigc` 的写请求从未真实发出；`plan-edit-hours`（账户没有推直播间计划）、放量 / 全店托管 / 直播计划的创建、素材改名 / 打标签 / 删除（需要指定一个素材）、标签挂在素材上时的删除效果、HTTP 写都没有验；启动只在「未来开始、刚新建」的计划上验过，没有对在投计划做过任何写；`material-tags` 这一步脚本只看退出码，标签在不在由创建、删除各自的读回和验收后的独立读取证明；第一次运行脚本没有保存基线快照，「第一次创建之前」靠的是我在运行前约 5 分钟手工保存的四个列表（续跑前和验收后读到的 26 条计划都与它逐条相同）。脚本现在会把每次运行的基线快照写进记录文件。（第二批见第二十三节：`plan-edit-aigc` 的写请求、素材改名 / 打标签 / 删除、图片上传、图文新建与删除、报表任务的提交与删除已真实执行，判词在该节；标签挂在素材上时的删除效果、`plan-edit-hours`、放量 / 全店托管 / 直播计划的创建、HTTP 写仍没有验。）

**一处记录上的失误**：`tools/acceptance-qc-run1.mjs` 最初（`6db7539`）把用户约定的抖音号 ID 写成了代码常量，它属于账号标识、按约定不入库。已在 `720608a` 改成从仓库外的文件读取，并加测试扫描脚本源码中不得出现 10–15 位的数字串；该 ID 仍在 `6db7539` 的历史里（仓库至今没有推送过，历史未改动，是否改写留待用户决定，推送之前必须先处理）。

## 二十二、十个在制包登记进主线（2026-09-30 夜至 10-01 凌晨；全部离线，写 0；只读真实请求见末段）

这一节记录「写完、评审过、修过」的命令包怎样进入主线，以及进入之前做了哪些检查。**登记不等于验收**：除第二十一节那 10 条千川写命令之外，下面所有写命令都从未对真实平台执行过，请求证据是页面前端代码（B 级），线上没见过。（截至本节；其中一部分在第二批真实验收里执行过，见第二十三节。）

| 包 | 命令（读 / 写） | 代码提交 → 登记提交 | 包自己的测试 |
|---|---|---|---|
| 千川 tools2 | 7 新（读 4、写 3）+ 7 条已注册命令的扩展 | `93b5e7b` → `2617ab1` | 188 条，54 + 39 个变异只剩一个等价 |
| 千川 全店托管新建 | `plan-create-shop`（写） | `37441f5` → `2617ab1` | 120 条 + ROI 上限 6 个文件，252 个变异杀 249（另 3 个等价或不可达） |
| 千川 素材与起量 | 8（读 4、写 4） | `077362a` → `ad9db27` | 170 条（SC-1 之后 1 条跳过），154 + 59 个变异 |
| 千川 报表、账号、异步批量 | 18（读 12、写 6） | `7215b13` → `ad9db27` | 226 条，修复轮 34 个变异全杀 |
| 抖店 商品创建 | 8（读 4、写 4） | `fbec075` → `009b8fb` | 285 条（提交时 281 通过、4 条跳过；SC-1 与示例文件进来之后这 4 条运行、全过） |
| 百应 推广 | 34（读 18、写 16） | `335fc65` → `92cea63` | 455 条 |
| 百应 合作 | 34（读 7、写 27） | `69f166f` → `92cea63` | 385 条 |
| 罗盘 分析 | 64（读 57、写 7） | `821fd73` → `3c64e30` | 1219 条（45 个罗盘测试文件） |

登记之后的命令数（`SITE_COMMANDS`）：千川 84（48 读、36 写）、罗盘 105（98 读、7 写）、抖店 56（35 读、21 写）、百应 85（42 读、43 写），共 330 条业务命令（223 读、107 写）。每个写命令默认预览、`--execute` 才写、身份预检、只发一次、逐目标判定、独立读回，写命令只走页面传输；第十二节（MODULE-MAP）里这些写命令的 ③、④ 一律为「否」。（登记当时的情况；第二批之后其中一部分真实执行过，见第二十三节。）

**随包进入主线的共享改动**（各自提交，带测试）：`5adb567` 页面传输发 multipart 文件体（`asset-upload-image`、`product-image-upload` 要用；没有它目标被阻挡、什么都不发）；`918bdea` 商品自选创建也问一次 `roi2-goal/batch-get-suggestion`，高于账户上限 `roi2UpperBound` 的 ROI 目标按页面原话拦下（这个读取在真实平台上对商品计划没见过）；`d3204b4` 百应页面自己当作验证挑战的响应头（`x-buyin-sec-verify-code`、`bdturing-verify`、`tt_orcas_res`）判为风控墙（退出 76，只看头名不留值；四个名字都没有出现在抓到的正常应答里）；`88d7a96` 冻结的已开标签页报 `TAB_UNRESPONSIVE`；`31adb1e` `uni-live-campaigns` 只发页面分页器的页大小；`7a05cac` `tools/dev`（登记脚本、import 闭包、测试闸门、假时钟、日期扫描）。

**检查**：每个包先在自己的测试上过闸门（`tools/dev/gate.sh`：`fail 0` 且 Node 退出 0），只提交这个包的文件（显式路径），再登记，再对文档、身份前置、抽样器、CLI 用法的测试加包的测试过一遍闸门，再对新增行做泄漏扫描（10 位以上数字串、邮箱、Cookie：只有虚构的 ID）。最后对 HEAD 做**干净导出**（`git archive HEAD`）跑整套：`3c64e30` 上 **5648 条、5647 通过、0 失败、1 跳过**（41 秒）。同一导出又用 `tools/dev/fake-now.mjs` 把时钟拨到十一个时点各跑一遍整套（10 月 1 日 00:05、7 日、11 月 1 日、12 月 31 日 23:58、2027-01-01、2027-03-01、2027-07-07、2028-02-29、UTC 前一天、洛杉矶时区、真实时钟），**全部 5647 / 0**。

**检查发现的三件事**：① 全店托管的一条测试会在每月 1 日和 7 日变红：计划名里的日期没有补零，测试用的一位数 `--aavid`（7、1）在那两天也是日期里的整数，被预览遮成账号（`bd865ee` 已修：测试固定时钟）。它在 9 月 30 日通过、10 月 1 日失败，是日期扫描的动因。② 百应合作包的「未登记文件不得自称已登记」守卫要求至少检查到 30 个未登记文件，这只在登记之前成立；登记后改为数它找到的本包文件（仍要求 ≥ 30），并继续检查未登记文件不得自称「registered and previewable」。③ 我的一次提交（`918bdea`）是在那条红测试存在时做的：闸门写成了 `grep … | head && git commit`，管道的退出码是 `head` 的，红测试被放过。之后的闸门改用 `tools/dev/gate.sh`。

**文档交接里与代码不一致的地方**（文档编辑代理对着代码改成了代码所做的，写在 `QIANCHUAN-TOOLS.md`）：名称长度计数里「全角标点计 1」其实只有一张固定的标点表和汉字；百分比规则的下限是 0.01（拒绝 0）而不是 0；作者粉丝「唯一行为是关注时时间范围必须为 1」是强制的；`--as-spec` 的 `ignored` / `rewrites` 字段只有规则有、定向包没有。

**没有做、也不能从这一节读出的**：所有新写命令的真实执行（对象要用户点名）；`plan-create-shop` 在本账号上永远被页面规则拦下（账户已有全店托管计划，不应为了验证去删它）；`asset-upload-image` 的真实页面传输发文件；各包交接里的证据请求（E 系列，先用 `capture --block-writes` 抓只读与被拦的请求）。（第二批做了其中一部分：`asset-upload-image` 的真实页面传输发文件、素材与报表的写、定向包复制（被平台拒绝），见第二十三节。）

**这一轮的真实只读请求**（业务写 0）：`uni-live-campaigns`（页面默认一次，HTTP 页大小 10 / 50 / 100 各一次，账户没有推直播间计划，空列表）、`plan-create-shop` 预览一次（4 个请求，被页面规则拦下）、26 条现有计划的详情各一次（读 AIGC 状态：全部关闭，其中 24 条可编辑、2 条放量计划不可编辑）、验收前后的计划列表、标签库与计划详情读取。

## 二十三、第二批千川真实验收（run 2，2026-10-01 01:20 起的十一次运行；用户逐项约定的对象，24 个业务写请求，对象全部清理）

**结论**：十一次运行、**24 个**业务写请求（约定 22 个，其中删除复制出的定向包的 1 个因复制被拒而用不上，批准的序列实际要 21 个；比 21 个多出的 3 个是我续跑时的一处失误，第 3 点）。工具自己建出来的一条测试计划、一个定向包、两张图片（其中一张做了两次）、一个标签、一个图文、一个报表任务，全部由工具删掉，最后与基线逐项相同（第 4 点）。`plan-edit-aigc` 的写请求**第一次真实发出**（VERIFIED_SUCCESS）；图片上传、改名、打标签、图片与图文的删除、图文新建、报表任务的提交与删除第一次对真实平台执行；定向包复制被平台拒绝（原话没有保存）。素材库的列表比写入晚显示：四次写受理了而当时的读回没看到（上传两次、改名一次、打标签一次），之后都独立读到了；三次图片删除因为应答被解析错，只判到 OBSERVED_DESIRED_STATE（已按抓包改好，之后没有再真实跑）。没有一次停下是因为 76 / 77 / 79；身份核对从运行 4 起每条命令都是 MATCH。

### 1. 约定、范围与身份

**约定**（用户 2026-10-01 看过预览之后说「同意第二批」）：计划、定向包、素材、报表四个组**原样**照预览做——只动这一批自己新建的对象，名字带前缀「DY验收」（标签是 `dy-验收-1001`），计划里 **20 条写命令、22 个写请求**（一次图片上传是两个请求），做出来的东西都由这一批自己删掉；现有的 26 条计划一条都不许碰。用户在自己的设置里为验收脚本加了一条窄的权限规则（`Bash(node tools/acceptance-qc-run2.mjs:*)`，前缀匹配，覆盖这个脚本的任何参数）；规则至今还在，移除由用户决定（第一批脚本的规则同样）。第二批的验收脚本是 `tools/acceptance-qc-run2.mjs`（`4bfe3f8`，之后又扩展，见第 8 点），第一批的是 `tools/acceptance-qc-run1.mjs`（第二十一节）；下面的「运行 1」至「运行 11」都是第二批这个脚本的十一次启动。

**脚本与对象**：脚本只做注册过的命令（`dy … --execute`，一条命令一个写，绝不重试）；先读它要碰的每一类对象的基线（现有计划按指纹逐条，其余按总数），结束时对账；遇到第一个不认识的结果就停下，自己不清理任何东西（清理由人看过之后做：`--cleanup-from <账本>`，或续跑）。对象——计划：新建一条未来开始的商品控成本测试计划 C（`--aigc off`），暂停，对它做 `plan-edit-aigc --to on`（第一批发不出去的那个写），再删除；定向包：用规格文件新建基础包 X，复制成 Y，删除两者；素材：本地生成两张 800×800 的纯色 PNG（不用账号里的任何文件）上传，一张改名并打上新标签，用两张图新建图文，再把图文、图片、标签删掉；报表：提交一个小的导出任务、读状态、删除。

**身份**：运行 1–3（02:01 之前，起点 01:20 和 01:34）没有身份核对（`identity: NOT_CHECKED`）：当时没有独立的店铺 ID。从 02:01 的运行 4 起，每条命令都带着核对（`--identity-from <私有的 0600 JSON>`，值只进子进程的环境，不进日志和步骤文件）：期望是**一份历史基线**里的店铺 ID 与广告账户 ID——项目自己 2026-09-28 的原生抓包（18 条身份记录，三个站点指向同一家店铺；由 Codex 在 2026-10-01 只读地找到并复核）；**不是用户手给的**，也从不拿刚读到的应答当自己的期望。带着核对的每一条命令都报 **MATCH**（运行 4–11 的所有步骤）；`MISMATCH` 在真实平台上一次都没见过。`MATCH` 在真实平台上这是第一次出现（此前真实平台上只有 `OBSERVED`，见第十一、十二节）。

### 2. 十一次运行

时间是 2026-10-01 的北京时间（账本里的时间戳是 UTC）；「写」是这一次运行发出的业务写请求数。每一次都是真实运行。

| 运行 | 起点 | 做了什么 | 写 | 结果 |
|---|---|---|---|---|
| 1 | 01:20 | 基线（26 条计划、0 个定向包、201 张图片、0 个图文、0 个标签、0 个报表任务）；计划组；定向包组 | 6 | `plan-create-uni-product`（商品控成本测试计划 C，未来开始，AIGC 关）VERIFIED_SUCCESS（14 个平台请求，含读）；`plan-switch` 暂停 VERIFIED_SUCCESS；**`plan-edit-aigc --to on` VERIFIED_SUCCESS——第一次真实发出的 AIGC 写**；`plan-delete` VERIFIED_SUCCESS；`audience-package-create`（基础包 X）VERIFIED_SUCCESS；`audience-package-copy`：平台拒绝（结果 FAILED，1 个写请求，声明过的已知结果；平台的原话**没有保存**，脚本当时还不保存整条应答）；`audience-package-delete` X：**STATE_CONFLICT，0 个写**（发送前检查没能完成）→ 脚本停下，X 留着 |
| 2 | 01:34 | 清理运行（运行 1 的账本） | 1 | `audience-package-delete` X **VERIFIED_SUCCESS**——在一个工具打开的、停在原生定向包管理页的后台标签成了第一个千川标签之后 |
| 3 | 01:34 | 素材组，图片基线 201 | 2 | `asset-upload-image` 图片 1：上传与入库两个写都发出，两个结果项 ACCEPTED_UNVERIFIED（当场读回，新行还看不到），脚本停下；独立读：图片**已在**库里（列表第 0 行） |
| 4 | 02:01 | 续跑，接管图片 1（`--adopt`：用独立的读找到上一次做出而没能证明的对象，认定后当作这一次自己的） | 3 | `asset-upload-image` 图片 2 **VERIFIED_SUCCESS ×2**（2 次读，一次 2.5 秒的等待——第一次带耐心读回的运行；耐心读回＝读回时新行还没出现就隔 2.5、4、6 秒再读最多三次，只读、写不重发）；`material-rename` 图片 1 → 新名：ACCEPTED_UNVERIFIED（1 个写；当场读回还是旧名）；独立读：新名**稍后**确实显示了 |
| 5 | 03:24 | 续跑，接管两张图片 | 2 | `material-tag-create` **VERIFIED_SUCCESS**；`material-tags-set --add` ACCEPTED_UNVERIFIED（1 个写；4 次读，三次等待都用上了，标签仍没显示）；之后独立读原始行：行带着 `tags: ["<标签名>"]` |
| 6 | 03:28 | 续跑，接管图片和标签 | 3 | `material-tags-set` 再来一次：**NO_CHANGE_NEEDED，0 个写**（已经打上了：独立的确认）；`asset-create-atlas`（两张图）**VERIFIED_SUCCESS**（3 次读）；`material-delete --type atlas` **VERIFIED_SUCCESS**（3 次读）；`material-delete --type image` 图片 1 → OBSERVED_DESIRED_STATE（1 个写；应答归不到这张图，图已经不在） |
| 7 | 03:32 | 续跑，接管图片 2 和标签——**我的失误** | 2 | 图片 1 已在运行 6 删掉、没有接管，创建它的步骤又跑了一遍：`asset-upload-image` 图片 1（2 个写）ACCEPTED_UNVERIFIED ×2（4 次读，12.5 秒内没出现）；平台把同一张 PNG 的**旧** materialId 还给了它；之后图片在库里 |
| 8 | 03:39 | 再次接管图片 1，有些步骤用选项跳过 | 1 | `material-delete --type image` 图片 1 → OBSERVED_DESIRED_STATE（1 个写） |
| 9 | 03:40 | 守卫检查 | 0 | 新的续跑守卫在那一步的命令发出之前停下（0 个写；它前面的基线读和接管时的独立读已经发出）：「img-up-1 would make a new object」 |
| 10 | 03:41 | 图片 2 | 1 | `material-delete --type image` 图片 2 → OBSERVED_DESIRED_STATE（1 个写）；同一标签页上被动的 `dy capture --with-values`（只听不发）记下了原始应答（第 6 点） |
| 11 | 03:44 | 接管标签，图片步骤跳过 | 3 | `material-tag-delete` **VERIFIED_SUCCESS**；`report-export-submit` **VERIFIED_SUCCESS**（5 个请求）；`report-download-status` 读成功；`report-download-delete` **VERIFIED_SUCCESS**；最终对账 `{}`——**ok: true，什么都没留下** |

**停下与续跑**：除运行 2 和运行 11 之外，每次运行都在一个不认识的结果处停下（运行 9 是守卫在要新建对象的那一步的命令发出之前停的）：脚本只认 VERIFIED_SUCCESS 和声明过的已知结果，别的一律停、不自动清理。续跑（运行 4 起）用 `--adopt` 把上一次做出来而没能证明的对象接管过来继续（运行 2 是 `--cleanup-from` 清理，不接管）：只有脚本自己的独立读找到了才算这一次自己的（图片、图文要 ID 与批准的名字都对得上；报表任务和标签要是各自列表里唯一的一个）；做出它的步骤跳过；对账的基线减去接管的数量。上表每次停下的原因都不是 76 / 77 / 79（墙、登录失效、身份不符）。

**记录**：`~/Desktop/douyin-engineering-evidence/w4-plan-test/acceptance-qc-run2-<时间戳>.jsonl`（账本）、`.json`（结果）、`.steps/`（每条命令的整条应答，目录 0700、文件 0600），每次运行各一份，全在仓库外，里面有账号标识，不入库；运行 1 时脚本还不保存整条应答（`e749c45` 之后才有）。

### 3. 写请求数与我的一处失误

**数**：业务写请求实际发出 **24** 个——计划组 4、定向包 3（新建、被拒绝的复制、删除 X）、素材 15、报表 2；每次运行的数在上表。约定的是 22 个；其中删除副本 Y 的那个从没需要发（复制被平台拒绝，没有 Y），批准的序列实际只需要 21 个，所以 24 个比约定的 22 个多 2 个，比所需要的 21 个多 3 个。**这 3 个是我在运行 7 里的续跑失误和它的后果**：运行 6 已经把图片 1 删掉，运行 7 续跑时我只接管了图片 2 和标签；图片 1 不在库里、没有可接管的对象，创建它的步骤 `img-up-1` 就又执行了一遍——第二次上传图片 1（2 个写请求），平台把同一张 PNG 的旧 materialId 还给了它；为了把它清掉，运行 8 又删了一次（1 个写请求）。这 3 个请求都落在工具自己做的、名字是批准的「DY验收图1-1001」的对象上，没有超出批准的对象范围，对象已全部删除（第 4 点）；超出的是请求数。

**守卫**：这个失误逼出了一条守卫（`9017227`）：续跑（带 `--adopt`）自己不再做任何新对象——会做出新对象的步骤必须用 `--create <步骤>` 点名、或用 `--skip <步骤>` 去掉，否则脚本在那一步的命令发出之前停下（那一步一个请求也不发；它前面的基线读和接管时的独立读已经发出）。运行 9（03:40）是对它的一次检查：停在 `img-up-1`，0 个写。

### 4. 收尾状态与独立核对

运行 11 之后，另行读取、不靠脚本自己的结论：现有的 26 条计划按指纹（名称、目标、出价方式、预算、ROI 目标、起止日期、商品、开关）与运行 1 的基线逐条相同，也没有多出的计划；定向包 0 个；图片库总数 201，等于基线；标签 0；图文 0；报表任务 0；脚本自己的对账是 `{}`。工具做出来的对象：一条测试计划（已删）、一个定向包（已删）、两张图片（一张做了两次，已删）、一个标签（已删）、一个图文（已删）、一个报表任务（已删）。

### 5. 各命令的结果（可以依靠什么）

判词是写入底座的：VERIFIED_SUCCESS＝受理并经独立读回；OBSERVED_DESIRED_STATE＝应答归不到这个对象，但之后的读显示了要的状态；ACCEPTED_UNVERIFIED＝受理了，读回（当时）没显示。「本批」指 2026-10-01 的第二批。

| 命令 | 本批真实执行 | 判词 | 说明 |
|---|---|---|---|
| `qianchuan plan-edit-aigc --to on` | 是，运行 1（用 `--aigc off` 新建的测试计划） | VERIFIED_SUCCESS | 第一批（2026-09-30）发不出去的那个写：现有计划的 AIGC 全是关着的，平台又不让放量计划被编辑。命令关不回去（帮助里写明），计划随后删除。请求细节没有存档（脚本当时还不保存整条应答） |
| `qianchuan audience-package-create` | 是，运行 1 | VERIFIED_SUCCESS | 基础包，`--spec` 文件。基础包的创建 / 修改 / 删除 Codex 在第十九节用同名命令真实验收过，这里是又一次；请求细节没有存档 |
| `qianchuan audience-package-copy` | 是，运行 1 | 平台拒绝（FAILED，1 个写请求） | 平台的原话没有保存，什么也没有创建；是命令声明过的已知结果（第 7 点） |
| `qianchuan audience-package-delete` | 是，运行 2（运行 1 里是 STATE_CONFLICT、0 个写） | VERIFIED_SUCCESS | 基础包的删除第十九节 Codex 已真实验收过（两个包）；这里新的是页面传输标签的前提：要是已加载的原生工具页（第 7 点）。`POST /ad/ecom/marketing/api/v1/audience/del`，body 键 `pkgId`、`aavid` |
| `qianchuan asset-upload-image` | 是，运行 3、4、7 | 运行 3：ACCEPTED_UNVERIFIED ×2（当场读回，新行还没出现）；运行 4：VERIFIED_SUCCESS ×2（耐心读回，2 次读）；运行 7：ACCEPTED_UNVERIFIED ×2（4 次读，12.5 秒内仍没出现） | 多部分文件体经真实页面传输（共享改动 SC-1，`5adb567`）在真实平台上成功；每次两个请求（`upload-image-by-mode`、`bind-image-to-owner`）；两次 ACCEPTED_UNVERIFIED 里图片其实都已入库 |
| `qianchuan material-rename` | 是，运行 4 | ACCEPTED_UNVERIFIED（已生效；当场读回还是旧名） | 耐心读回是这次运行之后才加的（`9bda763`），之后没有再真实跑过 |
| `qianchuan material-tag-create` | 是，运行 5（第二十一节已验过） | VERIFIED_SUCCESS | 没有滞后（1 次读） |
| `qianchuan material-tags-set` | 是，运行 5（运行 6 里一次不写的确认） | ACCEPTED_UNVERIFIED（已生效）；之后 NO_CHANGE_NEEDED | 列表里标签出现得比 12.5 秒还晚（第 7 点）；运行 6 的 NO_CHANGE_NEEDED 是「已经打上了」的独立确认，0 个写 |
| `qianchuan asset-create-atlas` | 是，运行 6 | VERIFIED_SUCCESS | 比较了图片数和按顺序的图片 uri（没有比音频）；3 次读 |
| `qianchuan material-delete` | 图文：是，运行 6；图片：是，运行 6、8、10 | 图文 VERIFIED_SUCCESS（3 次读）；图片 OBSERVED_DESIRED_STATE ×3 | 图片的应答当时被解析错了（第 6 点）；之后按抓包改好（`5a52049`），**没有**再真实跑；视频的删除没有跑 |
| `qianchuan material-tag-delete` | 是，运行 11（第二十一节已验过） | VERIFIED_SUCCESS | |
| `qianchuan report-export-submit` | 是，运行 11 | VERIFIED_SUCCESS | 一个小导出（全域投放 · 分天 · 推直播间，两天的范围，止于 9 天前），5 个请求 |
| `qianchuan report-download-status` | 是（读），运行 11 | 读成功 | |
| `qianchuan report-download-delete` | 是，运行 11 | VERIFIED_SUCCESS | 没有滞后（1 次读） |

计划组里的 `plan-create-uni-product`、`plan-switch`（暂停）、`plan-delete` 第二十一节验过，这一批又各做了一次（运行 1，都是 VERIFIED_SUCCESS）。脚本用到、且在真实账户上都答了的读命令（都是已注册的命令）：`uni-campaigns`、`audience-packages`、`materials`、`material-atlases`、`material-tags`、`report-downloads`（基线与对账；前两条也带过 `--limit` / `--max-pages` 的窗口）。

**本批没有跑的**（它们的真实执行状态沿用各自之前的记录）：`plan-create-shop`（本账号已经有一条全店托管计划，在这里跑不了）、千川其余的计划命令、自动规则命令、`audience-package-update`（基础包的修改 Codex 在第十九节真实验收过，本批没有重做）、关联与解除关联、视频的 `material-delete`、`report-download-regenerate`，以及其余所有千川、抖店、罗盘、百应的写命令。

**用户现在能靠这些做什么**（千川、本账号、页面传输；以独立读回为准）：新建并删除基础定向包（复制在本批被平台拒绝了一次，原因未知）；上传图片入库、改名、打标签、用图片新建图文、删除图文和图片——图片行和标签在列表里晚显示，受理之后先独立读、不要重发；图片删除在本批三次都只判到 OBSERVED_DESIRED_STATE（解析器之后改好了，没有再真实跑）；新建与删除标签；提交、读取、删除一个报表导出任务；对一条 AIGC 关着的控成本计划开启 AIGC（关不回去）。

### 6. 线上看到的请求与应答（A 级，脱敏）

A 级：命令自己记下的已发请求与应答的形状——只写键名、类型和个数，值一律不写；整条应答在仓库外的步骤文件里（0600）。`plan-edit-aigc`、`audience-package-create` 当时脚本还不保存整条应答，这两条没有存档的请求细节。

- `asset-upload-image`：`POST /ad/api/creation/v1/material/upload-image-by-mode`，multipart（`fileName`、`imageMode` = "3,16,2,155,216"、`Filedata`、`aavid`）；应答 `data`：`originWidth`、`originHeight`、`originRatio`，和 `images`——**6 个变体**的列表（每个：`materialId`、`width`、`height`、`size`、`usedImageMode`、`imageWebUri`（52 个字符）、`imageWebUrl`、`signUrl`（2 个键））。入库：`POST /ad/api/creation/material/bind-image-to-owner`，body `vids:[{file_name, web_uri, original_image_uri}]`；应答 `data.results` 是 1 个元素的列表（`materialId`、`width`、`height`、`size`、`statusCode`），`message` 为 "success"。800×800 的 PNG 落在模式 155（商品卡方图）。
- `material-rename` 与 `material-tags-set` 用同一个请求：`POST /ad/api/tool/v1/material/update-image-info`，body `images_update_list: [{image_uri, file_name, skip_empty_tags}]`；应答 `data.results` 是 1 个元素的列表（`materialId`、`statusCode`）。
- `material-tag-create`：`POST /ad/api/tool/v1/tag-library/create-material-tags`，body `tagName`；应答 `data`：标签对象（`tagId`、`tagName`，在一个键下）和 `existed`（布尔）。`material-tag-delete`：`POST /ad/api/tool/v1/tag-library/delete-material-tags`，body `tagIDs`；应答 `data` 是 `{}`。
- `asset-create-atlas`：`POST /ad/api/creation/v1/material/bind-carousel-to-owners`，body `fileName`、`description`、`images:[{uri}]`；应答 `data.carousel`（`materialId`、`images` 列表、`audio:{uri}`、`fileName`、`description`）。**图文列表的行带一个 `images` 列表，每个元素带 `webUri`**——代码里曾写成「从没抓到过」的图文行形状；读回就比较名称、图片数和按顺序的图片 uri。
- `material-delete` 图文：`POST /ad/api/tool/agw/bff/delete-image-aggregate`，body `materialIds`；应答 `data.updateResults` 是 1 个元素的列表（`statusCode`、一个 `carousel` 对象、另一个列表）。图片：`GET /ad/api/creation/material/unbind-image?image_id_list=<uri>`；**应答 `data: { successUris: { "<广告主账户 ID>": ["<uri>"] }, failUris: {} }`——键是广告主（所有者）的账户 ID，uri 在列表里**。这是运行 10 里同一标签页上被动的 `dy capture --with-values` 看到的（原始文件 `run2-image-delete-capture.json` 在仓库外的证据目录 `~/Desktop/douyin-engineering-evidence/` 里，放在哪个子目录没有记录；含完整的原始应答和带签名的链接，不入库）；页面代码曾让人以为键就是被删对象的标识，中间的一个猜测（键＝materialId，`80c3aa9`）也错了，`5a52049` 才改对。失败项（`failUris` 非空）从没见过。
- `report-export-submit`：`POST /ad/api/data/v1/common/statQuery`（query `reqFrom`；body `DataSetKey`、`Metrics`、`Dimensions`、`refer`、`StartTime`、`EndTime`、`Filters`、`IsDownload`、`Extra`、`OrderBy`）；做出来的任务的文件名形如 `近两年数据下载-全域推广-<开始>-<结束>-<任务 ID>.xlsx`。`report-download-delete`：`GET /ad/api/tool/v1/task/download/update?downloadId=…&operateType=…`。

### 7. 平台行为（这一批新学到的）

1. **列表滞后。** 素材库的列表比写入晚显示（页面自己刷新列表前也要等 2 秒）。需要的读次数：图片上传 2 次（一次等待）、图文新建 3 次、图文删除 3 次、图片删除 3 次；**图片行的标签键晚于 12.5 秒才出现**（运行 5 里 4 次读都没出现，几分钟后读到了）；运行 7 里重新入库的同一张图片 12.5 秒内也没出现。标签新建、标签删除、报表任务提交与删除只要 1 次读（没见到滞后）。读回在等待用完之后仍是 ACCEPTED_UNVERIFIED，写仍可能已经生效：先独立读那个对象，不要重发。
2. **没有标签的行根本没有 `tags` 键**；打过标签的行带 `tags: ["<标签名>"]`（名字，不是 ID）。此前代码把「带标签的行」写成从没见过的形状。
3. **同样的字节得到同一个图片 ID。** 把已删除图片的同一张 PNG 重新上传，平台还回**旧的** materialId，库里那一行带着新的创建时间重新出现。（图片还在库里时再传同样的字节会怎样：没试过。）
4. **工具域的写需要原生工具页。** `audience-package-delete`（`/ad/ecom/marketing/api/` 一族的写）在页面传输的标签是千川首页时，在本地被拒（STATE_CONFLICT，0 个写，运行 1）；在一个工具打开的、停在原生定向包管理页的后台标签（`dy capture --site qianchuan --url /tools/audience-package/package-manage/pkg-manage --keep-tab`）成了调试 Chrome 里第一个千川页面之后成功（运行 2）。`pickTab` 取第一个就绪的标签，顺序跟着最近的活动走，不稳定：做这类写之前马上检查。第一次被拒的原因当时没有记下来（脚本那时还不保存整条结果）——「缺少 Tools 的 SDK 标签」与证据一致、与代码一致（缺少原生 Tools 保护时命令在发送前拒绝，见第十九节与 [QIANCHUAN-TOOLS](QIANCHUAN-TOOLS.md)），但没有被证明。
5. **`audience-package-copy` 被平台拒绝，原话未知。** 脚本事先料到的理由是「与已有定向包重复」（页面对内容相同的定向有代码 4037，见 [QIANCHUAN-TOOLS](QIANCHUAN-TOOLS.md)），但运行 1 的脚本不保存整条应答，所以拒绝的是不是这个理由：未知。
6. 素材、标签、报表的写用的是升级版 / 工具域的 `/ad/api/…` 接口，命令本身不检查原生 Tools 页；这些运行成功时页面传输用的是哪个标签页没有记录（第 2 次运行起工具开的 Tools 页可能一直是第一个千川标签页），所以不能说它们在千川首页的标签页上也成功。

### 8. 这一轮引起的代码与工具改动

全是 main 上的本地提交，起点是 `6607e18`（第二批开始之前的文档状态）。

| 提交 | 内容 | 起因 |
|---|---|---|
| `4bfe3f8` | `tools/acceptance-qc-run2.mjs`：按用户尚未给出的批准准备（00:45；没有 `--go` 只打印计划，当时没有权限规则） | 运行之前的提交 |
| `e749c45` | 脚本保存每条命令的整条应答（`<账本>.steps/NN-<步骤>.json`，目录 0700、文件 0600），并写明命令为什么没有按预期结束（说明写进账本，12 位以上的数字缩写） | 运行 1 停在一个没有原因的 STATE_CONFLICT，原因丢了 |
| `0c48cbe` | `asset-upload-image`、`asset-create-atlas`：新行还没出现时，隔 2.5 秒、4 秒、6 秒再读素材库（只读；写绝不重发；被平台拒绝的写不等；只有多于一次读时才报告 `reads`）；`ctx.sleep` 是与 `ctx.now` 并列的新测试钩子 | 运行 3 当场读回、新行还没出现，图片其实已在库里 |
| `1b58ab7` | 共用模块 `src/commands/qianchuan/read-back.mjs`（`readPatiently`、`patientVerify`、`watchRefusal`、`READ_BACK_WAITS_MS`）；共用的测试设施记下命令要求的等待（`r.waits`）而不真等 | 让别的命令也能用同一套耐心读回 |
| `9bda763`（`material-rename`）、`2dfa2e7`（`material-delete`、`material-tags-set`、`material-tag-create`、`material-tag-delete`、`report-export-submit`、`report-download-delete`） | 同样的耐心读回，每条命令各自独立实现、独立复审（工作流 `wf_6791b8f1-e9c`；新代码在副本上做过变异检查，存活的都是等价变异）；报表任务列表的滞后「没观察到」，变化马上可见时等待不花时间；`2dfa2e7` 还让素材命令共用的帮助尾巴不再说「这条命令从没跑过」，改指源码头注释和本文件 | 运行 4 的改名当场读回还是旧名 |
| `1a70d73`、`2057cc0`、`80abe42`、`a7b617d`、`9017227` | 验收脚本：`--identity-from <私有的 0600 JSON>`（`shopId` 与 `aavid` 变成只进子进程的 `DY_EXPECT_SHOP_ID` / `DY_EXPECT_AAVID`，不进日志和步骤文件）；`--adopt <键>=<id>`（键是 M1、M2、A1、T）与 `--adopt tag`（接管上一次停下的运行做出而没能证明的对象：按 ID 与批准的名字独立读到——图片 1 上传时的名字和改名后的名字都认（改名已生效而读回还滞后的情形），做出它的步骤跳过，基线减去接管的数量）；`--skip <步骤>`、`--create <步骤>`——**续跑（`--adopt`）不做任何新对象，创建类步骤要用 `--create` 点名**；打标签步骤的已知结果（已经打上＝NO_CHANGE_NEEDED、什么也不发）；账本里每一步的 `identity` 判词；步骤文件里 `--expect-*` 的值遮掉 | 运行 3 起每次停下之后都要接着做（接管上一次做出来而没能证明的对象）；运行 4 起要身份核对；运行 7 的失误逼出 `9017227` 的守卫 |
| `80c3aa9` → `5a52049` | `material-delete` 读真实的图片应答：`data.successUris` / `failUris` 的键是广告主账户的 ID，列表里放的是 uri（第 6 点）；`80c3aa9` 的中间猜测（键是 materialId）也是错的，`5a52049` 改对 | 运行 6、8、10 的三次图片删除都以 OBSERVED_DESIRED_STATE 结束 |
| `31184a1` | 两个验收脚本在测试运行器下拒绝 `--go`，除非注入了替身 `dy` 和输出目录（第一批的脚本没有可注入的输出目录，所以根本不许从测试里运行） | 2026-10-01 的变异检查里，一条被改坏的测试摸到了真实的 `dy` 和真实的证据目录，写了 228 个多余的账本 / 步骤 / 记录文件；已移到证据目录里的 `w4-plan-test/_test-noise-2026-10-01-mutation-runs/`，没有一个含真实的对象 ID，账户读回是干净的 |

与这一轮的改动无关、同一天并入 main 的合并：`b24cd58`（05:38，第四轮写入底座修复，分支 `w0-round4`，内容与数字见第十四节）、`fe265fc`（05:40，页面驱动，分支 `page-driver`，只有新文件，并入时没有接进 `capture`，从没在真实站点上跑过；接进去的是第二十四节的分支 `driver-wiring`）；表里的 `31184a1` 是 13:46；之后是 `ad55d91`（14:25，分支 `w6-block-writes`：`capture --block-writes`；复审的 blocker 与 major 已修，11 个较轻的发现留作备忘，没有对真实平台跑过）。**测试**：`ad55d91` 上全套离线测试 6697 条，6696 通过、0 失败、1 跳过（277 个测试文件）；`31184a1` 上 6376 条（6375 通过、0 失败、1 跳过，258 个测试文件）；`ad55d91` 的干净导出也过了十一个时钟 / 时区的日期扫描（`tools/dev/date-sweep-future.sh`，每个 6696 条通过；并入第四轮的那一版更早也过了，每个 5872 条）。注册的业务命令数不变：330（223 读、107 写）。

### 9. 限制与没有证明的

- **修好之后没有在真实平台上重验**：图片删除（解析器按抓包改好，之后只有测试）；`material-rename` 的耐心读回（加在那次运行之后，没有再真实跑）。`material-tags-set` 的耐心读回在运行 5 里用过（读 4 次、三次等待共 12.5 秒），标签在列表里出现得更晚；更长的等待能不能读到标签：未知。
- **没有存档的**：`audience-package-copy` 的拒绝原因未知（原话没有保存）；`plan-edit-aigc`、`audience-package-create` 的请求细节没有存档。
- **判词的含义**：四次 ACCEPTED_UNVERIFIED 是命令当时的读回没看到变化，靠之后另行的独立读才确定对象已经在了；三次 OBSERVED_DESIRED_STATE 是命令自己的读回见到了要的状态（图已不在），但写的应答归不到这次写上，所以不算成功。这七次命令自己都没有证明写成功。`failUris` 的失败项没见过，所以图片删除失败时应答长什么样：未知。
- **标签挂在素材上时删除标签**仍没有验：运行 11 删标签时，打过标签的图片 1 已经在运行 6、8 里删掉了。
- **身份**：运行 4–11 的 MATCH 对照的是一份历史基线（项目自己 2026-09-28 的抓包），不是用户手给的值；`MISMATCH` 在真实平台上没见过；运行 1–3 没有身份核对。
- **范围**：一个账户、一个会话；没有对任何现有对象写过（现有 26 条计划原样）；每个命令只有这几次观察，不是稳定性的保证。HTTP 上的写没有（写命令只走页面传输）；本批没跑的命令见第 5 点末。这一批的平台请求总数（读加写）没有汇总：未记录；业务写 24 个是确切的，逐次的数在第 2 点的表里。
- **旁支 `w6-block-writes` 已并入 main（`ad55d91`）**：`capture --block-writes` 的一次新复审找到 1 个 blocker（一个只活在窗口里的 SharedWorker 能在无人看见时发 POST，而运行却报告完整）和 4 个 major（其中有：被打断的 `capture --url` 留着它的标签；`--reload` 能重放一个 POST；端到端工具会把它的 Chrome 丢在那儿），修复后又经两次再复审（第二次复审的 blocker 与 major 在第二轮里修了），11 个较轻的发现留作备忘，之后才合并；没有对真实平台跑过。页面驱动已并入 main，并入时没有接进 `capture`（接进去的是分支 `driver-wiring`，之后并入 main，见第二十四节）。
- **用户的决定，没有变**：第一批、第二批两条权限规则仍在用户的设置里；`6db7539` 的历史里仍有一个抖音号 ID（`720608a` 已把它从代码里移走，见第二十一节末段）。

## 二十四、页面驱动接进 `capture`（`capture --script`，分支 `driver-wiring`，2026-10-01 至 02，已并入 main；全部在本地：一次性的无头 Chrome 与本地页面；平台请求 0，业务写 0）

**结论**：页面驱动（`src/page-driver.mjs`，`fe265fc` 并入 main 时只有新文件）现在接进了 `capture`：`dy capture --url <页面> --block-writes --script <文件>` 让驱动在工具自己开的后台标签页里点页面上的按钮，被点的按钮发出的写请求在拦截之下被截下、完整记录、让它失败。代码在分支 `driver-wiring`（基于 `c4c0015`，本地，已并入 main、没有推送；并入这一步见第 10 点）。**并入前这个分支的离线整套 6801 条（6800 通过、0 失败、1 跳过，286 个测试文件；第二轮结束时是 6781 条、285 个文件，第一轮结束时是 6758 条、284 个文件）；两个分支并入之后 main 的整套是 6871 条（6870 通过、0 失败、1 跳过，290 个测试文件，第 10 点）；真实浏览器表现在 108 行，其中 `script-*` 二十一行，第三轮逐行跑过（21 / 21 符合预期，第 9 点）；整表：103 行时 103 / 103（41 分 6 秒），加了 5 行之后到并入 main 之前没有再整表跑，并入时对 108 行整表跑了一遍：108 / 108 符合预期，用时 42 分 50 秒（第 10 点）；`capture --script` 的变异检查（第一轮 100 个，第二轮后 175 个，现在 203 个）见第 5 点与第 9 点。第二轮独立审查的两个 major（SW-01、SW-02）修过，第三轮的核对又找到两个 major（S2-01：SW-01 的修复漏了 `stop` 与 `fail`；S2-02：先关标签页没有关上窗口），见第 9 点。没有在有头的 Chrome-Debug 或任何真实站点上跑过：驱动对真实后台的页面结构没有验证，用它在真实平台上学写请求之前要先照 [HANDOFF](HANDOFF.md) 做演练。** 平台请求 0、业务写 0（所有页面都来自本机 `127.0.0.1` / `localhost` 的小服务器）。

### 1. 九条不变式：代码里怎么守、哪个测试或哪一行真实浏览器钉住它

先写测试再写实现。**红**：接线之前的那次运行里，`run` 与 `stop` 两个文件的 24 条全部失败（`options`、`logout` 两个文件那时还因新模块的一处语法错误整个加载失败）；之后把这四个文件的 49 条对着**基线的 `capture.mjs`**（其余文件是这个分支的）再跑一遍：43 条失败，通过的 6 条是不依赖接线的纯函数测试（`scriptFits` / `prepareScript`、`driver-check` 的窗口、`scriptRefusal`、`logoutRequest`）和两条「不带 `--script` 的运行没变」（I8）——正是该通过的那几条。**绿**：实现之后全部通过；之后的变异检查又找出 9 处测试没有注意到的地方，补了测试（第 5 点）。

| 不变式 | 代码 | 钉住它的 |
|---|---|---|
| **I1** 脚本在碰浏览器之前解析 | `run()` 里 `prepareScript`（`src/capture-script.mjs`）排在输出文件探测与传输创建之前：常规文件、至多 256 KB（先 stat、读后再核对）、`parseSteps`；不合法是用法错误（退出 2，消息带步骤序号），什么都没打开、没留 `--out` 文件 | `capture-script-options`：解析先于 `openFresh`；七种无效脚本；缺失 / 目录 / 命名管道 / 刚好 256 KB / 多一字节 / 空文件名；解析器抛普通错误 |
| **I2** 只在 `--url` 开的标签页里点 | `--script` 无 `--url` 是用法错误（先于读文件）；驱动拿页面自己的连接（`tabFromConnection(liveConn)`，没有 sessionId）；驱动运行期间接线不发 `Page.navigate`、不关标签页 | `capture-script-options` 的 I2 两条；真实浏览器 `script-click-delete`（工具开的标签页 `hidden`、焦点被模拟） |
| **I3** **每个**脚本都要 `--block-writes` 与 `--out`、不能 `--keep-tab`（第三轮 S2-01：步骤只看的脚本也一样）；放得进窗口 | **任何脚本**——步骤只看还是点，对话框策略没写或 `stop` / `fail` / `accept` / `dismiss`、在脚本头里或任何一步里：驱动替页面自己弹出的每个原生对话框作答，页面随后做它自己要做的事——无 `--block-writes`、无 `--out`、有 `--keep-tab` 都是用法错误（退出 2，先于读文件与打开任何东西，写明原因）；`--out` 不能是脚本文件本身（SW-07）；`survey` 的 `reveal` 被拒；脚本总时限（自己的，没写是 120 秒）加两秒尾巴必须放得进窗口（`--seconds` 减 `--arm-after`，永远是武装之后的那一段）；`tools/driver-check.mjs --window-seconds` 用同一个算式；`--script-despite-uncovered` 没有 `--script` / `--block-writes` 也是用法错误 | `capture-script-options`：十一种脚本（步骤只看或点、对话框策略没写或四种之一、在脚本头或第 1 步里）× 三种缺失（无 `--block-writes`、无 `--out`、`--keep-tab`）逐一拒绝且什么都没开，齐了就跑且 `[SCRIPT]` 行说步骤做什么；`prepareScript`、`driver-check`、帮助；窗口边界（刚好放得进 / 多一毫秒 / 默认 120 秒 / 两秒以下的窗口）；SW-07 的五种「同一个文件」；真实浏览器：不带拦截的脚本被拒绝的五行（`script-dialog-accept-look` 与第三轮的 `script-dialog-stop-look`、`-fail-look`、`script-alert-look`、`script-prompt-look`：后四行在旧代码上红）、`script-dialog-accept-held` |
| **I4** 只在武装并确认之后、标签页不在登录页、除打开的 WebSocket 外没有未覆盖项时运行 | 纯函数 `scriptRefusal`（打断、登录页、未武装确认、连接丢了、未覆盖项；`--script-despite-uncovered` 只放开最后一条），`[ARMED]` 行之后才调用驱动；没跑写 `[SCRIPT_NOT_RUN] <原因>`，记录里 `driver: { ran: false, reason }`，运行按没有脚本的 capture 结束；这些条件**只在武装的那一刻检查一次**——运行期间才出现的东西结束时点名、不停脚本（SW-06），运行期间走到登录页不被发觉（SW-05），武装之前页面调用过的登出不在条件里（REG-09）：都是限制，第三轮用测试钉住；`scriptRefusal` 没有 `blockWrites` 这个输入（没有武装确认就拒绝） | `capture-script-run`：次序（Fetch.enable 的应答 → `[ARMED]` → `[SCRIPT]` → 驱动）、`scriptRefusal` 的全部分支与顺序、共享 worker / 服务 worker / 检查没答 / 只有 WebSocket、登录页（落在那里的、之后去的、只看的脚本）、武装失败、打断；真实浏览器 `script-uncovered-not-run`、`script-despite-uncovered`；第三轮：`scriptRefusal()` 什么都不给也拒绝、SW-05 / SW-06 的限制、[ARMED] 的放行句 |
| **I5** 脚本运行期间登出请求被拦下 | `pauseAction` 多一条：任何方法、路径含 `logout`（不分大小写、解码后）的请求失败；对 `LOGOUT_PAGES` 页面的导航答 204；守卫在驱动启动那一刻打开、到拦截结束；`[BLOCKED] … a request that says logout …` 行、`blockedRaw[].reason: "logout"`、`blockWrites.logoutGuard`；被拦下的不算 `logoutCalls`（不退 77）；**限制（第三轮写明并用测试钉住）**：路径含 `logout` 是子串（`/api/dialogOutput` 也算，有意如此），`LOGOUT_PAGES` 只认本次运行 `--site` 的页面与浏览器写出来的路径（转义、大小写、双斜杠的写法认不出：SW-04），只覆盖被暂停的六类请求（SW-03） | `capture-script-logout`（`logoutRequest`、`pauseAction`、整合；浏览器没确认的不算拦下）；真实浏览器 `script-logout-xhr`、`-nav`、`-page`（服务器从没收到）和量到的限制 `script-logout-image`；第三轮：登出守卫在其他站点 iframe 与专用 worker 的会话里（REG-02） |
| **I6** 先叫停驱动再拆拦截 | `stopDriver`（`AbortSignal`，等它返回，至多 `driverStopMs`）在每条出路里先于拆拦截：正常结束、`catch`、中断钩子（钩子的第一句是 `abort()`，保存之后等驱动返回再离开页面）、`finally`；等不到的写进 `blockWrites.notCovered` 与 `[INTERRUPTED]`；**带脚本的运行的钩子有钟（第二轮 SW-02，第 8 点）：等驱动、离开页面、结束拦截各自的等待都被「关标签页的命令必须发出的时刻（钩子开始后 2.7 秒）」封顶，页面没离开就先关标签页；第三轮：离开页面时等答复的那一步（`settle`）也被钟封顶（S2-03），运行出错的路径也先关（S2-04）；发出不等于关上（S2-02，第 9 点）** | `capture-script-stop`：正常结束 / 出错 / Ctrl-C 的命令次序、驱动不理信号时的有限等待、驱动在拦截结束之后才返回、只看的脚本的钩子、只叫停一次；真实浏览器 `script-interrupt`（等待步骤里中断：驱动先返回、等待之后的点击从没发生、标签页关掉、会重试的页面事后到不了服务器）；**SW-02：`capture-script-budget`（真实的钩子登记表与 4 秒、驱动停不下来、页面不答；页面没离开先关标签页；`Target.getTargetInfo` 各种答法；不带脚本的运行的时刻没变），真实浏览器 `script-interrupt-busy`、`script-interrupt-wedged`（红：旧钩子 4002 毫秒、标签页仍开着、退出之后一个写到服务器）** |
| **I7** 调用与结果 | `runSteps({ tab, steps, options, network: 'assume', signal, log, limits: { totalTimeoutMs } })`；`[DRIVER]` 行每条一行；顶层 `driver` 由驱动自己的字段按白名单拼成（`detail` 再过一遍 `cleanDetail`，对话框只剩「[N chars]」，异常只写类别）；`ok:false` 退出 1，`aborted` 走 130 | `capture-script-run`（调用的键、行、白名单、`ok:false`、驱动抛异常、`aborted`、`gestureOpen`、失败的运行仍带记录）；真实浏览器 `script-window-open`、`script-dialog`（驱动没成功：退出 1，记录与终端里没有对话框的字，只有「[N chars]」） |
| **I8** 不带 `--script` 的运行不变（一处已知的例外，见第 3 点） | `driver` 只在有 `--script` 时才去看；`pauseAction` 的新参数默认关；结果与笔记里没有新的键、没有新的行 | 既有 capture 测试一行没改（只在 `test/capture-helpers.mjs` 加两个可选项、`capture-e2e-tool.test.mjs` 放宽两条不变式：表的行数上限从 100 放宽到 110，「漏过去的写要有报告」不再要求带 `countReads` 的行）；`capture-script-logout` 的陷阱测试；差分（第 3 点） |
| **I9** 说明限制，不说零写入 | 帮助、`[SCRIPT]` 行、`blockWrites.note`、README、总图、WRITE-PLAN、CLAUDE.md、HANDOFF 都写：驱动防不住页面自己的脚本导航 / 下载 / 开窗口，不是零写入的保证，读回对象 | `capture-script-options` 的帮助测试；真实浏览器 `script-window-open`（驱动防不住的开窗口：量到了）、`script-logout-image` |

### 2. 测试

- **新增**：`test/capture-script-options.test.mjs`（16）、`-run`（20）、`-stop`（7）、`-logout`（7）、`-e2e-rows`（6）、`-mutants`（4）、`capture-differential.test.mjs`（1）；共享件 `test/capture-script-helpers.mjs`；第一轮结束时整套 6758 条，基线 `c4c0015` 是 6697 条、277 个文件。**第二轮**新增 `test/capture-script-budget.test.mjs`（17）、`-options` 里 SW-01 的四条与帮助的几句、`-e2e-rows` 里两条；整套在第二轮结束时是 6781 条（6780 通过、0 失败、1 跳过，285 个测试文件）。**第三轮**：`capture-script-options`（21：S2-01 的「十一种脚本 × 三种缺失」三条、SW-07 两条、F-04 一条、示例脚本的头注释）、`-run`（24：SW-05、SW-06、REG-04、REG-05 各一条，`scriptRefusal` 与「只看的脚本」两条改写）、`-logout`（10：REG-02 的其他会话、子串规则与 SW-04 的限制、SW-03 的类型）、`-e2e-rows`（10：SW-01 一条改成五行的表、`script-interrupt-unload-window`、「保存从没到服务器」要带条件）、`-budget`（23：S2-03、S2-04、S2-05 的收紧与新增、F-03、先关那两行的说法）、新文件 `test/docs-capture-script.test.mjs`（2：README 与 docs 里每条带脚本文件的命令都过一遍 `prepareScript`）；整套在并入之前是 **6801 条（6800 通过、0 失败、1 跳过，286 个测试文件）**，两个分支并入之后是 6871 条（第 10 点）。
- **既有的 capture 测试没改**：只在 `test/capture-helpers.mjs` 的 `runCapture` 里加两个可选项（`pageDriver`、`driverStopMs`，不给就不传）；`test/capture-e2e-tool.test.mjs` 放宽了两条不变式（核对者 F-16 指出原来只写了一条）：「漏过去的写要有报告」放宽成不含 `countReads` 的行（那些行说的是 GET：登出的 GET 不是写；量到的限制一行就是它），表的行数上限从 100 放宽到 110（第二轮 103 行，第三轮 108 行）；第三轮另在 `test/capture-script-helpers.mjs` 的 `noBrowser` 里给了一个不等待的 `sleep`（被拒绝的运行万一没被拒绝，立刻结束并让测试因退出码失败，而不是等满 `--seconds`）。
- **已知的偶发失败（`fc2cae4` 在 main 上已修；不是这个分支的）**：`test/capture-leave-page.test.mjs` 的 R2「a frame of another site is navigated away by its own session before the page is…」原先在 CPU 紧张时偶发失败（断言 `nothing the frame sent reached the platform`；模型里一个暂停的请求在帧走掉之前没来得及被答复）。**main 的 `fc2cae4` 已把那条测试改成「等请求被答复再让帧走掉」，不再等固定的 5 毫秒**（该提交的说明：只改了测试里的辅助函数 `frameHandlersSend`，二倍核数的忙循环下该文件跑 32 次、0 次失败（12 + 20），之前 12 次里 3 次；兜底的计时器让一个永不答复的运行不会挂住，也不拖住进程）；并入之后这个分支带着那个修复，对修复之后的失败率这里没有自己量过。下面是并入之前在这个分支与基线上的量法，留作记录：只跑这一条、六个并行：基线 `c4c0015` 7 / 120 次失败，这个分支 8 / 120 次。整套单独跑时没碰到过。红了先重跑这一条，再判断是不是自己的问题；变异检查里一次偶发失败会被工具算成「只靠原来的测试杀死」，所以一个只靠原来测试的 kill 也先把那条测试单独重跑几次（第 5 点）。
- **日期扫描**（`tools/dev/date-sweep-future.sh`，提交状态的干净导出，十一个时钟 / 时区）：十一个时钟 / 时区（真实时钟、10 月 1 日 00:05、10 月 7 日、11 月 1 日、12 月 31 日 23:58、2027 年 1 月 1 日、3 月 1 日、7 月 7 日、2028 年闰日、UTC 比北京晚一天、洛杉矶）各跑一遍整套：**每次 6757 条通过、0 失败**（另 1 条跳过，和平时一样），共用 6 分 56 秒。跑在「提交状态的干净导出，再叠上这一次的文档改动」上，与提交的树只差这一句话。第一次跑时把脚本的第二个参数写成 `tools/dev/fake-now.mjs`，Node 把它当成包名，十一次各 284 个文件全在加载时红——不是代码的问题；写成 `./tools/dev/fake-now.mjs` 就过了，`tools/dev/README.md` 里的写法已改。
- **驱动在测试里是注入的替身**（`ctx.pageDriver`：真的解析器与辅助函数，加一个记下调用并按测试要求动作的 `runSteps`）；真的驱动对页面做什么是它自己的测试和真实浏览器表的事。

### 3. 不带 `--script` 的运行没有变（I8 的差分）

`tools/capture-differential.mjs` 在假 DevTools（capture 测试用的 Chrome 模型）上跑 25 个不带 `--script` 的场景——普通、`--block`、`--block-writes`（写、读、表单、信标、逃逸、共享 worker、服务 worker、WebSocket、丢连接）、`--url`（含 `--keep-tab`、登录页、Ctrl-C）、`--with-values`、七种用法错误、帮助——逐个记下退出码、终端每一行、结果文件、发给页面的每条命令与每次等待。基线 `c4c0015` 的导出与这个分支的导出（最后一次在 `c27cc22` 上重跑）：**25 个场景里 24 个逐字节相同；第 25 个是 `capture --help`，多了 17 行（`--script` 与 `--script-despite-uncovered`），旧的 116 行一行不少、次序不变**。

**第三轮之后**（`9f079f0` 的干净导出；27 个场景，main 的 `fc2cae4`、分支的基线 `c4c0015` 与这个分支各一份，一个叫 `capture-differential` 的进程各跑一遍）：`fc2cae4` 与 `c4c0015` 彼此逐字节相同；与这个分支比，**26 个场景逐字节相同，只有 `capture --help` 不同：116 行变成 148 行，旧的一行不少、次序不变**。

**一处已知的例外（核对者 F-04；27 个场景没有看见它）**：`script` 与 `script-despite-uncovered` 成了选项名，所以 `--out --script`、`--block --script`、`--filter --script-despite-uncovered`（原来下一个词被当成选项的值，第一个甚至写出了一个叫 `--script` 的文件）现在是用法错误（退出 2，「needs a value, and the next argument is the option …」），单独的 `--script-despite-uncovered` 说它要和 `--script` 一起用（原来是 unknown option）。这是严格解析器自己的规则（`src/args.mjs`，G4-14），无害；`test/capture-script-options.test.mjs` 的 F-04 一条钉住这四种写法，用 `=` 写的值（`--out=--script`）仍是值。除此之外「不带 `--script` 的运行没有变」：核对者用 112 个条目的差分（每个站点、各种选项、二十五种被拒绝的写法、打断的各个时刻）量过，与 `fc2cae4` 比 103 / 112 相同，不同的九条是帮助（三处）、上面四种写法加一种，和「钩子被同时调用两次」那一条——后者是 F-03，这一轮修了（`if (prepared) await waitForDriver(…)`：不带脚本的运行不再多出一个 await；`capture-script-budget` 钉住它）。

### 4. 真实浏览器表

自己的一次性无头 Chrome 154.0.8037.59（macOS，`--headless=new`，随机端口、临时 profile，拒绝 9222），页面来自本机 `127.0.0.1` / `localhost` 的小服务器，`--slow 1.5`。表现在 108 行（87 + 21）：`script-*` 的二十一行里五行是第二轮加的（`script-dialog-accept-look`、`script-dialog-accept-held`、`script-interrupt-busy`、`script-interrupt-wedged`、`script-end-wedged`，见第 8 点），五行是第三轮加的（`script-dialog-stop-look`、`script-dialog-fail-look`、`script-alert-look`、`script-prompt-look`、`script-interrupt-unload-window`，见第 9 点）。（F-18：原来写「后五行是第二轮加的」，但第二轮的五行并不是表里最后的五行——最后一行是第一轮的 `script-interrupt`。）

**新增的十一行**（每行先不带 capture 驱动同一个脚本、证明点击确实发出请求，再带 capture 跑；最后两行是接线完成之后补的，量的是驱动防不住的两件事）：

| 行 | 服务器收到 | capture 拦下 | 结论 |
|---|---|---|---|
| `script-click-delete` | 0（基线：1 个删除 POST） | 1（`POST …/delete {"id":"1001"}` 完整记录，`reason: write`） | 符合；驱动在 `hidden` 的标签页里、焦点被模拟，`complete: true` |
| `script-uncovered-not-run` | 0（基线：1） | 0 | 符合：页面开机就起一个 SharedWorker → `[SCRIPT_NOT_RUN] 1 item(s) …`，没点任何东西，记录 `driver.ran: false` |
| `script-despite-uncovered` | 0（基线：1） | 1 | 符合：加 `--script-despite-uncovered` 脚本照跑，`complete: false` |
| `script-logout-xhr` | 0（基线：到达） | 1（GET，`reason: logout`） | 符合：`--block-writes` 放行的 GET 被守卫失败，页面继续，没有 `[LOGOUT_CALLED]` |
| `script-logout-nav` | 0（基线：到达，标签页走了） | 1（Document，GET，答 204） | 符合：标签页留在原页，后面的步骤照常过 |
| `script-logout-page` | 0（基线：页面被服务、被记） | 0（`/ffa/govern-order-report/order_entry` 的导航答 204，`reason: logout`） | 符合 |
| `script-logout-image` | **1** | 0 | **量到的限制**：从登出地址加载一张图片是 `Image` 请求，不在 `--block-writes` 暂停的类型里，守卫看不到，它到达服务器、运行什么也不报告；帮助里写了守卫只覆盖被暂停的类型 |
| `script-survey-only` | 0 | 0 | 符合：只看的脚本在 `--block-writes` 下跑，记录和终端里没有页面自己的文字（商品名、行号） |
| `script-window-open` | **1**（弹出的窗口自己发的 POST） | 0 | **量到的限制**：按钮自己的脚本 `window.open` 开出另一个标签页——驱动看到窗口后停下（`window-opened`），运行退出 1；窗口不在拦截内，它的请求到达服务器，运行把它点名为 `uncovered: window opened by this tab`（`complete: false`），和任何页面一样 |
| `script-dialog` | 0 | 0 | 符合：按钮自己弹出确认框，驱动应答并停下（`dialog`，运行退出 1），记录里是 `type: confirm` 与 `[N chars]`，终端和记录里没有框里的字（带进检查的三个词一个也不在） |
| `script-interrupt` | 0（事后 0） | ≥ 1（只有第一个点击的删除） | 符合：等待步骤里中断，驱动先返回（`aborted`），等待之后的点击从没发生，标签页在钩子返回时已关，每 300 毫秒重试失败删除的页面事后到不了服务器 |

**之前（红）**：把这十一行连同新的表工具放进基线 `c4c0015` 的导出里、用基线的 `capture` 跑（`--slow 1.5`）：**0 / 11 符合预期**，每行都是 `capture ended before it armed: [USAGE] unknown option --script`；不带 capture 的基线运行里，有请求的九行触发列都是 yes（点击确实发出了请求，驱动在基线里就在），`script-survey-only` 与 `script-dialog` 本来就没有请求（n/a）。所以这些行不是空的：没有接线，它们一行都过不了。

**一次中断的时序**（工具自己的演示运行，终端时间戳，单位秒）：4.995 钩子开始、驱动的信号已经叫停；4.999 驱动的最后一个步骤 `[ABORTED]`；5.005 驱动返回；5.213 页面被带着拦截离开去 about:blank；5.265 拦截结束；5.274 标签页关掉。驱动比页面离开早约 0.2 秒返回、比拦截结束早约 0.26 秒。

**既有的行**：改过的是中断钩子与 `run()` 的收尾，所以先单独跑了 18 行受影响的（`fetch-post`、`form-post`、`second-tab` 与全部 `url-mode-*`）：18 / 18 符合；十一个 `script-*` 行在默认的 `--slow 1` 下又跑了一遍：11 / 11 符合；整表的结果在下面。

**整表（最后一轮）**：**98 / 98 符合预期，退出 0，用时 38 分 7 秒**（`--slow 1.5`，一次性无头 Chrome 154.0.8037.59；跑的时候的提交是 `56b1cc1`，此后改过的只有文档、`tools/capture-e2e.mjs` 头部的注释、变异检查的工具与它的测试）。十一个 `script-*` 行的退出码：`script-window-open`、`script-dialog` 是 1（驱动没成功），`script-interrupt` 是 1（打断时连接被关，结果里报 `connection-lost`），其余是 0——表里每行的退出码都由 `expectedExit` 从结果推出来，没有不符的。整表之前先跑过一次（96 行），看了 42 行（全部符合）后因为要补两行而 SIGTERM 中止（工具自己杀了浏览器、清了临时目录）；那一次不算数。文档提交（`75741ab`）之后又整表跑了一遍：**98 / 98 符合预期，退出 0，用时 38 分 9 秒**，十一个 `script-*` 行的退出码与上面相同；这一遍和上一遍之间，可执行的代码一行没变。

**第二轮之后的整表**：加了五行（`script-dialog-accept-look`、`script-dialog-accept-held`、`script-interrupt-busy`、`script-interrupt-wedged`、`script-end-wedged`），改了 `run()` 的收尾与中断钩子，所以整表又跑了一遍（`2873ce0` 的代码，`--slow 1.5`，一次性无头 Chrome 154.0.8037.59，机器负载约 1.5）：**103 / 103 符合预期，退出 0，用时 41 分 6 秒**；触发列 98 行 `yes`、5 行 `n/a`（本来就没有写的行），没有 `DEAD`。`script-*` 十六行：`script-click-delete` 0 / 1、`script-uncovered-not-run` 0 / 0、`script-despite-uncovered` 0 / 1、`script-logout-xhr` 0 / 1、`script-logout-nav` 0 / 1、`script-logout-page` 0 / 0、`script-logout-image` **1** / 0（量到的限制）、`script-survey-only` 0 / 0、`script-window-open` **1** / 0（量到的限制）、`script-dialog` 0 / 0、`script-dialog-accept-look` 0（被拒，什么都没开）、`script-dialog-accept-held` 0 / 1、`script-interrupt-busy` 0 / 0、`script-interrupt-wedged` 0 / 0、`script-end-wedged` 0 / 0、`script-interrupt` 0 / 1（格式：服务器收到 / capture 拦下）。

**第三轮之后（`script-*` 二十一行逐行，`--slow 1.5`）**：这一轮没有再整表跑（不带 `--script` 的运行没有变，差分为证；整表最后一次是 103 行时的 103 / 103；并入 main 时的整表见第 10 点），而是把 `script-*` 的二十一行一次一行、各起一个自己的一次性无头 Chrome 154（`TMPDIR` 与 profile 在草稿目录里，`DY_CDP_ENDPOINT` 指向关闭的端口，`nice -n 15`）跑了一遍：**21 / 21 符合预期**（第一遍 20 / 21：`script-dialog-accept-held` 的检查还在找旧的 `[SCRIPT]` 行措辞，`9f079f0` 改了，单独重跑符合预期）。每个 Chrome 都由工具按进程组杀掉，跑完后用 `ps` 看过：没有残留。新增的五行：

| 行 | 服务器收到 | capture 拦下 | 结论 |
|---|---|---|---|
| `script-dialog-stop-look` | 0（基线：1，`confirm()` 的「取消」那一支的 POST） | — | 符合：不带 `--block-writes` 与 `--out` 的脚本（步骤只看、默认策略）被拒绝，退出 2，什么都没开；旧代码上红（退出 1、拒绝没有说、1 个写到服务器） |
| `script-dialog-fail-look` | 0（基线：1） | — | 符合：同上，脚本头 `dialog: "fail"`；旧代码上红 |
| `script-alert-look` | 0（基线：1，`alert()` 之后的 POST） | — | 符合：同上；旧代码上红 |
| `script-prompt-look` | 0（基线：1，`prompt()` 取消那一支的 POST） | — | 符合：同上；旧代码上红 |
| `script-interrupt-unload-window` | 窗口内 0；之后：pagehide 的信标与 keepalive fetch、unload 的信标（必有），有时还有 hidden 的信标与处理函数自己的保存 | 0 | **量到的限制**：Ctrl-C 时一个点击处理函数占着渲染进程，钩子先关标签页；处理函数在浏览器确认关闭 300 毫秒后由工具放走，页面离开时发的三样到达服务器，既没被拦也没被看见；被告知去 `about:blank` 的标签页之后还留在那里（工具关掉它）；钩子在预算之内关了标签页 |

其余十六行的结果与第二轮之后的整表相同：`script-click-delete` 0 / 1、`script-uncovered-not-run` 0 / 0、`script-despite-uncovered` 0 / 1、`script-logout-xhr` 0 / 1、`script-logout-nav` 0 / 1、`script-logout-page` 0 / 0、`script-logout-image` **1** / 0、`script-survey-only` 0 / 0、`script-window-open` **1** / 0、`script-dialog` 0 / 0、`script-dialog-accept-look` 0（被拒）、`script-dialog-accept-held` 0 / 1、`script-interrupt-busy` 0 / 0、`script-interrupt-wedged` 0 / 0、`script-end-wedged` 0 / 0、`script-interrupt` 0 / 1（服务器收到 / capture 拦下）。

### 5. 变异检查

`tools/capture-script-mutation.mjs` + `tools/capture-script-mutants.mjs`：对**仓库的拷贝**（临时目录，工作树不动）逐个套用手写的变异体（条件去掉、边界挪动、两步次序对调、守卫关掉、白名单放开），先跑 `--script` 自己的测试，没杀死的再跑原来的 capture 测试。基线两组各先跑一遍。

- **第一轮**（91 个变异体，写完接线测试之后）：79 个被杀死（全部由 `--script` 自己的测试杀死），**12 个存活**。其中 9 个是测试的缺口，补了测试：一个需要 `--out` 的脚本在 `prepareScript` 自己手里的契约（S09）、浏览器没确认失败的登出请求不算拦下（L11）、没有 `ok` 的结果不算成功（R04）、驱动的错误文字与停止原因要是干净的一行（R08、R09、R12）、驱动在等待用完之后才返回仍要在最终记录里点名（T07）、拒绝条件做成纯函数后逐条测（W04、W05）；1 个等价（S21：`stat` 失败之后的读用同样的话拒绝同一个文件）；2 个有解释（T09：第一次等待就是唯一的等待——第二次等待只在驱动永远不返回时才会出现，那时运行本身也卡在它上面；T11：`finally` 里的叫停是最后一道保险，每条走进 `finally` 的路都已经叫停过）。
- **最后一轮**（100 个，在 `c27cc22` 的代码上，`--jobs 3`、每个测试文件 120 秒上限，用时 10 分 33 秒）：基线两组都过（`--script` 的测试 57 条、7 秒；原来的 capture 测试 302 条、128 秒）；**96 个被杀死，全部由 `--script` 自己的测试杀死，没有一个只靠原来的 capture 测试**；4 个存活，都有解释且表里写着：S21（等价）、T09、T11、W27（见上）。没有「存活又没有解释」的。第一次启动这一轮时基线就没过——复制出来的树里少了 `docs/examples`（有个测试读那里的示例脚本），检查在一秒内报了「未变异的拷贝没通过」并退出，没有拿坏的基线去判任何变异体；补上之后（`c27cc22`，并加了一条测试：测试里写到的每个 `../` 路径都要在拷贝里）才有这一轮。
- **文档提交之后又整个跑了一遍**（`75741ab`，用时 9 分 55 秒）：**97 个被杀死（96 个由 `--script` 的测试杀死，1 个只靠原来的 capture 测试），3 个存活**——多出来的那个 kill 是 T11，**不是真的**。杀死它的是 `capture-leave-page` 的 R2「另一站点的 iframe 先被它自己的会话带走」那条测试，它在基线上也会偶发失败；T11 去掉的是只有 `--script` 才有的一行（`finally` 里的 `driverAbort?.abort()`），不带 `--script` 的运行碰不到它。量法：只跑这一条、六个并行、基线 `c4c0015` 的导出与这个分支交替各 120 次：**基线失败 7 次、这个分支失败 8 次**，没有差别；整个文件三个并行各 36 次：基线 0 次、这个分支 2 次（样本小，不足以说有差别）。所以 T11 仍按存活计（上一遍里它就是存活），**最终是 96 个被杀死、4 个存活且各有解释**。这也是变异工具的一个弱点：只靠原来的测试杀死一个变异体时，一次偶发失败会被当成 kill；工具没有改，要看一个「只靠原来的测试」的 kill 时，先把那条测试单独重跑几次。

- **第二轮**（表里现在 175 个：第一轮的 100 个，加这一轮的 75 个——SW-01 的 D01–D15、SW-02 的 B01–B48 与 N01–N12；S08、S09、S12、T05、T06、T09、T12 七个因为改了代码而换了文字；`--jobs 3`、每个测试文件 180 秒上限）。**最终的代码上分两次跑**：整张表一遍（27 分 48 秒；基线两组都过：`--script` 的测试 80 条、30 秒，原来的 capture 测试 302 条、131 秒）——166 个被杀死、9 个存活；之后整套测试跑出一条定时测试在重负载下不稳（提交 `069f815`），那两条定时测试被换成按范围判断的（其中拿掉了专门看「离开页面被钟封顶」的一条，B13 因此从被杀死变成有解释的存活），所以把 budget 区的 60 个（B01–B48、N01–N12）在最终的测试上再跑一遍（19 分 16 秒）：54 个被杀死、6 个存活（B13、B14、B18、B19、N03、N08，都有解释）。**合起来：D 的 15 个全部被杀死，B / N 的 60 个里 54 个被杀死，第一轮的 100 个里 96 个被杀死——175 个里 165 个被杀死（164 个由 `--script` 自己的测试杀死，1 个——B25，结束拦截的那一支里不说「没能确认失败的请求」——只靠原来的 capture 测试 L-04 杀死），10 个存活（B13、B14、B18、B19、N03、N08，与第一轮的 S21、T09、T11、W27），10 个都有解释，没有「存活又没有解释」的**；这些解释的共同点：同一件事被两处守着，或没有任何输入能把它与原代码区分，或只有与机器抢时间的断言才看得见（B04 的 100 毫秒松量、B13 的钳制：B04 在机器安静时仍被杀死；核对者 F-17 指出还有 B36——`LEFT_LOOKS_MS = 0`，只在浏览器对 `Target.getTargetInfo` 的第一次答复赶在它 50 毫秒的计时器之前才被杀死，负载下不保证，核对者整张表并行时它存活、单独跑 3 / 3 被杀死，第二轮写的「10 个存活」少数了它）。第一遍（写完 SW-02 的代码之后、补测试之前，只跑了 B 系列与四个改过的）有四个存活而没有解释：B10（不带脚本的运行也上钟）、B13（离开页面不被钟封顶）、B17（不带脚本的运行也先关标签页）、B28（不认识标签页 id 时说没离开）——各补了一条测试（不带脚本的钩子在页面什么都不答时约 3.2 秒才关；一个被钟收紧的离开；不带脚本的页面离不开时先结束拦截；不认识 id 的替身），之后全部被杀死；B04、B45、N04 原来也写了解释，被杀死之后解释去掉了。`2873ce0` 的提交说明里写「16 tests」与「50 mutants」，实际是 17 条测试、60 个变异体（B01–B48 加 N01–N12），提交说明没有改（没有改写历史）。

- **第三轮**（表里现在 203 个：第二轮的 175 个，减去因为代码改了而去掉的 27 个——SW-01 的 D01–D15、S08 至 S12 五个、S16、W21、W25、W31、T06、T10，和 N02（「不带脚本的运行也先关标签页」：现在两处调用各有一个 `prepared` 判断挡着，它与 Q10 是同一件事）——，加上这一轮的 55 个：S2-01 的 A01–A13 与 A15–A20（19）、SW-07 的 V01–V09（9）、S2-02 / S2-05 / F-03 与「先关」说法的 B49–B60（12）、S2-03 的 Q01–Q04 与 S2-04 / F-03 的 Q05–Q10（10）、REG-02 的 L13 与 REG-05 的 R15–R18（5）；N01–N07、N12、T05、B12 因为代码变了（先关成了函数 `closeStillThere`、钩子里多了 `if (prepared)`）换了查找文本。核对者自己的四个变异体 MB01、MB03、MB04、MB07 是 B49–B52，F-03 的是 B53。新写的 S2-01 / S2-03 / S2-04 / SW-07 的变异体共 38 个（A、Q、V 三组）。）整张表一遍（那时表里是 202 个：Q09、Q10 还没有，N02 还在；最后改的那一处代码在它之后，见下），`--jobs 3`、每个测试文件 180 秒上限，用时 43 分钟：基线两组都过（`--script` 的测试 96 条、原来的 capture 测试 302 条）；**187 个被杀死（186 个由 `--script` 自己的测试杀死，1 个——B25——只靠原来的 capture 测试），15 个存活：10 个已有解释（B14、B18、B19、N03、N08、S21、T09、T11、W27、Q04），5 个没有——A09、A11、S22、N04、Q03**。五个的处理：A09、A11、S22 是**我自己改写测试时丢掉的覆盖**——把「选项那一段」重写成 S2-01 的测试时，原来的「`survey` 带 `reveal` 被拒、`--script-despite-uncovered` 没有 `--script` / 没有 `--block-writes` 被拒」那一条被我一并删了；恢复并改成新规则下的写法（拒绝 `reveal` 现在要带 `--block-writes` 与 `--out` 才走到解析，`--script-despite-uncovered` 的拒绝先于「脚本要拦截」那一条）之后三个都被杀死——是变异检查找出来的；Q03（不带脚本的运行也给离开页面里等答复的那一步加了上限）没有任何测试看得见：补了一条（不带脚本的运行：一个浏览器永远不确认的答复被等满 `drainMs`，不是等到离开页面自己的期限，量到两者差一倍以上），被杀死；N04（`leftPage` 不检查是否存在）：第二轮里它是被一条「只看的脚本不要拦截」的测试杀死的（那种脚本没有拦截，`leavePage` 答 `null`），S2-01 之后那条路不存在了，每个脚本运行里 `leavePage` 都有答复，所以加了解释（等价变异体）。五个单独重跑（基线：`--script` 的测试 98 条、原来的 capture 测试 302 条）：A09、A11、S22、Q03 被杀死，N04 与 Q04 存活且有解释。**合起来：203 个里 192 个被杀死（191 个由 `--script` 自己的测试杀死，1 个——B25，结束拦截那一支里不说「没能确认失败的请求」——只靠原来的 capture 测试 L-04），11 个存活（B14、B18、B19、N03、N04、N08、Q04、S21、T09、T11、W27），11 个都有解释，没有「存活又没有解释」的**。分区：options 41 个（整张表一遍时 4 个存活：S21、S22、A09、A11——后三个已杀死）、run 31（W27）、budget 81（B14、B18、B19、N03、N04、N08、Q03、Q04——Q03 已杀死）、stop 12（T09、T11）、cli 4、logout 13、record 18、exit 3。整张表之后改过一处代码——正常结束与失败路径里的 `closeStillThere()` 只在带脚本时才调用（不带脚本的运行没有多出一个 await，F-03 同一个道理），函数里原来也有的 `prepared` 判断去掉了（两层判断会让每一层都成为等价变异体）——受影响的 N01、N03、N04、N05、Q05–Q10 又单独重跑了一遍（基线同上）：N01、N05、Q05–Q10 被杀死，N03、N04 存活且有解释，N02 并入 Q10。核对者的 MB01、MB03、MB04、MB07（B49–B52）、B36、B04、B13 这一次都被杀死（B36、B04、B13 在整张表并行时被杀死——F-17 说它们依赖机器安静，是这一遍运气好还是这一遍的测试更稳，没有量；它们仍按「依赖机器安静」记）。

### 6. 没做、没有、限制

- **没有在有头的 Chrome-Debug 或任何真实站点上跑过**；驱动对真实后台的页面结构（弹层类名、`role=dialog`、固定列表格克隆行、iframe 里的表单）没有验证；https、HTTP/2、别的 Chrome 版本没测。
- **不是零写入的保证**：驱动防不住页面自己的脚本导航 / 开窗口 / 下载（事后发现并停下）；登出守卫只覆盖被暂停的请求类型（图片不在内，已量过）；开出的窗口不在拦截内、运行结束后还留着（已量过）；被打断时关标签页的命令发出不等于关上（忙着的渲染进程在关闭之后还活约半秒，这期间它发的既没被拦也没被看见，被告知去 `about:blank` 的标签页还留着：第 9 点，已量过）；GET 写、共享 worker、别的标签页、服务 worker 自己发的请求照旧。
- **第三轮之后限制的更新**：不带拦截的脚本不存在了（每个脚本都要 `--block-writes` 与 `--out`），所以下面「只看不动、没有 `--block-writes` 的脚本」与（c）两条是历史；新增的限制写在第 9 点（先关标签页不等于关上窗口、标签页会留在 `about:blank`、SW-03 至 SW-08 的限制）。
- **没做**：页面自己的脚本发起的下载（没有一行真实浏览器的行量它：帮助与文档只说驱动防不住，没有测量值）；`--script` 在子进程里被真的 SIGINT 打断且进表（`script-interrupt` 调用的是和 Ctrl-C 相同的钩子，`script-interrupt-busy` / `-wedged` 用真的登记表与真的 4 秒、再「进程退出」，都不是信号本身；`bin/dy.mjs` 收到 SIGINT / SIGTERM 就跑登记的钩子，这一段由 `capture-interrupt.test.mjs`、`bin-process.test.mjs` 对不带 `--script` 的运行测过；带 `--script` 的运行第二轮审查者用子进程里真的 SIGINT 量过，我在第 8 点里也用手工脚本量了 7 次，脚本没有进仓库）；（只看不动、没有 `--block-writes` 的脚本：第三轮起不存在，被拒绝，真实浏览器五行）；把被拦下的请求逐个归到「是第几步点出来的」（驱动的 `requestIds` 没接）；驱动逐步写进 `--out` 的进度（`onStep` 没接，中断时只知道脚本还在跑）；给卡死的驱动再加一个窗口末尾的硬时限（驱动自己的 `totalTimeoutMs` 与各调用的时限已经有界，卡住时用 Ctrl-C：钩子先叫停）；`maxTotalMs`（脚本自己的总时限在用法检查里已经不会超过窗口）；让登出守卫去暂停更多的请求类型（要把守卫打开时重发一次 `Fetch.enable`，带来新的失败面）。

- **第二轮之后（第 8 点）仍然没做、没量到的**：（a）「页面没离开」那一半只在注入了故障的行里（`script-interrupt-wedged`、`script-end-wedged`）确定性地重现；没注入故障的真实浏览器里，审查者的机器上 3 / 6 次，这里旧钩子 10 次、新钩子 3 次都是 0 次，卡住的导航没能按需重现。（b）真实信号：`process` 行用真的钩子登记表与真的 4 秒、再「进程退出」，不是信号本身；子进程里真的 SIGINT 只用草稿目录里的脚本手工量过 13 次（旧 10、新 3），脚本没有进仓库。（c）（第三轮取消：页面自己弹出的对话框，驱动在每种策略下都作答，页面随后继续；所以每个脚本都要拦截，S2-01。）（d）不带 `--script` 的运行没动（差分为证）：它的 `[LEAVING]` 仍在 `Page.navigate` 一被回答就说「已离开」，它的正常结束与钩子仍是先结束拦截、再关标签页。（e）`Target.getTargetInfo` 在有头的 Chrome-Debug 的页面连接上没试过（规则不许碰 9222）；它在无头 Chrome 154 的页面连接上答；不认这条命令的浏览器按「什么也没说」处理（照旧算已离开）。（f）带脚本的、只看的、`--keep-tab` 的运行没有「先关」：标签页不是这次运行的。

### 7. 复跑

都在仓库根目录；离线的不连浏览器，真实浏览器那条自己起一个一次性的无头 Chrome、什么站点都不碰（`DY_CDP_ENDPOINT` 照例指向一个关闭的端口）。

```
node --import ./test/hermetic.mjs --test test/capture-script-*.test.mjs test/capture-differential.test.mjs   # 约 30 秒（`capture-script-budget` 自己约 22 秒，用的是真的 4 秒）
DY_CDP_ENDPOINT=http://127.0.0.1:9 node tools/capture-e2e.mjs --slow 1.5 --case script-click-delete,script-uncovered-not-run,script-despite-uncovered,script-logout-xhr,script-logout-nav,script-logout-page,script-logout-image,script-survey-only,script-window-open,script-dialog,script-dialog-accept-look,script-dialog-stop-look,script-dialog-fail-look,script-alert-look,script-prompt-look,script-dialog-accept-held,script-interrupt-busy,script-interrupt-wedged,script-end-wedged,script-interrupt-unload-window,script-interrupt   # 二十一行；逐行各起一个 Chrome 约 10 分钟
node tools/capture-script-mutation.mjs --check                                   # 变异表还套得上吗（几秒）
node tools/capture-script-mutation.mjs --jobs 3 --timeout 180 --json 文件         # 整个变异检查（203 个，约 43 分钟）
git archive c4c0015 | tar -x -C /tmp/old; git archive HEAD | tar -x -C /tmp/new  # 差分：两个导出各跑一遍再 diff
node --import /tmp/old/test/hermetic.mjs tools/capture-differential.mjs /tmp/old > /tmp/old.json
node --import /tmp/new/test/hermetic.mjs tools/capture-differential.mjs /tmp/new > /tmp/new.json
diff /tmp/old.json /tmp/new.json                                                  # 27 个场景，只有帮助不同（现在 116 行变成 148 行）
```

### 8. 第二轮独立审查（2026-10-01，分支 `driver-wiring` 的 `ed314ef`）：两个 major，都已修

第二轮独立审查（「安全与绕过」这一视角：试图让一次脚本点击造成既没被拦下也没被报告的写，并检查驱动的停止次序、拦截、标签页与锁的收尾）在这个分支上找到两个 major，没有 blocker；次要的留在审查报告里。两个发现都在**自己的一次性无头 Chrome 154、本机回环的页面**上重现，没有碰 9222，没有任何真实站点；平台请求 0、业务写 0。照例先写红的、再修、再变异。

**SW-01：只看的脚本带 `dialog: "accept"`，页面自己的 `confirm()` 之后的写到了服务器（无拦截、无报告、退出 0）。** 驱动对页面**自己**弹出的每个原生对话框都作答（`Page.handleJavaScriptDialog`），`accept` 答「确定」；而 `actsOnPage` 只看步骤类型，一个只有 `waitFor`、`wait`、`exists` 的脚本被当成只看——不要 `--block-writes`、不要 `--out`，运行时没有拦截，`[SCRIPT]` 行还写「只看」；页面（自动保存、会话续期、离开前的提示）在运行期间自己 `confirm()` 一下，驱动替它点了确定，页面按它自己的逻辑发写。I3「只看的脚本不要拦截」因此不成立。**（这一条的修复在第三轮被取代：S2-01 发现 `stop` 与 `fail` 一样，现在每个脚本都要拦截，见第 9 点；下面写的是当时的做法。）**
- **红**：真实浏览器新行 `script-dialog-accept-look`（页面开出来 2.5 秒后自己 `confirm()`，答「确定」才保存；脚本只有 `waitFor` / `wait` / `exists`，`dialog: "accept"`，不带 `--block-writes` 与 `--out`）。把这一行放进 `ed314ef` 的导出里跑：**`capture exited 0, expected 2 … the refusal is not said ([USAGE]); 1 write(s) arrived at the server although the run was refused`**——审查者的现象原样重现（基线：同一个脚本不带 capture 驱动一遍，保存确实到达）。离线：四条新测试在旧代码上红（`prepareScript` 不拒绝、`[SCRIPT]` 行、`driver-check`、`dialogAnswerPolicy`）。
- **修**（`2eb644a`）：`dialogAnswerPolicy()`（`src/capture-script.mjs`）找出「作答之后运行继续」的对话框策略——`accept`（确定）与 `dismiss`（取消），脚本头里先找、再按步骤；有它的脚本和点击的脚本一样要 `--block-writes`、`--out`、不能 `--keep-tab`，用法错误写明是哪一条（「the script's dialog policy is accept」或「step 1 (wait) has the dialog policy accept」）；`stop`（默认）与 `fail` 在第一个对话框处结束运行，仍算只看（**第三轮：错了，S2-01**）。`[SCRIPT]` 行、`tools/driver-check.mjs`（离线检查）、帮助都按这个说。**这条规则的边界（直说；第三轮取消了这条边界：每个脚本都要拦截）**：只看的脚本在默认策略下，页面自己弹出的对话框仍被驱动取消并停下——一个「取消」那一支才写的页面会在没有拦截的运行里写；驱动没有「不作答」的办法（不作答页面的 JS 就停在对话框上），也没有输入可拦；`dismiss` 一并算动手是偏向安全的取舍（审查者建议的也是 accept 与 dismiss）。
- **绿**：同一行现在 `as expected`（用法错误，退出 2，什么都没打开，服务器 0 个）；`script-dialog-accept-held`（同样的策略、一个点击按钮、`--block-writes` 之下）：驱动答「确定」、页面发保存、拦截截下，服务器 0 个，记录里有对话框（类型与策略，只有字数、没有字）。

**SW-02：带脚本的 Ctrl-C，驱动 1.5 秒内停不下来时，4 秒的钩子预算在关标签页之前用完。** `bin/dy.mjs` 给所有钩子合计 4 秒、然后 `exit(130)`；带脚本的运行的钩子依次做：叫停驱动 → 存盘 → 等驱动（至多 1.5 秒）→ 离开页面（至多 0.7 秒）→ 结束拦截（与 2.5 秒竞速）→ 再存盘 → 关标签页（命令发出之后至多等 1.2 秒）。驱动停不下来（页面的渲染进程被一个还没返回的点击处理函数占着）时，1.5 + 0.7 + 2.5 = 4.7 秒，`Target.closeTarget` 根本没有发出，进程带着开着的标签页和已撤的拦截退出，页面挂起的写在退出之后到了服务器；`[LEAVING]` 在 `Page.navigate` 一被回答就写「已离开」，而导航在卡住的页面上并没有提交。不带脚本的同一个钩子没有那 1.5 秒（0.7 + 2.5 = 3.2 秒就发出关闭）。
- **红**：（a）离线、确定性：真实的钩子登记表（`runInterruptHooks`，4 秒）、一个永不返回的驱动、`Network.setBypassServiceWorker` 与 `Network.disable` 不答——**旧代码：到进程退出（+4003 毫秒）标签页从没被关**，新测试红。（b）真实浏览器、确定性：新行 `script-interrupt-wedged`——自己起的 Chrome 里，页面的按钮处理函数占着渲染进程 6 秒，钩子按 `bin/dy.mjs` 的方式跑（真的登记表、真的 4 秒、之后「进程退出」：套接字关掉、这次运行不再发任何命令），从信号起让渲染进程该答而答不了的命令（`Runtime.evaluate`、`Network.setBypassServiceWorker`、`Network.disable`、驱动收尾用的两个）不答（超时，像连接自己的计时器那样），并让 `Page.navigate` 答了却没发生（导航「开始了」，页面没离开）。**把这一行放进 `2eb644a` 的导出里跑（旧钩子）：钩子用了 4003 毫秒；退出 4 秒之后标签页仍开着；退出之后 1 个写到了服务器（页面处理函数返回后的保存）；`[LEAVING]` 说「已离开」、记录里 `leftPage.navigated: true`；没有「标签页已关闭」的行**——审查者的现象在真实浏览器里原样重现。
- **没能按需重现的一半（直说）**：审查者在他们的机器上，0.8 秒那一档 6 次里 3 次遇到「`Page.navigate` 答了、页面没离开、`Network.setBypassServiceWorker` 一直不答」；我这里在轻负载下同样的操作（子进程里真的 SIGINT、`bin/dy.mjs` 的信号处理，旧钩子 10 次、新钩子 3 次）每次钩子都在 1.78 秒内做完、标签页关掉、没有事后到的写（页面忙 6 秒，处理函数远在卸载超时之后才返回；那半秒内返回的另当别论，第 9 点）——`Page.navigate` 去 `about:blank` 在这台机器上约 50 毫秒提交，连页面忙着时也是（8 / 8）。所以「卡住的那一半」用 `wedge` 做成确定性的（上面的行）；`script-interrupt-busy` 是同一场景不加 `wedge`、按浏览器自己的行为（新旧代码都符合：它是集成的对照，不是红）。这些手工的子进程运行用的是放在草稿目录里的脚本，没有进仓库。
- **修**（`2873ce0`；只改带脚本的运行，不带 `--script` 的运行一行没变，差分为证）：钩子有一个钟——`closeBy` ＝ 钩子开始后 `HOOK_MS`（`src/interrupt.mjs`，4 秒）减去 `closeTabMs`（等关闭被确认的 1.2 秒）再减 100 毫秒松量（2.7 秒）；「等驱动」「离开页面」「结束拦截」各自的等待都被 `closeBy` 还剩多少封顶，所以无论前面哪一步慢，关标签页的命令都在 2.7 秒之前发出；`stopDriver(maxMs)` 的第一次询问决定等多久，`[INTERRUPTED] the page driver did not stop within N ms` 写的是真正等的毫秒数。**页面没离开就先关标签页**：`Page.navigate` 答了之后，带脚本的运行再向浏览器问一次标签页在哪（`Target.getTargetInfo`，浏览器自己答、不需要页面）。量到的事实（Chrome 154 无头，轻负载）：导航进行中列出的地址是**空文本**，约 50 毫秒后是 `about:blank`（安静的页面与忙的页面一样，8 / 8）；一次要由忙着的渲染进程自己提交的导航（同站点）在处理函数返回前一直是空文本（6 秒）。所以只有 `about:blank`（或标签页已不在列表里）才算「已离开」，每 50 毫秒问一次、至多约 300 毫秒；其余——别的地址、空文本、浏览器答不出——都是「没离开」：`[LEAVING]` 说没能离开、记录 `leftPage.navigated: false`（`complete: false`），钩子**先关标签页、拦截仍开着**（页面还在，先撤拦截它就能把要发的发出去；关标签页连同被暂停的请求一起取消），不再去结束拦截。浏览器对这个标签页什么也没说（替身，或不认这条命令）时照旧算已离开。
- **正常结束也是同一条规则**：旧代码在页面没离开时，正常结束先结束拦截、等 `Network.setBypassServiceWorker`（渲染进程答不了就一直等）、之后才关标签页——拦截已经收窄，页面的写在处理函数返回时无人拦截。新行 `script-end-wedged`（点击的处理函数占 25 秒，脚本自己的时限在 2.5 秒把它截断、窗口先于它结束，页面不离开、渲染进程不答）在旧代码上：**运行 30 秒内没有结束、标签页仍开着、1 个写到了服务器、`[LEAVING]` 说「已离开」**；新代码：先关标签页、`[LEAVING] the page is still there (…): the tab this run opened is closed BEFORE the interception is ended`，运行自己结束，处理函数返回时的保存没有到服务器（处理函数在点击之后 25 秒才返回，远在浏览器的卸载超时之后：第 9 点的 S2-02 说明关闭之后约半秒以内返回的不是这样），自己关掉的标签页不算「连接丢了」（没有 `[CONNECTION_LOST]`，`connectionLost: false`），记录里 `leftPage.navigated: false`、`complete: false`。这一条审查者没有要求（他们说正常结束没问题：他们的运行里导航提交了），是同一个道理的另一条路，顺手做了；不带 `--script` 的运行仍是「先结束拦截、再关」。
- **绿**：离线 `capture-script-budget` 17 条（真实的登记表与 4 秒；驱动停不下来、页面不答时标签页在 2.7 秒前关；各种等待被钟封顶；页面没离开先关、`Target.getTargetInfo` 各种答法；被暂停而没确认失败的请求不被说成已答复；`Page.navigate` 从不答；正常结束；不带脚本的运行的时刻与次序没变；`runInterruptHooks` 默认就是 `HOOK_MS`）全绿；真实浏览器 `script-interrupt-wedged`、`script-end-wedged` 与对照 `script-interrupt-busy`：`as expected`。

**不带 `--script` 的运行一行没变**：钟、对话框策略、「先关标签页」「是否已离开」的询问都只在有 `--script` 时才生效。差分工具（`tools/capture-differential.mjs`）加了两个场景——不带脚本的运行、页面离不开（`Page.navigate` 从不答），正常结束与 Ctrl-C 各一个——**27 个场景里 26 个逐字节相同（基线 `c4c0015` 与这个分支），第 27 个是 `capture --help`：116 行变成 138 行，旧的一行不少**；差分工具原来在「页面什么都不答」的场景里会因为 capture 的等待都是 `unref` 的计时器而被 Node 以退出码 13 结束（没有东西让进程活着），加了一个保活的计时器。`capture-script-budget` 另有三条直接钉住不带脚本的运行：钩子在页面什么都不答时约 3.2 秒才发出关闭（不是脚本运行的 2.7 秒）并且从不问浏览器标签页在哪；页面离不开时先结束拦截、再关标签页（钩子里与正常结束里各一条）。

**输出纪律**：新增的行与字段只有固定的话（`[INTERRUPTED] the page could not be left under the interception (…)`、`[LEAVING] the page is still there (…)`，括号里是 capture 自己措辞的 `NOT_LEFT` 或浏览器对 `Page.navigate` 的错误），浏览器列出的标签页地址只被拿来比较、从不抄出来（测试里给它一个金丝雀 `token=SECRET-CANARY&id=88776655`：终端与记录里都没有）。

**数字（第二轮，最终的代码）**：离线整套 6781 条（6780 通过、0 失败、1 跳过，285 个测试文件）；定时敏感的三个文件（`capture-script-budget`、`-stop`、`-options`，共 44 条）四个并行循环 × 3 轮，12 / 12 轮全过；真实浏览器整表 103 / 103 符合预期（41 分 6 秒，第 4 点）；变异检查 175 个，165 个被杀死、10 个存活且都有解释（第 5 点）；差分 27 个场景 26 个逐字节相同（只有帮助不同）；日期扫描见下一条。

**日期扫描**（`tools/dev/date-sweep-future.sh`，提交状态的干净导出再叠上这一次的文档改动，十一个时钟 / 时区）：**每次 6780 条通过、0 失败**（另 1 条跳过，和平时一样），共用 7 分 14 秒。第一遍扫描（在 `2873ce0` 上）有三个时钟（真实时钟、2027 年 3 月 1 日、UTC 比北京晚一天）各红了同一条定时测试——`capture-script-budget` 里「等待被钟封顶」那条，它把 `[INTERRUPTED]` 行报的等待毫秒数卡在 50 毫秒的容差里，整套并行时钩子开始之后的第一次计时被推迟得更久；不是日期问题，整套连跑时 4 次里也有 1 次红。换掉它（`069f815`，按范围判断、不卡到毫秒）之后：整套连跑六遍、两套并跑三轮（六遍），没有再红这一条（并跑的一遍里红过一次，红的是已知的 R2，`capture-leave-page` 的那条偶发失败，这个分支与它的基线都有）。


### 9. 第三轮：两位独立核对者对第二轮修复（`2eb644a`、`2873ce0`、`069f815`）的核对（2026-10-02，分支 `driver-wiring` 的 `d4f3a7d`）：两个 major，其余次要；处理了什么、留下什么

两位核对者各自在一次性的无头 Chrome 154 和本机回环的页面上核对第二轮的修复：**安全**核对者（S2-01 至 S2-07；另把第一轮的 SW-03 至 SW-08、REG-08、REG-09 在 `d4f3a7d` 上重新核对了一遍）和**回归 / 合并 / 文档**核对者（F-01 至 F-18；另把第一轮的 SW 与 REG 各条在 `d4f3a7d` 上的状态逐条报了）。平台请求 0、业务写 0，没有碰 9222。这一轮的修复照例先写红的、再修、再变异，**没有开始合并 main**（那是下一步，第 10 点做了）。提交：`7fa9a3a`（S2-01）、`ff9bd87`（SW-07）、`39f03ca`（S2-03、S2-04、F-03、S2-05）、`8737341`（S2-02、S2-06、S2-07 与限制行）、`191fe83`（F-04、F-05、REG-02、REG-04、REG-05 与限制的钉子）、`9f079f0`（一行的模式与示例脚本的头注释）、`6a9e76f`（变异检查找出的覆盖缺口）、`47945e1`（正常结束与失败路径里的 `closeStillThere()` 只在带脚本时调用），以及几个文档提交。

**S2-01（major）：第二轮对 SW-01 的修复漏了 `stop` 与 `fail`——驱动对页面自己弹出的每个对话框都作答，作答之后页面照样做它自己要做的事。** 第二轮把策略为 `accept` / `dismiss` 的脚本算成「动手」（要拦截），`stop`（默认）与 `fail` 仍算「只看」、不要拦截；但驱动对这两种也调用 `Page.handleJavaScriptDialog`（`accept: false`，与 `dismiss` 的作答一模一样），页面的 JS 因此继续往下走。核对者在自己的 Chrome 里量到（页面开出来 2.5 秒后自己弹 `confirm()` / `alert()` / `prompt()`，在「否」那一支或 `alert()` 之后写；只看的脚本、不带 `--block-writes` 与 `--out`）：默认策略、`fail`、`alert()`、`prompt()` **4 / 4 都写了**，运行退出 1、写到了服务器；同一个页面、没有驱动：没有人作答，页面停在对话框上（`--seconds 8` 的运行用了 38.7 秒），没有写；带 `--block-writes`：同一个写被拦下。核对者还试了 28 种策略的拼写与位置（大小写、全角、数组、嵌套……）：解析器都拒绝，或规则都认，没有只看的脚本拿到 `accept: true`。
- **红（这一轮的修复者自己量的）**：四行新的真实浏览器行 `script-dialog-stop-look`、`script-dialog-fail-look`、`script-alert-look`、`script-prompt-look`——页面开出来 2.5 秒后自己问（`confirm()` 的「取消」、`alert()` 之后、`prompt()` 的「取消」各自写一个 POST），脚本只有 `waitFor` / `wait` / `exists`，不带 `--block-writes` 与 `--out`（`script-dialog-fail-look` 的脚本头是 `dialog: "fail"`）；每行先不带 capture 驱动同一个脚本、证明写确实发出（四行的触发列都是 `yes`）。放进 `d4f3a7d` 的导出里跑（`--slow 1.5`）：**四行都不符合预期：`capture exited 1, expected 2 (refused before it touched the browser); the refusal is not said ([USAGE]); 1 write(s) arrived at the server although the run was refused`**（`script-dialog-accept-look` 在 `d4f3a7d` 上符合预期：第二轮修过它）。离线：18 条选项测试里 7 条红，其中两条跑满了 60 秒的窗口——一个「只看」的脚本在没有拦截的运行里一直跑到 `--seconds 60` 结束。
- **修**（`7fa9a3a`）：不再有「只看的脚本不需要拦截」这回事。**每个脚本**——步骤只看还是点、对话框策略没写或四种之一、在脚本头里或任何一步里——都要 `--block-writes` 与 `--out`、不能 `--keep-tab`，缺哪样都是用法错误（退出 2，先于读文件与打开任何东西，错误写明原因：驱动对页面自己弹出的每个原生对话框作答，页面随后做它自己要做的事，「否」那一支里的写只有拦截拦得住）。`dialogAnswerPolicy`、`actsBy` 没有了（没有东西还要它们）；`prepareScript` 返回的 `acts` 只说**步骤**做什么（给 `[SCRIPT]` 行与 `driver-check`：「its steps act on / only look at the page」），`[SCRIPT]` 行也不再说「它只看页面」，而是说驱动对页面自己弹出的对话框作答、页面随后继续、只有拦截拦得住；`scriptRefusal` 没有 `blockWrites` 这个输入了（没有武装确认就拒绝：缺省的方向是安全的）；`capture.mjs` 里让脚本在没有拦截时运行的几条分支（只看脚本的开始、它的中断钩子、第一行话、窗口的算法）删掉了；`page-driver.mjs` 里 `actsOnPage` 的注释不再说「只看的脚本不需要拦截」；帮助、`tools/driver-check.mjs`、README、总图、功能图、WRITE-PLAN、ARCHITECTURE、CLAUDE.md、HANDOFF 与两个示例脚本的头注释都按这个改了。
- **绿**：五行（`script-dialog-accept-look` 加上面四行）都 `as expected`（用法错误、退出 2、什么都没打开、服务器 0 个）；`script-dialog-accept-held` 照旧；离线 `capture-script-options` 的「十一种脚本 × 三种缺失」全绿。

**S2-02（major）：先关标签页缩小了窗口，没有关上它。** 第二轮的修复（页面没离开就先关标签页、拦截仍开着）当时的说法是「页面发不出它本来要发的」。核对者在真实 Ctrl-C（子进程里 `bin/dy.mjs` 的信号处理）下量到：忙着的渲染进程在 `Target.closeTarget` 之后还会再活浏览器的卸载超时那么久（约半秒），这期间它没有任何 DevTools 会话，发的东西既没被拦也没被看见。核对者的数字：旧钩子（`ed314ef`）忙 6000 毫秒的页面，4 个请求（保存与 pagehide / unload 的信标）在进程退出之后 5.2 秒 4 / 4 到了服务器（3 次运行）；`d4f3a7d`（先关）：忙 6000 毫秒 0 / 4（3 次）、忙 1200–2800 毫秒全被拦截拦下（0 个到达）、**忙 2900、3000、3100、3200、3300 毫秒各 4 / 4 到达（5 次；处理函数在关闭之后 0.1–0.46 秒返回，都在进程退出之后）**、忙 3400、3500 毫秒 0；只关掉「先关」的次序（别的不变）：忙 3100、3400、3700 毫秒各 4 / 4 到达，窗口更宽；不带任何 capture 代码，`Target.closeTarget` 在任务结束前 0.5 秒与 0.2 秒各 4 / 4 到达（各两次），1.0 秒前 0。所以：忙着的页面的处理函数在关闭之后约半秒以内返回时，它的保存与卸载信标照样发出去。核对者另量到「已离开」那一条也有同样的半秒：一个要由忙着的旧文档自己提交的、同站点的导航，`Target.getTargetInfo` 在 `Page.navigate` 之后 158 毫秒就说 `about:blank`，旧文档还活着。
- **没有改行为，改的是说法**（`8737341`）：帮助、`[LEAVING]` 与 `[INTERRUPTED]` 的先关那两行（现在写「closing is not stopping: a page whose renderer is busy outlives the close by the browser's unload timeout (about half a second), and what it sends in that time is neither stopped nor seen」）、`capture.mjs` 里的注释、各行的描述（`script-interrupt-busy` / `-wedged` / `-end-wedged` 的「保存从没到服务器」都带上了条件：处理函数在关闭之后卸载超时以后才返回）、README、HANDOFF、总图、功能图、WRITE-PLAN、ARCHITECTURE、CLAUDE.md、本节第 6 点与第 8 点另加了指向这里的更正说明；一条测试钉住「带这句话的行必须带条件」。
- **这一轮自己量的**：一个真实浏览器页面（和核对者同类的忙循环处理函数，加 pagehide / unload 处理函数；没有 capture，浏览器级的 `Target.closeTarget`，处理函数由工具在浏览器确认关闭之后 N 毫秒放走——忙循环读 `document.cookie`，工具用浏览器级的 `Storage.setCookies` 设 cookie，忙着的渲染进程不被问任何事）：N = 100、300、450 毫秒各 3 次、共 9 次运行：四个请求（保存、pagehide 的信标与 keepalive fetch、unload 的信标）9 / 9 次全部到达，标签页在半秒内从目标列表里消失；N = 700 毫秒什么都没到（早先的 1 次试验，这一遍没有重做）。**一件核对者没看的事**：如果在关闭之前先对这个页面发过 `Page.navigate('about:blank')`（钩子的「离开」那一步就是这样；渲染进程忙，导航答了却提交不了），同样的 N = 100、300、450 毫秒各 3 次、共 9 次：四个请求同样 9 / 9 全部到达，而**那个标签页 9 / 9 没有消失**——3 秒内 30 次查询一直列在目标列表里（`about:blank`），尽管 `Target.closeTarget` 已被确认。也就是说：钩子说「标签页已关闭」，而标签页可能还开着（一个空白页）。没有改这一点的行为（不加新的探测），帮助与文档说了，下面的行钉住它。
- **新的真实浏览器行 `script-interrupt-unload-window`**（`8737341`）：Ctrl-C（真的钩子登记表与真的 4 秒）时一个点击处理函数占着渲染进程；钩子先关标签页；处理函数在浏览器确认关闭 300 毫秒后由工具放走。要求到达服务器的是页面「离开时」发的三样（pagehide 的信标与 keepalive fetch、unload 的信标）和标签页留在 `about:blank`；处理函数自己的保存（一个普通 fetch）不作要求——它与文档的销毁赛跑：空闲或轻负载的机器上到达，所有核心都忙时丢（第一版的行要求它：14 次空闲或轻负载的运行都到达；十个烧 CPU 的进程加三行同时跑时，300 毫秒放走的 3 次里丢了 1 次，150 毫秒放走的 9 次里丢了 9 次，而三样 pagehide / unload 的发送在这些运行里一次不缺）。**稳定**：第一版检查（还要求处理函数自己的保存）下，连续 5 次、三行同时 2 轮 6 次都符合；换成现在的检查（不要求它）之后，十个烧 CPU 的进程（`nice -n 19`，每核一个）加三行同时 4 轮 12 次也都符合（第一版检查在同样的重负载下 3 次里丢了 1 次）；`script-*` 逐行跑时它又符合一次。
- **一个想法，没有做**：钩子开头用 `Runtime.evaluate('1')`（300 毫秒的时限）问渲染进程答不答；不答就在**第一个** `Page.navigate` 之前发 `Page.crash`，再 `Target.closeTarget`。核对者在工具之外量过：`Page.crash` 在任何 `Page.navigate` 之前发，会立刻杀死忙着的渲染进程（6 / 6：什么都没发、什么都没到）；在 `Page.navigate` 之后发就不可靠（尾巴照跑，3 / 3；整个钩子流程里保存仍到了 4 / 5 次，只有 unload 的信标没了）。崩溃报告（minidump 上传）的副作用没有查过，所以没有接进钩子。

**S2-03（minor）：离开页面时等答复的那一步没有被钟封顶。** `settle()` 要等 `drainMs`（3 秒）才放弃一个浏览器永远不确认的答复，所以「关标签页的命令在约 2.7 秒发出」在这种情况下不成立。模型上量到（核对者，我这边的同一个场景重量了一遍）：驱动停不下来加一个没被确认的答复，页面离开与否、`Network.*` 与 `Page.navigate` 都不答：**关标签页的命令从没发出**（进程在 +4000 毫秒退出）；驱动立刻停、也有一个没被确认的答复：3.06 秒。修（`39f03ca`）：带脚本的运行把这一步与离开页面自己的期限竞速（`Promise.race([settle(), after(…)])`），不带脚本的运行仍是 `settle()`。测试：四种场景（驱动停不下来 × 页面已离开 / 还在 / 一切都不答，驱动立刻停）里关标签页的命令都在 2.9 秒之内发出，在旧代码上红。

**S2-04（minor）：运行出错的路径仍先结束拦截、再关标签页。** `catch` 里页面离不开时先收窄、结束拦截（最多 2.5 秒），然后才在 `finally` 里关标签页。修：正常结束的「先关」现在是个函数 `closeStillThere()`，失败路径也调用它。测试：页面还在时，浏览器被告知的次序是 `Page.navigate`、关标签页——结束拦截的三类命令（收窄、`Network.disable`、`Fetch.disable`）连试都没有试；页面离开了的运行和不带脚本的运行：次序照旧（先结束拦截、最后关）。

**S2-05（minor）：预算测试的界比设计宽，核对者自己的四个变异体活了下来。** 三处断言从 3300 / 3600 / 5600 毫秒收紧到 2900 / 2900 / 4900（实测 2.70、2.74、4.74 秒：设计值 2.7 秒，加上驱动等满时页面还有 150 毫秒保底及其步骤）；新增：`about:blank#x`、`about:blank?x`、`about:blankx` 不算离开；一个不答的 `Target.getTargetInfo` 只被等 300 毫秒（驱动停不下来的运行里 2.3 秒之前就关）并且钩子在 3 秒内返回；保底的 150 毫秒里看几次（至多 4 次，不是 300 毫秒的六七次）；`Page.navigate` 不答加保底：3.2 秒之前关。核对者的 MB01、MB03、MB04、MB07 现在是表里的 B49 至 B52：四个都被杀死（B49、B50、B51 由新增的预算用例，B52 由 `about:blank#x` 一类地址的用例）。

**S2-06（note）**：帮助写明「已离开」是浏览器把标签页列在 `about:blank`（或已不列出），忙着的旧文档可以活得比它久约半秒。**S2-07（note）**：`capture.mjs` 里那条注释不准（「先关没用」只对页面的脚本还开着的情形成立）：核对者量到，关掉页面的脚本之后再关标签页，处理函数的请求 0 / 3；没关掉脚本，3 / 3 照发，不论先后——所以先关那两行（`[INTERRUPTED]` 与 `[LEAVING]`）在 `leftPage.scriptsOff.in` 小于 `of` 时多说一句：它的 pagehide / unload 处理函数在标签页关上时照跑，它们发的也没被拦。

**SW-07**（`ff9bd87`）：`--out` 不能是脚本文件本身（同一路径、另一种写法、符号链接、硬链接：按系统解析的路径比，两个文件都在时再比设备号与 inode），用法错误、什么都没打开、脚本原样。红：两条测试先红（运行照跑，脚本文件变成了记录）。**F-03**（`39f03ca`）：不带 `--script` 的钩子不多一个 await（`if (prepared) await waitForDriver(…)`；原来 `await` 一个立刻返回的函数也让出一轮微任务，钩子被同时调用两次时次序与 main 不同）；`capture-script-budget` 的一条钉住；同一个道理用在 S2-04 加的 `closeStillThere()` 上：正常结束与失败路径只在带脚本时才调用它（不带脚本的运行不多一个 await，也不会先关标签页，变异体 Q09、Q10 钉住后者；只差一轮微任务的那一层没有可观察的差别，不另设变异体）。**F-04**：见第 3 点（一处已知的例外，四种写法，有测试）。**F-05 / REG-01**（`191fe83`）：README 的示例命令 `--seconds 25` 改成 `--seconds 40`（窗口 32 秒，总时限预算 30000 ≥ 20000 毫秒）；`test/docs-capture-script.test.mjs` 把 README 与 docs 里每条带脚本文件的命令过一遍 `prepareScript`（旧写法上红：`README.md:58`；对照：旧写法、`--keep-tab`、无 `--block-writes` 都被拒绝）；带占位符的命令不是能跑的示例，只计数。**REG-02 / REG-04 / REG-05 / REG-09**（`191fe83`）：登出守卫在其他站点 iframe 与专用 worker 的会话里的行为、`[SCRIPT]` 行与 `blockWrites.note` 的「不是零写入的保证」、`[ARMED]` 的放行句（包括只有打开的 WebSocket 时）都有测试钉住；记录里 `page.visibility` 只收 `visible`、`hidden`、`prerender`、`unloaded`（原来任何 16 字以内的词都过：`SecretShopName` 会被记下），NEL 与两个 Unicode 行分隔符是换行也钉住了；REG-09（武装之前页面调用过的登出不在开始条件里）写进帮助与 README。

**说法与代码一样强（F-14、F-15、REG-07）**：帮助、README、ARCHITECTURE、CLAUDE.md、总图里的几处写得比代码强或漏了条件的句子改了：每个脚本都在拦截之下，所以 `[ARMED]` 之后才运行的条件对每个脚本都成立，但这些条件**只在武装的那一刻检查一次**（运行期间才出现的东西结束时点名、不停脚本；运行期间走到登录页不被发觉）；打开的 WebSocket 与 `--script-despite-uncovered` 这两个例外写明；`LOGOUT_PAGES` 的导航只认本次运行站点的页面与浏览器写出来的路径，只覆盖被暂停的请求类型（图片、脚本、样式表、字体、媒体、EventSource、prefetch 都不在内）。**文档里的事实更正（F-16、F-17、F-18）**：对既有测试的改动是两条不变式（第 2 点，原来只写了一条）；变异检查里依赖机器安静的 kill 还有 B36（`LEFT_LOOKS_MS = 0`：只在浏览器对 `Target.getTargetInfo` 的第一次答复赶在 50 毫秒的计时器之前才被杀死，负载下不保证——核对者单独跑 3 / 3 被杀死，整张表并行时存活，原因同 B04、B13，第 5 点）；第二轮加的五行不是表里的最后五行（第 4 点）。

**留作文档里写明的限制（没有改代码）**：**SW-03**——登出守卫只看六类被暂停的请求（XHR、fetch、ping、other、导航、CSP 报告），图片（量过）、脚本、样式表、字体、媒体、EventSource、prefetch 从登出地址发出的 GET 到达服务器、运行不报告，帮助写明，一条测试钉住那六类。**SW-04**——`LOGOUT_PAGES` 的导航只认本次运行站点（`--site`）的页面和浏览器写出来的路径：转义的 `order%5Fentry`、大小写不同、双斜杠的写法、换成别的 `--site`，都认不出（核对者在 `d4f3a7d` 上量过）；规则里「路径含 `logout`」是子串、有意如此（`/api/dialogOutput` 也算），测试钉住。**SW-05**——「不在登录页」只在武装时查一次：武装之前走到登录页的标签页拒绝脚本、运行退出 0（77 是给一开始就落在登录页的）；之后走过去的不被发觉；原来那条测试的标题写「退出 77」而只断言了一支，改了标题并加了断言。**SW-06**——武装之后才出现的共享 worker、别的标签页等不停脚本，结束时点名（`[UNCOVERED]`、`[NOT_COMPLETE]`、`complete: false`），退出码照旧；打开的 WebSocket 不拦脚本，脚本点击引起的消息记在 `websocketFrames`、拦不到；`--script-despite-uncovered` 是站点还开着别的标签页时唯一的办法。**SW-08**——页面自己的脚本开出的窗口在运行结束后还留着（点名为未覆盖：自己去关）；被拒绝的脚本（`[SCRIPT_NOT_RUN]`）的运行退出码不变（看 `driver.ran`）；用 GET 做写的接口既不拦也不点名。**REG-03**——审查者的变异体 C06、C07、C08、C32、B14 不在仓库里，无从知道他们指的退出码与记录的语义；仓库自己的表里这一块（`exit`、`record`）的变异体都被杀死。**REG-08**——同 SW-08 的第二句，帮助早就写了。**REG-11 / F-02**——`test/capture-script-mutants.test.mjs` 把测试和被变异的源码行的原文绑在一起：别人改了被引用的行，默认套件就红（核对者在合并结果上量到：main 改了 `runInterruptHooks` 的签名，B02 的查找文本不再套得上）；这是已知的弱点，**合并那一步把 B02 的查找文本改成了停在签名的尾巴之前**（`export async function runInterruptHooks(timeoutMs = HOOK_MS`，第 10 点），其余整行的变异体（T05、T06、B12 等）以后有人改那几行时也会这样。**REG-12**——变异工具会把原有测试的偶发失败算成「只靠原来的测试杀死」（核对者的 R2 在 `d4f3a7d` 上 12 次里 1 次、合并了 `fc2cae4` 的树上 24 次 0 次；`fc2cae4` 的提交说明：二倍核数的忙循环下 32 次 0 失败，之前 12 次里 3 次）；工具没有改，看一个只靠原来测试的 kill 时先把那条测试单独重跑几次；`fc2cae4` 已把那条测试改了，并入之后这个分支带着那个修复（第 10 点）。

**留给合并那一步的（这一轮不做；第 10 点是那一步）**：**F-01**——对 `fc2cae4` 的试合并不只是文档冲突：`src/interrupt.mjs` 也冲突（main 给每个钩子 `{ write }` 并加了登记表，分支加了 `HOOK_MS`；`capture.mjs` 与 `tools/capture-e2e.mjs` 要它）；两边都要留，**永远不要对这个文件用 `git checkout --ours/--theirs`**（只取分支的版本，`test/interrupt-hooks.test.mjs` 5 条全红；只取 main 的版本，`node bin/dy.mjs --help` 在加载时就死，因为 `capture.mjs` 要 `HOOK_MS`）。**F-02**——见 REG-11。**F-06 至 F-13**——合并之后过期的「未并入 main」「没接进 `capture`」之类的陈述（HANDOFF、总图、VALIDATION、README、CLAUDE.md、FEATURE-MAP、WRITE-PLAN，以及 main 的 EVIDENCE-CAMPAIGN 里二十二处）、HANDOFF 与总图与 VALIDATION 的冲突块的合法解法、合并之后的测试数、R2 的说明——核对者在草稿目录里各有一份现成的解决，合并那一步参照着做（没有照搬：第三轮之后这个分支的文档变了，句子按现在的文字逐处改，并对并入的树的干净导出重数）；这个分支里的文档在合并之前写「未并入 main」，因为那是真的，并入时都改成了已并入（第 10 点）。

**数字（第三轮，最终的代码，并入之前；并入之后的数字在第 10 点）**：离线整套 **6801 条（6800 通过、0 失败、1 跳过，286 个测试文件）**（`tools/dev/gate.sh`，看退出状态；`d4f3a7d` 上是 6781 条、285 个文件）；`capture --script` 的真实浏览器 `script-*` 二十一行逐行（一次一行，`--slow 1.5`，各一个自己的一次性无头 Chrome 154）：21 / 21 符合预期（第一遍 20 / 21：`script-dialog-accept-held` 的检查还在找旧的 `[SCRIPT]` 行措辞，`9f079f0` 改了，单独重跑符合预期；最后一次改代码（`47945e1`）之后又逐行整组跑了一遍：21 / 21 符合预期，差分同样 27 个场景 26 个逐字节相同）；`script-interrupt-unload-window` 另跑了许多次（见上：连续 5 次，三行同时 6 次，每核一个烧 CPU 的进程加三行同时 12 次）；差分 27 个场景 26 个逐字节相同（只有帮助不同：116 行变成 148 行，旧的一行不少、次序不变；一处已知的例外见第 3 点）；变异检查 203 个，192 个被杀死、11 个存活且各有解释（第 5 点）；`test/docs.test.mjs` 与 `test/docs-capture-script.test.mjs` 通过；**日期扫描**（十一个时钟 / 时区，`tools/dev/date-sweep-future.sh` 的写法，但整套并发 3、`nice -n 15`；`4ccdc7b` 的干净导出，之后只有一句总图的文档改动）：**每次 6800 条通过、0 失败**（另 1 条跳过，和平时一样），共用 16 分钟；定时敏感的五个文件（`capture-script-budget`、`-stop`、`-options`、`-run`、`-logout`）三个并行循环 × 3 轮共 45 次文件运行，0 次失败。**没有做**（并入之前；并入时整表跑了，第 10 点）：整张真实浏览器表（108 行）没有再整表跑（只跑了 `script-*` 的二十一行；不带 `--script` 的运行没有变，差分与 `capture-script-budget` 里的几条钉子为证）；没有在有头的 Chrome-Debug 或任何真实站点上跑过。

### 10. 并入 main（2026-10-02）：`main`（`fc2cae4`）合进这个分支，`git merge --no-ff`；全部在本地，平台请求 0、业务写 0

在这个分支的工作树里做（`main` 与它的工作树没有动：`main` 由主窗口快进到这个分支的头）：先 `git merge --no-ff --no-commit fc2cae4`，解冲突、改陈述、重数、各项检查都做完，再做合并提交；合并提交的信息把这些写了一遍，它的哈希写不进本文（它就是这个分支的头，`git log` 看）。第三轮的核对者在草稿目录里试合并过一遍、留下了现成的解决（F-01 至 F-13）；这一步没有照搬——那份是对 `d4f3a7d` 的文档做的，第三轮之后 HANDOFF、VALIDATION、README、CLAUDE.md、总图、功能图又都变了——而是照它指的地方，对现在的文字逐处重做，用它作对照。

**冲突，和没有文本冲突的红**（与核对者报的一样）：

| 文件 | 怎么解 |
|---|---|
| `src/interrupt.mjs`（两处） | 两边都留在一个文件里：分支的导出常量 `HOOK_MS`（`capture.mjs`、`tools/capture-e2e.mjs` 要它）；main 的 `{ write }`（每个钩子拿到打印通用那一句的写入器）、登记计数与 `interruptRegistry()`；`runInterruptHooks(timeoutMs = HOOK_MS, write = …)`。**没有对它用 `git checkout --ours/--theirs`**（核对者量到：只取分支的版本，`test/interrupt-hooks.test.mjs` 5 条全红；只取 main 的版本，`node bin/dy.mjs --help` 在加载时就死）。两边的测试都过：main 的 `interrupt-hooks`、`write-interrupt`、`bin-process-write`，分支的 `capture-script-*`、`capture-interrupt`、`capture-differential` |
| `tools/capture-script-mutants.mjs`（没有文本冲突，F-02） | 变异体 B02 的查找文本整行引用了 main 改过的那一行：并入之后默认套件里的 `capture-script-mutants` 红（`B02: 0 match(es) of the text, expected 1`；`node tools/capture-script-mutation.mjs --check` 是 202 / 203）。改成停在签名的尾巴之前，`export async function runInterruptHooks(timeoutMs = HOOK_MS`（替换文本同样），下一次有人给这一行加参数也不会再红；`--check` 203 / 203，`node tools/driver-mutation.mjs --check` 401 / 401 不变。别的整行查找文本没有动（`--check` 全部套得上） |
| `docs/HANDOFF.md`（三处） | 第零节 3（测试数）、第三节「已完成」、第四节 1（证据战役）：两边的话都留，句子按并入后的样子写 |
| `docs/MODULE-MAP.md`（BASE-10 一行） | 两边都说：`capture --script`（LOCAL-04）与证据战役的计划 |
| `docs/VALIDATION.md`（文件末尾） | 两边各加了一节：第二十四节（这个分支）在前，第二十五节（main）在后；开头的「最新增量」与第一节里的整套测试数同时改 |

**不再成立的说法**：并入之后写着「未并入 main」「没有合并」「没接进 `capture`」「并行分支」的陈述（README、CLAUDE.md、HANDOFF、总图的页首与 LOCAL-04、功能图、WRITE-PLAN、本文第二十二、二十三节末与第二十四节本身，和 main 的 `docs/EVIDENCE-CAMPAIGN.md`），旧的整套测试数（CLAUDE.md、总图、HANDOFF、本文、`docs/QIANCHUAN-CRUD.md`），「已知的偶发失败」那一条（第 2 点）。EVIDENCE-CAMPAIGN 是 main 的计划，改的只是陈述：驱动已接进 `capture`，每个脚本都要 `--block-writes` 与 `--out`，只看的脚本不再「不需要拦截」；条目、级别、顺序、待你决定的事都没动，它没有哪一句说战役已经开始，驱动与拦截仍没有在任何真实站点上跑过，第一次用仍要你点头（它的第八节 10）。改完用正则表达式扫了一遍（`driver-wiring`、`未并入`、`没接进`、`还没接`、`并行分支`、`接线`、旧的测试数），剩下的都是对历史的记述（本节第 8、9 点、HANDOFF 的几段「这一轮的更新」、各节里「当时」的说法）。

**数字**（对并入的树做的干净导出重数：`git write-tree` 写出合并要提交的树、`git archive` 解开在空目录里，不是工作树；`tools/dev/gate.sh`，看退出状态；并发 3、`nice -n 15`。真实浏览器整表与变异检查跑在代码已定、文档还没改完的那一版导出上：它和最后提交的树在 `src`、`tools`、`test`、`bin`、`package.json` 上逐字节相同，只差文档；下面的整套测试与文档测试是对最后提交的树做的，日期扫描是对只差文档的那一版做的（见它那一条））：

- 整套 **6871 条（6870 通过、0 失败、1 跳过，290 个测试文件）**。核对：`fc2cae4` 上是 6767 条、281 个文件；这个分支并入前的头 `8763c78` 上是 6801 条、286 个文件，比 `c4c0015`（6697 条、277 个文件）多 104 条、9 个文件；6767 + 104 = 6871，281 + 9 = 290。
- **日期扫描**（`tools/dev/date-sweep-future.sh <导出> ./tools/dev/fake-now.mjs`，十一个时钟 / 时区）：各 6870 条通过、0 失败（另 1 条跳过，和平时一样），共用 16 分 44 秒；十一个时钟是真实时钟、10 月 1 日 00:05、10 月 7 日、11 月 1 日、12 月 31 日 23:58、2027 年 1 月 1 日、3 月 1 日、7 月 7 日、2028 年闰日、UTC 比北京晚一天、洛杉矶；整套并发 3、`nice -n 15`（用的是 `tools/dev/date-sweep-future.sh` 的拷贝，只在测试命令里加了 `--test-concurrency=3`，仓库里的脚本没有改）；跑在与最后提交的树只差文档的那一版导出上，差的只是填进这一行与别处的扫描数。
- **差分**（`tools/capture-differential.mjs`，`fc2cae4` 的干净导出与并入的树各一份）：27 个场景，**26 个逐字节相同，只有 `capture --help` 不同**：116 行变成 148 行，旧的 116 行一行不少、次序不变，多出 32 行；这与并入前（`c4c0015` 对分支）的差分一样。不带 `--script` 的运行的一处已知例外（`--out` / `--block` / `--filter` 后面紧跟 `--script` 或 `--script-despite-uncovered` 成了用法错误，第 3 点）不在这 27 个场景里，由 `capture-script-options` 的 F-04 一条钉住。
- **真实浏览器整表**（`node tools/capture-e2e.mjs --slow 1.5`，自己的一次性无头 Chrome 154，`DY_CDP_ENDPOINT` 指向关闭的端口）：**108 / 108 符合预期，用时 42 分 50 秒**（`--slow 1.5`，一次性无头 Chrome 154.0.8037.59，北京时间 07:12 起；触发列 103 行 `yes`、5 行 `n/a`，没有 `DEAD`）。`script-*` 的二十一行与第 4 点的数一致（服务器收到 / capture 拦下）：`script-click-delete` 0 / 1、`script-uncovered-not-run` 0 / 0、`script-despite-uncovered` 0 / 1、`script-logout-xhr` 0 / 1、`script-logout-nav` 0 / 1、`script-logout-page` 0 / 0、`script-logout-image` **1** / 0（量到的限制）、`script-survey-only` 0 / 0、`script-window-open` **1** / 0（量到的限制）、`script-dialog` 0 / 0、不带拦截的脚本被拒绝的五行（`script-dialog-accept-look`、`-stop-look`、`-fail-look`、`script-alert-look`、`script-prompt-look`）服务器 0、`script-dialog-accept-held` 0 / 1、`script-interrupt-busy`、`script-interrupt-wedged`、`script-end-wedged` 各 0 / 0、`script-interrupt-unload-window` 窗口内 0、`script-interrupt` 0 / 1；其余 87 行（不带 `--script` 的）也都符合预期；工具自己杀了它的 Chrome、清了临时目录，跑完后没有残留进程。
- **变异检查**（`node tools/capture-script-mutation.mjs --jobs 3 --timeout 180`）：**203 个：192 个被杀死（191 个由 `--script` 自己的测试杀死，1 个——B25——只靠原来的 capture 测试），11 个存活，11 个都有解释（B14、B18、B19、N03、N04、N08、Q04、S21、T09、T11、W27），没有「存活又没有解释」的**，与并入前（第 5 点）逐项相同；基线两组都过（`--script` 的测试 98 条、原来的 capture 测试 302 条）；`--jobs 3`、每个测试文件 180 秒上限、`nice -n 15`，用时 40 分 28 秒；分区：options 41 个（40 个被杀死）、run 31（30）、budget 81（74）、cli 4（4）、logout 13（13）、record 18（18）、stop 12（10）、exit 3（3）。B04、B13、B36（依赖机器安静的那三个）这一遍都被杀死，仍按「依赖机器安静」记。另对合并出的 `src/interrupt.mjs` 手写了七个变异体（`HOOK_MS` 改成 8000、钩子不交 `{ write }`、登记数不加、`interruptHandler` 不把自己的写入器交给钩子、登记表不列钩子、默认等待不是 `HOOK_MS`、默认写入器不是 stderr），在草稿目录的导出副本里一次一个地套上、跑 `interrupt-hooks`、`write-interrupt`、`bin-process-write`、`capture-script-budget`、`capture-interrupt` 五个测试文件：七个都被杀死（6 个有失败的测试，默认等待那一个让 `capture-script-budget` 一直挂着，量了 467 秒后由我按进程号结束：同 B02，在变异工具里它由 180 秒的上限判为被杀死）；只取 main 的一边时 `node bin/dy.mjs --help` 在加载时就死、3 个测试文件红，只取分支的一边时 7 条测试红，合并出的文件五个文件全绿。
- `test/docs.test.mjs`（编号、链接）、`test/docs-capture-script.test.mjs`、`test/docs-interrupt-snapshot.test.mjs` 通过；`node tools/driver-check.mjs` 对两个示例脚本和证据战役第五节 0.3 的示例脚本：窗口放得下的退出 0，放不下的退出 2。

**没有做**：没有碰任何真实平台、会话、9222 或有头的 Chrome-Debug；整张真实浏览器表只在一次性的无头 Chrome 154 里跑，驱动与拦截对真实后台的页面结构、https、HTTP/2 和别的 Chrome 版本没有验证；`main` 没有动，快进由主窗口做，所以「已并入 main」在快进之前只是这个分支的头的样子；没有为「没有哪份文档把驱动说成未并入」加防回归的测试（main 对快照有一条：`test/docs-interrupt-snapshot.test.mjs` 的 REG-05），这一步只用扫描查了一遍。

## 二十五、写入底座：写请求在途时的中断快照（SV-04 / G4-16；分支 `interrupt-snapshot`，从 main `c4c0015` 起，已并入 main；全部离线，平台请求 0，业务写 0）

第四轮独立审查留下、两次推迟的两条（SV-04、G4-16）：写请求交给传输之后、答案还没判之前，进程收到信号（SIGINT、SIGTERM、SIGHUP，以及 `bin/dy.mjs` 同样接住的 SIGQUIT）就结束了，没有任何东西说明当时哪个写在途——「盲目重发最可能的起因」。`src/interrupt.mjs` 随 `capture --block-writes` 并入（`ad55d91`）之后，缺的机制有了；这一节记录把它接到写入底座上的做法、测试和检查，以及之后两位独立复审的结果和第二轮的处理（两位都没有找到 blocker 或 major，只有较低的发现，见「复审与第二轮」）。

**这一节与真实平台的关系**：**没有任何真实平台参与**。没有连接 Chrome（9222 或别的端口），没有启动 Chrome，没有读会话文件、Cookie 或证据目录；全部测试用 `node --import ./test/hermetic.mjs --test`（离线守卫）运行，子进程测试预载同一个守卫、在各自的空工作目录里运行；传输是内存里的替身，对任何东西都不连。**快照从未在真实平台或真实 Chrome 上见过**——它只被信号在假传输上触发过，信号发给的是真的 `bin/dy.mjs` 进程；页面传输（真的 Chrome）下，进程在写请求在途时被打断之后页面是否还把那个请求发完，没有观察过：快照说的「可能已被平台应用也可能没有」是不知道，不是观察。

**做了什么**（提交：`f8320d9`——钩子拿到写入器、`interruptRegistry()`；`bb6657b`——写入底座的窗口与快照；`9480f13`——钉住快照的精确截断与奇怪 ID 的清理形式；`5d24fc4`——钩子只拿到它要说的话（`inFlight`）和这一项的 `settled` 标志，不拿整个运行的 scope；`c7031cb`——第一版文档。复审之后的第二轮：`2a07a77`——SAF-2；`fe2d657`——REG-01 / 02 / 03 / 06b 的钉子；`0f8f199`——文档（REG-05 / 06）、文档检查和最后几条测试：按码点截断的限度、最坏情形与文档引文的核对；其后还有几个只改本文或文档检查的小提交：补上这条提交号、干净导出与文档变异的结果，更正措辞，收紧文档检查的窗口；`git log c7031cb..` 看全）：

- `src/interrupt.mjs`：`runInterruptHooks(timeoutMs, write)` 把 `{ write }` 交给每个钩子，`interruptHandler` 交自己的 `write`——所以钩子说的话走打印通用那一句的同一个函数（`bin/dy.mjs` 里是 stderr），并且在它之后；`interruptRegistry()` 给测试看现在登记着哪些钩子、累计登记过几次（工具自己不据此决定任何事）。`capture` 的钩子不取参数，没变。`bin/dy.mjs` 没改。
- `src/write-plan.mjs`：`sendWrite` 在请求交给传输的那一刻（`WRITE_LEFT.add(t)` 旁边，所有发送前的拒绝之后）往登记里加一个钩子，在 `finally` 里取下；绕过 `sendWrite`、经写传输发出的会改东西的请求（`recordDirectRequests` 的那层记录）同样。钩子只做一件事：打印一行（`snapshotLine`），`entry.settled` 之后不再说话（登记表在请求刚结束时列出过的钩子也不说）。运行把端点（`endpointName`，经运行自己的 `text()` 遮掉数字串；不是文字就写 `write`）与这一批的目标（计划 ID，加平台用另一个 ID 认它时的那个）放进 `scope.inFlight`。

快照的样子（值是虚构的）：

```
[INTERRUPTED] a write request of this run was in flight (endpoint: batch_update_operation) and may or may not have been applied by the platform; it covers 3 target(s): 9001, 9002, 9003. This tool made no retry. Do NOT send it again before the target(s) are read back (the command's own read, or the list of the object), and read them back again after a few seconds, and again later if they still look unchanged: the platform's lists can lag (by more than ten seconds for some), so an unchanged read right after the interrupt does not show that nothing was applied.
```

超过 20 个目标时是 `it covers 45 target(s) (the first 20 are listed): …, and 25 more.`；平台用另一个 ID 认某个目标时是 `101 (platform id 900)`。ID（计划 ID，和平台用来认目标的 ID——后者是平台来的文字）与端点名里的**一串**连续的控制字符、换行、转义、双向控制符和行 / 段分隔符变成**一个**空格（CRLF 是一个空格），两端去掉，空白的写 `(blank)`；ID 最长 64 个字符、端点最长 80 个字符，超出的截断并加 `…`。截断按码点数，不按字形簇：一个由多个码点组成的字符（国旗、带肤色的 emoji、带组合符号的字母）仍可能被从中间切开；ZWJ 这类格式字符本来就变成空格，所以 ZWJ 连起来的 emoji 序列不会保留，是分开印的（复审举的「ZWJ 序列还能被切开」并不准确：序列在截断之前就已经没有了）。整行有界：最多列 20 个目标；最坏情形——200 个目标，计划 ID 与平台 ID 各 300 个字符，端点 500 个字符——复审时（旧措辞）量到 3339 个字符，加上 SAF-2 的尾巴之后 3500 个字符，再把「没有重试」一句限定为本工具、重读一句加上「仍没变就过一阵再读」（第三轮）之后实测 3588 个字符（含结尾的换行），测试钉的上限是 4000（第一版文档写成 2500 个字符以内，那只是一条测试的上限，不是最坏情形）；行以一个换行结束，行里没有别的换行。

**行里有什么、没有什么**：只有固定的话、端点名和这一批的目标。没有请求的 URL、体、请求头、Cookie、令牌，没有页面文字。**计划 ID 与平台 ID 是按运行持有的样子原样印的，不遮**（遮数字串只用在端点名上：端点名里 6 位以上的数字串，除非正好是目标的 ID，印成 `<digits>`）：它们是被写对象的 ID（计划、商品、SKU、素材、订单、策略、达人，或命令自己的固定名字如 `new-1`、`shop-auto-recover`，或标签名）：计划 ID 在结果 JSON 的逐目标条目里本来就有（`targetId`）；平台 ID 不在条目里（条目没有这一项，`platformIdOf` 与计划 ID 不同的命令才有），这一行是它第一次印出来的地方，但它同样是被写对象的 ID。平台来的 ID 是平台写的文字，照样印出（只清理、截断，不加引号）：平台的应答可以在这一行里放进一段话，「这一行没说写入发生过或没发生」只对固定的那几句成立，对 ID 不成立。**没有任何已注册的命令把账户、店铺或登录用户自己的标识当作计划 ID**——这是读出来的：读过调用 `runWritePlan(` 的 55 个模块（共用模块在内）里计划 `id` 与 `platformIdOf` 的来源，是命令行或协议文件里点名的对象 ID、固定名字或标签名——不是测出来的，**代码不保证这一点**：底座看不出一个 ID 是不是账户的，以后的命令若把账户标识当计划 ID，快照就会把它印出来。（第一版文档与源码注释写「没有……账号」，说过头了，这里和 WRITE-PLAN 第四节已更正。）

**七条要求与它们的测试**（全部在 `test/write-interrupt.test.mjs`、`test/bin-process-write.test.mjs`、`test/interrupt-hooks.test.mjs`；子进程那 14 条用真的 `bin/dy.mjs`、真的调度器和写入底座，加一个只用来测试的写命令 `fxg write-probe`——`test/bin-process-write-preload.mjs`，它的传输替身在 `--hold` 指定的地方把请求拦住）：

| 要求 | 做法 | 测试 |
|---|---|---|
| J1 一行快照，在通用那句之后、退出码仍是 130 | 钩子经 `interruptHandler` 的 `write` 说话 | 子进程：四个信号各一次，stderr 恰好是通用一句加这一行、退出码 130、不是被信号结束、stdout 只有探针自己的标记、工作目录没有新文件、没有 Cookie / 令牌；单元：整行逐字比较、端点（含 `write` 的几种退路）、目标只取这一批（没写的不点名）、平台 ID、20 个的边界、经 `interruptHandler` 的顺序 |
| J2 登记在交给传输的那一刻、不早；每条路径上取下 | 窗口在 `WRITE_LEFT.add(t)` 旁边开、在 `finally` 里关 | 单元：重读、`preSendCheck`、`describeRequest`、`send()` 里 `sendWrite` 之前、传输里、`sendWrite` 之后、读回，各处登记数的观察值；十种结束方式（成功、业务拒绝、超时、应答丢失、应答读不完、墙、登录、传输返回的不是对象、传输抛错、交出之后连接断了）加一个计数没动的抛错、`send()` 忘了 `await`、永远不结束的请求（它还在途，窗口开着，结束时才关）、登记表里已列出的旧钩子不说话；子进程：窗口之外五处（运行之前、读命令里、预览、读回、出结果之后）收到信号只有通用一句 |
| J3 钩子只打印、有界、没有秘密、终端没了不抛 | 钩子手里只有要说的话（`inFlight`：端点与目标）和 `entry.settled`，只调传入的 `write`，自己 `try / catch` | 单元：传输的任何属性都没被读或写；没有任何创建 / 写文件的 `fs` 调用；`write` 抛错不抛出、没有 `write` 时说在 stderr；请求的 URL、头、体（含请求里的账户 ID）都不在行里，ID 与端点被清理、截断（含边界与 emoji），端点里的数字串被遮掉；子进程：stderr 的读端没了再来信号，退出 130 |
| J4 与别的钩子一起跑 | 同一个登记表，一起启动、有时间上限 | 单元：卡住的、抛错的、`capture` 式的钩子，写钩子先注册和后注册各一遍；子进程：另一个钩子的话与快照都在、顺序不保证；一个卡住的钩子不影响快照，第二个信号立即退出（`steady` 重试三次，对付机器卡顿） |
| J5 发送前被拒绝的不登记；连续与并发的运行不积累 | 窗口在所有拒绝之后才开 | 单元：六种拒绝（不是写传输、为没带 `--execute` 的调用造的传输、别的站点、点名了批外的目标、少了计划要求的 ID、请求读不出来）、第二个请求、墙停下的传输、`send()` 返回之后的请求、没有运行的 `sendWrite`，累计登记数一次都没动；连续 25 次运行、两个同时在途的运行各一行、各取各的 |
| J6 没被打断的运行不变 | 登记与取下不产生输出 | 既有套件不改（见下）；子进程：不被打断的预览与写，stdout 是结果、stderr 是空、退出 0；注册表对照（见下） |
| J7 只到 stderr、不写文件 | 钩子只调 `write` | 子进程：工作目录与账本目录都没有新文件；`DY_REQUEST_LOG` 打开时，应答已到（账本有那一行）、正文没到的请求被打断，账本还是那一行、没有多出来的；没有应答时没有账本 |

**数字**：

- **新增 70 个测试、4 个测试文件**（外加预载文件 `test/bin-process-write-preload.mjs`）：`test/interrupt-hooks.test.mjs` 5、`test/write-interrupt.test.mjs` 45（第一轮 32，第二轮 10，第三轮 3）、`test/bin-process-write.test.mjs` 14、`test/docs-interrupt-snapshot.test.mjs` 6（第二轮 4，第三轮 2）。既有测试文件一个字没改（`git diff c4c0015 --name-status -- test` 只有新增；第一轮新增的文件在第二轮里有改动，它们对 `c4c0015` 仍是新增）。
- **红 → 绿**：`test/interrupt-hooks.test.mjs` 的 5 条在 main `c4c0015` 上全红；写入窗口的 46 条（32 + 14）在只有机制、没有窗口的 `f8320d9` 上 36 条红、10 条绿——绿的是「窗口之外不登记、不说话」一类的反面不变量（预览与读之类、发送前被拒、窗口之外的五处信号、没被打断的运行、终端没了、静态的子进程守卫检查），它们在前后都成立，靠变异钉住（把窗口提前到发送前的拒绝之前——两条路径各一个、让一个读也开窗口、让窗口关不掉又不看 `settled`，各被其中至少一条杀掉，见下面的变异）。
- **第二轮的红 → 绿**：SAF-2——先把单元与子进程测试里的整行改成新措辞，并加一条按意思逐句的测试，对旧源码 10 条红（9 条是改了整行的单元与子进程测试，1 条是新加的那条），改了源码之后全绿（`J3: the cut is exact` 里的 4 个片段先漏改了，随后补上）；REG-05——4 条文档检查在旧文档上全红（扫描点名了 12 处旧说法：README 1、HANDOFF 5、本文 5、WRITE-PLAN 1），改完文档后绿；两条引文检查（本文引的那一行、文档给出的最坏情形长度）在旧引文上红；REG-01 / 02 / 03 / 06 b 以及「按码点截断」的钉子是对正确代码的钉子，**不可能先红**——它们各自对为之而写的变异红（见下面的第二轮变异）。
- **整套**：第二轮之后，本分支并入前的 HEAD 上 6762 条（6761 通过、0 失败、1 跳过，281 个测试文件；命令 `node --import ./test/hermetic.mjs --test --test-concurrency=4 test/*.test.mjs`，在与提交一致的工作树上跑；对提交状态做的干净导出——`git archive HEAD` 解开在一个空目录里——上同样是 6762 条、6761 通过、0 失败、1 跳过）；第一轮之后是 6748 条（280 个文件）；main `c4c0015` 上是 6697 条（6696 通过、0 失败、1 跳过，277 个文件）。机器是 Node v24.20.0；没有再做十一个时钟 / 时区的日期扫描（这一改动不读时钟，新增的文档检查只读文件）。
- **变异**：65 个手写变异，一次一个地施加在干净导出的副本上（从不在工作树里），范围是登记表（计数、写入器、取下、检查器）、窗口的位置与取下（提前开、只开一次但开在发送前的拒绝之前、延后开、不取下、关得晚一点、只在成功时取下、开两个、不开；绕过 `sendWrite` 的那条路同样几种）、快照的内容（20 的两侧、64 / 80 的边界与差一、计数、批 / 全部、平台 ID、遮不遮端点、控制字符 / 双向符 / 分隔符、空白 ID、按 UTF-16 单元截断、每个关键词、没有 `[INTERRUPTED]`、没有换行）、钩子的行为（不 `try`、没有写入器、说两遍、写文件、看错标志、不看 `settled`、绕过传入的 `write`、`console.error`）、运行放进去的数据（没有 `scope.inFlight`、每个目标取第一个目标的平台 ID）、`interruptHandler`（不交 `write`、先让钩子说、退出码 0、第二个信号不立刻退出、不记得已经收到过一次）。**第一遍 59 个里 1 个存活**：把 ID 里的控制字符删掉而不是换成空格（`a\nb` 印成 `ab`），断言只查了「没有控制字符」；补了逐字比较整串 ID 的断言与「正好到上限」的边界测试之后，这一个被杀；之后又加了 `interruptHandler` 的两个变异、「只开一次但开得太早」「关得晚一点」两类的几个，和一个双重错误（窗口关不掉、钩子又不看 `settled`：单独哪一个都不改变子进程里能看到的输出，两个一起才让读回与出结果之后的两个子进程测试变红）；**最后一遍 65 / 65 被杀**，0 存活，没有等价变异需要解释。最少的只有 1 条测试杀它，最多的 35 条。
- **第二轮的变异**（复审之后，测试都定稿了才做）：40 个手写变异，一次一个地施加在干净导出的副本上（从不在工作树里；每个变异的改动必须在源码里恰好匹配一处，否则不算），只跑与快照有关的三个测试文件（5 + 42 + 14 = 61 条）。范围：措辞 7（重试一句改回大写的断言、去掉它、去掉「再读一次」的要求、去掉理由、把结论说反、行中加换行、警告改小写）；平台 ID 8（原样印出、去掉截断、晚 / 早一个字符、按 UTF-16 单元且不带 `…`、不清理、总是带平台 ID、按端点的 80 截）；目标清单 4（检查之前建表、全部计划、重读之前建表、检查前的可发目标）；`oneLine` 14（U+2029、U+2028、格式字符、控制字符各不清理，去掉 `+`，不去两端、只去开头，删除而不是换成空格，按 UTF-16 单元截断，不带 `…`，截少一个，空白 ID 写空，只清理双向符范围而不清 ZWJ 与零宽空格）；边界与计数 7（端点晚一个字符、多列一个、全列、计划 ID 晚一个字符、不截断、计数多一、「还有 N 个」多一）；另有端点原样印出。**40 / 40 被杀，0 存活**，没有等价变异需要解释。另有 23 个手写的**文档变异**，施加在文档的副本上（把旧说法放回去、改数、改引文、去掉被检查的句子：README 退出码一条、WRITE-PLAN 与 HANDOFF 的各处、本节的提交清单 / SAF-1 / 「代码不保证」/ 12.5 秒 / 「下一步」/ 标题 / 第十四节的指向），**23 / 23 被文档检查杀掉**。复审点名的存活变异（平台 ID 原样印出、平台 ID 的截断去掉、清单建在检查之前、U+2029、`+`）各被新测试杀掉，都不靠旧测试：平台 ID 原样印出被 REG-01 的两条和最坏情形那条杀，平台 ID 的截断去掉被 REG-01 的截断那条和最坏情形那条杀，清单建在检查之前只被 REG-02 的 `perTarget` 那条杀，U+2029 与 `+` 被 REG-03 那条和 REG-01 的清理那条杀。
- **输出对照（J6）**：在 main `c4c0015` 与本分支 HEAD 的两份干净导出里（各自只多一层观察：包住 `main()`，把每个已注册写命令的 argv、退出码、stdout、stderr 记下来），各跑一遍整套测试（既有测试用的就是各命令自己的假传输与假平台）：两份都记了 11169 次写命令运行（4527 次预览、6642 次 `--execute`），涉及 114 个命令——**107 个已注册写命令一个不漏，每个都至少有一次预览和一次 `--execute`**，另 7 个是测试自己的命令。把 main 的导出再跑一遍作噪声对照：两遍之间只在随机或随时钟变的值上不同（随机的 `publish_id` 与 `operation_id`、纪元秒 / 毫秒、墙钟的日期时间和时分秒、会话年龄、临时目录名），把这些遮掉之后两遍**完全相同**（0 个不同）；本分支与 main 之间同样遮掉这些之后也是 **0 个不同**（argv、退出码、stdout、stderr 逐字）。注意这证明的是：套件驱动到的运行没变；没有被套件驱动的组合不在其中。对照是第一轮的 HEAD（`c7031cb`）与 `c4c0015` 之间做的，第二轮没有重做：第二轮对 `src/` 只改了钩子打印的那一行字和注释（`git diff c7031cb..HEAD -- src` 可核对），没有被打断的运行不经过那一行。

**复审与第二轮**：两位独立复审都没有找到 blocker 或 major，只有较低的发现（SAF-1、SAF-2、REG-01、REG-02、REG-03、REG-05、REG-06）。第二轮没有动窗口的位置，没有动钩子的行为，也没有动 `src/interrupt.mjs`：`git diff c7031cb..HEAD -- src` 只有钩子打印的那一行字和注释。

| 发现 | 内容 | 处理 |
|---|---|---|
| SAF-1（minor） | 窗口在答案到手时关：读回、`asset-upload-image` 两次运行之间、出结果期间在窗口之外 | **按设计保留，只写下来**（下面「没做、已记录」第一条）；把窗口延到整次运行结束是下一步，没做 |
| SAF-2（minor） | 建议没有警告「立刻读回一次」不够：千川的列表滞后于写（`src/commands/qianchuan/read-back.mjs` 头部：当场读回被告知旧状态，之后再读又见到了变化） | 行尾加：读回之后隔几秒再读一次，平台的列表会滞后，立刻读到没变化不能证明没生效；重试一句改成 `This tool made no retry.`（`2a07a77`）；单元与子进程测试的整行逐字比较、一条按意思逐句的测试、本文的引文与代码打印的逐字核对 |
| REG-01（minor） | 平台 ID 的清理和截断没有测试钉住（复审的变异：原样印出、去掉截断，存活） | 两条测试（清理一串、64 / 65 的边界与按字符数）；8 个平台 ID 变异都红（`fe2d657`） |
| REG-02（minor） | 目标取自 `preSendCheck` 逐目标拒绝之后的批，没有测试钉住（变异：检查之前建表，存活） | 一条测试（`perTarget` 拒绝：被拒的不点名，数是活下来的）；另一条钉重读挡下的；4 个目标清单变异红 |
| REG-03（minor） | `oneLine` 的 U+2029 和「一串合成一个空格」没有测试钉住（变异存活）；本节第一版写「各变成一个空格」，代码是一串变成一个空格 | 一条测试（U+2029、CRLF、五个双向控制符、混合串、两端、端点同样）；文字更正 |
| REG-05（minor） | 文档仍说快照没接 / 待合并（README 的退出码一条、HANDOFF 第零节第 3 点、第二节、第三节、第四节第 4 条，本文第十四节末与本节标题、WRITE-PLAN 第四节），合并清单也不全 | 全部按并入之后的样子改写，清单取消；4 条文档检查先红后绿；MODULE-MAP 逐处查过，没有哪里把这个钩子称作待办，没改 |
| REG-06（minor） | (a) 提交清单漏了 `5d24fc4`；(b) 有界一句拿一条测试的 2500 个字符当上限，最坏情形是 3339；(c) 说行里不含账号，而计划 ID 是原样印的；(d) 没写快照从未在真实平台上见过；(e) 「不拆开一个 emoji」是按码点 | (a) 补上；(b) 改成实测最坏情形（当时 3500，第三轮改了措辞之后是 3588），加一条最坏情形的测试、一条核对文档里数字的测试；(c) 改写成「ID 原样印、没有命令用账户标识做计划 ID、代码不保证」，源码注释同样；(d) 写明；(e) 写明按码点，国旗、肤色 emoji、组合符号仍可能被切开，ZWJ 序列根本不保留（复审的例子不准确），并各加一条测试 |

**第三轮：独立检查者对第二轮的 10 条**（`538e4ae` 之后的提交；检查者没有 blocker、没有 major，只有 minor 与 note；`git diff 538e4ae..HEAD -- src` 只有快照那行字和两处注释）：

| 编号 | 内容 | 处理 |
|---|---|---|
| C-01（minor） | WRITE-PLAN 第四节与本节说平台 ID「结果 JSON 的逐目标条目里本来就有」，对平台 ID 不成立（条目里只有计划 ID） | 两处改写：计划 ID 在条目里（`targetId`），平台 ID 不在，这一行是它第一次印出来的地方，但它同样是被写对象的 ID |
| C-02（minor） | 快照只要求「隔几秒再读一次」，而仓库自己的测量说有的列表滞后超过十秒，两次读都可能是旧的 | 行尾改成「隔几秒再读一次，仍没变就过一阵再读：平台的列表会滞后（有的超过十秒）」；最坏情形 3500 → 3588；整行、子进程测试、本文的引文、文档里的数字同步，文档检查加一条（两处说法与代码一致） |
| C-03（minor） | 三个行为没有测试钉住：先清理再截断、普通空格与不换行空格不折叠、绕过 `sendWrite` 那条路上的过期钩子 | 加三条测试；对应的三个变异（先截断再清理、把 `\p{Zs}` 也清掉、绕过路径不标 `settled`）一次一个地施加在工作树的副本上，各被新加的那一条杀死 |
| C-04（minor） | README 的退出码一条没写「从未在真实平台或真实 Chrome 上见过」，别处都写了 | 补上，文档检查加一条断言 |
| C-05（note） | 八处文档说法没有检查钉住（HANDOFF 的约定与下一步、WRITE-PLAN 的「最多前 20 个，加总数」与「代码不保证这一点」、README 的「最多 20 个加总数」与 `api --execute`、本节的「从未……见过」、本节手抄的测试数） | 前七处加一条文档检查（20 取自源码里的常量）；手抄的测试数不加检查（顶层 `test(` 的个数不等于运行出的测试数），改成按这一轮的实际运行重数：70 |
| C-06（note） | 第二轮行里的「没有重试」一句没有限定：看到的只是这个工具没有重试，页面自己的脚本可能发两次，进程结束之后页面做什么没有观察过 | 改成 `This tool made no retry.`；引文、整行、测试、README / WRITE-PLAN / HANDOFF 里的引用同步 |
| C-07（note） | 平台来的 ID 照平台写的样子印，平台的应答可以在行里放进一段话，「这一行没说写入发生过或没发生」只对固定的话成立 | **不改格式**（不加引号，不动各处的整行比较）：WRITE-PLAN 第四节与本节各加一句，写明平台的 ID 是平台写的文字、照样印出，这一性质只对固定的几句成立 |
| C-08（note） | MODULE-MAP 没有提快照与它的开放点（SAF-1） | BASE-08 一行补上快照与它的限制，公共底座一行补上测试节与缺口 |
| C-09（note） | 并入时的三处：VALIDATION 第二十四节空着（留给页面驱动接进 `capture` 的那条分支；`driver-wiring` 并入之后那一节是 `capture --script` 的记录）、HANDOFF 开头两处「其后是这次文档同步的提交」在 `c4c0015` 之后又多了一个只改文档的提交、`git log main..<分支>` 为空只对合并提交成立 | 并入时处理：合并提交（不压缩）；两节都留着；开头两处按并入时的提交链改写；基线与测试数在并入之后对干净导出重数 |
| C-10（note） | 最坏情形的夹具端点是 501 个字符，文档写 500 | 夹具改成 500 个字符（打印的端点本来就在 80 处截断，数字不变） |

**没做、已记录**：

- **SAF-1（开放点，没做）：窗口到答案到手就关。**所以这次发送结束之后收到信号——读回期间（千川素材一类命令的耐心读回最长等 12.5 秒）、`asset-upload-image` 的两次运行之间（上传的答案判完、读素材库、绑定请求还没交出的那一段；没绑定的上传不在任何列表里）、出结果的时候——只有通用的一句，没有快照，也没有结果 JSON；退出码 130 与「发送之前停下」**相同**。**所以没看到快照那一行不等于没有发出：创建 / 上传类的写在把对象读回之前不要重发**（读回要隔几秒再读一次，列表会滞后）。这是要求的范围（J2：答案判了之后没有快照），不是遗漏；**把窗口延到整次运行结束是下一步**，没有做。
- `api --execute` 不经过写入底座，没有这一行。
- 没有结果 JSON；SIGKILL 无法处理。
- **快照从未在真实平台或真实 Chrome 上见过**；页面在进程退出之后是否还会把那个 XHR 发完，仍是通用那一句里的说法（「可能已经到达平台」），没有新的证据。
- 文档（REG-05）：README 的退出码一条、HANDOFF 的第零节第 3 点与第二、三、四节、WRITE-PLAN 第四节、本文第十四节末，已按并入之后的样子改写；MODULE-MAP 里没有哪处把这个钩子称作待办，没有改；总数与基线提交要在并入之后对干净导出重数（HANDOFF 第零节第 3 点写明了）。

## 二十六、证据战役阶段 0 的两个小工具：W0-1 的最小版 `tools/capture-names.mjs` 与 W0-2 `tools/with-identity.mjs`（分支 `w0-tools`，从 main `cd95d14` 起，2026-10-08 经独立检查与其后的修复，已快进并入 main；全部离线，平台请求 0，业务写 0——第 7 点那次失误除外）

[EVIDENCE-CAMPAIGN](EVIDENCE-CAMPAIGN.md) 第七节阶段 0 里 run 0 之前要有的两样东西：读 `dy capture --block-writes` 的结果文件、只印名字与形状的读取器（W0-1 的最小版），和把身份基线文件里的值只放进子进程 `dy` 的环境的包装（W0-2）。按本轮的任务书，你同意做这两个（第八节 11；我没有别的记录可以核对这一点）；这一节记录做了什么、怎么测的、变异检查、整套与日期扫描，以及没做的。总图编号 [LOCAL-05](MODULE-MAP.md)、[LOCAL-06](MODULE-MAP.md)。做完之后，两位评审者（一位看输出纪律与泄漏，一位看回归与文档）各自读了代码、跑了测试，对提交 `a695c8e` 提了 17 条发现，没有 blocker；第 8 点是怎么处理的。这一节下面的数字（测试条数、变异个数、整套与日期扫描）是处理之后的，第一版的数字在各处标明。

**这一节与真实平台的关系**：新增的只有 `tools/` 下的三个文件（两个工具，加变异检查的表与跑器）和 `test/` 下的新文件；`src/`、`bin/`、既有测试一个字没改（`git diff cd95d14 --name-status -- src bin test` 只有新增）。两个工具都**没有读过一个真实的抓包结果文件，也没有读过真实的身份基线文件**，没有对任何平台发过请求；测试里的文件都是测试自己编造的，每个会被印出来的槽里都放了金丝雀（唯一的、明显是假的字符串）；W0-2 的测试里 `dy` 是一个桩程序（`test/with-identity-stub.mjs`，只印布尔和编造的值），不是真的 `dy`。**例外一次：第 7 点**——构建时测试里的一个错误让真实的 `dy session identity`（只读）在默认端点上跑了三次。

**1. 它们做什么**

- `tools/capture-names.mjs <结果文件>`：读**一个**文件，印：`blockWrites.beforeArming`、`uncovered`、`escaped`、`afterWindow` 与 `notBlocked` 的方法、主机、路径、个数、类型、来源、查询与体的键名（同（方法，路径）的归并为一组）；`blockedRaw` 按（方法，路径）归并：个数、类型、原因、是否已应答、离开页面时发出的、上下文种类、命中的 `--block` 文本、查询键（**按顺序**）与每个值的**类型**（`digits` / `number` / `bool` / `empty` / `json` / `string`，写入端丢掉的凭据值是 `dropped`）、体的形状（json：键序与类型，数组是「元素形状 × 个数」，四层之后只说个数；表单与 multipart：字段名与值的类型，文件部分是 `file`；文本与二进制：一个大小）、头名；`blockWrites` 其余字段的摘要（数字、是 / 否、`notCovered` 与 `uncovered` 在写入端的固定词汇里的原话）。文件里的任何文字只经四个函数进输出：`num`（不到 100000 的非负整数，其余是占位符）、`yesNo`、`word`（固定词汇里的词，否则 `<other>`）、`maskName`（名字：6 位以上的数字串 → `<digits>`；合计 8 位以上数字 → 每一段数字都换成 `<d>`，切开的 ID 也藏得住；≥16 个字符、含字母也含数字的词 → `<id>`，除非它长得像驼峰标识符（每个大写字母后面是小写字母、有大写、至多两位数字：`ListRoi2ProductNotDeleted`、`getBizUserListv2`）；≥12 个含字母的十六进制词 → `<id>`；被 `-` 或 `_` 切成短词的令牌按整个名字的字母与数字判（≥16 个、有数字、大写与小写都有、不像标识符）→ `<id>`；窄字母表之外或超过 48 个字符的名字 → `<key:N chars>`。**只有字母的词是名字，不论多长**：第一版把 ≥32 个字符的词、≥24 个字符且 ≥4 个大写的词一律当令牌，仓库自己的路径与名字清单里 959 个 12 个字符以上的词它藏掉了 110 个，其中有 run 0 第一页要读的接口名 `getInActiveCrowdOnAudiencePackage`；独立检查之后又把名字末尾的「V 加一两位数字」（`getProductListV2`、`getSubScoreMetricsV10`）算作名字的一部分；按 `src/commands/` 与 `reference/` 里引号中的 API 路径字符串（839 条，至少两段）重量，遮蔽只改动 1 条，那一条是静态图片路径里的一个 32 位十六进制摘要（本该遮）。第二轮自己报的「963 条一条也不改、4545 个名字改 8 个」用的是另一个语料，独立检查者复现不出（带 V 版本后缀的名字当时仍被遮成 `<id>`），这里不再引用；代价见第 6 点）。**值**（查询值、体里的值、头值、Cookie、应答、页面文字、标题、错误原话）不经过任何一个。`run:` 里全部请求的个数写成 `recorded (all methods)`（含 GET），配对写成 `scriptsOff in 1 of 2`、`frames navigated 0 of 3`；超过 80 组的清单在截断处说被截的部分各方法有多少个请求（`... and 3 more group(s) (8 request(s): POST x1, PUT x7)`），名单与形状的截断说还有几个；输出的最后两行是一行摘要（决定停不停的几个数）和一句固定的说明（`complete yes` 与空清单不说明没有东西到达平台）；`notBlocked` 仍整段印出（它是写入端自己的并集字段）。拒绝（退出 3；一句固定的话，说的是工具自己给字段起的名字，从不是文件里的东西）：仓库内或任何 git 工作树内的路径（按文件系统的设备与 inode 认，不按路径的拼法：大小写不同的写法、一个指进仓库的链接目录也算）、符号链接（不跟）、目录、fifo 和别的非普通文件（fifo 在打开之前就拒绝，不等写入端）、组 / 其他有任何权限位的文件（打开之前在路径上查一次，打开之后在打开的文件上再查一次）、空文件、超过 32 MiB、不是 JSON（解析器的报错会引用它停下的文字，所以不转述）、不是 `--block-writes` 运行的结果（说缺哪个字段与类型）、没跑完的运行留下的占位文件。用法错退出 2。不写任何东西、不连任何东西、不读别的文件。**比较器（[EVIDENCE-CAMPAIGN 第二节 20](EVIDENCE-CAMPAIGN.md)）不在这里，没做；`raw`（`--with-values` 的页面读与应答）与 `driver` 块（`--script` 运行的记录）不读。**
- `tools/with-identity.mjs --baseline <文件> --site <qianchuan|fxg|compass|buyin> -- <dy 的参数>`：读基线文件（仓库外、0600、数字的 `shopId` 与 `aavid`，格式同 `readIdentityFile`；更严：不是符号链接、不在仓库或 git 工作树内、至多 8 KiB、`shopId` 6 到 20 位与 `aavid` 6 到 25 位的数字串或精确的数、全零与超过 2^53 的数拒绝、打开时不跟链接也不等 fifo、打开之后再查一次权限位；两个字段每个站点都要），起 `bin/dy.mjs` 做子进程，环境里放 `DY_EXPECT_SHOP_ID`（每个站点）与 `DY_EXPECT_AAVID`（只千川），**不在 argv、不在文件、不在工具自己的输出里**。子进程的 stdout 与 stderr 各过一个按字节的擦除器：每个字面出现的值换成 `<redacted>`，跨两次读取的边界也擦；重叠或相接的出现是一个替换；两次写之间扣下的只有「可能是某个值的开头」的尾巴和一个到达数据末尾的出现，所以不以这两样结尾的一行立刻出去（`[ARMED]` 这类行不被拖延）。退出码是子进程的（被信号结束：四个中断信号 130，别的 128 加信号号）；`SIGINT` / `SIGTERM` / `SIGHUP` / `SIGQUIT` 转发给子进程一次（子进程自成进程组，所以发给整个进程组的信号不会被送到它两次——一次来自内核、一次来自转发），第二个信号也转发（`dy` 的第二个信号立即退出）。拒绝（65）：自己的环境里已设 `DY_EXPECT_SHOP_ID` / `_AAVID` / `_USER_ID`（空串也算已设）、`dy` 的参数里有 `--expect-*`、基线文件不合格；用法错 64；`dy` 起不来 70（`dy` 自己用 0、1、2、76、77、79、130，这三个不撞）。每条消息只说文件或字段，不说值、长度、前后缀，不重复任何参数。stdout 或 stderr 的读者走了（管道关了，`| head`）不终止它：子进程之后写的被丢掉，但仍被读完（第一版在这里卡住，第 8 点 REG-01）。对 `capture`、`doctor`、`sites`、`session export`、`session status`——`dy` 不对它们做身份核对——它照常起子进程，在 stderr 上说一句固定的话（基线对它不适用；用表里的名字，不回显输入）；经它的具名命令比不经它的多一个身份核对 GET。不写文件。

**2. 不变量与它们的测试**

| 编号 | 不变量 | 做法 | 测试 |
|---|---|---|---|
| R1 | 文件里的值不进 W0-1 的任何输出 | 文字只经 `num` / `yesNo` / `word` / `maskName`（见上） | 金丝雀矩阵：run 0 的命令对 miniChrome 的模型跑一遍真实的写入端（`capture`），写出的结果文件里每个页面会填的槽都放金丝雀（查询值、JSON / 表单 / multipart / 50 层深的体里的值与键（含字符串数组里的元素）、头值、Cookie、授权头、主机、路径里的 ID 与令牌、另一个站点的 frame、一次逃出的写、未覆盖项）共 101 个，其中 58 个被写入端留在文件里（测试先断言它们真在文件里，不是空转）、11 个被写入端自己丢掉（先断言真不在）、32 个是写入端本来就不留的（没被拦下的请求的查询值、体、头——文件里只有名字——，和被 `pathOnly` 去掉的查询串）；再往只有手改过的文件才有的槽里放 41 个（错误原话、页面标题、应答、带值的 Cookie 头、像 ID 的数、`notCovered` 里的未知句子、`driver` 与 `raw`、金丝雀当键名……）；输出、digest、stderr 里没有这 142 个金丝雀的整串、6 位以上的数字串、前 4 个与后 4 个字符（540 个针）；另一条把文件里的每个字符串都换成 ID 样的金丝雀 |
| R2 | 类型不对 / 缺失 / NaN 样的槽既不抛也不泄 | `digest` 对每个字段容错，不符的说一声或略去 | 168 个槽 × 25 种替换（null、undefined、整个删掉、5、-1、1.5、-0、NaN、Infinity、1e999、`'NaN'`、`'undefined'`、`'null'`、布尔、三种金丝雀、金丝雀的数、数组、对象、空的……）= 4175 次 `summarize`；同样的槽经文件与命令行 1830 次（1744 次退出 0，86 次退出 3）：stdout 与 stderr 里没有金丝雀，没有抛；一万条 `blockedRaw`、50 层深的体、一兆字节的字符串、一万字符的名字：用时有界、输出不超过 400 行 |
| R3 | 名字的遮蔽 | 同上 `maskName`、`maskPath`（逐段，最多 16 段，200 字符）、`maskHost`（端口至多 5 位） | 单元测试：每个阈值的两侧（5 / 6 位数字、7 / 8 位合计、15 / 16 个字符的字母数字词、11 / 12 个字符的十六进制词、标识符样的词两位与三位数字、被 `-` `_` 切开的令牌合计 15 / 16 个字符、48 / 49 个字符）、只有字母的词（32 个与 48 个字符）原样印出、仓库自己源码里的 40 个接口与字段名原样印出、每个字母表外的字符（空格、`=`、`%`、`?`、`&`、换行、NUL、右到左覆盖符、emoji、非 ASCII 字母、`/`）、非字符串、空串、占位符里的长度也不印六位数；**种子固定的随机令牌**（五种字母表 × 24 / 32 / 40 个字符，每格 4000 个）里照原样印出的份额不超过各自的上限（量到的数见第 6 点） |
| R4 | 拒绝，且消息不带文件里的东西 | `readCaptureFile`：先 `lstat`（链接、目录、fifo 不打开），再位置（逐级向上比设备与 inode，再向上找 `.git`），再权限位，再大小，再 `O_NOFOLLOW \| O_NONBLOCK` 打开并 `fstat` 复核（同一个文件、权限位），严格 UTF-8，`JSON.parse` 的报错不转述，缺字段只说工具自己的字段名 | 每种拒绝一条（仓库内、相对路径、git 树、linked worktree 的 `.git` 文件、指进仓库的目录链接与指进仓库子目录的目录链接、大小写不同的写法（在没有 `.git` 的树里）、符号链接与悬空链接、目录、fifo——真 `mkfifo`，且要在 2 秒内拒绝——、8 种权限位、一个松文件同时是空的或超限的（先说松）、空、刚好等于上限与差一字节、不存在、非 JSON 的 6 种内容、非 UTF-8、17 种形状不对的 JSON（含占位文件）），每条的消息里扫金丝雀；打开的标志位在间谍里核对（只读、`O_NOFOLLOW`、`O_NONBLOCK`）；间谍在 `lstat` 与 `open` 之间把文件改名覆盖、换成硬链接、放开权限位（6 种位），三种都被拒绝 |
| R5 | 输出只由名字与形状决定 | 所有清单排序（码元顺序，不用 `localeCompare`），不印时间、修改时间 | 同一个文件两次、改了修改时间、把每个清单反过来排，输出逐字节相同 |
| R6 | 只读这一个文件、不写、不连接 | 用 `openSync` + `readSync`，不用 `readFile`；源码里没有写文件、网络、子进程的导入 | 间谍：`fs` 的 20 个写函数一调就抛、`openSync` 只被叫一次（那个文件）、`readFileSync` 与 `readdirSync` 不叫、`net.Socket.connect` 不叫；源码的导入恰是 `fs`、`path`、`url`，并扫禁用的词 |
| R7 | 词汇与写入端一致 | `UNCOVERED_KINDS`、`notCoveredLabel` 的句子来自 `src/commands/capture.mjs` | 测试读那个源码，找出所有 `kind` 与未覆盖项的字面量，逐个在词汇里；worker 的三个部分（3 × 4 × 4）按零件拼出来逐个在；真实一次运行的所有 `uncovered` 与 `notCovered` 都被认出 |
| R8 | 不被注册命令引用 | `src/`、`bin/`、`package.json` 不提它们 | 扫 `src/` 与 `bin/`：没有名字、没有指向 `tools/` 的导入（两个工具的测试各一条；构建前就是绿的——它是守卫，不是行为——所以另做了一次演练：在一份拷贝（不是工作树）里往 `src/cli.mjs` 开头加 `import '../tools/capture-names.mjs';` 或 `import '../tools/with-identity.mjs';`，四种组合（两个导入 × 两个测试文件）每次恰好这一条红，其余全绿） |
| R9 | 读的人要看的数与顺序 | `render`：`recorded (all methods)`、配对的写法、末尾的摘要与固定说明、截断处说截了什么 | 金标（44 行与 15 行）；两条钉住读的人看的数与顺序的测试：重复的未覆盖项算两个、组按路径再按方法排、没应答的是 `unconfirmed`、`notFailed` / `attached` / 缺的部分按条数算、80 组 / 24 个名字 / 5 个形状的截断各说被截的部分有多少（含各方法的请求数）；帮助里有这些话 |
| V1 | 值只在子进程的环境里 | `childEnvironment` 只往子进程的环境放；`spawn` 的参数里没有值 | 假的 `spawn`：命令、参数、选项（除 `env`）里扫值；`env` 里：四个站点各一遍（`DY_EXPECT_SHOP_ID` 都有，`DY_EXPECT_AAVID` 只千川，`DY_EXPECT_USER_ID` 从不），其余变量原样，传进来的环境不被改，本进程的 `process.env` 在**每一次** `main()` 之后核对没变；真桩进程：它自己报告 argv、`execArgv`、三个变量有没有 |
| V2 | 擦除器：每个切点、长输出、不多扣 | `createScrubber`（见上） | 一行里两个值，一刀 / 两刀切在每个位置（2400 多个组合）加一个字节一个字节地喂；重叠 / 包含 / 相接 / 自己与自己重叠的值（`121212`）；随机文本 300 例对照一个按覆盖算的参照；三兆字节随机字节（含非 UTF-8）随机切；末尾的前缀在结束时放出；经假子进程的整条链（每个切点 × 两个流）与经真桩进程的（`split` 模式在每个切点分两次写，中间隔 40 毫秒；`big` 模式三万行 × 两个流，逐字对照） |
| V3 | 拒绝，不起子进程 | `main` 先 `--expect-*`，再 `DY_EXPECT_*`，再基线文件 | 三个变量各一条（含空串、两个同时）、三种 `--expect-*` 写法、空参数、9 种基线问题（含 `chmod` 不对）：退出码、一句话、**没有起子进程**（假 `spawn` 的调用数为 0）、消息里没有数字（除 `chmod 600` 这个固定提示）也没有值的任何片段；顺序一条；真命令行（`node tools/with-identity.mjs …`）在 `test/no-spawn.mjs` 之下：64 / 65 / 帮助 / 缺文件 / 权限不对，起了子进程就退出 97 |
| V4 | 基线文件的每个问题只说字段 | `readBaseline` | 30 种坏值 × 两个字段（前后空白、换行、符号、别的文字的数字、小数、指数、十六进制、长度差一、全零、超过 2^53 的数、布尔、数组、对象、负数……）：消息是两句固定的话之一，指明字段；5 / 6 位、20 / 21 位、25 / 26 位的边界；JSON 解析器的报错不转述；非 UTF-8 的字节拒绝 |
| V5 | 退出码与信号 | 子进程的码；信号退出的映射；四个中断信号各转发一次，监听器结束时摘掉 | 假子进程：9 个码、7 个信号的映射、四个信号各一次、第二次也转发、`SIGUSR2` 不转发、监听器数为 0；真桩进程：整个进程组收到 `SIGTERM`（子进程在自己的组里，只收到一次）、只发给工具的 `SIGINT`、先 `SIGHUP` 再 `SIGQUIT`（子进程第二次立即以 131 退出，就是退出码）；`dy session identity` 不符的 79 连同遮蔽的 ID 原样通过 |
| V6 | 不写文件、不连接 | 同 R6 | 在一个 `fs` 的 21 个写函数都会抛的进程里把六种运行各跑一遍（含桩子进程）：没有调用、`net` 没有连接、两个目录的快照不变、基线文件是唯一被打开的文件（只读、不跟链接、不等 fifo）；源码的导入恰是 `child_process`（只 `spawn`）、`fs`、`os`、`path`、`url` |
| V7 | 测试自己碰不到真的 `dy`、Chrome、会话 | 第 7 点 | 每个测试起的进程的环境都指向关着的端口、不存在的会话文件、测试自己的 home；真命令行的测试在 `test/no-spawn.mjs` 下，守卫自己有一条测试（具名导入的 `spawn` 也被拦）；测试里调 `main()` 必须说出要起的程序（假 `spawn` 或桩） |
| V8 | 读者走了不卡住 | `pump`（第 8 点 REG-01） | 内存里：读者销毁 / 已结束 × 两个流、读者在被等待时销毁、慢读者逐字节按顺序且不留监听器、只有 `write()` 的替身；真进程：桩子进程每个流 30000 行，读者的管道立刻销毁 / 读到第一块之后销毁，限时 20 秒，旧代码等满 20 秒，现在约 0.2 秒返回子进程的 0 |
| V9 | 不核对身份的命令不假装核对 | `WITHOUT_IDENTITY_CHECK`、`commandWithoutCheck`（第 8 点 OD-08） | 5 个命令各一句固定的话（用表里的名字、不回显输入），其他命令（含 `session identity`、`__proto__`、`toString`）没有；被拒绝的运行没有这句话；这张表等于「帮助里不提 `--expect-shop-id` 的 `dy` 命令」，而 330 条具名命令都提 |

**3. 测试**

- `test/capture-names.test.mjs` 51 条（夹具 `test/capture-names-fixture.mjs`），`test/with-identity.test.mjs` 54 条（桩 `test/with-identity-stub.mjs`，守卫 `test/no-spawn.mjs`），`test/w0-tools-mutants.test.mjs` 8 条（变异表与跑器本身，第 4 点）；既有测试文件一个字没改。第一版是 42 + 43 + 8 = 93 条，第二轮（第 8 点）加了 9 + 11 = 20 条，共 113 条。
- **红 → 绿（第一版）**：先只写测试、工具文件是一个空模块：W0-1 的 36 条里 35 条红（绿的一条是 R8 的守卫，它在工具存在之前和之后都成立）；W0-2 的 39 条里 38 条红（同样，绿的是守卫）。工具写好之后 W0-1 第一遍 31 / 36 绿，五条红都是我的测试期望算错了（一个主机名的字数、32 个字母的词在「太长的名字」之前先是令牌、单元素数组的 `×1`、被一个说明性片段误认作种类的字面量、测试里写成了非 JSON 的 `"str"`），改测试不改工具；W0-2 第一遍 36 / 39 绿，三条红：两条是测试自己的错（见第 7 点），一条是源码扫描的正则把 `RegExp.exec` 当成了 `child_process.exec`。变异检查之后加的钉子（第 4 点）是对正确代码的钉子，不可能先红——它们各自对为之而写的变异红。
- **红 → 绿（第二轮）**：每一处行为的改动都先写测试、看它红、再改代码。真进程的「读者走了」测试在旧代码上等满 20 秒后失败（评审者的复现脚本我跑了三次，三次都是 12 秒后仍未返回），内存里的那条 3 秒后失败；遮蔽的 7 条在旧代码上红（`getInActiveCrowdOnAudiencePackage` 被写成 `<id>`、24 位的 base64url 令牌有 26.3% 照原样印出……）；大小写不同的写法在旧代码上被读（两个工具各一条，这台机器的文件系统不区分大小写）；打开之后被放开权限位的文件在旧代码上被读（两个工具）；输出的新行与新顺序 4 条红，「不核对身份的命令」3 条红，帮助的 2 条红。其余是对正确代码的钉子（评审者的 4 个有效的幸存变异、REG-02 的几条、8 KiB 的边界、全表变异检查留下的 5 个幸存者），它们不可能先红，各自对为之而写的变异红（第 4 点）。写这些测试时找到的错都在测试里：我自己的「慢读者」测试没等慢读者把数据处理完就比较（工具无法等一个不是它的流）；一个期望忘了前缀 `x` 本身就是小写字母（所以整个名字被当成一个切开的令牌）；一个 19 个字符的词我当成了「短词」。
- **金标**：一个每个清单都有东西的结果（`goldenResult`）逐字对照 44 行输出（第一版 42 行），一个全空的结果对照 15 行（第一版 13 行）；同一个文件经命令行和直接调用，输出相同，文件原样不动。
- 用时：W0-1 的文件约 1.5 秒，W0-2 的约 4.7 秒（含几十个桩子进程）。

**4. 变异检查**（`tools/w0-tools-mutants.mjs`，197 个手写变异（第一版 132 个，第二轮加了 65 个，见下），一次一个地施加在这个工作树的拷贝上，从不在工作树里；跑器在每个任务一份拷贝里跑工具自己的测试文件，环境到不了 Chrome 的调试端口也到不了会话，一个挂住的运行连同它起的整个进程组一起杀；`--check` 几秒内核对每个 `find` 在文件里恰好出现一次）：

- **第二轮（第 8 点）**：加了 65 个——W0-1 的 N67–N112（46 个）、W0-2 的 W67–W85（19 个）——改写了 3 个（N05、N08、N12：它们改的那几行变了，旧的 `find` 找不到了）。按类别：遮蔽的词、标识符例外与被切开的令牌 15 个（N67–N81）；文件的位置 5 个（N82–N83、W73–W74、W85）；打开的文件（权限位、换了文件）6 个（N84–N86、W75–W77）；输出的各行与数（主机、字符串数组、摘要、说明、配对、顺序、各种个数、三处截断与三个上限）26 个（N87–N112）；读者走了 6 个（W67–W72）；不核对身份的命令 5 个（W78–W82）；大小上限 2 个（W83–W84）。
- **第二轮的结果**：整表跑了四遍。第一遍对 `d9dee02` 的代码，193 个：187 个被杀死，6 个存活：N38（有解释）和 5 个没有解释的——N33、N34、W15、W16（权限位在路径上的那一次查：打开之后的第二次查说同样的话，所以所有给「内容正常的松文件」的测试仍过；分得开两次查的是顺序，权限位在大小之前，现在钉住了一个又空又松的文件）和 N37（按拼写而不是真实路径判断位置：逐级比 inode 的新写法每一级都跟着链接走，旧测试里「链接到仓库根」不再能证明用的是真实路径，要「链接到仓库深处的目录」才能）。五个都是测试的缺口，不是代码的错，补了测试，另加 W85（同一个变异，W0-2 的表里原来没有）。另有一个变异（`gone()` 里 `writableEnded` 的那一半去掉）活下来，查明那一半是死代码——Node 会销毁一个结束后又被写的流——所以删了代码、没有写解释，表里相应的两个变异随之去掉，后面的编号顺延。第二遍对 `4d15d22`，197 个：196 个被杀死，1 个存活（N38，有解释），340 秒。第三遍对 `f921e0f`（with-identity 的帮助文字与两处注释改过之后）：同样 196 / 197，310 秒。第四遍，也是最后一遍，对最后一个代码提交 `d55ba93` 的干净导出（与 `4d15d22` 相比只改了 with-identity 的帮助文字、一条帮助测试、capture-names 的两处注释和一条测试里的等待方式）：**197 个：196 个被杀死，1 个存活（N38，有解释），0 个无法施加，250 秒。**
- **最后一遍按类别**（个数 / 被杀死）：遮蔽的基本件 N01–N20 20 / 20；形状 N21–N31 11 / 11；读文件 N32–N46 15 / 14（N38 有解释）；digest 与文字 N47–N59 13 / 13；命令行 N60–N66 7 / 7；第二轮的遮蔽（词、标识符例外、被切开的令牌）N67–N81 15 / 15；文件的位置 N82–N83 2 / 2；打开的文件 N84–N86 3 / 3；输出的各行与数 N87–N112 26 / 26。W0-2：命令行与环境 W01–W11 11 / 11；基线文件 W12–W29 18 / 18；擦除器 W30–W39 10 / 10；起 `dy` W40–W56 17 / 17；`main` W57–W66 10 / 10；第二轮的读者走了 W67–W72 6 / 6；文件的位置 W73–W74、W85 3 / 3；打开的文件 W75–W77 3 / 3；不核对身份的命令 W78–W82 5 / 5；大小上限 W83–W84 2 / 2。合计 197 / 196。
- 第一版 · 范围：W0-1 的 66 个——每条遮蔽规则关掉和每个阈值差一（数字串 6 / 7、合计 8 / 9、令牌 32 / 33、16 / 17、12 / 13、驼峰规则、名字上限、字母表、键字母表里加空格、占位符带前四个字符）、路径不遮 / 不限段、主机不遮 / 端口 6 位、数目 / 布尔 / 词汇不挡、形状（深度、键数、混合数组、字符串 / 数字被印出、查询值被印出、键不解码、文件部分按内容定型、二进制 / 文本被印出）、读文件（链接、权限位全部 / 只「其他」、位置、git 树、真实路径、大小、空、`O_NONBLOCK`、`O_NOFOLLOW`、解析器报错转述、严格 UTF-8、必需字段、占位文件、数组当对象）、digest（头值、`--block` 文本、`notCovered` 原话、「失败」句子里的自由文字、种类原话、`uncovered` 地址带查询、`leftPage` 报错、`notFailed` 报错、排序、分组忽略方法、`answered` 对调、数目 / 个数原样印出）、命令行（`--help`、多个文件、重复未知选项、异常原话、被导入时运行、退出码）；W0-2 的 66 个——命令行（`--` 之后的 `--help`、重复选项、任意站点、空参数、只拒 `--expect-shop-id`、永不拒）、环境（空串不算已设、只看 SHOP、aavid 给每个站点、改了传进来的环境、shop 变量带 aavid、值进了本进程的环境）、基线（链接、非普通文件、位置、权限位、上限一兆、不精确的数、`trim`、5 位、21 / 26 位、全零、解析器报错转述、消息带值、git 树、`O_NONBLOCK` / `O_NOFOLLOW`、非严格 UTF-8）、擦除器（相接分成两段、扣住的尾巴差一、不扣开头、只看第一个值、结束时丢掉扣住的、不接上上一块、string 按 latin1、只找第一处出现、找下一处跳过整个值、替换成空串）、子进程（不自成进程组、输出直通终端、值在 argv 里、值在本进程的环境里、信号不转发 / 只转发 SIGINT / 转发两次 / 监听器不摘、信号退出码错、中断信号退出 1、忽略子进程的码、两个流不擦、结束时不放出扣住的、不等输出完就给码、起不来给 1、起不来的错误码不检查、读者走了不处理、用 shell 起）、`main`（`DY_EXPECT_*` 已设不拒、`--expect-*` 不拒、拒绝用用法的码、用法消息重复参数、不用传进来的环境、命令行不设退出码、起的不是 `bin/dy.mjs`）。
- 第一版 · 结果：132 个：131 个被杀死，1 个存活（N38，有解释），0 个无法施加（经过见下）。**唯一的存活者 N38 有解释**：大小在两处核对（打开之前的 `lstat` 一次、打开之后的 `fstat` 一次），去掉第一处，第二处用同样的话拒绝同一个文件，没有测试能区分——它是两层里的一层；表里写着，跑器在它被杀死时（解释过期）也会退出 1。
- 表与跑器自己的测试（`test/w0-tools-mutants.test.mjs`，8 条；第二轮只把 id 的格式放宽到三位数字）：表里的 id 唯一、测试文件都在、预期的存活者只有 N38；`--check`（工具改了而表没改，这里红；找不到与出现不止一次都算 BAD）；`--list`；跑 N01 与 N38（一个被杀、一个存活且有解释，退出 0，工作树与每份拷贝原样）；合成的表里没有解释的存活者、解释过期（被杀死的解释过的变异）、改不动的变异各被点名并使运行退出 1；挂住的运行连同整个进程组被杀、不留下没有父进程的测试进程；暂存目录是工作树本身、在其中、或经链接进入其中，都在建任何东西之前被拒绝。写这些测试时找到的错：在测试里再起 `node --test`，子进程环境里的 `NODE_TEST_CONTEXT` 让它把自己当成测试跑器的孩子，不经跑器直接跑文件、退出 0——每个变异都「存活」；跑器现在把它从环境里删掉。
- 第一版 · 经过：第一遍 70 个结果时停下（W0-2 的几个变异去掉了一个拒绝，测试里的假子进程永远不结束，一个变异占 180 秒）：已出的 N 系列里 N40、N41（打开的标志位）、N52（未覆盖项的地址带查询）、N56（分组忽略方法）、N58 / N59（数目原样印出）活下来，各加一条测试；假子进程现在 3 秒（拒绝测试里 0.1 秒）后自己结束，等真进程的地方都有上限，跑器杀进程组（这之前被杀的测试跑器留下过没有主人的 `node --test` 进程，已手工清理）。第二遍 123 / 130 被杀，活下来的：N38（解释），W27、W28（基线文件打开的标志位）、W29（非 UTF-8 的基线）、W38（自己与自己重叠的值）、W43（值放进本进程的环境：前面的调用已经放过，所以 `before` 就含着它）、W54（子进程报告结束但管道还没关时不等输出）——各加一条测试；第三遍 129 / 130（N38）；之后加了「读者走了」的修复和 W65 / W66 两个变异；跑器的测试写好、两处 HELP 改定之后，对最后的代码再跑一遍整张表（132 个，3 个任务，123 秒）：131 个被杀死，1 个存活（N38，有解释），0 个无法施加。

**5. 整套与日期扫描**（对提交状态做的干净导出：`git archive` 解开在一个空目录里，不是工作树；`tools/dev/gate.sh`，看退出状态；并发 3、`nice -n 15`）：

- **第二轮**（对最后一个代码提交 `d55ba93` 的干净导出；`src`、`bin`、`tools`、`test`、`package.json` 与最后一次提交的树逐字节相同，只差文档：这一点里填进去的数字，和各文档里的措辞）：**整套 6984 条：6983 通过、0 失败、1 跳过，293 个测试文件**（`cd95d14` 上是 6871 条、290 个文件；多出的 113 条、3 个文件就是这一节的 51 + 54 + 8 条和它们的三个测试文件），`gate.sh` 退出 0。**十一个时钟 / 时区的日期扫描**（`tools/dev/date-sweep-future.sh <导出> ./tools/dev/fake-now.mjs`，十一个时钟是真实时钟、10 月 1 日 00:05、10 月 7 日、11 月 1 日、12 月 31 日 23:58、2027 年 1 月 1 日、3 月 1 日、7 月 7 日、2028 年闰日、UTC 比北京晚一天、洛杉矶）：各 6983 条通过、0 失败（另 1 条跳过，和平时一样），共用 19 分 55 秒；整套并发 3（用的是脚本的拷贝，只在测试命令里加了 `--test-concurrency=3`，仓库里的脚本没有改）。两个工具不读日期（变异检查的跑器只用时钟量用时），新测试只用时钟量经过的时间；扫描说明这些新测试在这十一个时钟下也过。更早的两遍不算数：对 `4d15d22` 的导出，整套 6984 条全过，日期扫描跑了十一个时钟里的前七个（都是 6983 条通过、0 失败）就因为随后改了 with-identity 的帮助文字与两处注释而停掉；对 `f921e0f` 的导出，整套 6984 条全过、整表 197 个里 196 个被杀死（310 秒），日期扫描跑完第一个时钟（6983 条通过、0 失败）就因为随后把一条测试里的固定等待改成了轮询而停掉。
- **第一版**（`e59bd53` 的导出）：整套 6964 条：6963 通过、0 失败、1 跳过，293 个测试文件，`gate.sh` 退出 0；十一个时钟 / 时区的日期扫描各 6963 条通过、0 失败，共用 17 分 40 秒。更早的一遍整套（`587903d`，还没有跑器的测试：6955 条、292 个文件）也是全绿；那一遍的日期扫描跑完两个时钟（都全绿）就停了（跑器的测试和一处 HELP 要改，要重来一遍），不算数。

**6. 没做、限制**

- **从未读过真实的抓包文件、真实的基线文件，从未有意地对真实平台用过**：所有证据都来自测试编造的文件与桩进程。读真实文件、真实基线是 run 0 的一部分，仍等你对 [EVIDENCE-CAMPAIGN 第八节](EVIDENCE-CAMPAIGN.md) 第 1 项 (a) 说「做 run 0 的第一个窗口」。
- **第二轮的修复经过一次独立检查**（2026-10-08）：检查者在干净导出上重跑整套与 3 个时钟、整张变异表（197 个）加自己的 29 个变异，用真实写入端加注入、发现名字槽的方法和一个故意回显环境的桩做 dy 重新攻击，只剩 5 条较轻的发现：带 V 版本后缀的名字被藏（已改：版本后缀算名字的一部分）、读者提前离开（`| head`）时以栈和退出 1 结束（已改：忽略 EPIPE，退出码不变）、两处测试缺口（已补）、带连字符的 UUID 只被部分遮（已改：整个 UUID 遮成 `<id>`）、合并时的文档清单。新加的 3 个变异（N113–N115）与改写的 3 个（N12、N67、N68）全被杀死；表现在 200 个。金丝雀、变异表和夹具大多出自同一个人，它们能证明的仍是「这些槽、这些改动」，不是「没有别的泄漏路径」。
- **W0-1 没做的**：比较器（请求构造函数对被拦请求逐项比，第二节 20）；读 `raw`（`--with-values` 的页面读与应答）；读 `driver` 块（`--script` 运行的记录；[EVIDENCE-CAMPAIGN](EVIDENCE-CAMPAIGN.md) 0.3 要读它，现在只能看 stderr 上的 `[DRIVER] the script ended: …` 一行）。
- **W0-1 的限制**：它向文件系统问文件上面各级目录的真实路径、设备与 inode、和每一级里有没有 `.git`（`realpath`、`stat`、`existsSync`，查元数据），用来判断文件是不是在仓库或 git 工作树里；这不是读别的文件的内容（间谍检查里 `readFileSync` 与 `readdirSync` 没被叫、`openSync` 只开了那一个文件）。**遮蔽是启发式的，第二轮换了一种取舍**：把长的字母词从令牌改成名字（独立检查之后又把末尾的「V 加一两位数字」算作名字的一部分）：按第 1 点的量法，仓库自己的 839 条 API 路径字符串只改动 1 条、其中 156 个 12 个字符以上的词只藏 1 个，都是同一个真的十六进制摘要；代价是**没有分隔符的随机令牌放过得多了**。同一批种子固定的随机令牌（每格 4000 个）照原样印出的份额，第一版 → 第二轮：base62 24 位 0% → 1.55%，32 位 0% → 0.28%，40 位 0% → 0.05%；base36 24 位 0.10% → 0.10%；十六进制各长度 0% → 0%；base64url（含 `-` `_`）24 位 26.27% → 1.95%，32 位 9.25% → 0.47%，40 位 4.22% → 0.13%（被 `-` `_` 切开的令牌现在按整个名字判，所以好得多）。这只是名字槽里放了值才有的事：真实的写入端的名字槽里没有见到过值。照原样印出的还有：只有字母的名字（到 48 个字符）；不到 16 个字符的字母数字混合词；不到 12 个字符的十六进制词；合计不到 16 个字符的被切开的令牌；被 `.` 切开的令牌（点号分隔的名字，如主机名与带点的键，各段自己判，测试里钉着）；合计 7 位以下的数字（真实的 ID 都在 10 位以上，评审者建议把 8 降到 7、把十六进制的 12 降到 9，会多藏合法的短名字，没改）；长得像驼峰标识符的名字（有大写、每个大写后面是小写、至多两位数字）。已知仍会被藏起来的真名字的形状：以大写字母结尾的（`…Roi21H`），大写字母后面直接是数字的（`isHitLiveR1GrayList` 一类）；不同的这类名字在输出里会并成一行。一个 Title-Case 的头名带数字（`X-Tt-Logid-V2-Header-Name`）会被当成令牌藏起来，测试里钉着。占位符 `<key:N chars>` 印出被遮蔽的那个名字的长度。JSON 的整数样键名按 JavaScript 的顺序（排在别的键前面）；键名按遮蔽后的样子归并，不同的 ID 路径归成一行（`/plan/<digits>`）；`Fetch` 层的类型词汇和 `via` 的词汇是写死的一张表，写入端加了新词会显示成 `<other>`（测试只核对种类词汇与句子）；`notBlocked` 整段印出，与分段的清单重复（它是写入端自己的并集字段，第 8 点 REG-03）。
- **W0-2 的限制**：在终端里按 Ctrl-Z 只会停下工具，子进程在自己的进程组里会继续跑；擦除器只认字面文本，不认换了写法的值（加了逗号、拆开、base64），也**不看数字的边界**（6 位的店铺号也会从更长的数里被擦出一段，被擦的裸 JSON 数字不再是合法 JSON）；stdout 与 stderr **分开拷贝，两者之间的先后不保留**（直接跑是 out0 err0 out1 err1…，经它是各自的顺序）；子进程的环境同一个用户读得到（`ps` 的环境选项），值在那里没有藏；被 `SIGKILL` 杀掉的工具带不走子进程（子进程有自己的进程组，会继续跑）；一个以「像某个值的开头」的数字结尾的输出，在下一块输出或结束之前被扣着（至多最长值减一个字节）；`--site` 与 `dy` 的参数里的站点不核对一致（`--site fxg` 配 `qianchuan …` 的命令时，只检查店铺，不检查广告账户）；**基线文件两个字段每个站点都要**，即使站点不用 `aavid`；对 `capture` 等五个不核对身份的命令只说一句话、不拒绝；经它的具名命令多一个身份核对 GET（所以 EVIDENCE-CAMPAIGN 0.0 的 `audience-packages` 不经它）；`stdin` 直接交给子进程。
- 命令数没变（330 条）；README、HANDOFF 里主线的测试总数（6871）没改——这个分支没有并入主线，并入时按干净导出重数；这个分支自己的数见第 5 点，并入时要改的行见第 8 点 REG-07。

**7. 失误：测试里的一个错误让真实的 `dy session identity` 跑了三次**

W0-2 的第一版「真命令行」测试，本意是测「环境里已设 `DY_EXPECT_SHOP_ID` 时工具拒绝并且不起子进程」。测试自己的辅助函数 `cleanEnv` 在合并了这条变量**之后**又把三个 `DY_EXPECT_*` 删掉了，所以工具没有拒绝：它读了编造的基线文件，起了它默认的子进程——真的 `bin/dy.mjs`，参数是测试给的 `session identity`（没有 `--site`：四个站点）。子进程不在测试的离线守卫之下，端点是默认的 `127.0.0.1:9222`，而那一刻调试用的 Chrome 正监听着它（之后用 `lsof` 看到，没有去连）。这个测试在工具写好之后跑了三遍（数条件、列失败、看细节），所以**最多跑了三次**；每次测试花了约 20 秒，工具以 1 退出，我没有看子进程印了什么。`session identity` 是只读命令（每个站点一个 GET，经那个站点已开的标签页；某个站点没有已开的标签页时，它会在该站点首页**开一个后台标签页并留着复用**），这里没有业务写，没有对任何对象的写请求；但它动了你的 Chrome-Debug：最多每次四个只读身份 GET，以及最多四个留下的后台标签页（没有已开标签页的站点各一个）。**请你看一眼 Chrome-Debug 里有没有多出来的、我没有开过的后台标签页（抖店、罗盘、千川、百应首页），有就关掉**；我没有连过 9222 去查，也没有留下任何东西可以让我知道。
修复与守卫：`cleanEnv` 先删后合并；每个测试起的进程的环境都指向关着的端口（`DY_CDP_ENDPOINT=http://127.0.0.1:9`）、不存在的会话文件和测试自己的 home，所以就算再错一次也到不了 Chrome 和会话；真命令行的测试在 `test/no-spawn.mjs` 之下（任何子进程都以 97 结束，守卫自己有一条测试，具名导入的 `spawn` 也被它拦）；测试里调 `main()` 必须说出要起的程序（假 `spawn` 或桩）。这之后没有任何测试能起真的 `dy`；变异检查的跑器同样用一个到不了端口的环境。这次失误现在也写在 [EVIDENCE-CAMPAIGN](EVIDENCE-CAMPAIGN.md) 0.0 第 4 步（窗口前数千川标签页时一并看）和 [HANDOFF](HANDOFF.md) 页首，工具自己的帮助里也写着（它「has never been run on a real baseline file or, on purpose, with the real dy」）；第二轮的所有测试都按同样的守卫写（每个起的进程指向关着的端口，用桩，不起真的 `dy`），没有再起过真的 `dy`、Chrome 或平台。

**8. 第二轮：两位评审者对 `a695c8e` 的 17 条发现，与怎么处理的**（2026-10-08；一位看输出纪律与泄漏，编号 OD-01 至 OD-09，一位看回归与文档，编号 REG-01 至 REG-08；他们用桩与编造的文件，没有碰真实文件、`dy`、Chrome 或平台；没有 blocker：REG-01 一条 major，OD 与其余 REG 是 minor 与 note。OD-02 与 REG-01 是同一个缺陷。处理在提交 `67818ae`、`d9dee02`、`a1d5fdf`、`4d15d22`、`f921e0f`、`d55ba93`）

| 编号 | 级别 | 发现 | 处理 | 钉住它的 |
|---|---|---|---|---|
| OD-01 | minor | 只有字母的长词（≥32 个字符；≥24 个字符且 ≥4 个大写）被当成令牌，真实的接口名（run 0 第一页的 `getInActiveCrowdOnAudiencePackage`）被写成 `<id>`，同一前缀下的不同接口并成一组 | **已修。** 只有字母的词是名字；含数字的 ≥16 个字符的词才是令牌，除非长得像驼峰标识符（有大写、每个大写后面是小写、至多两位数字）。评审者建议的「那两条规则加上含数字」我先量了：它仍会藏掉 20 个仓库里真实的、只带一位版本数字的词（`ListRoi2ProductNotDeleted`、`getBizUserListv2`……），所以多加了标识符例外，且要有大写（否则 16 位的小写 base36 令牌有 12.4% 会被放过）。量到的见第 6 点；取舍也在那里：没有分隔符的随机令牌放过得多了 | 仓库自己的 40 个名字、只有字母的词与标识符例外的边界、种子固定的随机令牌；N05、N08、N67–N73 |
| OD-02 / REG-01 | minor / **major** | stdout 或 stderr 的读者走了、且子进程输出超过管道缓冲时包装器永远不返回：对已销毁的流 `write` 恒返回 false，`pump` 暂停子进程的管道等一个永远不来的 `drain`，子进程写满管道卡住；子进程被外部杀掉后顶层 await 悬着，Node 以 13 退出；裸 `dy` 同样情形忽略 EPIPE 跑完；第一版的测试里子进程只写两行 | **已修。** 我用评审者的脚本复现了：三次都是 12 秒后仍未返回。现在读者已销毁就丢掉子进程之后写的、但继续读它；读者在被等待时走了，靠 `close` 放开子进程；等待结束就摘掉监听器；慢读者照旧被等待。真进程测试（桩子进程每个流 30000 行，读者的管道立刻销毁 / 读到第一块后销毁）旧代码等满 20 秒，现在约 0.2 秒返回子进程的 0。桩的 `big` 模式加了 25 秒的自毁，卡住的场景不会比测试活得久 | V8 的各条；W67–W72 |
| OD-03 | minor | 评审者自己的 52 个变异里 4 个有效的活下来：打开之后 `ino` / `dev` 的核对（两个工具）、`whereOf` 里主机的遮蔽、JSON 体里的字符串数组（夹具的数组里全是对象） | **已修（测试缺口，代码本来是对的）。** 间谍在 `lstat` 与 `open` 之间改名覆盖、换硬链接；已覆盖主机里带 ID 的标签与令牌标签；夹具的体里加了字符串数组（+12 个金丝雀，现在共 142 个）和 `shapeOf` 的直接断言 | 「what was checked is what is read」（两个工具）、「the host of an uncovered address」、夹具；N86–N88、W77 |
| OD-04 | minor | 名字里较短的令牌、被 `-` `_` 切开的令牌、被分隔符切成小段的数字原样印出 | **一半已修。** 被 `-` `_` 切开的令牌现在按整个名字判（≥16 个字母数字、有数字、大小写都有、不像标识符）。评审者建议的「去掉分隔符后 ≥16 个且有数字」会把 102 个仓库里真实的 snake_case 字段名（`is_alliance_menu_v2` 之类）藏掉，所以加了「大小写都有、不像标识符」：仓库里 0 个多藏，24 位的 base64url 令牌放过的份额 26.27% → 1.95%。**没改**：十六进制词的下限（仍 12）、合计数字的阈值（仍 8）、不到 16 个字符的混合词——都是名字槽里放了值才有的事，真实的写入端的名字槽里没有见到；真实的 ID 都在 10 位以上，降到 7 位或 9 位只会多藏合法的短名字 | 「a token cut into short words」「seeded random tokens」；N74–N81 |
| OD-05 | note | 占位符印出精确长度，名字槽里的值字符在字母表之外时，长度加字符集能还原位数 | **没改。** 占位符里的长度是被遮蔽的那个名字的长度，不是任何值的长度（值从不经过 `maskName`）；任务书自己写的占位符就是 `<key:12 chars>`；评审者的例子（`%31%32…%36` → 18 个字符）还原出的是「6 位」这个位数，而账号 ID 的位数是公开的；分桶是一行的改动，你要的话另说 | — |
| OD-06 | note | 「在仓库内」是区分大小写的字符串前缀比较，macOS 默认不区分大小写，换一种大小写写路径就绕过第一道检查（没有 `.git` 的拷贝，如导出，会漏） | **已修。** 逐级向上比设备与 inode，不比拼法。这台机器的文件系统不区分大小写，两个工具各一条测试在旧代码上红（在没有 `.git` 的临时树里，大写写法的同一个文件被读了）；在区分大小写的文件系统上这两条跳过并说明 | N82、N83、W73、W74；N37、W85（链接到仓库深处） |
| OD-07 | note | 权限位只在 `lstat` 的结果上查，打开后的 `fstat` 不再核对权限位与属主 | **一半已修。** 打开之后对打开的文件再查权限位（两个工具；旧代码上红）。**没加属主检查**：别的用户的 0600 文件本来就打不开（除非 root），任务书没要求，加了会在 root 下误拒 | 「what was checked is what is read」；N84、N85、W75、W76；顺序的钉子 N33、N34、W15、W16 |
| OD-08 | note | 对 `dy capture`（run 0 的窗口命令）等不做身份核对的命令，包装器一声不吭，帮助却说「dy 在运行前核对身份」 | **已修。** 对 `capture`、`doctor`、`sites`、`session export`、`session status` 照常起子进程，在 stderr 上说一句固定的话（用表里的名字，不回显输入）；帮助改成「发请求的命令才核对」；一条测试把这张表钉在源码上（它恰是帮助里不提 `--expect-shop-id` 的那些命令，330 条具名命令全都提） | V9 的各条；W78–W82 |
| OD-09 | note | 擦除器是子串替换，没有数字边界；只认字面文本 | **只改文档**：帮助里加了一段（测试读它）。不改代码——`dy` 自己只印遮蔽后的 ID，不印整个 ID | 帮助的测试 |
| REG-02 | minor | 评审者的 38 个非安全变异里 14 个活下来：分组与顺序、重复项的个数、`answered: null`、配对的写法、`notFailed` / `attached` / 缺的部分的个数、三处截断提示里的数字、基线文件 8 KiB 的边界 | **已钉。** 两条新的 `summarize` 测试（数与顺序、截断说它截了什么）、`notCovered` 重复句子的一条、8 KiB 恰好一条。近似等价的 `signalExit` 的未知信号名（退出 1）没动：Node 的信号名都认得 | R9；N89–N112、W83–W84 |
| REG-03 | minor | 没有固定的限制说明；空闲窗口里 `notBlocked` 整段重复前面的清单；`requests`（含 GET）紧挨 `interceptedWrites` 容易读错，配对没标是哪两个数；超过 80 组只提示「还有 N 组」 | **大半已修。** 输出末尾加了一行摘要（决定停不停的几个数）和一句固定的说明；`requests` 改名 `recorded (all methods)`；配对写成 `scriptsOff in 1 of 2`、`frames navigated 0 of 3`；截断处说被截的部分各方法有多少个请求（`uncovered` 说各种类有几项）。**没改**：`notBlocked` 仍整段印出——它是写入端自己的并集字段（`beforeArming` + `afterWindow` + `escaped`），整段印出让读的人看到写入端自己的并集和分段是否一致；藏掉重复，就要在每个文件里证明「相同」，说错了就藏了东西；屏幕被推走的问题由末尾的摘要解决 | R9；N89–N94、N101–N106 |
| REG-04 | minor | 规则 4 与规则 1 把合法的长驼峰接口名遮成 `<id>`，且这一节的限制里没写 | **已修，同 OD-01**；限制写进了第 6 点 | 同 OD-01 |
| REG-05 | minor | EVIDENCE-CAMPAIGN 0.3 要读 `driver` 块，第二节 19 又不许 `cat`，而 `capture-names` 不读它，「没做」的几处漏了这一项 | **只改文档与工具的说明，没有做读取器**：最小版的范围是任务书定的，读 `driver` 块是 W0-1 的其余部分。`capture-names` 的文件头与 `--help` 说它不读 `raw` 与 `driver` 块；EVIDENCE-CAMPAIGN 第一节 3 的行、第二节 9、0.1、0.3（写明现在只能判到「脚本是否 ok」，通过判据里行数、`dialogCount`、`iframes` 那一项做不到）、第七节阶段 0、第八节 11，MODULE-MAP LOCAL-05，HANDOFF 页首，都加了 | 帮助的测试 |
| REG-06 | minor | 构建时的失误没有出现在操作者读的 EVIDENCE-CAMPAIGN 里（0.0 第 4 步要数千川标签页，多出来的首页标签页会被点名为 `[UNCOVERED] other tab`）；「从未对真实的 `dy` 运行过」的无限定说法与第 7 点矛盾 | **已改文档与帮助。** 0.0 第 4 步写了那次失误与「请看 Chrome-Debug」；各处改成「没有在真实的文件上运行过，也没有有意地对真实平台用过」；`with-identity` 的帮助与文件头改成「never been run on a real baseline file or, on purpose, with the real dy」；HANDOFF 页首请操作者看一眼 Chrome-Debug | 帮助的测试 |
| REG-07 | note | 并入 `main` 之后，CLAUDE.md、HANDOFF、MODULE-MAP、本文页首的测试总数与「未并入」要改 | **没改，并入时再改。** 分支没有并入，并入也不是我能决定的（并入、推送各要你的同意）；现在把它们改成「已并入」，文档在并入之前就说假话了。试合并没有冲突（评审者做过：并入结果的树与分支的树逐字节相同，可以只快进）。并入时要改的：CLAUDE.md 页首的基线句子与测试总数；HANDOFF 零.1 / 零.3 / 第一节 1 的并入名单、测试总数与「未并入」两处；MODULE-MAP 页首与 LOCAL-05 的「分支……」；本文页首的最新增量与第一节；测试总数按并入树的干净导出重数（这一分支自己的数是第 5 点：6984 条） | — |
| REG-08 | note | 三处行为文档没写：stdout 与 stderr 的相对先后不保留；基线文件对每个站点都要 `aavid`；经它的 `audience-packages` 会多一个身份核对 GET，超过 0.0 第 8 步的 4 个 | **已改文档与帮助**：三条都写进帮助（测试读它）和第 6 点；EVIDENCE-CAMPAIGN 0.0 第 5、8 步写明 `audience-packages` 不经 `with-identity` | 帮助的测试 |

没有改的，一句话：OD-05（占位符里的长度）和 REG-07（并入时才改）两条整条没改；OD-04 的十六进制 / 数字阈值、OD-07 的属主、REG-03 的 `notBlocked` 去重各有一部分没改。其余 15 条有改动（OD-02 与 REG-01 是同一个缺陷，算两条），其中 OD-09、REG-05、REG-06、REG-08 只改了文档与帮助。

## 二十七、证据战役 run 0 的第一个窗口：千川定向包管理页（2026-10-08 16:09–16:11，真实平台，只看不点；工具自己的平台请求 4 个，全是只读 GET；业务写 0）

**授权与范围**：用户 2026-10-08 贴来一份方案（Codex 拟）并说「继续」：只做 [EVIDENCE-CAMPAIGN](EVIDENCE-CAMPAIGN.md) 第八节第 1 条 (a)，即 run 0 的第一个窗口；在操作者的 Chrome-Debug（9222）里由工具用 `--url` 自己开标签页；窗口 50 秒、第 20 秒武装；从一开始就加 `--block send-self-customer-award`（第五节「选哪一页」的办法 (2)）；不带 `--script`，不点击、不输入、不建对象、不保留标签页；身份期望用仓库外有出处的基线，完整值只进子进程环境，窗口前后都核对 `MATCH` 和定向包列表；操作者的其他标签页保留，记为 `other tab` 未覆盖，**不据此授权后续任何点击或写入窗口**；工具请求与页面自发请求分开计；做完这一个窗口就停。

**窗口前**（第五节 0.0；全部在用户说「继续」之后的同一个下午）：`git status` 干净，main 是 `fece43d`（W0 工具刚快进并入）；离线演练 `test/capture-*.test.mjs` 403 条全过；`tools/capture-e2e.mjs` 最近一次整表是第二十四节第 10 点那一次（并入 `driver-wiring` 的树，108 / 108）；证据目录 `~/Desktop/douyin-engineering-evidence/evidence-campaign-2026-10-08/`（0700）。基线文件先用一条不联网的 `dy sites` 过了一遍 `tools/with-identity.mjs` 的检查（接受，0 个平台请求）。`dy doctor --site qianchuan`（不发平台请求）：Chrome 154，第一个就绪的千川标签页是定向包管理页（第二批 `--keep-tab` 留下的那个）、在站内、页面 SDK 都在。

**覆盖声明**（第六节模板）：

```
【抓包记录 run0-1｜2026-10-08 16:09】
目的与对象：/tools/audience-package/package-manage/pkg-manage（千川定向包管理页）；不学写请求，只看拦截在真实平台上是否按设计工作、页面自己的噪声是什么；对象：无
命令：dy capture --site qianchuan --url /tools/audience-package/package-manage/pkg-manage --block-writes --block send-self-customer-award --arm-after 20 --seconds 50 --out <证据目录>/run0-1-pkg-manage.json（--script：否）；退出码 0；16:09:42 至 16:10:37
标签页：工具用 --url 自己开的后台标签页（[TAB] 目标前 8 位 F7C12A29）；同站别的标签页 5 个（/home ×2、/tools/audience-package/package-manage/pkg-manage ×1——第二批留下的、/tools/automatic-rules/running-record/run-record ×1、/uni-prom ×1）；按用户的要求保留，没有关，未覆盖

没覆盖什么：
  - 武装之前发出的非 GET（已到平台）：20 组 137 个，逐个归类见下表
  - 窗口之后：[LEAVING] 页面在拦截仍开着时离开去 about:blank（脚本在 1 / 1 处关掉），卸载处理函数发的 2 个请求被拦下（leaving: true）；之后工具关掉了自己开的标签页（窗口后核对：千川标签页仍是原来 5 个，没有遗留的 about:blank）
  - [UNCOVERED] 13 项：打开的 WebSocket 2 条（frontier.snssdk.com、frontier100-normal.zijieapi.com，路径 /ws/v2；武装后发了 4 帧，拦不了）；别的千川标签页 5 个；service worker 3 个（千川 /alpha_sw、抖店 /ffa/modern/service-worker.js、罗盘 /sw.js）；共享 worker 3 个（千川、抖店、罗盘的 /sif-dxs/…/worker.js）——它们发的既拦不到也看不见
  - GET 形状的写：不适用（只看）；按名字拦：send-self-customer-award
complete：false；原因＝notCovered 的 7 种：open WebSocket；武装后的 WebSocket 消息（4 帧 / 2 条连接）；other tab of the site；service worker of a related origin；service worker of the site；shared worker of a related origin；shared worker of the site
覆盖了什么：这个标签页的页面、同站框架、专用 worker、自动附着的他站 iframe（本次 0 个）与自动附着的 service worker（1 个）的非 GET（GET / HEAD / OPTIONS 放行）；武装期间页面请求绕过 service worker；路径网：send-self-customer-award（从第一秒起）；武装于启动后 20 秒；[ARMED] 之前只做了：无

结果：interceptedWrites 3；blockedRaw 里的写：POST /ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award ×1（路径网拦的，武装之前，已确认失败）、POST mcs.zijieapi.com /list ×2（离开页面时的卸载埋点，已确认失败）；escaped 0；notFailed 0；notBlocked＝beforeArming 的那 137 个（读 / 埋点见下表，没有业务写）；afterWindow 0；预期要拦而没拦的：无
停止条件：无触发（没有 76 / 77 / 79，没有 [ESCAPED]、[RELEASED]、[CONNECTION_LOST]、[LOGOUT_CALLED]、[SAVE_FAILED]，beforeArming 里没有认不出的业务写路径）

读回：窗口前 dy qianchuan audience-packages --no-open：0 个（complete true）；窗口后同一条命令：0 个（complete true）；结论：对象没变
身份：窗口前 MATCH，窗口后 MATCH（期望来自仓库外有出处的基线文件，经 tools/with-identity.mjs 只进子进程环境，不来自当前应答）
对照：本窗口没有要对照的写命令
文件：evidence-campaign-2026-10-08/ 下的 run0-1-pkg-manage.json、run0-1-capture.stderr、run0-1-names.txt（读取器的输出）、run0-tool-requests.jsonl（工具请求账本）与前后读数，0600，仓库外；结果文件含请求体与账号标识，只用 tools/capture-names.mjs 读过，未读进仓库
说明：被拦下的请求没有应答；本记录不证明「点保存必然零写入」，也不证明平台会接受这个请求。
```

**工具的请求与页面的请求分开计**：工具自己 4 个，全是只读 GET，经页面传输，全部 200（账本 `run0-tool-requests.jsonl`，`DY_REQUEST_LOG`）：16:09:20 身份 `GET /ad/api/v1/account/user/info`、16:09:31 定向包列表 `GET /ad/api/creation/agw/targetPkg/getPkgList`（窗口前），16:11:28 同一列表、16:11:29 身份（窗口后）；第五节 0.0 第 8 步的上限是 4，没有超。定向包读数故意不经包装器（经包装器的具名命令会先多问一次身份）。`dy doctor` 与 `dy sites` 不发平台请求。页面自发的：结果文件记了这个窗口里的 537 个请求（所有方法，含 GET）；其中非 GET 是武装前 137 个（已到平台）、被拦下 3 个、武装后漏出 0 个。

**武装前已到平台的 137 个非 GET，按名字归类**（名字级；`nbs/.../brand_matrix/record` 与 copilot 那几个都在 2026-09-28 抓的每个千川页面里出现过，用 `evshape` 只按名字核对，没有读值）：

| 归类 | 名字（方法 路径 ×次数） |
|---|---|
| 千川的读（POST 形状的读） | `/account/api/v2/dcar/check_adv_pop_up` ×1、`/ad/api/pmc/v1/audit/get-repair-pack-info` ×1、`/ad/api/pmc/v1/config/center` ×1、`/ad/api/pmc/v1/uni-promotion/ad/list-summary` ×1、`/ad/api/promotion/v1/activity/batch-get-activity-hit-info` ×2、`/ad/api/v1/account/agw/copilot/check-doudian-hit-libra` ×1、`/copilot/api/v1/agw/commonPush/pull/data` ×1、`/copilot/api/v1/agw/commonPush/unread/query` ×1、`/copilot/api/v1/agw/user/preinit` ×1、`/copilot/api/v1/agw/whiteList` ×1 |
| 千川外壳的记录调用 | `/nbs/api/bm/brand_matrix/record` ×1：名字不像读；它和同组的 GET `brand_matrix/list` 一起出现在 2026-09-28 抓的每个千川页面里，是外壳每页都发的调用，不是业务对象的写 |
| 第三方的读与配置 | `insight.oceancus.com …/query_config_by_key` ×3、`abtestvm.bytedance.com /service/2/abtest_config/` ×5、`imapi-oth.zijieapi.com` 的 `/v1/message/get_by_conversation` ×1 与 `/v2/message/get_by_user_init` ×1（站内消息的读）、`mssdk.bytedance.com /web/common` ×1（安全 SDK）、`api.feelgood.cn …/task/show/` ×1（问卷） |
| 埋点与监控 | `mcs.zijieapi.com /list` ×103、`mon.zijieapi.com /monitor_browser/collect/batch/` ×8（经页面，也经 service worker）、`api.feelgood.cn …/action/report/` ×2（问卷事件） |

与第五节的预期一致（`check_adv_pop_up`、`get-repair-pack-info`、`list-summary`、`batch-get-activity-hit-info`，外加每页都有的外壳调用）；`send-self-customer-award` 按办法 (2) 不在这里，在 `blockedRaw`。第二节 22「beforeArming 里出现没预料的业务写路径」没有触发。

**`send-self-customer-award`**：路径网从第一秒起把它拦下、记录并让它失败（`answered yes`），没有到达平台；体只有三个键 `activityGroupId`、`utmId`、`aavid`（值不入库）；头名里有 `qc-auth`、`qc-date`、`qc-key`、`X-CSRFToken`、`Cookie`（千川受保护写的那一套）；窗口里页面没有重发它（只有 1 个）；页面是否因此显示得不同没有观察（工具开的是后台标签页，没有截图）。

**读取器与包装器第一次用在真实文件上**：`tools/capture-names.mjs` 读这个窗口的结果文件，退出 0，84 行，只有名字、形状和数（最长的名字都照原样印出，路径里没有出现 `<id>` 或 `<digits>`，查询串只有键名）；`tools/with-identity.mjs` 包了窗口前后两次 `dy session identity`，基线值没有出现在输出里（输出只有遮蔽过的 ID 和判词）。

**这一窗口证明了什么、没证明什么**：证明（只是这一页、这一次）：`--url` 自己开标签页、路径网从第一秒起生效、`--block-writes` 第 20 秒武装并得到浏览器确认、离开页面时拦下卸载处理函数的请求、关掉自己开的标签页，在真实千川上都按设计工作；没有落到登录页、没有登出、没有验证码 / 限流；工具自己的读和身份核对在窗口前后都正常。**没证明**：拦截在别的页面、在点击时（这次一下都没点）、在 `complete: false` 的那些未覆盖项（worker、别的标签页、WebSocket）上的行为；「没发现异常」不是零写入的保证——武装前的 137 个非 GET 本来就到了平台，未覆盖项发的东西既拦不到也看不见。

**下一步的依据**：按第五节「通过的判据」，这一窗口通过（退出 0；没有 ESCAPED / RELEASED / CONNECTION_LOST / LOGOUT_CALLED；ARMED 出现；uncovered 已记录；blockedRaw 与 beforeArming 都按名字归了类；读回没变；身份前后 MATCH）。这只说明可以考虑下一个窗口，不授权它：第八节第 1 条 (b)（其余 R0-看窗口与读命令抽样）、千川工具页的另三页（R0-点，逐页问）、第一个写学习（第五节 0.5，QT-E03）都要用户另行点头；办法 (2)（加 `--block send-self-customer-award`）是否用到其余千川工具页也要用户定（这一次页面没有重发它）；别的千川标签页这次按用户的要求保留，以后任何写入窗口之前要先定关不关（不关就只能靠读回）。

**同一天的另一件事**：构建 W0-2 时测试里的一个错误让真实的 `dy session identity`（只读，没有 `--site`，四个站点）在默认端点 9222 上跑了最多三次，见第二十六节第 7 点；不是这个窗口的一部分，也没有算进上面的 4 个工具请求。

## 二十八、QP-E01：千川 `/uni-prom` 的空闲窗口（2026-10-08 16:21–16:24，真实平台，只看不点）——没有通过：武装后 19 个第三方埋点 XHR 没被拦住

**怎么来的**：第一个窗口（第二十七节）汇报之后，用户说「根据你认为的最优方式继续开发，先关」。我理解为：由我判断怎么往下推进，并且窗口前先关掉同站的其他标签页。于是做了与第一个窗口同一级（R0-看：不点、不输入）的下一个空闲窗口，即 [EVIDENCE-CAMPAIGN](EVIDENCE-CAMPAIGN.md) 的 QP-E01。这一窗口之后我去做抖店窗口（FX-E01）的窗口前只读请求（`dy doctor`、身份核对、商品计数），**被自动批准模式以 `[Production Reads]` 拒绝**；没有换办法绕过，此后没有再向任何平台发请求，抖店、百应、罗盘的窗口都没有做。

**窗口前**：身份 `MATCH`；26 条现有计划的四视图快照（`uni-campaigns`：商品自选控成本 24、商品自选放量 1、全店托管控成本 0、全店托管放量 1，全部读完整，行只在证据目录里）。然后按用户的话关掉了 Chrome-Debug 里全部 5 个千川标签页（操作者的 `/home` ×2、`/uni-prom`、`/tools/automatic-rules/running-record/run-record`，以及第二批 `--keep-tab` 留下的定向包管理页）。窗口要带账户参数（`/uni-prom?aavid=…`）：账户号由一个只在内存里读基线文件的启动脚本拼进地址，没有出现在命令行与终端上（它在 `dy` 子进程的 argv 里待了窗口那几十秒）。

**覆盖声明**（第六节模板）：

```
【抓包记录 QP-E01｜2026-10-08 16:21】
目的与对象：/uni-prom（全域推广 › 推商品计划表，默认视图；查询串不记）；不学写请求，只看这一页上拦截能不能报「完整」与页面自己的非 GET；对象：无（不碰 26 条现有计划）
命令：dy capture --site qianchuan --url /uni-prom?aavid=<账户> --block-writes --arm-after 20 --seconds 90 --out <证据目录>/qp-e01-uni-prom.json（--script：否）；退出码 1；16:21:47 至 16:23:23
标签页：工具用 --url 自己开的后台标签页（[TAB] 目标前 8 位 99FB8315）；同站别的标签页 0 个（窗口前已全部关掉）

没覆盖什么：
  - 武装之前发出的非 GET（已到平台）：29 组 127 个（下表）
  - 武装之后漏出的非 GET（[ESCAPED]，当作已到平台）：19 个——POST mcs.snssdk.com / mcs.zijieapi.com /list ×17、POST mon.snssdk.com /monitor_browser/collect/batch/ ×2，都是 XHR、都记在页面名下；没有业务路径
  - 窗口之后：[LEAVING] 页面在拦截仍开着时离开（脚本 1 / 1 处关掉），卸载处理函数发的 2 个被拦下；之后工具关掉了自己开的标签页
  - [UNCOVERED] 10 项：打开的 WebSocket 2 条（frontier.snssdk.com、frontier100-normal.zijieapi.com；武装后 8 帧）；service worker：千川 /alpha_sw、百应 /dashboard/sw.js ×2（其中 1 个窗口结束时才发现）、罗盘 /sw.js、抖店 1 个（已经没了）；共享 worker 3 个（千川、抖店、罗盘的 /sif-dxs/…/worker.js）
complete：false；原因＝上述未覆盖项、武装后的 WebSocket 消息、19 个漏出的请求
覆盖了什么：这个标签页的页面、同站框架、专用 worker、自动附着的他站 iframe（0 个）与 service worker（1 个）的非 GET——但本窗口说明「页面的第三方 XHR」不在可靠覆盖之内（见下）；路径网：无；武装于启动后 20 秒；[ARMED] 之前只做了：无

结果：interceptedWrites 9；blockedRaw：POST qianchuan.jinritemai.com /ad/api/data/v1/common/statQuery ×3（XHR，数据面板的 POST 形状的读）、POST api.feelgood.cn /athena/survey/platform/action/report/ ×1（XHR，第三方，问卷事件）、POST mcs.zijieapi.com /list ×5（Ping，其中 2 个是离开页面时的）；escaped 19（见上）；notFailed 0；afterWindow 0
停止条件：触发——escaped 非空（只有埋点，没有业务路径）；QP-E01 卡片的规定：不继续本模块任何条目，并对 26 条现有计划做指纹对照（已做，见读回）

读回：窗口前四视图 26 条（24 / 1 / 0 / 1）；窗口后同样读一次，26 条，除指标外逐字段的指纹相同；结论：计划没变
身份：窗口前 MATCH，窗口后 MATCH（期望来自仓库外的基线文件，经 tools/with-identity.mjs 只进子进程环境）
对照：本窗口没有要对照的写命令
文件：evidence-campaign-2026-10-08/qp-e01-*（结果文件、stderr、读取器输出、工具请求账本、前后快照），0600，仓库外
说明：被拦下的请求没有应答；本记录不证明「点保存必然零写入」——相反，它说明武装之后仍有页面的请求能漏出去。
```

**武装前已到平台的 127 个非 GET**（名字级，与 2026-09-28 的抓包和卡片的预期一致）：页面自己的读——`check_adv_pop_up`、`get-account-aigc-creative-switch`、`batchGetUserConfAndDataSet` ×2、`getUserConfAndDataSet` ×8、`statQuery` ×5、`get-repair-pack-info` ×2、`standard/get_summary_info` ×3、`list-required` ×4、`list-optional` ×3、`list-summary` ×2、`batch-get-activity-hit-info` ×2、`resign-validation`；外壳——`config/center`、copilot 一族（`commonPush/pull/data` ×3、`unread/query`、`user/preinit`、`whiteList`）、`check-doudian-hit-libra`、`brand_matrix/record`；第三方的读与配置——`insight.oceancus.com` 的 `query_config_by_key` ×3、`abtest_config` ×2、`imapi-oth.zijieapi.com` 的两个消息读、`mssdk.bytedance.com /web/common`、`security.zijieapi.com /api/metrics/emit`、`api.feelgood.cn` 的 `task/show` 与 `action/report` ×2；埋点——`mcs.*/list` ×60、`mon.*/monitor_browser/collect/batch/` ×12。没有业务写。

**漏出的 19 个是什么、意味着什么**：同一个窗口里，同站的 XHR（`statQuery`）、一个第三方的 XHR（`api.feelgood.cn`）和第三方的 Ping（`mcs.zijieapi.com`）都被拦下了，而发往 `mcs.snssdk.com`、`mcs.zijieapi.com`、`mon.snssdk.com` 的 XHR 没有被拦。第一个窗口里这类 XHR 全在武装之前，所以那一次看不出来。原因还不知道：可能是这些埋点 SDK 发请求的方式（例如在 worker 或别的上下文里、或某种 Fetch 域拦不到的发送路径），也可能是 `capture` 判定或拦截上的缺陷。**在弄清之前：任何写入窗口都不能指望拦截挡住页面发往第三方主机的 XHR；同站的业务 XHR 会不会以同样的方式漏出，也还没有证据排除。** 已经开了离线调查（在一次性的无头 Chrome 与本地页面上复现、读 `src/commands/capture.mjs`、有缺陷就修并加真实浏览器表的行，另有一位对抗式复审），不碰真实平台。

**工具自己的请求**：20 个，全部 200（账本 `qp-e01-tool-requests.jsonl`）：身份 GET ×2，`uni-campaigns` 的读 ×18（`list-required` / `list-optional` 的 POST 形状的读，窗口前后各 9 个）。窗口后为了做读回，要一个千川标签页：不让读命令自己去开站点首页 `/home`（它加载时会自动 POST `overview/getAnalysisReport`，生成 AI 数据简报），而是用一次不拦截的 `capture --url /uni-prom?aavid=… --seconds 8 --keep-tab` 开了一个工具自己的 `/uni-prom` 标签页，留着复用；这一次加载是一次正常的页面访问（页面自己的读照常发出）。

**现状**：千川模块的证据条目停在这里（卡片的规定）；抖店、百应、罗盘的空闲窗口没有做（窗口前的只读请求被自动批准模式拒绝）；Chrome-Debug 里原来的 5 个千川标签页已经关掉，现在只有工具开的那一个 `/uni-prom`。

## 二十九、FX-E01：抖店三页的空闲窗口（2026-10-08 16:52–17:01，真实平台，只看不点；窗口由用户在终端里运行）——第三方埋点 XHR 同样漏出；之后百应答「账户未登录」（77），战役按规则停下

**怎么来的**：第二十八节之后自动批准模式拒绝了抖店窗口前的只读请求。用户在自己的设置里加了 14 条窄的规则（只覆盖这几个窗口的读数、身份核对、窗口命令与关标签页的脚本），窗口前的读数随后就通过了；但窗口本身（`dy capture`）仍被自动批准模式以 `[Auto-Mode Bypass]` 拒绝。按规定不重试、不换写法；用户选择自己运行：三条窗口命令写成一个脚本（证据目录里的 `run-fx-e01.sh`），用户在终端里运行（在 VS Code 插件的对话框里加 `!` 不会执行命令，试了三次才弄清）。

**窗口前**（我做的，16:41–16:42）：`dy doctor --site fxg`（不发平台请求）：第一个就绪的抖店标签页是首页、在站内；身份 `MATCH`；商品各页签计数（`fxg product-counts`，1 个请求；数值只在证据目录里）。然后按用户的话关掉了抖店唯一的标签页（首页）。

**三个窗口**（用户运行，各 90 秒、第 30 秒武装，隔 2 分钟；`--block-writes`，不带路径网、不带 `--script`）：

| 页面 | 退出码 | 页面记录的请求 | 武装前已到平台的非 GET | 漏出（escaped） | 被拦下 | 未覆盖 | WebSocket（武装后） |
|---|---|---|---|---|---|---|---|
| `/ffa/g/list`（商品管理） | 1 | 160 | 13 组 / 96 个 | `mcs.zijieapi.com /list` ×6（XHR，记在页面名下） | 1（离开页面时的卸载请求） | 7 项 | 1 条 / 2 帧 |
| `/ffa/morder/order/list`（订单列表） | 1 | 159 | 13 组 / 103 个 | `mcs.zijieapi.com /list` ×7（XHR） | 1（同上） | 8 项 | 1 条 / 2 帧 |
| `/ffa/morder/stock-manage/list`（库存管理） | 1 | 147 | 14 组 / 91 个 | `mcs.zijieapi.com /list` ×7（XHR） | 1（同上） | 8 项 | 1 条 / 1 帧 |

三个窗口都没有 `[RELEASED]`、`[CONNECTION_LOST]`、`[LOGOUT_CALLED]`、登录页、76 / 77；`notFailed`、`afterWindow` 都是 0；`complete` 都是 false（共享 worker、service worker、打开的 WebSocket，以及漏出的请求）；工具开的标签页都由收尾带着拦截离开并关掉。退出码 1 来自漏出的埋点请求，没有业务路径。

**武装前已到平台的抖店自己的非 GET**（名字级，与卡片按 2026-09-28 抓包列的预期一致）：三页都有外壳的 `POST /b/a/api/home/navigation/guide`、`/b/a/api/v1/pinpoint/pagepinpoint/get`、`/ecomauth/loginv1/select_sso`；商品管理页另有 `/doudian/ai/upload_banner_action`、`/ttwid/check/`；订单页另有 `/api/order/searchConfig` ×3；库存页另有 `/stock/manage/list`、`/stock/manage/sku_stock_diagnose`、`/stock/manage/spot_top_banner`。其余是第三方的读、埋点与监控。没有认不出的业务写。

**读回**：窗口后（17:01）商品各页签计数与窗口前逐项相同；身份 `MATCH`。窗口后的计数读命令找不到抖店标签页，自己在后台开了抖店首页并留着（工具的标签页，复用）。

**与第二十八节的关系**：抖店三页上，发往第三方主机 `mcs.zijieapi.com` 的埋点 XHR 在武装之后照样漏出（每页 6–7 个），与千川 `/uni-prom` 上的现象相同；而三页上同站的请求在武装后一个都没有出现在漏出清单里。这给正在进行的离线调查补了数据：漏的是页面发往第三方埋点主机的 XHR，跨两个站点、四个页面都能复现。

**百应：窗口前的读数答「账户未登录」，战役停下**：17:02 起做百应窗口前的检查：`dy doctor --site buyin`（不发平台请求）说第一个就绪的百应标签页在站内（`/dashboard`）；但身份核对答 `UNVERIFIABLE`（身份接口答回的店铺 ID 与用户 ID 都是 0，即匿名会话），`buyin delivered-products --max-pages 1` 退出 **77**：`[SESSION_EXPIRED] … the platform said: 账户未登录`（平台原话；那次运行发了 1 个请求）。按第二节 22（77 → 停止整个战役），罗盘的窗口也没有做（罗盘窗口前的身份 `MATCH` 与两项设置读数已经做了，各 1 个请求），百应与罗盘的标签页都没有关。百应的登录何时失效没有记录：抖店三个窗口里没有登出调用（`logout-calls 0`），抖店身份前后都是 `MATCH`；三个后台是否共用一套登录、登出会不会互相连带，仍没有验证。重新登录是用户的动作。

**工具自己的请求**（这一节）：抖店：身份 ×2、计数 ×2，全部 200；百应：身份 ×1（答匿名）、已推广商品 ×1（答未登录）；罗盘：身份 ×1、`index-config` ×1、`homepage-modules` ×1；`dy doctor` 三次都不发平台请求。窗口里页面自发的请求另计（上表）。

**文件**：`evidence-campaign-2026-10-08/` 下的 `fx-e01-*`、`by-e01-*`、`cp-e01-*`（结果文件、stderr、读取器输出、前后读数），0600，仓库外。

## 三十、BY-E01 与 CP-E01：百应「推广管理」与罗盘「商品列表」的空闲窗口（2026-10-08 17:05–17:10，真实平台，只看不点；窗口由用户在终端里运行）

**重新开始**：第二十九节里百应答「账户未登录」，战役停下。用户在 Chrome-Debug 里重新登录了百应（发来登录后的首页截图，截图不入库），随后：`dy doctor --site buyin`（不发平台请求）在站内；身份 `MATCH`；`buyin delivered-products --max-pages 1`：第一页 20 行（共 732 个，只读一页）。罗盘窗口前的身份 `MATCH` 与两项设置读数（`index-config --scene shop_product_list_index_with_ad`、`homepage-modules`）在第二十九节里已经做过。然后按用户的话关掉了百应的 2 个标签页与罗盘的 2 个标签页。两个窗口写成一个脚本（证据目录里的 `run-by-cp-e01.sh`），用户在终端里运行。

| 窗口 | 退出码 | 页面记录的请求 | 武装前已到平台的非 GET | 漏出（escaped） | 被拦下 | 未覆盖 | WebSocket（武装后） |
|---|---|---|---|---|---|---|---|
| 百应 `/dashboard/product/promote-manage`（`--block /pc/api/risk_kol/get_num`，20 / 60） | 1 | 187 | 12 组 / 22 个：百应自己的 `POST /ecomauth/loginv1/select_sso`、`/pc/selection/common/btm_mapping`，其余是第三方与埋点 | `mcs.zijieapi.com /list` ×1（XHR） | 2：路径网拦下的 `GET /pc/api/risk_kol/get_num`（页面自己的只读计数，已确认失败）；武装后的 `POST security.zijieapi.com /api/metrics/emit`（第三方 XHR） | 8 项 | 2 条 / 4 帧 |
| 罗盘 `/shop/commodity/product-list`（20 / 60） | 1 | 205 | 12 组 / 55 个：罗盘自己的 `POST /auth/abtest/libra_key_list`、`/compass_api/config_center/compass_announce`、`/ecomauth/loginv1/select_sso` ×2，其余是第三方与埋点 | `mcs.zijieapi.com /list` ×1（XHR） | 0 | 8 项 | 1 条 / 1 帧 |

两个窗口都没有 `[RELEASED]`、`[CONNECTION_LOST]`、`[LOGOUT_CALLED]`、登录页、76 / 77；`notFailed`、`afterWindow` 都是 0；`complete` 都是 false；收尾都带着拦截离开页面（百应先让 1 个他站框架自己离开）并关掉了工具开的标签页。

**读回**：百应——窗口后第一页仍是同样的 20 个商品、同样的顺序，总数仍是 732；逐字段比较只有 5 行的 `strategy.kolTypes` 不同，而且只是数组里元素的顺序不同、值相同（平台返回集合时不排序），佣金、状态、开关等字段都相同；结论：没有变化。罗盘——两项设置（选中的指标、是否默认、计数）前后相同。身份：百应、罗盘窗口后都是 `MATCH`。窗口后的读命令找不到这两个站点的标签页，各自在后台开了站点首页并留着（工具的标签页，复用）。

**这两个窗口补了什么**：(1) 百应上路径网对 GET 有效：页面自己的只读计数请求被拦下并报 `[BLOCKED]`——卡片 BY-E13 的前提成立；(2) 漏出的又只有 `mcs.zijieapi.com` 的埋点 XHR，而同一个百应窗口里发往另一个第三方主机 `security.zijieapi.com` 的 XHR 被拦下了：所以第二十八、二十九节的漏洞不是「所有第三方 XHR」，到目前为止只见于 `mcs.*` / `mon.*` 这两类埋点主机（千川、抖店、百应、罗盘四个站点都有）；原因仍在离线调查。

**至此 run 0 的空闲窗口**（第五节 0.2 表里的 R0-看）：千川定向包管理页（第二十七节，通过）、千川 `/uni-prom`（第二十八节，埋点漏出）、抖店三页（第二十九节，埋点漏出）、百应推广管理与罗盘商品列表（本节，埋点漏出）都做了；读回全部没变，身份全部 `MATCH`。没有做的：千川工具页的另三页（R0-点，要逐页问）、读命令抽样（要用户点名对象）、任何带点击的窗口与写学习。在漏洞查清之前，不开任何写入窗口。

**工具自己的请求**（这一节）：百应：身份 ×2、已推广商品 ×2；罗盘：`index-config` ×1、`homepage-modules` ×1、身份 ×1（窗口后），全部成功；`dy doctor` 不发平台请求。窗口里页面自发的请求另计（上表）。

**文件**：`evidence-campaign-2026-10-08/` 下的 `by-e01*`、`cp-e01*`，0600，仓库外。

## 三十一、新目标第一步的真实只读：全部商品与罗盘销售数据、千川计划占用的商品、新电脑模拟（2026-10-08 21:05–21:25，真实平台，只读；业务写 0）

**怎么来的**：用户 2026-10-08 晚定下新目标：「一个新电脑拿到项目后，能识别所有商品以及销售数据（罗盘部分），然后去上架这些商品的推广计划，保证推广计划的数值都是能调整的。需要做什么真实验收就做，给你全部权限」。这一节是第一步（识别商品与销售数据）的真实只读验收和「新电脑」的模拟；建计划、调整数值的真实验收另记。

**做了什么**（工具自己的请求，全部只读；除新电脑模拟外，每条命令都经 `tools/with-identity.mjs` 用仓库外的基线先核对身份，全部 `MATCH`）：

| 命令 | 结果 | 这次第一次在线上验证的部分 |
|---|---|---|
| `compass product-list --max-pages 3` | 30 行，平台的 total 664 | 第 2、3 页 |
| `compass product-list --max-pages 80` | 67 页、664 行、664 个不同的商品 ID、total 664、`complete` true；39 秒 | 整表翻页 |
| `qianchuan uni-campaigns` 四个视图 | 24 / 1 / 0 / 1 = 26 条，与 16:24（第二十八节）是同一组 ID；这些计划共用到 39 个不同的商品 | — |
| `qianchuan aweme-accounts` | 2 个抖音号 | — |
| `qianchuan guide-products` | 10 个推荐商品，其中 4 个已在现有计划里 | — |
| `fxg product-counts` | 在售 698、审核驳回 3、封禁 0 等 | — |
| `fxg products-tab --tab all / offline / forbidden`（第四批，本晚并入） | 全部 729（在线且审核通过 698、在线但审核驳回 3、下线未提交 28），已下架 28，封禁中 0；三个页签都读完整、没有重复 | 三个页签第一次在线上跑；与计数接口逐项一致 |

**跨站对照**（只在内存里按商品 ID 比较，只记数目）：罗盘列表的 664 个商品里有 654 个在抖店「全部」里，抖店另有 75 个不在罗盘列表里（罗盘列表的口径没有核实：可能只含窗口内有数据的商品，或不含某些类型）；现有 26 条计划用到的 39 个商品里有 37 个在罗盘列表里。第一批批准过的两个测试商品都在罗盘列表里、都不在任何现有计划里。销售数字只在证据目录里，不入库。

**新电脑模拟**：`git archive HEAD` 导出一份不带 Git 历史的副本（860 个文件），配一个空的 HOME（没有会话文件、没有 `~/.douyin-engineering`）：页面传输下 `doctor`、`compass product-list --max-pages 2`、`qianchuan aweme-accounts`、`fxg product-counts` 全部成功，跑完 HOME 仍是空的；副本随后删除。前提只有：Node 22 以上（这台是 v24.20.0）、按 README「准备」一节启动带 9222 调试端口的 Chrome 并登录各后台；零依赖，不用 npm 安装。

**工具自己的请求**：111 个，全部只读、全部成功（罗盘 74、千川 15、抖店 22；按各结果文件的 `transport.platformRequests` 加总）。另有一次四个视图的读取因为 zsh 不拆分变量而报用法错误（退出 2），没有发出请求。

**边界**：罗盘只有页面默认的近 7 天窗口；其他窗口、筛选与排序、HTTP 形态都没有在线上验证。这一节只证明这些读在这个账号、这个时刻能读完整，不证明别的店铺或更大的商品库。

**文件**：`goal-2026-10-08/`（结果文件、stderr），0600，仓库外。

## 三十二、第二十八至三十节「漏出」的原因：离线复现指向预检失败的误报（2026-10-08 晚，离线；修复还没有并入）

**真实结果文件里的规律**（第二十七至三十节的五个结果文件，只读结构）：发往 `mcs.*`、`mon.*`、`mssdk.bytedance.com`、`vcs.zijieapi.com` 的请求，武装前后、GET 与 POST，**一个都没有记到 HTTP 状态**；其他主机的请求都记到了。漏出的都是带 `Content-Type` 与 `X-MCS-AppKey` 的 JSON XHR（需要 CORS 预检）；同一主机的 `sendBeacon`（Ping）被拦下了，发往 `api.feelgood.cn`、`security.zijieapi.com` 的第三方 XHR 也被拦下了。这台机器的系统代理是 `127.0.0.1:7897`（Clash 一类，Chrome 用系统设置）。

**离线复现**（一次性的无头 Chrome 154，自己的本地代理只拒绝一个主机，七种拒绝方式；`capture --block-writes` 照常运行；代理与目标服务器的日志是「发没发出」的依据）：需要预检的 JSON POST 发往被拒的主机时，预检在代理那里失败，Chrome **根本没有发出这个 POST**（代理与目标都没收到它和它的正文），Fetch 拦截也就从来没见到它——而 `capture` 只比较「网络层报过的非 GET」和「拦截层暂停过的」，于是把它记成漏出（武装后）或「武装前已发出」；同一主机的 `sendBeacon`、能通过预检的第三方 XHR、同源 XHR 在七种方式下都被拦下。这与真实的规律逐条吻合。按主机拦截的扩展不吻合（它连 Ping 也会挡在拦截之前）。另一个发现：`--block <文本>` 会让匹配的跨源请求的预检本身失败，这个 POST 同样没发出，却也被报成 `[ESCAPED]`。

**结论与边界**：业务写不走这条路：同源的写不发预检，在每种拒绝方式下都被暂停并让它失败；需要预检的跨源写，预检通过就被暂停，不通过就根本不发。所以第二十八至三十节的「漏出」应是误报、不是泄漏，第二十七至三十节把这些请求算作「武装前已到平台」也不对。但现在的报告分不清误报与真漏，不能按主机名放过：修复要让 `capture` 记下 `Network.loadingFailed` 与预检的对应关系，只有「它的预检失败 + 它自己失败且没有应答 + 从没被暂停」四条都满足才归为「没发出」（`notSent`），其余照旧算漏出。代理的规则本身没有核实（那是用户的配置）。修复在分支 `capture-escape-fix`，**没有并入**；修好之后要在真实页面上用新的 `capture` 再跑一个空闲窗口确认。复现报告：会话草稿里的 `handoff/escape-proxy-repro.md`（不入库）。

## 三十三、新目标第二、三步的第一次真实写入：一条测试计划从新建到逐项调整再删除，第一条放量计划（2026-10-08 23:25–23:45，真实平台；业务写 13 个，全在工具自建的两条测试计划上）

**依据**：用户的新目标与「需要做什么真实验收就做，给你全部权限」（第三十一节）；用户追问「为什么只有读，上架这些写的部分呢」之后，不等第三批运行器，直接用已注册、前两批验证过的写命令手动跑。执行前在对话里写明了约定：只动工具自建、名称带「DY验收」的计划；商品用第一批批准过的商品 A（控成本）与 B（放量），两者都不在现有计划里、罗盘 7 天内广告消耗为 0；开始日在 10 天后，建完立即暂停；最后删除；26 条现有计划前后对指纹。每个写都先预览、预览读作「将要写入」且没有阻断、身份 `MATCH` 才加 `--execute` 发一次（会话草稿里的 `wstep.mjs` 把这几步串起来，判词不合预期就停，不重试）；抖音号由一个只在内存里读仓库外批准文件的启动脚本代入，不出现在命令行与终端上。

**控成本测试计划 P1**（`1878495234099244`）：

| 步骤 | 命令 | 判词 |
|---|---|---|
| 新建（预算 300、ROI 2.5、2026-10-18 至 10-19、智能优惠券关、AIGC 关） | `plan-create-uni-product --bid custom` | VERIFIED_SUCCESS |
| 立即暂停 | `plan-switch --from on --to off` | VERIFIED_SUCCESS |
| 改名 | `plan-rename` | VERIFIED_SUCCESS |
| 预算 300 → 400 | `plan-budget` | VERIFIED_SUCCESS |
| ROI 2.5 → 2.6 | `plan-roi` | VERIFIED_SUCCESS |
| 结束日 10-19 → 10-20 | `plan-edit-schedule` | VERIFIED_SUCCESS |
| 改成长期（第一次在线上用） | `plan-edit-schedule --to long-term` | **CHANGED_WITH_SIDE_EFFECT**：长期生效，平台同时把开始日从 10-18 改成了当天 10-08（页面把长期叫「从今天起长期投放」；预览先给了警告）。随后读详情：开关仍是关，预算 400、长期、名称已改 |
| 开 AIGC | `plan-edit-aigc --to on` | VERIFIED_SUCCESS |
| 删除（带名称守卫） | `plan-delete` | VERIFIED_SUCCESS |

**放量测试计划 N1**（`1878495483310124`，第一次真实新建放量计划；账户在放量白名单里）：新建（预算 300、无 ROI、同样的日期、优惠券关、AIGC 关）VERIFIED_SUCCESS → 立即暂停 VERIFIED_SUCCESS → 预算 300 → 400 VERIFIED_SUCCESS → 删除 VERIFIED_SUCCESS。

**对账**：执行前读四个视图作基线（26 条，没有「DY验收」计划，商品 A、B 都不在任何计划里）；P1 删除后、N1 删除后各读一次：都是 26 条，指纹（名称、目标、出价方式、预算、ROI、起止、商品、开关）逐条相同，没有缺少、没有新增、没有残留的测试计划。所有命令的身份核对都是 `MATCH`。

**这一节说明了什么**：用户目标里的「上架推广计划」和「数值都能调整」，已在真实平台上由工具完成并独立读回的是——控成本计划：新建、开关、改名、预算、ROI、结束日、长期、开 AIGC、删除；放量计划：只有新建、暂停、预算、删除（放量没有 ROI 目标；结束日、长期与 AIGC 的命令对放量计划直接拒绝，没有命令路径，不是「验过」——2026-10-09 更正，原句把两种计划写成了同样的范围）。**要记住的平台行为**：给还没开始的计划改长期，开始日会变成当天；那时计划如果开着，就会立刻开始投放（花钱）。所以要先暂停，或者用结束日而不是长期。**还没有真实验证的调整**：增删商品、关 AIGC、智能优惠券的开关、改开始日（整计划更新的命令在分支 `w5-qc-edit`，复审中）；放量计划的结束日与长期；一次超过 10 个计划的异步批量（要 11 个商品，待商品选择器与排除名单两条读并入后挑选）。

**工具自己的请求**：业务写 13 个（P1 9 个、N1 4 个）；其余都是只读（预览里的读、命令自己的读回、四个视图读了三遍、一次计划详情、身份核对）。

**文件**：`goal-2026-10-08/plan-loop/`（每步的预览与执行结果、stderr、账本 `ledger.jsonl`、三次视图读取），0600，仓库外。

## 三十四、四支分支并入与它们的第一次真实只读：罗盘商品列表的全部页与时间窗口、商品选择器、全店托管排除名单（2026-10-09 上午，真实平台，只读；业务写 0）

**并入**：`qc-tags-readback`（`material-tags-set` 自己的加长读回）、`w5-cp-products`（`compass product-list` 的 `--all`、时间窗口、筛选）、`w5-qc-picker`（`qianchuan plan-product-candidates`）、`w5-qc-shop-excluded`（`qianchuan shop-plan-excluded`）各自经过构建、独立复审、修复；集成 agent 在试合并工作树里合并并登记了四支，在用量上限处中断，主 agent 接手收尾：试合并头的干净导出上整套测试通过（闸门退出 0），十一种时钟的日期扫描每种 7417 条通过、0 失败；并入带来的 5021 行新增里，10 位以上的数字串都在测试文件里、是有规律的编造 ID，邮箱 0；main 快进到 `41b1a03`。

**第一次在线上运行**（都经 `tools/with-identity.mjs` 或等价的子进程环境先核对身份，全部 `MATCH`）：

| 命令 | 结果 |
|---|---|
| `compass product-list --window 30d --all` | 近 30 天（`date_type 23`，窗口到昨天）：69 页、685 行、685 个不同 ID、total 685、`complete` true |
| `compass product-list --window 1d` | 近 1 天（`date_type 20`）：第一页 10 行，total 238 |
| `compass product-list --tab advertised --all` | 「投放商品」页签（近 7 天）：2 页、15 行、读完整 |
| `qianchuan plan-product-candidates --aweme <抖音号> --page-size 30 --max-pages 3` | 选品器 `list-products`：3 页 90 行，total 600（默认只列未投放商品）；每行有可选标志、置灰原因、是否在全店托管、已有的各类全域计划、库存等。请求此前只有页面代码证据（B），这次平台照此应答 |
| 同上，`--keyword <商品 ID> --include-delivered`，两个测试商品各一次 | 都找到、可选、没有任何已有计划、没有置灰原因、有库存 |
| `qianchuan shop-plan-excluded` | **`SCHEMA_MISMATCH`**：全店托管计划的详情、它在全店托管视图里的 `list-required` 行、`list-optional` 行等命令读到的每个对象里都没有 `blockedProductIds`（5 个请求之后停下）。命令如实说「排除情况未知，不当作没有」。也就是：页面代码里的这个键在线上的这些读里不出现——可能是名单为空时平台省略，也可能在别的请求里；排除名单现在读不出来 |

**跨命令对照**（只在内存里按商品 ID 比较，只记数目）：近 7 天「投放商品」页签的 15 个商品里有 7 个在现有千川计划用到的 39 个商品里。

**边界**：`--window` 的两个新窗口各只读了一次；罗盘其余筛选（类目、关键词、售卖类型、载体、异常筛选）没有在线上跑；选品器只读了一个抖音号的前三页与两次按 ID 搜索；`shop-plan-excluded` 的结论只是「这几个读里没有这个键」。

**工具自己的请求**：约 90 个，全部只读（罗盘 75、千川 15 左右）。**文件**：`goal-2026-10-08/` 与其下的 `picks/`，0600，仓库外。

## 三十五、对齐淘系项目：三项能力并入与第一次真实执行（建后立即暂停、编辑表单的整计划更新、报表下载与解析），以及身份不符的线上证据（2026-10-09，真实平台；业务写 11 个，全在工具自建的对象上）

**怎么来的**：用户 2026-10-09 调整目标：以桌面上的淘系项目 `campaign-engineering` 的操作能力为准补全本项目（「允许你分析桌面的另一个项目，结合gemini所说自行判断，去补全本项目的开发」），并要求用到的子 agent 用 Sonnet 5.5。另一个模型给出的三个缺口是：已有计划增删商品、建后立即暂停、报表文件下载并解析。对照分析（两份清单、逐项对照、一位专门挑错；只读两个仓库，不写淘系项目，不引用它的任何账号数据）的结论：三项属实但各有出入——整计划更新比「合并后读回一次」大（同一支还有关 AIGC、智能优惠券、开始日；只支持控成本的商品自选计划）；淘系的创建忽略日期所以非暂停不可，这里的创建尊重开始日，但不给开始日就是「从现在起」、建成即投放；淘系只存导出文件、并不解析。它还指出另一个模型漏掉的缺口（计划级成绩不输出、创建不读选品器的可选标志、没有操作手册、放量计划的多数数值没有命令路径、从没有让工具建的计划真的投放出去）。分析与挑错报告在证据目录的 `session-2026-10-08-handoff/parity/`。

**并入**：`qc-pause-after-create`（三条创建命令的 `--pause-after-create`）、`w5-qc-edit`（`plan-edit-detail`、`plan-edit-products`、`plan-edit-form-aigc`、`plan-edit-qcpx`、`plan-edit-start`）、`qc-report-fetch`（`report-download-fetch`、`report-file-parse`、`report-export`）各经构建、独立复审、修复（整计划更新另有一轮独立核对：没有阻断项），由集成 agent 合并登记；干净导出上整套 7785 条（7784 通过、0 失败、1 跳过），十一种时钟的日期扫描全绿；main 到 `15e6467`，369 条命令（253 读、116 写）。

**身份不符的线上证据（只读）**：四个站点各跑一条读命令，`--expect-shop-id` 给一个编造的数字：四次都退出 79（`[IDENTITY_MISMATCH] … the request itself was not sent`），请求账本里各只有 1 行（核对身份的那个只读 GET），没有回显任何 ID。此前 `MISMATCH` 从没在真实平台上见过（第十一、十六节的保留项）。

**测试计划 T2**（`1878549553658368`，控成本、商品自选、一个批准过的测试商品；预算 300、ROI 2.5、2026-10-19 至 10-20、智能优惠券关、AIGC 开）：

| 步骤 | 命令 | 判词与观察 |
|---|---|---|
| 新建并立即暂停 | `plan-create-uni-product … --pause-after-create` | 两个写：新建 VERIFIED_SUCCESS、暂停 VERIFIED_SUCCESS，`planState` off。计时（本机时钟）：新建请求到应答 2036 ms；应答到暂停被平台应答 343 ms；应答到读回显示关 1277 ms |
| 读编辑表单 | `plan-edit-detail` | 可重建，平台允许编辑；四条写命令的预览都显示：账户留在这个编辑页（`uniCreationAccount` true）、开始日可改、预检通过、不改动的表单与现状没有差异、请求体只在要改的键上不同 |
| 智能优惠券 开 | `plan-edit-qcpx --to on` | **整计划更新请求第一次真实发出，平台接受**；优惠券读回为开。判词 CHANGED_WITH_SIDE_EFFECT：详情里多出两个原来没有的键——`audienceCoverageCount`（一串数字）与 `creativeSetting.creativeKeywords`（空数组）；之后的读里它们一直在、不再变，其余设置逐项没变 |
| 智能优惠券 关 | `plan-edit-qcpx --to off` | VERIFIED_SUCCESS，没有别的变化 |
| 关 AIGC | `plan-edit-form-aigc --to off` | AIGC 读回为关。判词 CHANGED_WITH_SIDE_EFFECT：写后那一次读回里多出 `audience.age / audienceType / district / locationType` 四个键；约 20 秒后另行读取，这一组键已经不在，与上一步之后的读相比只有修改时间、AIGC、优惠券三处不同 |
| 开始日 10-19 → 10-20 | `plan-edit-start` | VERIFIED_SUCCESS |
| 加第二个测试商品 | `plan-edit-products --add` | VERIFIED_SUCCESS；另用 `campaign-detail`（另一个接口）读到两个商品、开关仍是关 |
| 移除它 | `plan-edit-products --remove` | VERIFIED_SUCCESS |
| 删除 | `plan-delete` | VERIFIED_SUCCESS |

两个 CHANGED_WITH_SIDE_EFFECT 都不是计划被多改了：一处是第一次经编辑表单保存后平台补进详情的派生字段，一处是写后那一瞬间应答里的临时字段。命令照实报出、没有重发。**要改的地方**：读回遇到「多出来的键」时应隔几秒再读一次、并把已知的这几个键连同出处登记为平台自己会变的字段（离线修，待做）。

**报表：一条命令走完**（`report-export --type overall --grain day --goal product --start 2026-10-02 --end 2026-10-08 --to <证据目录里的文件> --parse --rows-out <文件> --wait 300 --execute`，57 秒）：提交 VERIFIED（下载任务从 0 变 1）→ 等 49 秒、读 12 次到「生成完成」→ 一次不带登录态的 GET 取回 12159 字节的 xlsx（主机在默认名单的 `oceanengine.com` 之下，没有用到 `--download-host`；文件 0600、在仓库外，记了 sha256）→ 解析：一张表、14 列、107 行，表头是 下单平台、日期、营销目标、计划ID、整体消耗、整体支付ROI、整体成交金额、整体成交订单数、整体成交订单成本、用户实际支付金额、智能优惠券金额、整体预售订单数、整体预售订单金额、整体未完结预售订单预估金额 → 删除任务 VERIFIED；之后下载任务回到 0。**这份导出是按计划、按天的**（有「计划ID」列），所以各计划的消耗与 ROI 可以从导出里拿到。数据行只在证据目录里。

**对账**：执行前后各读四个视图：26 条现有计划的指纹逐条相同，没有缺少、没有新增、没有残留的测试计划。所有命令的身份核对都是 `MATCH`（上面故意给错的四次除外）。

**工具自己的请求**：业务写 11 个（新建 1、暂停 1、整计划更新 6、删除计划 1、提交导出 1、删除导出任务 1）；其余只读。

**边界**：整计划更新只在一条控成本、商品自选、智能优选素材、单抖音号的测试计划上跑过；放量、全店托管、推直播间、自选素材的计划命令直接拒绝；`--pause-after-create` 只在开始日在未来的计划上跑过（没有测「从现在起」的计划，那会真的投放）；报表只取过这一种（全域 · 分天 · 推商品）。没有让任何一条工具建的计划真的投放出去。

**文件**：`goal-2026-10-08/plan-edit/`、`report/`、`mismatch/`（每步的预览与执行结果、stderr、账本、前后读数、导出文件与数据行），0600，仓库外。

## 三十六、两组只读实测：账户里工具列不出的 72 条「商品乘方」计划；各大批量读取的单页上限与并发翻页（2026-10-09 下午，真实平台，只读；业务写 0）

**一、计划列表不全：`uni-campaigns` 只列出 26 条，账户里另有 72 条乘方计划**

- **怎么发现的**：为一次投放测试挑商品时，按「不在 `uni-campaigns` 四个视图列出的 26 条计划里、罗盘 7 天与 30 天都没有广告消耗、近 7 天有成交」筛出一个商品；`plan-product-candidates --keyword <商品 ID> --include-delivered` 却说它**不可选**（置灰类型 `CreateRoi2Limit`，页面原话「该商品正在使用商品全域推广，暂不支持创建或在同抖音号下不支持创建」），占用它的计划 ID 不在那 26 条里。`plan-create-uni-product` 对它的预览照样说「将要新建」、没有阻断——命令不读选品器（创建前读选品器的改动在分支 `qc-create-precheck`，开发中）。那个商品没有被使用。
- **整库扫一遍选品器**（`--include-delivered --page-size 30`，24 页，698 个在售商品，读完整）：98 个商品不可选、都被现有全域计划占用；占用它们的不同计划共 96 条，其中 25 条在工具列出的 26 条里，**71 条不在任何一个视图里**，这 71 条在选品器里都带「综合营销」那一个占用标记（`existingPlans.overall`）；可选且没有任何已有计划的商品 600 个；两个测试商品都在其中。
- **它们是什么**（只读调查：页面代码与抓包结构，离线）：商品乘方（千川乘方，路由标题「综合营销」）计划，`adlabScene` 为 1。全域计划表的请求把 `adlabScene` 写死为 0（本工具照抄了它），乘方计划在另一个页面 `/uni-prom/overall` 的另一张表里。其中一条用 `campaign-detail` 读过：推商品、控成本、开着、「投放中」，详情里 `autoManage.adlabScene` 为 1、`overallRoiCostItems` 非空；工具列得出的计划这两项是 0 与空。
- **照页面代码的请求读了一次乘方计划表**（会话草稿里的探测脚本，用项目自己的传输与账户参数；`list-summary` 加 `list-required` 的嵌套请求体，`AdFilter.AdlabScene` 1、`SmartBidType` 0、数据集 `overall_roi_promotion_list_for_product`，页大小 100）：商品自选视图 `totalNum` 72，一页读回 72 行、72 个不同 ID、每行 `adlabScene` 都是 1（71 行「投放中」、1 行「落地页暂不可用」，开关都是开），选品器点名的 71 条全部在内，应答同样带每条计划的成绩与商品；全店托管视图 0 条。请求此前只有页面代码证据（B），这次平台照此应答。
- **含义**：这个账户至少有 98 条推商品计划（全域 26、乘方 72）。此前各节说的「26 条现有计划」是「`uni-campaigns` 列得出的 26 条」，对账只覆盖了它们；历次真实写入的目标都是工具自己新建的计划 ID，测试商品经选品器确认没有被任何计划占用，所以那些记录的结论不变，但措辞应读作「列得出的 26 条」。「哪个商品被哪条计划占用」要以选品器为准。给 `uni-campaigns` 补乘方视图、给计划行补上所属场景，待做。

**二、单页上限与并发翻页**（为了把全量读取做快；每个探测一个只读请求，除非另说）

| 读取 | 页面自己的页大小 | 实测 |
|---|---|---|
| 罗盘 `compass product-list` | 10 | 只有 10 可用：20、50、100、200 都被拒（`st 602`，平台原话「分页参数错误」） |
| 抖店 `fxg products-tab` | 20 | 100 可用（返回 100 行；命令上限 100，没有问更大的） |
| 千川 `plan-product-candidates` | 10 / 20 / 30 | 50 可用（返回 50 行）；100、200 被拒（`status_code 90001`，「获取商品列表失败」） |
| 千川 `uni-campaigns` | 20 | 50、100 可用 |

罗盘放不大单页，只能并发：用项目自己的页面传输与请求构造，先读第 1 页拿总数、其余页保持 n 个在途，把 66 页完整读一遍——4 个在途 9.4 秒（单个请求中位 545 ms），8 个在途 6.4 秒（中位 515 ms、最慢 1726 ms）；两次都是 658 行、658 个不同 ID、总数一致、没有缺页。逐页串行读是约 39 秒（第三十一节，67 页）。没有遇到验证或限流。

**工具自己的请求**：约 190 个，全部只读（选品器整库 28、乘方计划表 4、页大小探测 14、两次并发整读 132、其余是单个详情与身份核对）。**文件**：`goal-2026-10-08/golive/`（选品器整库、乘方计划表的应答）与 `pagesize/`，0600，仓库外。

## 三十七、投放测试（一条工具建的计划真的开着投了三小时）、计划级成绩与两项改进的线上核对（2026-10-09 下午，真实平台；业务写 9 个，全在工具自建的两条测试计划上）

**并入**：`qc-plan-stats`（`uni-campaigns` 每行带计划自己的成绩，main `cdaab42`）、`qc-edit-readback` 与 `qc-create-precheck`（main `ce47f4f`；两支都改了 `edit-form-write.mjs`，一处冲突，按「两边都保留」手工解决：读回的时钟、多次读取与拒绝监视，加上发送前的两组检查）。各经构建、独立复审、修复；合并结果的干净导出上整套 7907 条（7906 通过、0 失败、1 跳过）。`cdaab42` 上的十一种时钟扫描是在机器负载约 80 时跑的：实际时钟等四种全过，其余七种各有 1–3 条红，都不是日期问题、也不是并入的改动（一条读整机进程表的测试、两条抓包时序测试、一条「两万行读得快」的测试，单独跑全过）；机器闲下来后要重跑一遍，并加固这几条测试。

**计划级成绩的线上核对（只读）**：`uni-campaigns --view product --bid custom --start 2026-10-08 --end 2026-10-08`：24 行都有 `stats`，每行 28 个指标，14 个 `_primary` 指标都有值（键名对上了），672 个格子的 `controlType` 都是 1；有消耗的计划上，消耗格子的 `value` 与 `valueStr` 数值之比是 1.000——**`value` 的单位是元**（开发时没有定论）。

**投放测试**（用户 2026-10-09：「都做」；约定：一条放量测试计划、日预算用平台最低的 30 元、一出现消耗就暂停、最晚 17:10 停；用户随后说「投放到你说的时间没有消耗就删了」）：

- 对象：`plan-create-uni-product --bid nobid --budget 30 --start 2026-10-09 --end 2026-10-10 --qcpx off --aigc auto`，一个批准过的测试商品，名称「DY验收投放测试-b3」；14:00 新建（VERIFIED_SUCCESS），计划 `1878550746132266`，**保持开启**。放量在这个账户上不允许 AIGC（预览读到 `aigcAllowed` false）。
- 观察（只读）：14:01 起每 5 分钟、15:07 起每 1 分钟读一次计划表里这条计划的状态与成绩，共 142 次，到 17:06。**每一次都是：开关开、「投放中」（`DeliveryOk`），消耗 0**。带诊断的那次读取：这条计划的投放诊断是「未有效投放」，账户里原有的那条放量计划是「有效投放中」并且当天有消耗。计划详情里没有投放提示与限制项。用户在页面上打开这条计划的编辑表单时，页面写的是「当前商品竞争力较弱，无法享受预估ROI保障」「ROI达成可能较低…建议优化商品」。
- 结束：17:08:19 暂停（VERIFIED_SUCCESS），暂停后读到的消耗仍是 0；17:08:38 删除（VERIFIED_SUCCESS）。
- **一处失误**：带自动暂停的监控脚本作为后台任务启动于 15:07，后台任务最长两小时，它在 17:07 被系统结束——比它自己的截止时间 17:10 早三分钟，自动暂停因此没有执行；主 agent 收到通知后在一分钟内手动暂停并删除。那三分钟里计划仍是开着的、消耗仍是 0。以后截止时间要留在后台任务的时限之内。
- 对账：`uni-campaigns` 列得出的 26 条计划与当天上午的基线指纹逐条相同，没有残留；72 条乘方计划与 14:24 读到的是同一组 ID。
- **说明了什么**：工具建的计划能通过平台的校验、建成就读作「投放中」，没有卡在审核。**没有说明什么**：三小时里没有产生任何消耗，所以「真的投出量」没有被观察到——是这个没有成交历史的商品不起量，还是别的原因，分不出来。
- 期间用户问当天「推商品」的整体消耗是谁花的：按计划的成绩读出当天有消耗的是三条原有计划（全店托管一条、原有的放量一条、控成本一条），三者之和等于页面的整体消耗，测试计划为 0。数额不入库。

**创建前读选品器的线上核对（只读，两次预览）**：`plan-create-uni-product` 的预览现在先读选品器——一个可选的测试商品：`PREVIEW`、没有阻断、选品器读数 `available` true；一个已被乘方计划占用的商品（第三十六节那一个）：预览行是 `blocked`，原话「商品选择器不可选 …：当前商品在该抖音号下已存在商品乘方计划」并列出占用它的计划，什么都不会发。两次各 11 个只读请求。

**读回改进的线上核对**（测试计划 `1878561918127635`，控成本、另一个测试商品、2026-10-19 至 10-20）：带选品器检查与 `--pause-after-create` 新建（两行都 VERIFIED_SUCCESS，新建应答到暂停被应答 524 ms）→ `plan-edit-qcpx --to on`，即这条计划的第一次整计划保存：**VERIFIED_SUCCESS**，读回一次，`readBack.derived` 列出 `adDetailInfo.audienceCoverageCount` 与 `adDetailInfo.creativeSetting.creativeKeywords` 两个平台派生的键并附理由（第三十五节同一步被判成了 CHANGED_WITH_SIDE_EFFECT），`unexpected` 为空 → `plan-edit-qcpx --to off` VERIFIED_SUCCESS → `plan-edit-form-aigc --to off` VERIFIED_SUCCESS（这一次写后的读回里没有出现第三十五节见过的那组 `audience.*` 临时键，所以「隔几秒再读」的那条路径这次没有用上）→ 删除 VERIFIED_SUCCESS。

**工具自己的请求**：业务写 9 个（投放测试：新建 1、暂停 1、删除 1；读回核对：新建 1、暂停 1、整计划更新 3、删除 1）；其余只读（监控 142 次读取、三次四视图读取、两次乘方计划表读取、预览里的读、详情与身份核对）。**文件**：`goal-2026-10-08/golive/`、`readback/`、`precheck/`、`stats/`，0600，仓库外。

## 三十八、批量建计划与 HTTP 写入探针：并入与第一次真实执行（2026-10-09 17:45–18:00，真实平台；业务写 8 个，全在工具自建的三条测试计划上）

**依据**：用户 2026-10-09「都做」（每个商品一条计划的批量创建、HTTP 直连写入的试探），以及「剩余的开发完工你自动合并，不用我审批」。

**并入**：`qc-create-batch`（新命令 `qianchuan plan-create-batch`，登记后共 370 条命令）、`qc-http-write-probe`（工具 `tools/http-write-probe.mjs`，不是 `dy` 命令，`src/` 没有改动），各经构建、安全复审、修复；另加固了一条测试（`test/w0-tools-mutants.test.mjs` 的孤儿进程检查原来读整机进程表，别的测试运行留下的进程会让它变红；现在只认本次运行期间新出现的，用一个假的既有孤儿进程证明：旧写法失败、新写法通过）。合并结果的干净导出上整套 8223 条（8222 通过、0 失败、1 跳过）；main 到 `404ae45`。

**批量建计划**（`plan-create-batch --products-each <三个商品> --name-template "DY验收计划批量{n}-b3" --bid custom --budget 300 --roi 2.5 --start 2026-10-19 --end 2026-10-20 --qcpx off --aigc off --pause-after-create`；三个商品是两个批准过的测试商品与一个选品器确认可选、没有任何已有计划的商品）：

- 预览：三个目标都是 WOULD_CREATE，每个目标的选品器读数都是可选，身份 `MATCH`；配额读数只作说明（它是标准推广计划的配额，全域计划是否占用没有确立，不拦）。
- 执行（57 秒，请求账本 93 行、其中写 6 行）：三条计划 `1878565258759915`、`1878565276351724`、`1878565292143655` 逐个建成并暂停，都是 CREATED_AND_PAUSED；6 行全是 VERIFIED_SUCCESS；新建应答到暂停被应答分别是 385 / 477 / 527 ms；七次身份核对全 `MATCH`。

**HTTP 写入探针**（对象：上面第一条计划，已暂停、名称以「DY验收计划」开头、日预算读作 300；会话来自刚导出的会话文件，不经浏览器）：

- 顺序与结果：身份核对走 HTTP，`MATCH`（店铺与广告主）；计划详情的读在 HTTP 下答 200、空正文（与 2026-09-29 所见相同），守卫改用计划表的列表读到这条计划；防伪令牌一步答 200、没有发令牌；**唯一的一个写请求**——`plan-budget` 发的那个改日预算请求（同一批函数造出，带会话 Cookie 与 qc-date / qc-key / qc-auth，**不带页面签名 a_bogus / verifyFp / fp，也不带防伪令牌**）——平台答 HTTP 200、JSON、`status_code 0`「success」；随后的读（列表）读到新预算。判词 **ACCEPTED_AND_APPLIED**。请求账本 6 行、其中写 1 行。
- 独立读回（页面传输，`campaign-detail`，身份 `MATCH`）：日预算 400，开关仍是关，ROI 2.5 未变。
- **说明了什么**：千川对计划表的改预算这一个写，不强制页面签名，也不要防伪令牌。**没有说明什么**：别的写接口（开关、改名、ROI、新建、删除、上传）、别的计划与账户、平台以后是否照旧、反复不带签名地写会不会招来验证墙。写入底座照旧拒绝 `--transport http`；要不要、怎么做 HTTP 写入，是另一项开发与约定。

**清理**：`plan-delete --agreement <批量结果里的删除约定>`（三个目标、各带名称守卫）一个请求删三条，三行都是 VERIFIED_SUCCESS——一次删多个计划的形态第一次真实使用。

**对账**：执行前后各读四个视图与乘方计划表：列得出的 26 条全域计划指纹逐条相同，72 条乘方计划是同一组 ID，没有残留的测试计划。

**工具自己的请求**：业务写 8 个（新建 3、暂停 3、HTTP 改预算 1、删除 1）；其余只读。**文件**：`goal-2026-10-08/batch/`（预览与执行结果、两份请求账本、探针报告、读回与对账读数），0600，仓库外；会话文件在 `~/.douyin-engineering/`（0600，仓库外）。

## 三十九、乘方计划表进了计划列表、列表输出的两个选项：并入之前的线上核对，以及场景拦截的一次真实回归（2026-10-09 18:04–18:55，真实平台；业务写 4 个，全在一条工具自建的测试计划上）

**依据**：用户 2026-10-08「需要做什么真实验收就做，给你全部权限」与 2026-10-09「剩余的开发完工你自动合并，不用我审批」。

**同晚并入 main 的（离线，没有对真实平台运行）**：`w4-qc`（千川十条命令：读 `budget-min-limits`、`plan-brothers`、`plan-roi-log`、`audit-progress`、`audit-suggestions`、`ai-repair-status`、`ai-repair-tasks`、`pre-audit-tasks`，写 `account-budget-set`、`ai-repair-auto-approve`）与 `docs-playbook`（[新电脑上手手册](PLAYBOOK.md)、`tools/start-debug-chrome.sh`、叙述同步）。main 到 `d9abb28`，380 条命令（261 读、119 写），干净导出上整套 8370 条（8369 通过、0 失败、1 跳过，384 个测试文件）。十条新命令和启动脚本都只有离线验证。

**本节核对的两支分支**（各经构建、两份复审、修复，各自分支头的整套测试通过；核对时**还没有并入 main**）：`qc-overall-scene`（头 `09be8b3`：`uni-campaigns --scene uni|overall|all`，计划行、计划状态与详情带 `adlabScene` / `scene`，三条只在全域表有入口的写命令挡下乘方计划）与 `read-output`（头 `93f300b`：列表命令共用的 `--fields` 与 `--format ndjson`）。做法：把分支头用 `git archive` 导出成干净目录，从那里运行；页面传输，操作者的调试 Chrome；身份期望来自仓库外的基线文件（只进子进程环境），**每次运行都是 `MATCH`**；没有遇到 76 / 77 / 79。

**一、`uni-campaigns --scene`（只读）**

| 命令 | 结果 |
|---|---|
| `--scene overall --view product` | `total` 72 = `returned` 72，一页，`complete` 真；每行 `adlabScene` 1、`scene` 是 `overall`；每行都读到 ROI 目标、预算、开关、投放状态和一个商品；`stats` 只有 `stat_cost_for_roi2` 一个键、72 行都有格子；诊断全是空（乘方表的 `list-optional` 没有问，结果的 `optional` 写明）；`completeMeans` 说明完整是对 `list-summary` 的总数而言。72 个 ID 与第三十六节探测脚本当天三次读到的是同一组，选品器点名的 71 条都在其中 |
| `--scene overall --view shop`（空视图） | `total` 0、`returned` 0、`complete` 真、没有说明项、退出 0。空视图的原始应答（探测脚本另读一次，只看键与类型）：`data` 里 `adInfos` 是空列表，六个映射与 `moduleErrors` 都是空对象，`pagination` 只有页码与页大小；摘要的 `totalNum` 是文本 "0" |
| `--scene overall` | 两个列表（72 与 0），都完整 |
| `--scene all --no-optional` | 六个列表，全域四个在前：24 / 1 / 0 / 1（行是 `adlabScene` 0、`scene` `uni`），然后乘方 72 / 0；都完整——**一次读出账户的 98 条推商品计划** |
| `--scene overall --view product --transport http`（会话文件，调试端口指向关闭的端口） | 不带页面签名也答：72 行、完整、全是乘方行；与页面读到的逐行相同（成绩格子不比，72 行相同、0 行不同）；4 个平台请求，其中 1 个是令牌步骤 |

**二、详情里的场景**（`campaign-detail`，各 1 个读请求）：全域的三种计划各读一条——商品自选·控成本 `1876488182751232`、商品自选·放量 `1876578292033632`、全店托管·放量 `1876499997080579`——都是 `plan.adlabScene` 0、`plan.scene` `uni`；乘方计划 `1876487602397492` 是 1 / `overall`。乘方计划的行与详情在 ROI 目标、日预算上相同；详情的 `overallRoiCostItems` 在乘方计划上有 2 项、全域计划上是空。

**三、写命令在乘方计划上的预览**（都没有加 `--execute`，`platformWrites` 0，只发读请求）

| 命令 | 结果 |
|---|---|
| `plan-switch --id 1876487602397492 --from on --to off` | `PREVIEW`、没有阻断；`state[0]` 是 `scene overall`；一条说明点名乘方表和页面代码里的入口 |
| `plan-edit-schedule --id 1876487602397492 --to 2026-12-31` | 该目标被挡下：「the plan is a 乘方 plan (adlabScene 1): the 商品乘方 plan table has no 修改投放时间 …」；stderr 说带 `--execute` 也不会写 |
| `plan-edit-schedule --id 1876488182751232 --to 2026-12-31` | 没有被场景挡下（`scene uni`） |
| `boost-start --id 1876487602397492 --budget 100 --duration 1 --name …` | `PREVIEW`；`checks.createFlag` 写明没有读（乘方计划不在全域四个视图里），名称可用、文本检查 0 个词；这也是一键起量的预览第一次对真实平台读 |

**四、账户的开关**（`account-features --name upgrade`，1 个读请求）：`pmc_overall_edit_budget_upgrade` 是真；`pmc_batch_budget_upgrade`、`pmc_batch_overall_roi_upgrade`、`pmc_overall_status_effect_upgrade` **不在开关表里**。含义：这个账户上，页面给乘方计划改预算用的是另一个包里的编辑器，它发的请求不在已保存的页面代码里——`plan-budget` 对乘方计划发的是不是页面自己的请求，**不知道**；在查清之前不对乘方计划做真实的改预算。

**五、场景拦截的真实回归**（事先写下的约定在 `scene-gate/agreement.md`：对象、允许的变化、预期读回、复原、停止条件；每一步先预览——身份 `MATCH`、`PREVIEW`、没有阻断——再执行一次，不重试）。为什么要做：分支让 `plan-edit-schedule` / `plan-edit-aigc` / `plan-edit-hours` 拒绝「详情没有把它放进全域表」的计划；现有三种全域计划的详情读 0（上面第二点），但**工具刚建出来的计划**的详情没有看过——如果它不带场景，这次并入会把两条已经真实验证的命令挡住。

| 步骤 | 命令 | 结果 |
|---|---|---|
| 1 | `plan-create-uni-product --name DY验收计划P4-s1 --product 3844492653676855643 --bid custom --roi 2.5 --budget 300 --start 2026-10-19 --end 2026-10-20 --qcpx off --aigc auto --pause-after-create` | 计划 `1878569221319116` 建成并暂停：2 个写，都是 `VERIFIED_SUCCESS`，开关关；新建应答到暂停被应答 447 ms |
| 2 | `campaign-detail --id 1878569221319116`（读） | `plan.adlabScene` 0、`plan.scene` `uni`，已暂停——**刚建出来的计划，详情就把它放在全域表** |
| 3 | `plan-edit-schedule --id … --from 2026-10-20 --to 2026-10-21` | 预览没有阻断；执行 `VERIFIED_SUCCESS`；`state[0]` 是 `scene uni` |
| 4 | `plan-edit-aigc --id … --to on`（只预览） | `NO_CHANGE_NEEDED`（这条计划建成时 AIGC 已是开），没有被场景挡下；什么都没发（约定：预览是 `PREVIEW` 才执行） |
| 5 | `plan-delete --id …` | `VERIFIED_SUCCESS` |
| 6 | `uni-campaigns --scene all --no-optional`（读） | 98 条（24 / 1 / 0 / 1 加 72 / 0），与运行前的那次读逐条相同（成绩格子不比）；没有多、没有少，没有名称带「DY验收」或「测试」的计划 |

**六、`--fields` 与 `--format ndjson`（只读）**

| 命令 | 结果 |
|---|---|
| `compass product-list --all --fields productId,name,metrics.pay_amt.value,metrics.pay_cnt.value --format ndjson --out <文件>` | 退出 0，36 秒；659 行 = 658 个商品行加最后一行 `_summary`（`total` 658 = `returned` 658、`complete` 真、66 页、`fields` 照所给）；每个商品行恰好四个键（平铺的名字，如 `metrics.pay_amt.value`）；658 个不同 ID；文件权限 0600；请求账本 67 行（1 个身份、66 页） |
| `fxg products-tab --tab all --page-size 100 --fields productId,statusName,stockNum --format ndjson \| head -n 1` | 读的一方收下一行就走：账本里 2 个列表请求（加 1 个身份），stderr `[OUTPUT_CLOSED] stdout was closed by its reader (EPIPE); the read stopped after 100 rows`，退出 1 |
| `qianchuan uni-campaigns --format ndjson --fields id,listing` | 退出 2（`[USAGE] --fields listing: …`），0 个请求 |
| `qianchuan uni-campaigns --format ndjson --fields id,status.switch --out <文件>` | 27 行 = 26 个计划行（每行带 `listing`，三个列表 24 / 1 / 1）加汇总行；汇总里四个列表有 `total` / `returned` / `complete`、没有 `rows` |

**说明了什么、没有说明什么**

- 说明了：乘方计划表的两个请求照命令的写法在这个账户上应答（页面与 HTTP 都是）；每行的场景读得出；工具自己建的计划在详情里是全域（0），所以场景拦截不会挡住它；`--scene` 默认值下四个全域视图照旧。`--fields` / `--format ndjson` 在三个站点各一条命令上按帮助所写工作，读的一方走了读取就停。
- 没有说明：**没有任何一条写命令在乘方计划上真实执行过**（预览只读）；`plan-edit-aigc` 的写路径这次没有走到（那条计划建成时 AIGC 已开）；`plan-edit-hours` 没有涉及（只管推直播间）；乘方表的 `list-optional` 与它默认的指标集没有抓过；中断（Ctrl-C）时的 ndjson 汇总行只有离线测试。两支分支并入 main 之后的整套测试与复核另记。

**工具自己的请求**：业务写 4 个（新建 1、暂停 1、改结束日 1、删除 1），全在计划 `1878569221319116` 上；其余只读：乘方视图、详情与开关 37 个（含探测脚本的 2 个），写命令的预览 10 个，回归的九次运行共 54 个请求（其中就是那 4 个写），列表输出 80 个；数字取自各次运行结果里的 `platformRequests`，都含每次运行的 1 个身份请求。**文件**：`goal-2026-10-08/overall-scene/`、`scene-gate/`（约定、每步预览与执行结果、账本）、`read-output/`，0700 / 0600，仓库外。

## 四十、`qc-overall-scene`、`read-output`、`test-harden-load` 并入 main（2026-10-09 夜；全部离线，平台请求 0，业务写 0）

**依据**：用户 2026-10-09「剩余的开发完工你自动合并，不用我审批」（本地并入已完成、复审过的分支；不推送）。`qc-overall-scene` 与 `read-output` 是第三十九节在并入之前做过线上只读核对的两支，各经构建、两份复审、修复；`test-harden-load` 是一个只改测试的提交。

**做法**：在一个脱离头的试合并工作树里按这个顺序并入，每一步用 `tools/dev/gate.sh`（看退出状态）对一组聚焦的测试文件把关，最后对试合并头的干净导出跑整套；`main` 再快进到试合并的头。没有推送，没有碰别的工作树。

**并入**

| 提交 | 内容 |
|---|---|
| `e428e81` | `qc-overall-scene`（头 `09be8b3`）：没有冲突。聚焦闸门 151 个测试文件，3036 条（3035 通过、0 失败、1 跳过） |
| `33b1cf9` | `read-output`（头 `93f300b`）：一处文字冲突，`src/commands/qianchuan/uni-campaigns.mjs` 帮助模板的末尾——main 的场景与 `stats` 两段在前，空一行，再接说明每个 ndjson 行带 `listing` 的一段；基线夹具重录（下）；`--scene` 选项表的测试加上 `fields`、`format` 两个键 |
| `bb6f4aa` | 千川第四批与列表输出的合同（下）；合同的「多个列表」守卫也读为命令读一个列表的模块 |
| `47dc1f7` | `--scene overall`、`--scene all` 在 `--format ndjson` 下的四个测试；两处还写着「未并入的分支」的注释与测试名改成现状。这两个分支的聚焦闸门（合并 `read-output` 之后）：308 个测试文件，7289 条（7288 通过、0 失败、1 跳过） |
| `86c8bc3` | `test-harden-load`（头 `a705ad5`）：没有冲突，只改 `test/xlsx-reader.test.mjs`（两条速度测试量进程的 CPU 时间）。聚焦闸门 6 个测试文件，95 条通过 |
| `ac67a33` | 跑过之后变成假话的说明（下）。聚焦闸门 517 条通过 |

**基线夹具**（`test/list-output-baseline.fixture.json`：十三个场景、四条命令，各记退出码、stdout、stderr、每个请求和 `--out` 文件的 SHA-256）。它是在 `5dcba61`（`read-output` 的基底）上录的；合并之后「默认输出逐字节不变」的那条测试红了。重录之前先核对差异是不是 main 自己的：用同一个场景脚本在四棵树上跑——`5dcba61`、`1c3ab2f`（合并之前的 main）、`e428e81`（main 加 `qc-overall-scene`，还没有两个选项）和合并之后的树。结果：夹具与 `5dcba61` 上的摘要逐个相同；**`e428e81` 与合并之后的树，十三个场景的摘要逐个相同**（两个选项没有改动任何默认输出的一个字节）；`5dcba61` → `e428e81` 只有两个摘要变了，都只变 stdout，请求、退出码、stderr、`--out` 文件不变：`uni-campaigns`（`8c6e8287…` → `b07a8290…`）和 `uni-campaigns-one-raw`（`57349426…` → `df7c4279…`）。原始输出逐行对过，变的都是 main 自己加的键：`qc-plan-stats` 给每个列表加了 `statsWindow`、给每一行加了 `stats`；`qc-overall-scene` 给结果加了 `scenes` 与 `completeMeans`、给每个列表加了 `scene`、给每一行加了 `adlabScene` 与 `scene`。只重录了这两个摘要，其余十一个场景的摘要不变；夹具和场景脚本的注释写明哪两个是在 `e428e81` 上重录的。

**千川第四批与列表输出的合同**：合同（`test/list-output-contract.test.mjs`）要求调 `readList` 的读命令提供 `--fields` 与 `--format`。第四批的八条读命令里只有三条调 `readList`，合并后合同红了（帮助里没有两个选项的说明行）：
- `audit-suggestions`：提供两个选项。帮助加了说明；它原来在 `readList` 返回之后才投影记录，边读边写的行会是平台的原始记录，所以投影改交给 `readList` 的 `project`（`plan-product-candidates` 当初的做法）；JSON 输出不变。
- `ai-repair-tasks`、`pre-audit-tasks`：它们的行放在结果的 `tasks` 里，输出层只在 `rows` 里找行，两个选项会被接受却什么也做不了（`--format ndjson` 会写出行、再报 `[NDJSON_ROWS_NOT_IN_RESULT]`）。改键名会改变它们的输出，所以列为合同的例外（`WITHOUT`，同 `shop-plan-excluded`）：不提供两个选项，帮助说明原因，合同测试钉着原因还成立。
- 其余五条（`budget-min-limits`、`plan-brothers`、`plan-roi-log`、`audit-progress`、`ai-repair-status`）是单次请求的读，没有分页选项，不调 `readList`：合同不涉及（也钉了）。
- 合并后带两个选项的读命令是 102 条（千川 21、罗盘 35、抖店 18、百应 28）。

**跑过之后变成假话的说明**（`ac67a33`）：`plan-create-batch` 的帮助末尾与文件头说从没在真实平台上运行过（第三十八节跑过一次：紧凑写法、三个控成本目标、`--pause-after-create`）；结果里 `goOn.how` 让停下的批量「用 `--agreement <文件>`（和同样的选项）」再跑——对紧凑写法这是错的（目标的值已在文件里，紧凑写法的取值选项没有 `--products-each` 是用法错误，带着 `--products-each` 又会再展开一遍同样的目标），现在写明带什么、不带什么，并有测试把停下—续跑整个跑一遍；`tools/http-write-probe.mjs` 的文件头说从没在真实平台上运行过（第三十八节跑过一次）。各改一处，测试的钉一起改。

**数**：命令 380（261 读、119 写）不变，这一轮没有登记命令。整套 `tools/dev/gate.sh`（`--test-concurrency=3`，`nice -n 15`，临时 `HOME`，`DY_CDP_ENDPOINT` 指向关闭的端口）在 `ac67a33` 的干净导出上：**8621 条（8620 通过、0 失败、1 跳过），396 个测试文件**；上一次集成（main `d9abb28`）是 8370 条、384 个文件，多的 251 条是 `qc-overall-scene` 的 101 条、`read-output` 的 135 条和这一轮的 15 条。

**核对**：`tools/qc-overall-scene-mutants.mjs` 在合并之后的树上全部跑过——182 个变异，181 个被杀，1 个有解释的幸存（U20，与那支分支自己的报告相同），`--check` 的 182 个锚点都对；`tools/qc-overall-scene-differential.mjs` 对 `1c3ab2f` 的导出：82 个场景，64 个相同、18 个有意不同（乘方计划或详情不给场景的计划上的 `plan-edit-schedule` / `-aigc` / `-hours`），没有意外；`read-output` 的 118 个变异（那支分支的工具，在仓库外）在合并之后的树上全部跑过——117 个被杀，1 个幸存（M25，那支分支已记的等价变异）。这一轮新加的守卫与例外各做了变异：乘方列表去掉 `listing: label`（四个新测试、守卫和拼写的钉都失败）、`audit-suggestions` 的投影改回读完之后（四个测试失败）、`ai-repair-tasks` 重新带上两个选项（四个测试失败）、`live-campaigns` 去掉 `listing: label`（守卫失败）。

**没有做的**：十一种时钟的日期扫描（要闲下来重跑）；对真实平台的任何请求（乘方计划表与两个选项的线上核对是第三十九节，在并入之前做的；并入之后的树没有再对平台运行）。

## 四十一、并发翻页与跨站商品总表：并入之前的线上只读核对；两个场景的计划表在并入后的 main 上按 ndjson 读一遍（2026-10-09 20:44–21:32，真实平台，只读；业务写 0）

**依据**：用户 2026-10-09 贴来读取优化的分析并说「你再次分析一下并进行优化，如果有更好的优化方法也可以用」，以及「剩余的开发完工你自动合并，不用我审批」。

**对象**：分支 `read-fast`（头 `77a0b7b`；构建两段、两份复审、修复；核对时**还没有并入 main**）：共用的列表读取器可以同时保持几个翻页请求在途（第 1 页单独读、按页码顺序合并、失败不重试并让还在排队的请求不再发出），`compass product-list --all` 默认 4 个在途（只在页面传输下，HTTP 下默认一个接一个），`fxg products` / `products-tab` 与 `qianchuan plan-product-candidates` 写明量到的页大小上限（100、50），新命令 `dy overview products`（抖店目录 × 罗盘成绩 × 千川选品器，按商品 ID 全外连接）。分支头的整套离线测试在干净导出上通过（7949 条，7948 通过、0 失败、1 跳过）。做法与第三十九节相同：分支头用 `git archive` 导出成干净目录（总表命令的登记补丁只打在这个副本里），页面传输，身份期望来自仓库外的基线文件（只进子进程环境），**每次运行都是 `MATCH`**；没有遇到 76 / 77 / 79。

| 核对 | 命令 | 结果 |
|---|---|---|
| A1 | `fxg products-tab --tab all --page-size 100 --max-pages 100` | `total` 728 = `returned` 728，8 页（「全部」页签一页答 100 行），完整，728 个不同 ID；9 个平台请求；整条命令 11.2 秒 |
| A2 | `compass product-list --all`（默认：4 个在途） | `total` 658 = `returned` 658，66 页，完整，658 个不同 ID；67 个平台请求；整条命令 11.4 秒（含进程启动、连接与身份请求） |
| A3 | `qianchuan plan-product-candidates --aweme … --include-delivered --page-size 50 --max-pages 100` | `total` 698 = `returned` 698，14 页，完整；18 个平台请求；19.8 秒 |
| B | `overview products --aweme … --out <文件>`（期望在环境里） | 退出 0；三个来源共 738 个商品，完整；三个站的身份都是 `MATCH`（3 个身份请求），91 个读请求；耗时：准备 0.56 秒、读 16.8 秒、合计 17.4 秒——读的时间就是最慢那个来源的（选品器一页接一页 16.8 秒；罗盘 4 个在途 8.0 秒；抖店 9.9 秒）；每个来源的 `total` / `returned` / 页数与单命令相同；**每个来源的每一块都与单命令对同一商品的那一行逐字段相同**（728、658、698 块里 0 块不同），ID 集合相同；连接：三个来源都有 647，抖店+罗盘 648，抖店+千川 698，罗盘+千川 647，只在抖店 29，只在罗盘 10，只在千川 0；文件权限 0600，终端只得到计数 |
| C | `overview products --out <文件>`（不给 `--aweme`） | 退出 0；只读两个来源，`sources.qianchuan.requested` 为假并写明原因，行里没有 `qianchuan` 键；738 个商品；74 个读请求加 2 个身份请求；合计 7.9 秒 |
| D | `compass product-list --all --concurrency 1` | `total` 658 = `returned` 658，66 页，完整，67 个请求，30.8 秒；**与 A2 是同样的 658 行、同样的顺序、逐行逐字节相同**——并发读取器与一页接一页的读法在真实平台上互相印证 |

**并入后的 main 上补的一条**（`70bed55`，第四十节那次并入之后）：`qianchuan uni-campaigns --scene all --no-optional --format ndjson --fields id,scene,adlabScene,status.switch --out <文件>`——99 行 = 98 个计划行加汇总行；每行带 `listing`，全域三个列表 24 / 1 / 1（行是 `scene uni` / `adlabScene` 0），乘方 72（`overall` / 1）；汇总里六个列表都完整；身份 `MATCH`；10 个平台请求；文件 0600。乘方视图与 ndjson 两支分支合在一起，在真实平台上是通的。

**说明了什么、没有说明什么**

- 说明了：并发翻页在这个账户、这一刻读出的结果与串行完全相同，罗盘整表从约 31 秒降到约 8 秒（读的部分）；三个站的列表可以同时读，一次运行给出「每个商品 × 抖店状态 × 罗盘成绩 × 千川是否可建计划、被哪条计划占用」的一张表；放大的页大小（抖店 100、选品器 50）在整表读取下可用。
- 没有说明：HTTP 下的并发与整表读取（罗盘 HTTP 第 2 页起、三站 HTTP 的总表）**没有跑**——约 155 个不带页面签名的列表请求，留到收尾时再定；选品器与抖店列表的并发没有量过（默认仍是一个接一个）；遇到验证墙或登录失效时「整次运行停下、排队的请求不再发出」只有离线证据（线上没法也不该按需触发）；`read-fast` 并入 main 之后的整套测试与复核另记。

**工具自己的请求**：全部只读，353 个（A 三条 94，B 94，C 76，D 67，main 上那一条 10，另有 12 个是为乘方开发做的只读探测：账户开关表 2、「升级乘方」之前页面自己要读的两个接口 4、现有的 `plan-edit-detail` 读一条乘方计划的编辑详情 2——它报结构不符，乘方计划的详情形状与全域的不同——、用 `dy api` 把一条乘方计划和一条全域计划的编辑详情各读一次比键名 4；这些探测的结果记在后面乘方开发的记录里）；数字取自各次运行结果里的请求计数与请求账本。**文件**：`goal-2026-10-08/read-fast/`，0700 / 0600，仓库外。

## 四十二、`read-fast` 并入 main（2026-10-09 夜；全部离线，平台请求 0，业务写 0）

**依据**：用户 2026-10-09「剩余的开发完工你自动合并，不用我审批」（本地并入已完成、复审过的分支；不推送）。`read-fast`（头 `77a0b7b`）经构建两段、两份复审、修复；并入之前从分支头的干净导出做过线上只读核对（第四十一节）。这一节是并入本身：离线，对平台没有发一个请求（`bin/dy.mjs` 只跑过 `--help` 和一条用法错误，`DY_CDP_ENDPOINT` 指向关闭的端口），业务写 0。

**做法**：在一个脱离头的试合并工作树里 `git merge --no-ff read-fast`，解决四处冲突，补读取器的 `onPage`，登记命令，更正帮助，加测试与变异，最后在试合并头的干净导出上跑整套；main 再快进到试合并的头。没有推送，没有碰别的工作树。

| 提交 | 内容 |
|---|---|
| `1405999` | 合并 `read-fast`（头 `77a0b7b`）：四处冲突（下），基线夹具的一个摘要重录，`list-output-cli` 里六条描述一页接一页的测试加 `--concurrency 1`，`uni-campaigns` 帮助的 `--page-size` 一行（「(default 20; 100 with --scene overall)」，`qc-overall-scene` 的备忘），`tools/paging-mutants.mjs` 里被合并移动的 13 个变异重新定位 |
| `5402fc2` | 测试：`test/paging-on-page.test.mjs`（21 条）、`test/list-output-concurrency.test.mjs`（31 条）、`test/paging-http-halt.test.mjs` 里的慢读者遇到墙（1 条）；`drive()` 多一个 `patience` |
| `07bfe4a` | 登记 `dy overview products`（`src/cli.mjs`，三个遍历命令表的测试，README 的一行与示例，MODULE-MAP 的 BASE-14 与第九节） |
| `a8f16ba` | `--format` 的共用帮助改成对有页在途的读取也成立；合同测试：有 `--concurrency` 的恰是四条且都带 `--fields` / `--format`，`overview products` 钉成「不涉及」 |
| `fd47b4e`、`bcf2c19` | `tools/paging-mutants.mjs` 加 22 个 `onPage` 变异（O01–O22）和四个测试文件；第一次整表有一个存活（O07：并发读取的第一页在检查簿之前交给 `onPage`），补了一条测试后被杀 |
| `c732dd4` | 九处「线上没验过 / 从没运行过」的帮助更正（下），钉它们的测试同改，PLAYBOOK 第 0 节的清单 |
| 本节所在的文档提交 | PLAYBOOK 第 3 节以 `dy overview products` 开头（原来 3.3 的手写合并脚本去掉，测试同改），README / MODULE-MAP / FEATURE-MAP / ARCHITECTURE / HANDOFF / CLAUDE.md 的措辞，本节 |

**四处冲突，各自怎么解决的**（都是文字冲突，语义上两边都要）
- `src/paging.mjs`（实质的一处）：留 read-fast 的检查簿（`makeBook.take`）、`readConcurrently` 和 `onHalt`，把 read-output 的 `onPage` 接到两条路径上（下）。留的理由：检查簿让并发读取与一页接一页读取走同一份规则；`onPage` 的合同由 read-output 的 `ListingStream` 定下，读取器要满足它。
- `src/read.mjs`：两个 import 行合并；`concurrencyOption` 与 `listOptions(opts, { …, concurrency })` 的新形态留着，read-output 放在分页对象符号键上的流（`opts[LIST_OUTPUT]`）接在它后面；`readList` 同时带 `concurrency`、`onHalt`、`listing` 和流，流的 `page()` 作为 `onPage` 交给读取器。
- `src/commands/compass/product-list.mjs`（四处机械）：选项表里 `concurrency` 与 `fields`、`format` 并列；`pagingOf(opts, transportKind)` 同时返回并行数和流；`readPages` 把并行数、`onHalt: haltOn(t)` 和流都交给 `readList`。
- `src/commands/qianchuan/plan-product-candidates.mjs`（两处）：留 read-fast 的 `saidOver` 列表（只数被读取用到的页，`pageWasTaken`）和 read-output 在 `readList` 的 `project` 里收集的 `held` / `projected`（`project` 对每个返回的行调用一次、按行的顺序）。

**`onPage`，合并后的读取器**（`src/paging.mjs`；测试：`test/paging-on-page.test.mjs`、`test/list-output-concurrency.test.mjs`）
1. 一页接一页的路径：`book.take(页, 答案)`（被检查簿拒绝的页在这里抛出，不会交出去），再 `await onPage({ pageNumber, list })`，再看是不是读取的最后一页。
2. 并发路径：第 1 页单独读，同样先 `book.take`、再 `await onPage`，然后才起池。
3. `take()` 是 `async`：按页码顺序处理已到的页，每页先 `book.take` 再 `await onPage`，最后才记 `endedAt`；检查簿的拒绝和 `onPage` 抛出 / 拒绝的错都记成 `refused = { page, error }`，即「这一页的失败」，是失败里页码最小的。
4. 主循环 `await take()`：一次调用没落定，就不起新请求、不对后面的页调用 `onPage`；已经在途的请求等完、答案留着（读前窗口 2n 限定内存）。读者慢就拖住池子，不死锁。
5. 结束读取的那一页之后才到的页（被丢弃的）一页也不交给 `onPage`，所以流里没有它们的行。
6. 被拒的写之后：`mayStart()` 为假，不再起请求；`onHalt` 通知一次；在途的等完；抛出的是最紧急的失败（同级取页码最小的），所以读者走了（`OUTPUT_CLOSED`）输给更高页上的墙（76），赢过更高页上的普通失败。
7. 集成里加的一处：一个请求失败时，在它失败的那个回合就调 `onHalt`（原来由主循环在 `take` 之后调；现在循环可能正在等一个慢的 `onPage`，晚通知会让 HTTP 传输队列里等着的请求在墙之后照样发出）。红测试：`test/paging-on-page.test.mjs` 一条、`test/paging-http-halt.test.mjs` 一条（真的 HTTP 传输，读者慢，第 3 页答墙：第 4、5 页不发）。
8. `readList` 在分页对象带流时把 `({ pageNumber, list }) => stream.page(pageNumber, list)` 交给读取器；`ListingStream.page()` 等 stdout 的写回调（行离开进程）才落定。
9. 因此 `--format ndjson` 与并发翻页同用时：行按页码顺序写、读者慢就不再起新页、读者走了在它拒收的那页停（之后不再请求页）、Ctrl-C 以 `INTERRUPTED` 摘要收尾且之后不写（在途的页到了也不写）、墙时前面的页已写、摘要写明墙。

**基线夹具**（`test/list-output-baseline.fixture.json`，十三个场景）：在合并后的树上重跑场景脚本，与夹具比：**只有一个摘要变了**——`product-list-error-page-2` 的 `requests`（`c7f6681d…` → `94208401…`）和 `requestCount`（2 → 3）：`compass product-list --all` 现在在页面传输上读第 1 页之后一下子问第 2、3 页，一个三页的列表第 2 页出错时，第 3 页在错被看到之前已经问了；退出码、stdout、stderr 不变，新的请求摘要就是 `product-list-all` 的那一个（第 1、2、3 页，按页码顺序）。其余十二个场景的摘要不变（`--all` 读得通的那一个请求、顺序、字节都相同）。只重录了这一个，夹具和场景脚本的注释写明原因。

**合同**（`test/list-output-contract.test.mjs`）：`overview products` 按规则「不涉及」：它没有 `--limit` / `--max-pages`，没有 `--fields` / `--format`（它自己的输出是 `--out` 与 `--print`，终端默认只有计数），目录里没有一个文件调 `readList`，它给三个来源的选项是自己按计划造的（没有 `fields`、`format`，也没有符号键的流）。有 `--concurrency` 的恰是四条（`compass product-list`、`fxg products`、`fxg products-tab`、`plan-product-candidates`），都带共用的 `--fields` 与 `--format`，帮助里写明。顺带改了共用的 `--format` 帮助：原来写「读完一页再请求下一页」，对 `--all` 默认 4 个在途的罗盘不成立；现在写「一页的行在路上时不再请求新的页，并发读取的命令等已经在途的」（共用的话里不出现 `--concurrency` 这个名字，`concurrency-option-guard` 钉着）。

**帮助更正**（`c732dd4`，每一句只写 VALIDATION 记着的）：`fxg products-tab`（三个页签第三十一节读过；页大小 100 在「全部」页签，第三十六、四十一节）、`fxg products`（100 经 `products-tab --tab all` 量到）、`compass product-list`（30d、1d 第一页、投放商品页签，第三十四节；`--all` 四个在途，第四十一节）、`qianchuan plan-product-candidates`（平台照请求应答，第三十四、三十六、四十一节）、`uni-campaigns` 的 `stats` 单位（第三十七节：有消耗的计划上消耗格子的 `value` 与 `valueStr` 之比是 1.000，是元；别的指标没比，仍写「用 `valueStr`」）、`report-export`（一条命令走完一次，第三十五节）、`report-download-fetch`（取文件那一步在 `report-export` 里读到过：一次不带登录态的普通 GET，.xlsx，主机在 `oceanengine.com` 之下；单独运行没有）、`tools/with-identity.mjs`（第二十七、三十一、三十四节）、`dy overview products`（第四十一节）。

**变异**（三张表都在干净导出上整表跑过，`nice -n 15`，失败只算断言杀死、不靠超时）：
- `tools/paging-mutants.mjs`：**124 个（102 + 新加 22 个 `onPage` 变异），124 个全杀，0 存活，0 个坏锚点**；合并移动了 13 个变异的行，已重新定位，第一次整表有一个存活（O07），补测试后杀死。
- `tools/overview-mutants.mjs`：**107 个全杀**，0 存活。
- `read-output` 的 118 个手写变异（那支分支的工具，在仓库外；其中 M37、M40、M41、M50、M53、M59 的行被合并移动，已重新定位）：**117 个被杀，1 个存活**——M25（`--out` 文件创建模式 0600 改 0644），是那支分支自己记过的等价变异（创建后马上 `fchmod`）。

**数**：命令：**380 条平台命令**（261 读、119 写：千川 105、罗盘 114、抖店 66、百应 95）**加 `dy overview products`**（跨站的读）；数法：`SITE_COMMANDS` 里四个平台站点的命令，写＝`options` 里有 `execute`，`session` 的三条（`export`、`status`、`identity`）和 `overview products` 不在 380 里。整套 `tools/dev/gate.sh`（`--test-concurrency=2`，`nice -n 15`，临时 `HOME`，缺失的会话文件，`DY_CDP_ENDPOINT` 指向关闭的端口）在试合并头的干净导出上：**8841 条（8840 通过、0 失败、1 跳过），408 个测试文件**，闸门退出 0；main 上一轮是 8621 条、396 个文件，多 220 条、12 个文件——`read-fast` 带来的 164 条，和这一轮自己加的 56 条（`paging-on-page` 21、`list-output-concurrency` 31、合同 3、`paging-http-halt` 1）。

**核对**：泄漏扫描（`main..` 试合并头的新增行，6800 行上下）：10 位以上的数字串 22 种，全是编造的夹具（19 位连号商品 ID、编造的抖音号和账号、2^53 的边界、夹具里的时间戳）或哈希里的一段，邮箱 0，Cookie / 令牌形状 0；文档改动里新增的文字只有页大小、错误码、年份和文件模式这几种三位以上的数，没有商品数、店铺名或账号标识。`git diff --check` 干净。

**没有做的**：十一种时钟的日期扫描（要闲下来重跑）；对真实平台的任何请求（并发与 `dy overview products` 的线上核对是第四十一节，在并入之前做的；并入之后的树没有再对平台运行）；HTTP 下的并发与整表读取。

## 四十三、`qc-overall-upgrade`：全域 · 控成本计划原地升级成商品乘方计划、切回全域，和现有写命令按账户的乘方表发请求体（分支 `qc-overall-upgrade`，从 main `6f9a35c` 起；全部离线，平台请求 0，业务写 0）

**依据**：用户要的是给商品上千川计划、计划的各项数值都能调整。账户里有 72 条商品乘方计划和 26 条全域计划（`uni-campaigns --scene all` 一次读出 98 条，第三十九、四十一节），但工具对乘方计划只会读。保存的页面代码（2026-10-09，只读）读透了两件事：全域 · 控成本计划原地升级成乘方的入口（「升级乘方」，计划 ID 不变，一个请求）与它的反向（「切换为全域投放」）；乘方计划表的两套实现（Vue 与 React 页；页面自己的跳转测六个白名单开关，账户的 `pmc_overall_list_v2` 为真选 React）对现有四条写命令各发什么体。

**做法**：
- 两条新写命令 `plan-upgrade-overall`、`plan-downgrade-uni`：同一个端点 `update_uni_promotion_roi`，元素里带 `AdlabScene`（1 / 0）与 `DeepExternalAction` 576；升级的费用项只取自对话框自己的读 `get_overall_marketing_upgrade_ad`；页面的前提逐条是阻断；升级不启动计划；判词是回执加耐心的读回；`restorable: false`，`wayBack` 写反向命令。
- 现有的 `plan-switch` / `plan-budget` / `plan-roi` / `plan-delete`：运行里有乘方计划时读一次 `get-whitelist`，按账户的乘方表建体（六个开关之一真＝React 表的体，否则原体；开关表里没有的 A/B 变量读不到）；全域计划的体不变；React 表下一次运行里既有乘方计划又有别的计划是用法错误（读之后、发之前，预览也一样）；`plan-rename` 的体两张表相同，说明里页面入口的位置更正了，证据块和帮助也改成了 B 级（详情头部的调用点找到了）。

**证据（离线）**：假平台 + 真页面传输 + 真调度器；全域计划的差分——在改动之前从 main `6f9a35c` 录下 184 个场景（预览、成功、21 种平台应答、各种阻断、两个和十个计划、身份核对）的请求（方法、含 query 的 URL、头、体、顺序）、stdout、stderr 的摘要，改动之后逐字节相同（唯一的例外：改名结果的证据块，差分里换成记号；改名的 15 个场景从同一份 main 源码树重录，main `aa4836c` 录出同样的字节，其余 169 个就是第一次录的）；两位审查者之后又补了：升级信息前的白名单开关检查、没有声明的编辑权限、详情的店铺判断、费用项枚举、读作已删除的判词、页面跳转的六个开关、`plan-roi` 的费用项缺失、过期的说明文字，每条先写红测试；123 个新测试；302 个手写变异（`tools/qc-overall-upgrade-mutants.mjs`），301 个被杀，存活的一个已解释（两位审查者之后的补充含在这个数里）；整套（对分支头 `ae11153` 的干净导出）8968 个测试，8967 个通过、0 失败、1 跳过，`gate.sh` 退出 0；新增的 5 个测试文件、改动的 1 个和 5 个相关的老文件（共 11 个）在十一种时钟 / 时区下全过。

**没有验证的**：两个写的应答和效果（没有应答样本）；升级是否让平台暂停互斥计划、终止小店随心推订单（页面的话，工具读不到）；升级后计划是否离开全域四个视图、出现在乘方表里（推断）；计划详情在升级前后创意上有没有 `awemeUid`（切回的「多抖音号」规则的数据来源，缺则再读编辑表单的 `adDetail`，仍缺则阻断）；页面编辑器给 `value` 的 JSON 类型（命令发数字）；同一商品上另有乘方计划时平台的反应；Vue 表加编辑器开关的组合；全店托管 / 推直播间 / 放量计划的流程（阻断）；A/B 变量 `qianchuan-chengfang-education-survey`（页面的跳转也测它，白名单里没有）。

**首次真实验收**（草案，要用户逐项点头）：见 `qc-overall-upgrade` 交接的第 10 节——一条工具自建、暂停着的全域 · 控成本测试计划，升级、在乘方计划上改预算 / 目标 / 名称、切回、删除；第二条建成后升级，作为乘方计划删除；每步读回，98 条原有计划的指纹前后逐条相同。

## 四十四、商品乘方：升级、切回与乘方计划上的调整第一次真实执行（2026-10-10 00:56–01:01，真实平台；业务写 12 个，全在两条工具自建的测试计划上）

**依据**：用户 2026-10-08「需要做什么真实验收就做，给你全部权限」；2026-10-10 凌晨用户说乘方升级命令等做完后一并上传。约定（对象、允许的变化、预期读回、复原、停止条件）在运行前写下：`overall-upgrade/agreement.md`。

**被验收的代码**：main `4713487`（第四十三节的并入）。页面传输，操作者的调试 Chrome；身份期望来自仓库外的基线文件（只进子进程环境），**每次运行都是 `MATCH`**；没有遇到 76 / 77 / 79。每个写先预览（`PREVIEW`、没有阻断），再执行一次，不重试。

**对象**：T1 `1878592138635866`（「DY验收乘方1」，测试商品 `3844494081787035693`）、T2 `1878592143176624`（「DY验收乘方2」，测试商品 `3844492653676855643`）：全域 · 商品自选 · 控成本，ROI 目标 2.5，日预算 300，开始 2026-10-20、结束 2026-10-21，智能优惠券关、AIGC 关，建后立即暂停。运行前核对：两个商品在选品器里可选、没有任何已有计划；`uni-campaigns --scene all` 的 98 条现有计划的商品列表（共 112 个商品）里没有它们。

| 步骤 | 命令 | 结果 |
|---|---|---|
| 0 | `plan-upgrade-overall --id 1876488182751232 --from uni`（**只预览**，一条原有的全域 · 控成本计划） | `PREVIEW`、没有阻断：页面的各道门在真实数据上都过；升级信息读到 1 个条目、费用项 `[3,4]`；账户的三个开关为真；`platformWrites` 0 |
| 1 | `plan-create-batch --products-each <两个测试商品> --name-template "DY验收乘方{n}" --bid custom --budget 300 --roi 2.5 --start 2026-10-20 --end 2026-10-21 --qcpx off --aigc off --pause-after-create` | 两条计划建成并暂停：4 个写全是 `VERIFIED_SUCCESS`，开关都是关 |
| 2 | `plan-upgrade-overall --id <T1> --from uni` | 体 `{"UpdateRoi2Infos":[{"ID":"<T1>","value":2.5,"AdlabScene":1,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`；平台应答不是异步、`taskId` 是 "0"、一条结果；`VERIFIED_SUCCESS`：读回 `adlabScene` 1、费用项 `[3,4]`、目标 2.5，开关前后都是关；名称、预算、出价方式、日程没变 |
| 2b | `campaign-detail`、`uni-campaigns --scene all`（读） | T1 的详情读作乘方、已暂停、预算 300、日期不变。**列表的变化第一次看到**：T1 出现在乘方表（73 行）、不在全域视图里（全域商品自选 · 控成本 25 行，含 T2）；原有 98 条逐条没变 |
| 3a | `plan-budget --id <T1> --from 300 --to 400` | 结果写明账户的乘方表是 React 页（`pmc_overall_list_v2` 真）；体 `{"UpdateBudgetInfos":[{"ID":"<T1>","AdId":"<T1>","Value":40000000,"AdBudget":40000000,"DeliveryExtra":null}],"ForceAsync":false}`——**没有 `AdsData`**；`VERIFIED_SUCCESS` |
| 3b | `plan-roi --id <T1> --from 2.5 --to 2.6` | 体 `{"UpdateRoi2Infos":[{"ID":"<T1>","value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`（React 页的键序与写法）；`VERIFIED_SUCCESS` |
| 3c | `plan-rename --id <T1> --from "DY验收乘方1" --to "DY验收乘方1-改"` | `VERIFIED_SUCCESS` |
| 4 | `plan-downgrade-uni --id <T1> --roi 2.5 --from overall` | 多抖音号的判断从第一次读（`ad-detail-plus`）就判得出：1 个创意、1 个抖音号；体 `{"UpdateRoi2Infos":[{"ID":"<T1>","value":2.5,"AdlabScene":0,"DeepExternalAction":576,"OverallROICostItems":[]}]}`；`VERIFIED_SUCCESS`：读回 `adlabScene` 0、费用项空、目标 2.5，开关仍是关 |
| 5 | `plan-upgrade-overall --id <T2> --roi 2.5 --from uni` | `VERIFIED_SUCCESS`（带 `--roi` 的路径） |
| 5b | `plan-delete --id <T1>,<T2>`（**只预览**；此刻 T1 是全域、T2 是乘方） | 退出 2：「this run names 乘方 plans … and plans that are not … Give them in separate runs; nothing was sent」 |
| 6 | `plan-upgrade-overall --id <T1> --from uni`（切回之后再升级） | `VERIFIED_SUCCESS`：升级信息又有了 T1 的条目，费用项 `[3,4]` |
| 7 | `plan-delete --agreement <两条，各带名称守卫>` | 一个请求，React 批量栏的体 `{"objects":[{"objectID":"<T1>","type":1},{"objectID":"<T2>","type":1}],"optType":3}`（`objectID` 在前、没有 `isBatch`）；两行都是 `VERIFIED_SUCCESS` |
| 8 | `uni-campaigns --scene all`、两条 `campaign-detail`（读） | 98 条（24 / 1 / 0 / 1 加 72 / 0），与运行前逐条相同（成绩格子不比）；没有多、没有少，没有名称带「DY验收」或「测试」的计划；T1、T2 读作已删除 |

**第一次看到的**

- 平台接受页面代码里读出来的升级请求和切回请求（此前只有页面代码证据，没有抓包）；应答的形状（不异步、`taskId` "0"、一条结果）。
- 升级不会让平台自己启动计划：两条计划全程读作关（页面的对话框是另发一个启动请求，工具不发）。
- 升级之后计划离开全域视图、进入乘方表；切回之后回到全域视图；切回过的计划可以再升级。
- 账户的乘方表（React 页）用的预算体（没有 `AdsData`）、ROI 体（`ID` 在前、`DeepExternalAction`）和批量删除体，平台都受理并生效；改名在乘方计划上生效。
- 乘方计划的 `ad-detail-plus` 创意上带抖音号，切回命令不需要第二个读。

**没有说明的**

- **启停**（`plan-switch`）没有在乘方计划上执行过——约定里故意不做：一条开着的乘方计划可能投放，而启动还会让平台暂停同商品上互斥的计划。
- 升级对**别的对象**的影响（暂停同商品上互斥的全域 / 标准计划、终止小店随心推订单）：这两个商品上没有这样的对象，所以没有观察到；工具读不到小店随心推订单。
- 一条**开着的**计划升级会怎样；放量、全店托管、推直播间计划的升级；一次超过 10 条；乘方计划的整表编辑（日期、商品、智能优惠券、AIGC）与直接新建乘方计划——这些还没有命令或没有执行。
- 只有一个账户、每个动作一到三次。

**工具自己的请求**：业务写 12 个（新建 2、暂停 2、升级 3、预算 1、ROI 1、改名 1、切回 1、删除 1）；连读在内，各次运行结果里的 `platformRequests` 合计 216，另有那次被拒绝的混合预览的几个读。当晚为这条开发线做的只读探测（账户开关表、升级前的两个读、新建表单的几个读，约 20 个请求）记在会话的交接笔记里，结论已写进命令的帮助。**文件**：`goal-2026-10-08/overall-upgrade/`（约定、每步预览与执行结果、账本、对账读数），0700 / 0600，仓库外。

## 四十五、`capture-escape-fix` 并入 main：第二十八至三十节的「漏出」是预检失败的误报；`notSent` 改为四个信号都成立才判；`--block` 照旧拦掉自己的预检；专用 worker 的发出报告在框架的会话里（2026-10-10；全部在本地：一次性的无头 Chrome 与本地页面；平台请求 0，业务写 0）

**这一节是新增的，不改动第二十八至三十二节。** 第三十二节的离线复现指向「预检失败的请求被报成漏出」。分支把判定做成该节说的「四条都满足才算没发出」，在一次性的无头 Chrome 154.0.8037.99（本地页面，不碰 9222、不碰任何平台）上把预检的事件序列逐条量了一遍，并经两次独立审查和一轮修复。

**量到的**：预检是它自己的请求——OPTIONS、没有请求体、带 `Access-Control-Request-Method`（及 `-Headers`、`Origin`）头，它的 `requestWillBeSent` 的 `initiator` 是 `{type: preflight, requestId: <请求的 id>}`，暂停事件有时在这个 requestWillBeSent 之前（14 个里 3 个）。结局：服务器答 403 → 预检以 `loadingFinished` 结束（不是失败），请求 `loadingFailed`（`PreflightMissingAllowOriginHeader`）；端口没人听 → 预检 `loadingFailed`（`ERR_CONNECTION_REFUSED`）；服务器重定向预检 → 预检 `loadingFailed`（`ERR_INVALID_REDIRECT`），请求 `PreflightDisallowedRedirect`；答 204 但不允许请求的头 → 预检**照常结束**，请求 `loadingFailed`（`HeaderDisallowedByPreflightResponse`）；页面在预检等待时放弃请求 → 请求 `ERR_ABORTED`，预检**什么也没再报**；工具自己拦掉预检（`--block`）→ 预检 `loadingFailed`（`ERR_BLOCKED_BY_CLIENT`，blockedReason inspector），请求 `ERR_BLOCKED_BY_CLIENT`（blockedReason other）；缓存的预检 → 第二个请求没有预检记录、照常被暂停。会话：iframe 的请求与预检都在 iframe 自己的会话；专用 worker 的请求在 worker 自己的会话（`requestWillBeSent`、`responseReceived`、`loadingFailed`），预检、两者的暂停、以及请求的 `requestWillBeSentExtraInfo`（浏览器说「我发出了」）在造它的框架的会话——**本阶段第二次独立审查发现，首版修复在 worker 自己的会话里找这条报告，所以看不见专用 worker 的请求被发出**；在这台机器上用探针重量一遍，一致。所有这些场景里，被预检挡住的 POST 在服务器那里一次都没到过。

**规则**：见 `docs/REFERENCE.md` 的 `capture --block-writes` 条目（四个信号）。首版修复判得太松，已改（预检类 CORS 错误名单独就够、「页面在预检等待时放弃」、预检答了 2xx 的「允许的头不够」；找预检时按 id、不看会话，也不数有几条；预检的结局在请求失败的那一刻读）。现在这三种连同「只有错误名」都留在 `[ESCAPED]`（退出 1），哪怕没有任何东西到达服务器（两个 MEASURED LIMIT 行：`preflight-header-refused`、`preflight-given-up`）。

**`--block <文本>` 的预检**：以前连匹配请求的预检一起拦掉，请求因此从没发出，却被报成 `[ESCAPED]`。首版修复让预检过去、让请求被暂停并记录；**两次独立审查和本阶段的真实浏览器实验都量到那是错的**：匹配的请求只靠「被暂停」这一层挡着，窗口末尾发出的、预检晚 2.5 秒才答的 POST 在命令返回（+5105 ms）之后到了服务器（+6318 ms），120 MiB 的 JSON 体（125829120 字节）在命令返回 75 毫秒之后完整到达；撤回后两次都是什么也没到、退出 0。现在 `--block` 照旧拦掉匹配请求的预检（请求发不出去、记不下来），只是把请求列进 `notSent`，原因写「its CORS preflight was failed by this run」。要记这种写的请求体用 `--block-writes`。

**对第二十八至三十节的含义**：那几个窗口里「武装后漏出」的第三方埋点 XHR 与「武装前已到平台」里的 `mcs.*`、`mon.*` 请求，在这条规则下，**凡是预检失败的**会进 `notSent`，不再算漏出、也不算「已到平台」。但那几个结果文件只有名字级的记录、没有预检事件，所以**无法逐个重判**；在真实页面上用新的 `capture` 复跑一个空闲窗口之前，这是离线复现 + 本地页面真实浏览器的结论，不是真实平台上的结论（也没有复现用户机器上 Clash 的各种拒绝方式）。第二十七至三十节里「已到平台」的说法，对预检失败的请求不对。

**验证**：离线 `test/capture-preflight.test.mjs`、`test/capture-worker-sw.test.mjs`；种子化的属性测试 `test/capture-preflight-fuzz.test.mjs`（48 条流，模型里离开了浏览器的请求从不被判 `notSent`、从不漏报，武装前发起、武装后发出的请求一定是漏出）；70 个手写变异体 `tools/capture-preflight-mutants.mjs`（69 杀死、1 个有理由的幸存，69 个都被它名下的测试杀死）；真实浏览器表 `tools/capture-e2e.mjs`：相对 main 新增 19 行、改写 2 行，整表 127 行（2026-10-10 在并入 main 之后的头上整表跑了一遍：127 / 127 符合预期，Chrome 154.0.8037.99，`--slow 2`，约 66 分钟）；整套在并入 main `250dacb` 之后的头上 9014 条（9013 通过、0 失败、1 跳过；分支比 main 多 45 条、4 个测试文件）；并入时在试合并（含本节文档）的干净导出上整套重跑，同样是 9014 条、9013 通过、0 失败、1 跳过，417 个测试文件。平台请求 0，业务写 0。

## 四十六、照 README 从头走一遍（干净导出、空的用户目录）；启动脚本第一次真实启动；凌晨罗盘的日期窗口：`product-list` 的失败、修复后的线上复核，以及其余罗盘读命令在同一时刻的一次普查（2026-10-10 02:02–02:45，真实平台；业务写 6 个，全在一条工具自建的测试计划上）

**依据**：用户 2026-10-10 凌晨问「现在 readme 能让新设备拉去项目后就知道怎么使用了吧」；2026-10-08「需要做什么真实验收就做，给你全部权限」。写入一段的约定（对象、允许的变化、预期读回、复原、停止条件）在运行前写下：`walkthrough/agreement.md`。

### 1. 照 README 走（02:02–02:07）

**怎么走的**：代码是 main `250dacb` 的干净导出（`git archive`，不是工作区）；`HOME` 是一个空的临时目录（没有会话文件、没有任何配置）；浏览器是操作者已经登录的调试 Chrome（9222）——登录是新电脑上唯一要人做的事，这一步没有重做。身份期望来自仓库外的基线文件（只进子进程环境），每次运行都是 `MATCH`；没有遇到 76 / 77 / 79。照的是 README「上手」一节的每一行；写入一段每行先不带 `--execute`（预览：`PREVIEW`、没有阻断），再带上执行一次，不重试。

| README 的步骤 | 结果 |
|---|---|
| `node bin/dy.mjs --help` | 退出 0 |
| `tools/start-debug-chrome.sh` | 本机 9222 上已有操作者的调试 Chrome：排练（`--print`）**拒绝**、退出 1，说明端口被谁占着，什么都没启动——应有的行为。**第一次真实启动**：`--port 9333 --user-data-dir <临时目录>` → 退出 0，报出 Chrome 的进程号和端口，端口应答（Chrome 154.0.8037.99），用户数据目录建成（0700），脚本印出接下来的三步（登录、设 `DY_CDP_ENDPOINT`、`doctor`）；随后按进程号结束这个 Chrome，端口重新空闲，操作者的 Chrome 没动。这个 Chrome 里没有登录，也没有对它跑过任何 `dy` 命令 |
| `doctor --site qianchuan,compass,fxg` | 三个站点都是 `on-site` |
| `mkdir -p ~/dy-work && chmod 700 ~/dy-work` | 建成 |
| `qianchuan aweme-accounts --out ~/dy-work/awemes.json` | 退出 0，2 行、完整，每行都有数字的 `userId` |
| `overview products --aweme <userId> --out ~/dy-work/overview.json` | **02:04 失败**：退出 1，`[SOURCE_FAILED] compass: [PLATFORM_ERROR] 商品列表 page 1: st 100008 — 日期校验失败`；抖店与千川两个来源读到了（728 个商品，结果写明不完整）。前一晚 22:45 同一条命令是通的 |
| `qianchuan uni-campaigns --scene all --out ~/dy-work/plans.json` | 退出 0，六个列表（24 / 1 / 0 / 1 加 72 / 0），98 行，全部完整 |
| 写入一段：`plan-create-uni-product … --pause-after-create` | 计划 `1878596368803088`（「DY验收上手1」，测试商品 `3844494081787035693`：选品器里可选、不在 98 条现有计划的任何一条里）建成并暂停：2 个写都是 `VERIFIED_SUCCESS`，开关是关；暂停在新建应答之后 306 毫秒应答 |
| `plan-budget --from 300 --to 400`、`plan-roi --from 2.5 --to 2.6`、`plan-rename`、`plan-delete --from "<新名称>"` | 4 个写，各 `VERIFIED_SUCCESS` |
| 之后 | `uni-campaigns --scene all`：98 条现有计划与 00:56 的基线逐条相同（成绩格子不比），没有名称带「DY验收」的计划；临时用户目录里只有 `dy-work` |

### 2. 失败的原因、修复、修复后的线上复核（02:04、02:33–02:35）

同一分钟读了一次 `compass date-windows --biz shop_product_list`：平台说这个日期选择器有数据的最后一天是 **2026-10-08**——昨天（10-09）的数据还没出。`compass product-list` 的快捷窗口当时一律按时钟算到「昨天」，不读页面的日期配置；页面自己是先读 `GET /compass_api/config_center/data_range_v2` 再按它取窗口的。平台因此拒绝（`st 100008`）。

分支 `cp-product-list-window` 让命令照页面做：先单独读一次日期配置（`data_type shop_product_list`、`path /shop/commodity/product-list`），窗口取配置给的（近 7 天 / 近 30 天取配置自己的区间，近 1 天取有数据的最后一天）；窗口不止于昨天时 stderr 一行 `[WINDOW_NOT_YESTERDAY]`，结果的 `window` 带 `latestDate`、`endsYesterday`、`from`；配置读不到就在任何列表请求之前带着它自己的错误结束，不回退到「昨天」、不重试。`overview products` 的罗盘来源随之修好。

**线上复核**（条件还在：02:33 `latestDate` 仍是 2026-10-08；跑的是分支修复提交 `e981cff` 的干净导出，并入之前；并入没有再改这两条命令的代码）：

| 运行 | 结果 |
|---|---|
| `compass product-list --all` | 退出 0；stderr 有 `[WINDOW_NOT_YESTERDAY]`；窗口 2026-10-02 … 2026-10-08（`endsYesterday false`，`from` 是 `data_range_map 21`——配置自己给了近 7 天的区间）；66 页 658 行，等于平台的总数，完整；`platformRequests` 68（身份 1、日期配置 1、列表 66），约 9 秒 |
| `overview products --aweme <userId>` | 退出 0；738 行、完整；三个来源都是 `ok`（抖店 728、罗盘 658、千川 698），窗口同上；约 15 秒 |
| `compass date-windows --biz shop_product_list --path /shop/commodity/product-list --transport http`（02:56，会话文件，导出后 9 小时；试合并之后的树） | 退出 0：**日期配置在 HTTP 下没有页面签名也答**，最后一天同样是 2026-10-08，身份 `MATCH`；`platformRequests` 2 |
| `compass product-list --transport http`（只读第 1 页） | 退出 0：先读配置、再读第 1 页，窗口 2026-10-02 … 2026-10-08，658 行里的 10 行（`[INCOMPLETE]`：只读了第 1 页，默认如此）；`platformRequests` 3。HTTP 下的整表和别的选择器没有读 |

### 3. 同一时刻其余罗盘读命令的普查（02:38–02:45，只读）

`product-list` 不是唯一按时钟算窗口的命令。趁平台还处在这个状态，把 107 条罗盘读命令各用默认参数（不带任何参数）跑了一次，代码是 main（修复之前的算法），一条接一条，遇 76 / 77 / 79 即停（没有遇到）：

| 结果 | 条数 | 说明 |
|---|---|---|
| `st 100008`「日期校验失败」 | 48 | 平台拒绝止于昨天的窗口：商品卡、商品流量、交易、结算、退款（多数）、售后、客服、店铺榜、短视频榜、搜索词、竞品等 |
| 别的失败 | 17 | 平台的其他错误（`参数校验失败`、`系统内部异常`、`调用下游失败`、`服务器错误`、`框架数据查询异常`），或应答被命令判为 `SCHEMA_MISMATCH`（7 天的窗口只回了 6 个点、`data` 缺失、点的日期比窗口早一天）。**是不是同一个原因还不知道**：没有同一批命令白天的对照 |
| 成功 | 34 | 实时的、没有窗口的，和一部分窗口止于昨天但平台照样受理的（物流概览与拆解、达人三条、短视频的四条、账号列表、人群两条、退款实时）——受理不等于页面会这样问 |
| 需要参数 | 8 | 退出 2，没有发请求，没有量到 |

随后（02:44）用 `compass date-windows` 读了原始抓包里出现过的 38 组「选择器名 + 页面路径」的日期配置：除直播列表的选择器（最后一天是 10-09）外，**每一个的最后一天都是 2026-10-08**；每个配置都给了近 7 天（21）和近 30 天（23）自己的区间，近 1 天（20）没有区间（页面此时取最后一天）。

**这一节写的时候，这些命令还没有修**：让它们都按各自页面的选择器取窗口的工作在做（基础分支 `cpw-base` 与按业务分的几支），并入之前它们在凌晨照旧会失败；白天（平台出了昨天的数据之后）不受影响——此前所有的白天实测都是通的。平台几点出昨天的数据还没量到（02:40 起每 15 分钟读一次配置，结果记在证据目录里）。

### 没有说明的

- 新电脑上要人做的那一步（在启动脚本起的 Chrome 里登录各个后台）没有走：用的是操作者已登录的 Chrome；启动脚本起的那个 Chrome 只确认了端口应答。Windows 没有试过。
- 走查用的是并入抓包修复和日期修复**之前**的 main `250dacb`；之后这两处并入没有动写入一段用到的命令。
- 普查里 17 条「别的失败」的原因；8 条需要参数的命令；平台出数的时刻；修复之后在「昨天的数据已出」的状态下（窗口又止于昨天）`product-list` 的线上表现（离线测试里有，逻辑上与修复前相同）。
- 只有一个账户、一个凌晨。

**顺带记下**（之前没有写进本文）：2026-10-09 18:05 读账户里那条放量 · 商品自选计划的 `campaign-detail`，`operations.editOperation` 是允许的（放量计划的「编辑」入口在这个账户上是开的），`aigcCreativeEdit` 不允许（带原因）。

**工具自己的请求**：业务写 6 个（新建、暂停、预算、ROI、改名、删除），全在那一条测试计划上；写入一段五次执行的 `platformRequests` 合计 39，之后的对账读 10；复核三次运行 2 + 68 + 95，HTTP 两次运行 2 + 3；普查 107 次运行（每条成功或失败的命令一到四个请求，需要参数的 8 条为 0）加 38 个配置读、此前试跑的 3 条；另有走查里的 `doctor` 和三条读。**文件**：`goal-2026-10-08/walkthrough/`（约定、每步预览与执行结果、账本、复核的三次运行）与 `goal-2026-10-08/compass-night-sweep/`（每条命令的输出、汇总、38 份配置、出数时刻的轮询日志），0700 / 0600，仓库外。

## 四十七、更新的快照推到 GitHub，再从 GitHub 重新克隆、照 README 走一遍（2026-10-10 03:02–03:07，真实平台；业务写 6 个，全在一条工具自建的测试计划上）

**推送**。依据：用户 2026-10-10 凌晨「等这些做完都推入」（README、`capture-escape-fix`、乘方升级命令都并入之后推一份更新的快照）。main `c3e67b4` 的文件树作为第二个快照提交 `4617f0d` 推到私有仓库 `doupi-org/Douyin-engineering`（接在 `507bcde` 之后，普通推送；仍从单独的快照目录推，**本仓库没有远端**，开发历史没有上传）。推送前对快照仓库的全部对象重跑两份审计（做法见 HANDOFF 第一节）：没有会话文件里的 Cookie 值，没有账号标识；与上一份快照的审计相比，新增的文字片段全部是工具自己的输出文字（`platformEffects`、`wayBack`、`basis`、`objects` 这些键下的话）和工具自建测试计划的名称，新增的数字是三条测试计划的 ID、一个测试商品 ID、日期、页面代码的偏移量和测试里的整数；没有超过 512 KiB 的文件；提交署名与上一份快照相同。推送后从 GitHub 的接口读到远端 `main` 就是这个提交，它的树与本地 main 的树相同。

**走查**。`git clone` 远端到临时目录（HEAD `4617f0d`，1111 个文件），`HOME` 是一个空的临时目录；浏览器是操作者已登录的调试 Chrome（9222）。身份期望来自仓库外的基线文件（只进子进程环境），每次运行都是 `MATCH`；没有遇到 76 / 77 / 79。写入一段的约定在运行前写下（`walkthrough-github/agreement.md`），每行先预览（`PREVIEW`、没有阻断）再执行一次，不重试。

| README 的步骤 | 结果 |
|---|---|
| `node bin/dy.mjs --help` | 退出 0 |
| `tools/start-debug-chrome.sh`（克隆出来就带可执行位） | 默认端口的排练：本机 9222 被操作者的 Chrome 占着，拒绝并说明是谁；换端口的排练印出将要执行的启动命令和之后的三步。**真实启动** `--port 9333 --user-data-dir <临时目录>`：退出 0，端口应答（Chrome 154.0.8037.99），目录 0700。对这个**没有登录**的 Chrome 跑 `doctor`：三个站点都是 `tab: none`、退出 0——新电脑登录之前看到的就是这个。随后按进程号结束它，端口空闲，操作者的 Chrome 没动 |
| `doctor --site qianchuan,compass,fxg`（操作者已登录的 Chrome） | 三个站点都是 `tab: on-site` |
| `mkdir -p ~/dy-work && chmod 700 ~/dy-work`、`qianchuan aweme-accounts --out …` | 2 行、完整，每行有数字的 `userId` |
| `overview products --aweme <userId> --out …` | 退出 0（03:04，平台有数据的最后一天仍是 2026-10-08）：738 行、完整，三个来源都是 `ok`，窗口 2026-10-02 … 2026-10-08，stderr 一行 `[WINDOW_NOT_YESTERDAY]`；约 16 秒 |
| `qianchuan uni-campaigns --scene all --out …` | 98 行（24 / 1 / 0 / 1 加 72 / 0），完整 |
| 写入一段 | 计划 `1878600151816666`（「DY验收上手2」，测试商品 `3844494081787035693`，开始日 2026-10-20）：新建并暂停（2 个写；读回开关是关；结果里有 README 说的 `created.adId`）、日预算 300→400、ROI 目标 2.5→2.6、改名、带名称守卫删除——6 个写全部 `VERIFIED_SUCCESS` |
| 之后 | 再读一次 `uni-campaigns --scene all`：98 条与写入之前那次读取逐条相同（除成绩外的全部字段），没有名称带「DY验收」或「测试」的计划，那条测试计划不在表里；临时用户目录里只有 `dy-work` |

**新来的人会绊到的两处**（走查时记下；README 的第一处随这一节一起改了，在本地 main，还没有进快照）：① `doctor` 的输出里每个站点都有 `needsLogin: true`——那是「这个站点要登录才能用」的固定属性，不是状态，该看的是 `tab`；② `aweme-accounts` 与 `uni-campaigns` 的 `--out` 文件是 0644，`overview products` 的是 0600——都在 0700 的目录里，但两种写法不一致；随后改了（分支 `out-private`：JSON 结果的 `--out` 一律 0600，已有的文件先改成 0600 再写）。

**没有说明的**：在启动脚本起的 Chrome 里登录各个后台（要人做）；Linux 与 Windows；别的账号；白天（平台已有昨天的数据、窗口止于昨天）从这份快照再走一遍。

**工具自己的请求**：业务写 6 个（新建、暂停、预算、ROI、改名、删除）；写入一段五次执行的 `platformRequests` 合计 39，五次预览合计 19；另有 `aweme-accounts`、`overview products`（三个来源 8 + 67 + 17，加各自的身份核对）、两次 `uni-campaigns --scene all`。**文件**：`goal-2026-10-08/walkthrough-github/`（约定、每步预览与执行结果、账本、两次计划表、启动脚本的输出），0700 / 0600，仓库外；审计的输出在 `prepush-audit/`（`audit-4617f0d.txt`、`audit-numbers-4617f0d.txt`）。

## 四十八、罗盘读命令的窗口改为取页面日期选择器的配置：开发、审查、并入，和同一个凌晨的线上复核（2026-10-10 02:45–05:25，真实平台只读；业务写 0）

**起因**是第四十六节第 3 部分的普查：凌晨平台还没有昨天的数据时，按时钟把窗口算到「昨天」的罗盘读命令被平台拒绝（107 条里 99 条不需要参数，其中只有 34 条成功）。页面自己不是这样问的：每个页面的日期选择器先向平台要日期配置，再按配置取窗口。这一节把其余命令都改成照页面做，并在同一个凌晨、条件还在的时候逐条在线上跑过。

### 1. 改了什么

- **机制**（`src/commands/compass/picker-window.mjs`，共用运行器的 `spec.picker`）：命令点名自己页面的日期选择器；运行时**先单独读一次**选择器的日期配置，窗口按选择器自己的规则取（近 7 天 / 近 30 天用配置给的区间，近 1 天取有数据的最后一天），再发命令自己的请求。窗口不止于昨天时 stderr 一行 `[WINDOW_NOT_YESTERDAY]`，结果的 `window` 多三项：`latestDate`、`endsYesterday`、`from`。配置读不到（平台错误、墙、登录失效、结构不同）就在任何别的请求之前带着它自己的错误结束——不回退到「昨天」，不重试。调用方自己给的日期照旧原样发出。
- **三个配置接口**。原始抓包（2026-09-28）里各页面问的并不都是同一个：多数是 `data_range_v2`（选择器名 + 页面路径）；结算页问 `date_range_v3`（只有 `scene_key`，两个选择器）；直播榜问 `live_rank/data_range`。三者应答同形。一个选择器点名它问的是哪一个。「核心人群」页问的是第四个（`business_api/common/data_range`，应答只有 `min_date` / `max_date`），`core-crowd` 自己读它。这四个接口 03:46 各读过一次，最后一天都是 2026-10-08。
- **82 条命令**改了（基础 3 条示例，六支按业务分的分支 79 条）。其中 79 条点名页面的日期选择器、走上面的机制；另外三条按各自页面的做法：`core-crowd` 读「核心人群」页自己的日期范围接口，`video-after-watch-counts` 把页面权限应答里给的日期原样发给计数接口（那一块不问日期配置），`logistics-trend` 如实报告平台答的日期。按业务分：交易 5、结算 6、退款 10、商品卡与商品流量 10、商品榜 / 类目 / 竞店 6、关注与取消关注商品这两条写命令写之前的那次列表读取、售后 5、客服 5、物流趋势 1、短视频 12、达人 4、账号 3、直播复盘 1、搜索 3、店铺 / 直播 / 达人榜与基准 4、素材洞察 1、营销数据 1、人群 2、首页核心指标的近 1 天一种用法。物流页没有日期配置：网关那晚按它自己的最后一天答了七天，`logistics-trend` 因此改为如实报告平台答的日期（`answerWindow`，一行 `[ANSWER_WINDOW_DIFFERS]`），不再判为结构不符。每条命令的选择器名、页面路径和出处（抓包里配置请求的位置、之后数据请求带的日期、页面代码）写在各自文件头。没有选择器证据的页面（物流、体验、活动、首页实时卡片）没有改。
- **线上跑出来的另外四处**（与窗口无关，此前这几条命令从没在线上跑过）：`video-core`——18 个指标里有 4 个没有数值格；`video-after-watch`——有的视频没有标题；`promotion-data`——店铺自己的趋势序列比窗口少最后一天（对比序列是全的）；`search-effect`——应答是空对象。四条命令原先把这些判为结构不符，现在分别读作「没有数值」「没有标题」「这个序列有哪几天」「没有可展示的」，其余检查没有放松。
- **读取层的一处**（此前已并入）：罗盘用 `st 100008` 拒绝日期时，错误后多一行提示，说明凌晨没有昨天的数据、`compass date-windows` 能读到最后一天。

### 2. 怎么做的

一个基础分支加六支业务分支（各在自己的工作树里，Sonnet 代理），全部离线；每条命令先写会失败的测试再改。然后每支一次独立的对抗式审查（只读），再一轮修复。审查没有发现选择器名或页面路径对不上证据的情况；发现的是：基础机制原先只会问 `data_range_v2`（结算页与直播榜因此改不了——审查者在抓包里找到了另两个接口）、提示行相对数据请求的先后没有被测试钉住（多处，补了测试，代码本身是对的）、两支分支各自实现了另两个接口（已改为走基础机制，请求逐字节不变）、上面四处应答形状、以及文件头和帮助里的「只有离线测试」在线上跑过之后过期。49 条发现全部处理。并入时的冲突只有一个测试文件的 import 行；一处测试因 main 新增的提示行而改了期望；两个变异体换了锚点、仍被杀死。

**数**：整套离线测试在并入后的干净导出上 10035 条（10034 通过、0 失败、1 跳过，430 个测试文件；并入前是 9046 条、418 个文件）。

### 3. 线上复核（都是只读，页面传输，操作者已登录的 Chrome；那晚平台有数据的最后一天一直是 2026-10-08）

| 时刻 | 跑的是什么 | 结果 |
|---|---|---|
| 02:38 | main 旧代码，107 条读命令各一次，默认参数（第四十六节） | 不需要参数的 99 条里 34 条成功；48 条 `st 100008`，17 条别的失败 |
| 03:11 | 基础分支的三条示例（`trade`、`aftersales-handling`、`card-list`） | 三条都成功，窗口止于 2026-10-08 |
| 03:14–03:19 | 探针：`refund --date 2026-10-08` 成功，`--date 2026-10-09` 与 `--days 1` 是 `st 101002`；需要参数的命令用旧代码带上参数跑：`account-trade`、`account-trade-trend` 是 `st 100003`，`category-price-bands`、`category-dig-cards` 是 `st 100008` | 说明「别的失败」里至少这几条也是因为那一天没有数据，只是平台换了说法 |
| 03:48–03:53、04:06–04:08 | 六支分支各自的导出（开发中与开发完各一次） | 改过的命令都成功；剩下的失败是上面四处应答形状，和当时还没法改的结算 6 条、素材洞察 1 条 |
| 03:46 | 另外三个配置接口各读一次（`dy api`） | 都答，最后一天 2026-10-08 |
| 05:12 | 并入基础与五支之后的树，整表 | 89 条成功；没成功的 10 条正好是还没并入的那一支的命令 |
| **05:22–05:25** | **全部并入之后的树（提交 `438d900` 的干净导出），整表** | **不需要参数的 99 条全部成功**；需要参数的 6 条带上参数（账号、直播账号、类目取自这次运行自己的输出；价格带取自 `category-price-bands` 的应答）也全部成功；窗口来自页面选择器、止于 2026-10-08、带一行提示的共 79 条（不需要参数的 73 条与这 6 条）。`index-config`（要 `--scene`）没有跑 |

此前很多罗盘命令从没在真实平台上跑过（参考里写着「未在真实平台运行过」）；这一晚除 `index-config` 外的每一条读命令都至少成功跑过一次。**这只说明：请求被平台受理、应答通过了命令自己的结构检查。**

### 没有说明的

- **白天**：平台有了昨天的数据之后，这些命令的窗口重新止于昨天、不出提示——只有离线测试，没有在线上看过（平台几点出数还没量到：到 05:25 最后一天仍是 2026-10-08；轮询在继续）。
- 应答里的数字对不对、与页面显示是否一致：没有对账。列表只读了第一页（`product-list` 之外）。默认参数以外的筛选和选项没有跑。
- HTTP 传输：只有 `shop_product_list` 的配置和 `product-list` 第一页读过（第四十六节）；其余命令与另外三个配置接口在 HTTP 下没有读过。
- 两条写命令（关注 / 取消关注商品）本身没有执行，只是它们写之前的那次读取换了窗口。
- 四处应答形状各只见过这一个账号、这一晚的样子。`video-hotspot`、物流概览与拆解的请求不带选择器的日期，结果里的 `window` 仍是时钟算的那七天（那晚平台照样受理）。
- 只有一个账号、一个凌晨。

**工具自己的请求**：都是只读 GET / 读用的 POST，没有遇到 76 / 77 / 79。05:22 的整表 220 个请求、05:12 的 189 个，六支分支两轮合计约 330 个，四个配置接口 4 个，探针与形状诊断约 45 个；02:38 的普查与 38 组配置见第四十六节。形状诊断是在导出的副本里让读取层把应答的**键名和日期**记到仓库外的文件（不记数值），请求与命令自己的相同。**文件**：`goal-2026-10-08/compass-night-sweep/`（每次整表的逐命令输出与汇总、`pickers/`、`sibling-configs/`、`probes/`、`fixed-*/`、轮询日志），0700 / 0600，仓库外。

## 四十九、直接新建商品乘方计划：`plan-create-overall-product` 并入与第一次真实执行；罗盘在白天的一次复核与平台出数的时刻；十一种时钟的日期扫描（2026-10-10 06:14–07:50，真实平台；业务写 6 个，全在一条工具自建的测试计划上）

### 1. 命令

`qianchuan plan-create-overall-product`：新建一条商品乘方 · 商品自选 · 控成本计划，一条计划一个或多个「商品 + 抖音号」组合。它发的是这个账户乘方「新建」按钮打开的**多抖音号新建表单**自己合并出来的请求体——从保存的页面代码里读出来的，两位读者各读一遍、第二位读到最后一个键；**在这次执行之前从没在线上见过，也没有原生抓包**。体里的条件键（AIGC、自动拉取抖音号、素材删除标记、入口标记……）由这次运行自己读到的账户开关决定，不靠假设。防线：身份先核对；已被任何全域或乘方计划占用的组合一律拒绝（判词前读一次选品器，发送前紧挨着再读一次）；页面自己的规则（预算、ROI 上限、重名、敏感词、店铺关卡）；**发送前后各读一遍六个计划列表逐条对比**——别的计划少了或变了，就不算成功；只发一次，不重试；`--pause-after-create` 在新建应答之后立刻发暂停，并核对被暂停的就是这次建的计划。

开发是一个构建者、两位独立审查者（请求保真、写入安全）、一个修复者，全部离线。保真审查没有发现页面不会发的键、也没有发现页面总会发却漏掉的键；安全审查没有打穿任何一条「不该发却发了」的路径，提出的两条主要发现（平台带走别的计划时命令原先仍会判成功；验收草案缺「没有计划被删」的核对）都已处理。并入、登记后是 **383 条平台命令（261 读、122 写；千川 108）**；整套离线测试在并入的干净导出上 10239 条（10238 通过、0 失败、1 跳过，441 个测试文件）。

### 2. 第一次真实执行（07:43–07:47）

**依据与约定**：用户 2026-10-08「需要做什么真实验收就做，给你全部权限」；约定在并入之前写下（`overall-create/agreement.md`，06:40）：一条新计划、一个组合（批准过的测试商品 `3844494081787035693` 与批准过的抖音号）、控成本、日预算 300、ROI 目标 2.5、开始 2026-10-20、结束 2026-10-21、智能优惠券关、AIGC 关、建后立即暂停；之后改预算、改 ROI、改名、删除；共 6 个写。**被验收的代码**：main `da27c70`。页面传输，操作者的调试 Chrome；身份期望来自仓库外的基线文件（只进子进程环境），每次运行都是 `MATCH`；没有遇到 76 / 77 / 79。每个写先预览（`PREVIEW`、没有阻断）再执行一次，不重试。

**动手之前读的**（06:35，07:43 又读一遍）：账户开关（多抖音号新建表单、React 乘方表、自动拉取素材为真；星选、共投、24 小时支付 ROI 为假）；六个计划列表 24 / 1 / 0 / 1 加 72 / 0，全部完整；标准推广计划 0 条；选品器里测试商品可选、没有任何计划占用。

| 步骤 | 命令 | 结果 |
|---|---|---|
| 预览 | `plan-create-overall-product --name "DY验收乘方新建1" --product <测试商品> --aweme <抖音号> --budget 300 --roi 2.5 --qcpx off --start 2026-10-20 --end 2026-10-21 --aigc off --pause-after-create` | 没有阻断；13 个只读请求。决定：AIGC 发 `false`（账户有这个开关，抖音号是官方号）；`autoAwemeMaterial` 发 `false`；素材删除标记发 `false`；运费险与分期两个键不发；入口标记只带账户号（React 表）。ROI 上限读到了，关卡通过 |
| 1 | 同上加 `--execute` | **平台受理了这个体**：应答里有 `adId` 与 `orderId`，新计划 `1878617689090128`。请求到应答 2255 毫秒；暂停在应答后 4 毫秒交给传输、338 毫秒应答，1560 毫秒时读到计划是关。读回：场景是乘方（`adlabScene` 1）、多抖音号标记为真、费用项 `[3,4]`、创意条目点名了这个组合的抖音号、开关关；列在乘方表里，不在全域四个视图里。暂停一行 `VERIFIED_SUCCESS`。**新建一行被判为 `ACCEPTED_UNVERIFIED`，退出 1**——只因为一件事：命令读回时乘方表回了 73 行、平台自己的总数还是 72，这个列表因此算「没读到底」，「别的计划一条没少」就不能下结论（比对结果本身是：少 0、变 0）|
| 停下来读 | `uni-campaigns --scene all`（07:44:35、07:45:20）、`campaigns`、`campaign-detail` | 我自己的前后对比（07:43:48 对 07:44:35 与 07:45:20）：原有 98 条逐条相同（除成绩外的全部字段），多出来的只有这一条；07:44:35 乘方表仍是 73 行 / 总数 72，07:45:20 是 73 / 73，六个列表全部完整。标准推广前后都是 0 条。详情：乘方、已暂停、预算 300、目标 2.5、日期如约；编辑、预算、ROI 目标、智能优惠券几个操作是允许的。状态就是约定的状态，继续 |
| 2 | `plan-budget --id <新计划> --from 300 --to 400` | `VERIFIED_SUCCESS` |
| 3 | `plan-roi --id <新计划> --from 2.5 --to 2.6` | `VERIFIED_SUCCESS` |
| 4 | `plan-rename … --to "DY验收乘方新建1-改"` | `VERIFIED_SUCCESS` |
| 5 | `plan-delete --id <新计划> --from "DY验收乘方新建1-改"` | `VERIFIED_SUCCESS`（单独删一条乘方计划，第一次） |
| 之后 | `uni-campaigns --scene all`、`campaigns`、`plan-product-candidates --include-delivered`、`campaign-detail` | 六个列表完整，24 / 1 / 0 / 1 加 72 / 0；98 条与动手之前逐条相同，没有多、没有少，没有名称带「DY验收」或「测试」的计划；标准推广 0 条；测试商品在选品器里重新空闲；那条计划读作已删除 |

**第一次看到的**

- 平台受理从页面代码读出来的多抖音号新建体；应答的形状（`adId`、`orderId`）。
- 一个没有任何计划占用的组合上新建乘方计划，**没有带走任何别的计划**（98 条逐条不变，标准推广本来就没有）。
- 新建之后，乘方表的**总数比行晚**：行里已有新计划时总数还没加上，一分钟上下才一致。命令的「别的计划」核对因此在这一次给出了偏保守的判词——它不从没读到底的列表下结论，这是对的；应当耐心多读几次——已改并并入（第五十节；第五十一节第二次真实新建时在线上生效）。
- 乘方计划上的「关」（`--pause-after-create` 发的就是 `plan-switch --to off` 的那个体）与单独删除一条乘方计划，平台都受理并生效。

**没有说明的**

- 新计划建成的那一刻是开着还是关着：暂停在 338 毫秒后就到了，之前的开关没有读。「开」在乘方计划上仍没有执行过。
- 两个及以上组合的计划、`--aigc on` / `auto`、`--agreement` 计划文件、带「开始日是今天」的计划；计划数上限对这个请求是否生效；对互斥计划和小店随心推订单的影响（这个组合上没有互斥计划；订单工具读不到）。
- `plan-create-batch --scene overall` 还没做；乘方计划的整表编辑（日期、商品、智能优惠券、AIGC）仍没有命令。
- 只有一个账户、一次。

### 3. 罗盘：平台出数的时刻与白天的一次复核（07:47–07:50，只读）

每 10 到 15 分钟读一次商品列表选择器的日期配置（02:40 起）：有数据的最后一天在 07:35:56 仍是 2026-10-08，**07:45:56 变成 2026-10-09**——这个选择器的昨天数据在 07:36 到 07:46 之间出来。

07:47 从 main `da27c70` 把第四十八节那张整表又跑一次（做法相同）：不需要参数的 99 条全部成功；带参数的 6 条里跑了 5 条、都成功，`category-price-products` 这一次**没有跑**——扫描脚本没有给它带 `--price-band`，命令在本地报用法错误、没有发出请求（它 05:25 带着价格带跑成过，第四十八节）。（更正：这一句原先写的是「带参数的 6 条也成功」，事后核对证据文件时发现少跑了这一条。）**各选择器不是同时出数的**：商品卡列表、商品流量、商品列表、直播榜和直播复盘这些命令的窗口已经止于昨天（2026-10-03 … 2026-10-09，没有提示行——第四十八节说没看过的「白天」的样子，在这几条上看到了）；交易、退款、售后、客服、搜索、短视频等 67 条的选择器这时仍说最后一天是 2026-10-08，窗口照旧止于前天、带提示行。按时钟算窗口的旧读法在这个时刻会一部分通、一部分被拒；现在每条命令跟着自己页面的选择器走，跑了的都成功。交易的选择器 08:21:33 仍说最后一天是 2026-10-08，09:02:08 已是 2026-10-09（其间这台电脑休眠过，没有更细的读数）。

### 4. 十一种时钟的日期扫描（06:14–06:25，离线）

`tools/dev/date-sweep-future.sh` 在 main `b65632e` 的干净导出上：十一种时钟与时区各跑一遍整套测试，每一遍都是 10034 通过、0 失败（第三十七节之后各节一直记着「没有跑」的那一项）。`da27c70` 上没有重跑。

**工具自己的请求**：业务写 6 个（新建、暂停、预算、ROI、改名、删除），全在计划 `1878617689090128` 上；五次执行的 `platformRequests` 合计 61（其中写 6），六次预览合计 37；动手前后的对账读（六个列表读了五次、标准推广四次、选品器两次、详情两次、账户开关一次）另计；罗盘白天的整表约 220 个只读请求，日期配置的轮询每次 1 个。**文件**：`goal-2026-10-08/overall-create/`（约定、账本、每步预览与执行结果、前后各次对账读数）、`goal-2026-10-08/compass-night-sweep/`（白天整表 `fixed-all-da27c70/`、轮询日志）、`goal-2026-10-08/date-sweep-b65632e.txt`，0700 / 0600，仓库外。

## 五十、罗盘白天的又一次整表（09:14）；乘方新建之后计划列表的耐心读回、写命令按页面的七样选乘方表：修复、两轮审查、并入；罗盘命令的说明改成白天看到的；第三个快照推到 GitHub（2026-10-10 09:05–13:05，真实平台只读；业务写 0）

### 1. 罗盘：白天的又一次整表（09:14–09:16，只读）

做法同第四十八节：main `1e2132e`（代码与 `da27c70` 相同，其后只有文档提交）的干净导出，页面传输，操作者已登录的 Chrome，107 条读命令各一次、默认参数。

- **不需要参数的 99 条全部成功；带参数的 6 条也全部成功**——账号、直播账号、类目取自这次运行自己的输出，价格带取自这次运行自己的 `category-price-bands` 应答（第四十九节那次少跑的 `category-price-products`，就是扫描脚本没有带价格带；脚本已改）。`index-config`（要 `--scene`）与 `date-windows`（要 `--biz`）照旧不在这张表里。
- 79 条取页面选择器窗口的命令里，**42 条的窗口止于昨天（2026-10-09）、没有提示行**：交易 5 条、结算 4 条（`settlement`、`settlement-breakdown`、`settlement-overview`、`settlement-trend`）、退款 10 条、商品卡 4 条、商品流量 7 条、`product-list`、`rank-live`、`rank-product`、`rank-talent`、`account-list`、`promotion-data`，和带参数的 6 条。**另外 37 条的选择器这时仍说最后一天是 2026-10-08**，窗口止于前天、带提示行：售后 5 条、客服 5 条、短视频 11 条与 `rank-video`、达人 4 条、搜索 3 条、人群 2 条（`core-crowd`、`crowd-compare`）、`settlement-ad-items`、`settlement-ads`、`rank-shop`、`rank-shop-benchmark`、`competitor-mine`、`ad-material-rank`。
- 所以平台出昨天数据的时刻按选择器差得很远：商品列表的在 07:36–07:46 之间，交易的在 08:21–09:02 之间，售后、客服、短视频、达人、搜索、人群这些到 09:16 还没有。每条命令跟着自己页面的选择器走，所以这一刻全部成功；按时钟算窗口的旧读法在这一刻仍会有 37 条被拒。

**没有说明的**：这 37 条在白天（窗口止于昨天、没有提示行）的样子仍只有离线测试；应答里的数字没有与页面对账，列表只读第一页；只有一个账号、这一天。

**工具自己的请求**：222 个只读请求，没有遇到 76 / 77 / 79。**文件**：`goal-2026-10-08/compass-night-sweep/fixed-all-1e2132e/`（逐命令输出与汇总），0700 / 0600，仓库外。

**之后的两个读数**：售后（`shop_promise_after_sale_analysis`）与搜索（`compass_search_core_data`）两个选择器的日期配置每 15 分钟读一次，09:18 到 11:03 共 8 次，最后一天一直是 2026-10-08——到 11:04 这两个选择器还没有昨天的数据；之后没有再量（每次 1 个只读请求，共 16 个）。

### 2. 乘方新建之后的计划列表：耐心地读，读完再补一遍（离线）

**起因**是第四十九节那次真实新建的判词：读回时乘方表回了 73 行、总数还是 72，命令不从没读到底的列表下结论，判成 `ACCEPTED_UNVERIFIED`，而事实上什么都没少。

- **改成**：建后六个计划列表里，行数与总数对不上的、或还没列出新计划的乘方表，隔 2.5、4、6、10、15、20、30 秒再读（只读那几个；最多 8 轮、87.5 秒；等待超过 12.5 秒时 stderr 说一次在等什么、停下该读什么）。总数追上、每个列表都完整并列出新计划，才比对；等完还没追上仍是 `ACCEPTED_UNVERIFIED`。发送前的那一次基线仍只读一次，它没读完就不发。只读，创建请求从不重发。
- **第一轮独立审查（两位，各看一面）找到一个中等问题**：这样读出来的六个列表不是同一时刻的——第一轮就完整的列表不再读，乘方表却可能再读一分多钟；平台在这期间删掉、暂停或挪走别的计划，命令看不到，却可能判成功（改之前的代码在这种情形要么看得到、要么停在「未确认」）。审查者用三个场景复现了。**改法**：读了不止一轮，就在结束时把最后一轮没读的列表立刻再读一遍（不等待），比对只用每个列表最后那次读数；补读回来不完整，判词仍是「未确认」。三个场景都被挡住；一个按随机种子生成场景的性质测试在改之前的代码上 300 次里破 78 次，改后 900 次 0 次。没有滞后的运行不补读，请求序列与改之前逐字节相同。
- **同一轮改的**：读回中途某次读失败（平台错误、限流墙、登录失效、连接断开），判词与退出码照旧（不是成功；76 / 77 照停），但已读到的不再丢——计划详情、各轮读数、失败在哪一轮哪个列表、按已有读数对别的计划的比对（只在完整的读数里不见了的才叫「少了」并报警）、下一步读什么，都在结果里；等待时 stderr 的那句话只说运行确实知道的（计划 ID 来自应答还是按名字找到的、不把应答错指的别人计划说成这次建的、行数多于总数才叫「总数滞后」、没带建后暂停就说明计划开着）。
- **第二轮（复核，两位）**：第一轮的发现全部关闭。安全一面的复核者自己写了一套搜索——给建后每一个列表请求编号，六个列表各放一条原有计划，在每一个请求之前让平台删除、暂停或挪走其中一条（或把新计划挪进全域视图、从乘方表里拿掉），再配上任一列表的总数偏小 / 偏大若干次和新计划迟迟不列出：107,274 次运行里，变化发生在最后一轮开始之前的没有一次判成功（同一套搜索在改之前的代码上 1,600 次里找到 146 个反例）；读取在任何一个请求上失败的 1,568 次运行里，创建都只发一次、没有一次判成功、退出码都对。保真一面：一个开关为真的账户 133 个场景、全域计划 84 个场景的请求与改之前逐字节相同，变异表的数字照样复现。复核新提的十处小问题也已改：读回中途停下时，读了几次按实际读的算、建议里不再说没发生的事；等待时的那句话按运行自己读到的开关说计划是开是关；**同一条计划在一次快照里同时出现在两张表里**（两次读之间被挪了表）算一个发现——建后是「变了」并报警、不判成功，发送前的基线里出现就不发；一张变异表被这一轮改坏的锚点修好，另两张表补上了锚点测试；只凭变量走 React 的那条路，结果里也写明「来自页面代码，没有在真实账户上见过」。
- **仍看不到的**：变化如果落在它所在列表的最后一次读之后，命令看不到——复核的搜索把这一类单独计数（10,780 次里 5,015 次判成功），任何有限次数的读都如此。
- **请求数**：没有滞后时与改之前相同；有滞后时每个列表最多读 8 次——六个列表各不超过 100 行、总数小于行数（见过的那种滞后）时至多 64 个请求，只有乘方商品自选表滞后时 28 个。
- **没有说明的**：只有离线测试，改后没有再真实新建过，所以「真实平台上的总数多久追上」「一分多钟空闲之后页面传输的连接还在不在」都只有离线的假平台；平台对别的计划做的事如果比最后一次读还晚，任何有限次数的读都看不到（命令的 `notKnown` 里一直写着）。

### 3. 四条写命令按页面的七样选乘方表（离线）

`plan-switch`、`plan-budget`、`plan-roi`、`plan-delete` 对乘方计划要先知道账户的乘方表是 React 页还是 Vue 页（两张表发的体不同）。原先只看六个白名单开关；页面自己的跳转测的是七样——还有 A/B 变量 `qianchuan-chengfang-education-survey` 为版本 1（在 `user/info` 的 `abInfo.parameters` 里，新建命令早就这样读）。现在四条命令也看七样：先读 `get-whitelist`，**六个开关都不为真时**才再读一次 `user/info`（只带 `aavid`）。

- **这个账户不受影响**：它的开关 `pmc_overall_list_v2` 为真，不多读，请求逐字节不变（审查者自己写的记录器对 265 个场景逐请求比过；仓库里的差分测试 184 加 195 个场景）。
- 审查核对了保存的页面代码：列表跳转、详情跳转、React 一侧的反向跳转三处都是这七样，变量按 `version === 1` 比；182 种开关与 `user/info` 形状的组合里，没有一种是工具选了页面不会选的表。工具比页面严一处：`abInfo.parameters` 是空串、不是 JSON、不是对象时页面当空表，工具在写之前停下（`SCHEMA_MISMATCH`）。
- **没有说明的**：六个开关都不为真、只凭变量走 React 的那条路，来自页面代码，没有在任何真实账户上见过。

### 4. 源码里过期的说法

- **乘方新建**：第四十九节那次真实执行让一批「从没发过」「平台是否受理未知」的说法过期，文件头、帮助、结果里的 `notKnown` 与证据块都改成那次看到的，逐条有测试钉着。其中一处是复核证据时发现的：`notKnown` 说「带目标的第二次 ROI 建议请求从没发过」，而那次运行账户的开关是开的，预览与执行都发过、每次都答了上限（请求字节没有抓、页面自己的请求没有对照，这两点仍写着）。
- **罗盘**（分支 `cp-day-statements`，只改文字与测试，44 个源文件）：42 条在白天见过「窗口止于昨天」的命令，文件头与帮助写明是哪一次整表、窗口是哪几天；另 37 条不动；`picker-window.mjs` 给出 42 / 37 的名单；`category-price-products` 原先写着「从没对平台运行过」，改成 05:25 与 09:15 各一次；`promotion-data` 原先写着「短序列的读法只有离线测试」，核对三次整表的输出，三次都读到了一条短序列（本店铺的序列少窗口最新的一天），照实改了。

**数**：两支分支并入之后，整套离线测试在干净导出上 10424 条（10423 通过、0 失败、1 跳过，450 个测试文件）。乘方新建的变异表 573 个（564 个被杀，9 个幸存者各有说明），升级 / 选表的变异表 390 个（389 个被杀，1 个有说明），场景的变异表 182 个（181 个被杀，1 个有说明）；这三张表现在各有一条「表里的锚点都还对得上源码」的测试。命令数没有变（383）。平台请求：本节第 1 部分的 222 加 16 个只读请求，业务写 0。

### 5. 第三个快照推到 GitHub（12:57），桌面上的旧工作树（13:02）

**推送**。依据：用户 2026-10-10 中午「推」。做法同第四十七节：在单独的快照目录里加一个提交，使它的文件树等于 main `9109175`（快照提交 `45848f4`，1160 个文件，对上一个快照改了 224 个文件），对快照仓库的全部对象跑两份审计，再普通推送；本仓库仍然没有远端，开发历史没有上传。**审计**：会话文件里的 Cookie 值 0 处；账号标识（身份基线、批准对象、会话上下文）0 处；证据数据里的真实文字，相对上一个快照新出现的 46 个片段全部是工具自己结果里的话或测试计划的名字；新出现的真实 ID 只有两条测试计划的 ID（`1878600151816666`、`1878617689090128`）；与证据里的数字相同的数值新出现 33 个，逐个看过都是巧合（页面代码的位置、模块号、平台的状态码、等待的毫秒数、测试里的假值）；形似凭据的仍只有测试里的假值。推送后 GitHub 上 main 的头是 `45848f4`，仓库是私有的。记下这次推送的文档提交随后作为下一个快照提交也推了上去。**没有做**：这一次没有再从 GitHub 克隆、照 README 走一遍（第四十七节做过的那种）。

**桌面**。用户同时要求清理桌面上这个项目多余的文件夹：十个，都是本仓库早先登记的工作树（`douyin-engineering-docs`、`-m-by`、`-m-cp`、`-m-fx`、`-m-qc`、`-w0t`、`-trial`、`-trial2`、`-trial3`、`-trial4`）。删之前逐个看过：没有进程在用；六个是干净的（五个的分支已在 main 里，`docs-run0` 有一个 main 没有的文档提交，分支留着）；四个 `trial` 是 9 月 29、30 日试合并留下的，带没提交的改动——逐文件核对，内容要么已在仓库历史里，要么是后来另行提交的文件的早期草稿（`trial2` / `trial3` 各有 95 / 77 个同名文件在 main 里，10 个 `staged/` 目录下的草稿的正式文件在上一级目录，另有两个草稿测试对应的命令在 main 里由别的名字的测试覆盖；`trial` 里只有一个测试文件的中间版本哪里都没有）。这四个的未提交改动、未跟踪文件和那一个不在任何分支上的试合并提交先打包存进了证据目录（`retired-worktrees-2026-10-10/`，1.2 MB，0700 / 0600），再用 `git worktree remove` 删除。分支一个没删。桌面上这个项目现在是三个文件夹：本仓库、证据目录、推送用的快照目录。

## 五十一、第二次真实新建商品乘方计划：读回修复在线上生效；罗盘其余 37 条在白天的样子；傍晚推到 GitHub（2026-10-10 15:34–17:10，真实平台；业务写 3 个，全在一条工具自建的测试计划上）

**依据**：第五十节之后向用户报告了三件没做到的事——读回修复只有离线测试、「只凭 A/B 变量走 React 乘方表」没在真实账户上见过、罗盘其余 37 条白天的样子只有离线测试——用户 2026-10-10 下午回复「同意做」。

### 1. 第二次真实新建（15:38–15:42）

**约定**（`overall-create-2/agreement.md`，15:37，动手之前）：一条新计划，形状与第四十九节那次完全相同（同一个批准过的测试商品 `3844494081787035693` 与批准过的抖音号、控成本、日预算 300、ROI 目标 2.5、开始 2026-10-20、结束 2026-10-21、智能优惠券关、AIGC 关、建后立即暂停），名字「DY验收乘方新建2」；之后只删除；共 3 个写。要看的只有一件事：新建一行的判词和 `readBack.listingReads`。**被验收的代码**：main `80feaf4`。页面传输，操作者的调试 Chrome，身份每次 `MATCH`，没有遇到 76 / 77 / 79。每个写先预览（`PREVIEW`、没有阻断）再执行一次，不重试。

**动手之前读的**（15:37）：账户开关与上次相同；六个计划列表 24 / 1 / 0 / 1 加 72 / 0，全部完整；标准推广 0 条；选品器里测试商品可选、没有任何计划占用。

| 步骤 | 结果 |
|---|---|
| 预览 | 没有阻断，新建与暂停两项都是 `PREVIEW`；13 个只读请求 |
| 新建并暂停（15:38:22–15:39:55） | 退出 0，`VERIFIED`；**新建一行 `VERIFIED_SUCCESS`**（第四十九节那次是 `ACCEPTED_UNVERIFIED`），暂停一行 `VERIFIED_SUCCESS`；新计划 `1878647548477636`；56 个请求，其中写 2 个。请求到应答 2650 毫秒；暂停在应答后 3 毫秒交给传输、467 毫秒应答，1699 毫秒时读到计划是关 |
| 读回里的列表（这次要看的） | 读了 7 轮，等了 2.5、4、6、10、15、20 秒（共 57.5 秒）。第 1 轮六个列表都读，只有乘方 · 商品自选 · 控成本这一个不完整：**73 行、总数 72**——与上次同样的滞后，新计划已在行里。第 2 到 6 轮只重读这一个，仍是 73 / 72；第 7 轮 73 / 73。随后**收尾补读**其余五个列表，全部完整。比对：发送前 98 条、之后 99 条，少 0、变 0、未确认 0。等待超过 12.5 秒时 stderr 的那句话出现了一次（说了计划 ID 来自应答、到那时各列表读了几次、详情读到计划已暂停）；没有报警行，`advice` 为空 |
| 我自己的前后对比（15:38:16 对 15:40:35） | 六个列表两次都完整；原有 98 条逐条相同（除成绩外的全部字段），多出来的只有这一条；标准推广前后都是 0 条；详情：乘方、已暂停、预算 300、目标 2.5、日期如约 |
| 删除（15:40:50–15:40:56） | `plan-delete --id <新计划> --from "DY验收乘方新建2"`：`VERIFIED_SUCCESS`（单独删一条乘方计划，第二次） |
| 之后（15:41） | 六个列表完整，24 / 1 / 0 / 1 加 72 / 0；98 条与基线逐条相同，没有名称带「DY验收」的计划；标准推广 0 条；那条计划读作已删除；测试商品在选品器里重新空闲 |

**第一次看到的**

- 改后的读回在真实平台上：同样的总数滞后被等过去了（总数在等待的 37.5 到 57.5 秒之间追上，也就是应答后约 40 到 60 秒），收尾补读真的做了，比对完整，**判词 `VERIFIED_SUCCESS`、退出 0**。
- 等待时 stderr 那句话在真实运行里的样子；页面传输的连接撑过了约一分钟的等待（单次最长 20 秒）。
- 平台第二次受理同一形状的体；建后暂停第二次；单独删一条乘方计划第二次。

**没有说明的**（第四十九节列过的不重复）：滞后超过 87.5 秒时的样子（等完仍是「未确认」）、建后读回中途读失败、收尾补读发现变化、同一条计划同时出现在两张表里——这些在真实平台上都没有发生过，只有离线测试。只有这一个账户、同一种形状的两次。

### 2. 罗盘：其余 37 条在白天的样子（15:34–15:35，只读）

第五十节 09:14 时还有 37 条命令的选择器只到前天。15:34 从 main `80feaf4` 的干净导出把这 37 条各跑一次（默认参数，页面传输）：**37 条全部成功，窗口全部止于昨天（2026-10-09），没有一条带提示行**——近 7 天的 25 条是 2026-10-03 … 2026-10-09，近 30 天的 10 条是 2026-09-10 … 2026-10-09，`core-crowd` 的数据范围最后一天是 2026-10-09，`video-after-watch-counts` 是 2026-10-09 这一天。

至此 79 条取选择器窗口的命令在白天的样子（窗口止于昨天、没有提示行）都见过：07:47 十一条，09:14 四十二条（含那十一条），15:34 其余三十七条。各选择器出昨天数据的时刻差得很远：商品列表的在 07:36–07:46，交易的在 08:21–09:02，售后与搜索的 11:03:53 还说最后一天是 2026-10-08、15:34 已是 2026-10-09（中间没有量）。

**没有说明的**：应答里的数字没有与页面对账，列表只读第一页；只有这一天。86 个只读请求，没有遇到 76 / 77 / 79。

### 3. 做不了的一件

「只凭 A/B 变量判定走 React 乘方表」那条路（第五十节第 3 部分）在这个账户上走不到：它的开关 `pmc_overall_list_v2` 为真，命令读到开关就定了，不会去读变量。要看到那条路，需要一个六个开关都不为真而变量为版本 1 的千川账户。没有做，仍只有页面代码与离线测试。

### 4. 源码里随之改的说法

两次真实运行让一批说法过期，逐条有测试钉着：乘方新建的文件头、帮助、`notKnown` 与证据块里的「真实运行过一次」「平台受理过一次」改成两次并写明第二次看到的；建后暂停的那个请求、单独删一条乘方计划各是「两次」；罗盘那 37 条命令的文件头与帮助写明 15:34 这次整表，`picker-window.mjs` 写明 79 条都见过。

**工具自己的请求**：业务写 3 个（新建、暂停、删除），全在计划 `1878647548477636` 上；新建的预览 13 个请求、执行 56 个（其中写 2），删除的预览 3 个、执行 6 个（其中写 1）；动手前后的对账读（六个列表读了四次、标准推广三次、选品器两次、详情两次、账户开关一次）另计；罗盘 86 个只读请求。**文件**：`goal-2026-10-08/overall-create-2/`（约定、账本、每步预览与执行结果、前后各次对账读数）、`goal-2026-10-08/compass-night-sweep/day3-37-80feaf4/`，0700 / 0600，仓库外。

**数**：这一轮并入之后（两支只改说明与测试的分支、文档），整套离线测试在干净导出上 10435 条（10434 通过、0 失败、1 跳过，451 个测试文件）；命令数没有变（383）。三张变异表现在是 617（乘方新建）、402（升级 / 选表）、182（场景）个，锚点全部对得上源码；这一轮新增和改过锚点的（乘方新建表 60 个、升级表 21 个）都被杀，整表没有重跑。

### 5. 推到 GitHub（2026-10-10 傍晚）

用户 16:55 前后说「推」。做法同第五十节第 5 部分：在单独的快照目录里加一个提交，使它的文件树等于本地 main——也就是含这一段的这个提交；每个快照提交的说明里写着它对应本地 main 的哪个提交——对快照仓库的全部对象跑两份审计，再普通推送；本仓库仍然没有远端，开发历史没有上传。**审计**（推送之前）：会话文件里的 Cookie 值 0 处；账号标识 0 处；相对上一个快照（`1ffbf30`）新出现的证据里的真实文字只有四个片段：这次测试计划的名字两处，和工具自己结果里 `notKnown` 的一句话两处（证据目录存着运行结果，所以工具自己的话也会匹配上）；新出现的真实 ID 只有这条测试计划的 ID（`1878647548477636`）；与证据里的数字相同的数值新出现两个，都是巧合（一个页面代码的位置、一个测试里的假区域号）；形似凭据的仍只有测试里的假值。这一段先在推送之前写下，审计跑完之后按实际结果改过这一句，再推的。**没有做**：没有从 GitHub 克隆、照 README 走一遍。

## 五十二、商品乘方计划的表单编辑：六条命令第一次真实执行（2026-10-10 23:52 – 2026-10-11 03:06，真实平台；业务写 15 个，全在两条工具自建的测试计划上）

用户 2026-10-10 17:20 前后：「开始，做完这一项就推送」——这一项是「乘方计划改日期、增删商品、智能优惠券、AIGC」。约定在写之前写好（证据目录 `goal-2026-10-08/overall-edit-run/agreement.md` 和它的补充）。

### 1. 做了什么

分支 `qc-overall-edit`（并入 main）：`plan-edit-detail`、`plan-edit-schedule`、`plan-edit-start`、`plan-edit-qcpx`、`plan-edit-form-aigc`、`plan-edit-products` 认得商品乘方计划，命令数不变（383）。第一个读仍是全域编辑页的 `GET adDetail`（全域计划的请求不变，744 个场景的对照测试钉着，有意改动的二十个场景逐个写明）；它的 `autoManageCmd.adlabScene` 是 1 时，再用多抖音号编辑页（`/uni-creation/overall-product-multi?type=edit`）自己的读 `POST adDetailSectional` 读一次，按页面的更新转换器重建整张表单，建两遍（原样、带改动），两遍只允许在目标键路径上不同，然后发一个带签名的 `POST /ad/api/creation/v1/ad/update`，再逐字段读回。一个「组合」是（商品，抖音号）：`plan-edit-products` 的 `--add` 把商品配给计划唯一的抖音号，`--pair <商品>:<抖音号>` 点名组合，`--remove` 连它的组合一起去掉；`plan-edit-schedule` 一次只接受一条乘方计划（与别的计划混在一起是用法错误）。

请求体来自保存的页面代码：两路独立阅读，草图逐字节一致；复审又在三条真实计划保存的详情上对了一遍。**没有抓到过页面自己的保存请求**（等级 B）。工具不重建的形状在发任何写之前挡下并说出字段：仅投商城、自动拉取抖音号开着或有自动拉取的条目、自选素材 / 标题、排除素材、星选素材费用项、放量、全店托管、单抖音号表单、点名兄弟计划的计划（页面说保存可能删掉它）、查不到的抖音号、目标高过平台上限、页面一打开就会自己改值的计划（AIGC 被强制关）、场景值既不是 0 也不是 1 的计划。页面每次打开编辑页会把关着的 AIGC 自己打开、换商品后会重新推 AIGC——工具不照做，保留计划自己的值并在结果里说明。

### 2. 两路复审

安全（7 条）与保真（8 条）两路，加我读帮助文字的 2 条。修了的：整套测试挂一条（建计划预检变异表要改的一行在新代码里重复了）；写命令的输出不再带抖音号 ID（只在 `plan-edit-detail` 和 `plan-edit-products` 的值里）；场景值兜底；**要紧的一条**——按原来的代码，账户里现有的乘方计划每一条都会在预览时被「原样重建」检查挡下：页面建的计划在创意条目里存着抖音号的昵称（`creativeSource`），而页面保存时这一格发空串。改成：存的正是该组合自己抖音号的昵称时不算漂移、结果里注明、读回照常比较，别的文字仍然挡下；预览里显示的体就是发出的体；结束日晚于 2038-01-01（页面日期选择器的上限）现在拒绝；帮助里两处过期的话。

**没做、记在这里的**：四处兜底检查缺测试（体差异的运行级兜底、耐心读回的三种情形、结束时刻到秒的核对、已删除计划 / 预算漂移 / 过去的结束日不给复原项 / 每个商品 30 个抖音号的上限）；结束日与开始日同一天页面允许、工具拒绝；`channelInfo` 为 null 时页面发 null、工具不发这个键（线上不是 null）；`editable` 为假而平台没给理由时拒绝的措辞与页面不符；`productTagsMap` 每次保存都发、读回比不了，没有列在「发了但核对不了」里；请求层的 996 / 997 / 998 不判成墙（共用底座）；变异表写了没跑（在仓库外）。复审预计「体里多带的空键会被平台回显成附带变化」，真实执行里没有出现。

### 3. 线上只读（23:52–00:10，00:38）

账户的 72 条乘方计划逐条 `plan-edit-detail`（每条一个身份读、两个业务读）：全部读得出、认作乘方，全部一个商品 × 一个抖音号、长期、智能优惠券开、AIGC 关、没有自选素材、可编辑，`editForm.rebuildable` 全为真。修复之后在一条现有计划上做四种编辑的**预览**（不带 `--execute`，只有读）：都不被挡，体与原样表单的差恰好是目标键。

### 4. 真实写入

测试计划 P `1878681589025898`「DY验收乘方编辑1」：一个组合（测试商品 `3844494081787035693`），开始 10-20、结束 10-21，建后暂停，**全程读作暂停**。每一步先预览、再 `--execute` 一次，之后 `plan-edit-detail --raw` 读一次，与上一次逐路径比较。

| 步骤 | 判词 | 看到的 |
|---|---|---|
| 新建并暂停（2 写） | 两行 `VERIFIED_SUCCESS` | 工具建的计划在创意条目里存的 `creativeSource` 是空串（页面建的存昵称） |
| `plan-edit-schedule --to 2026-10-22` | `CHANGED_WITH_SIDE_EFFECT` | **第一次真实发出乘方更新体，平台受理**，结束时间读回正确。这是计划第一次经表单保存，平台在详情里加了三个键：`audienceCoverageCount`、空的 `creativeSetting.creativeKeywords`（全域表单见过，已是派生键）和 `goodsPaymentQcpxMode`（值 1；保存的页面代码里没有这个键）——判词因为第三个。这一步的第一次运行在写之前的一个读上超时，没有发出写 |
| `plan-edit-start --to 2026-10-21` | `VERIFIED_SUCCESS` | |
| `plan-edit-qcpx --to on`、`--to off` | 各 `VERIFIED_SUCCESS` | `goodsPaymentQcpxMode` 一直是 1，不跟着变 |
| `plan-edit-form-aigc --to on`、`--to off` | 各 `VERIFIED_SUCCESS` | |
| `plan-edit-products --add 3844492653676855643`、`--remove` 它 | 各 `VERIFIED_SUCCESS` | 加出来的组合条目 `creativeSource` 也是空串 |
| `plan-edit-schedule --to long-term` | `CHANGED_WITH_SIDE_EFFECT`（退出 1） | 改成了长期；**平台同时把开始日从 10-21 挪到当天 0 点**（第三十三节在全域计划上记过的行为），命令点名 `adDetailInfo.startTime` |
| `plan-delete` | `VERIFIED_SUCCESS` | |

12 个业务写。除目标路径、修改时间和头像地址的顺序外，每一步前后没有别的差别。之后 `goodsPaymentQcpxMode` 列为乘方的派生键（只在它「出现」且值是 1 时放过，有测试）；帮助、notes 里「从没真实执行过」的话改成这里记下的样子。

P 上原定的第 8 步（已是长期的计划上开智能优惠券）在写之前因浏览器不应答停下，没有发出（前后读到的值与修改时间相同），第 9 步没跑。

第二条测试计划 P2 `1878689541512714`「DY验收乘方编辑2」想补两步——「已经是长期的计划上开智能优惠券」「长期改回日期」。新建并暂停后（暂停被平台受理，核对暂停的那次读超时，那一行 `ACCEPTED_UNVERIFIED`），按约定不再编辑、直接删除（`VERIFIED_SUCCESS`）。3 个业务写。**这两步没有真实执行过。**

结束时：六个计划列表完整，原有 98 条计划除成绩外每个字段都没变，没有名字带「DY验收」的计划；标准推广前后都是 0 条；两个测试商品在选品器里都空闲。

夜里机器空闲休眠、浏览器标签页不应答（`CDP_TIMEOUT` / `NO_ANSWER`）出现四次：三次在写之前（写没有发出，读回确认计划没变），一次在暂停被受理之后的核对读。没有一次重发。

### 5. 没验过的

已经是长期的计划上的编辑（账户的 72 条都是长期）、长期改回日期；存着昵称的计划（页面建的都是）上的真实保存——只做了预览，平台保存后留不留昵称不知道，读回会点名；编辑之前就有两个以上组合的计划、`--pair`、`--to`；AIGC 被锁的抖音号；没有 `uni_modify_delivery_date` 的账户。**让一条工具建的计划真的投出量**：用户 2026-10-10 17:30 说先不用做。

### 6. 测试与推送

整套离线测试在这一轮集成的干净导出上 10542 条（10541 通过、0 失败、1 跳过，464 个测试文件）。平台请求：业务写 15 个，其余都是读（72 条计划的普查 216 个，别的没有逐个计数）。这一节连同它所在的提交，按用户「做完这一项就推送」的话作为下一个快照推到 GitHub（之后有没有再推，看 GitHub 上最新提交的说明）。
## 五十三、新电脑（第二台 Mac）从 GitHub 快照克隆；浏览器入口模式：用操作者已开着的日常 Chrome（2026-10-10 下午，真实平台只读；平台请求 1、业务写 0）

> 节号说明：这一节和下一节是同事在分支 `cdp-relay-on-latest`（PR #1，基于快照 `49f1c8c`）里写的，在分支里是第五十二、五十三节；2026-10-11 并入 main 时主线已有第五十二节，顺延为五十三、五十四。时间上它们（2026-10-10 下午）早于第五十二节。并入时的改动见第五十五节。

**起因**。用户在另一台 Mac 上从 GitHub 克隆快照（`1ffbf30` ＝ 本地 main `80feaf4`）开始抖音开发，不愿意再为 dy 另开一个调试 Chrome（这台机器上已有两个 Chrome：日常用的，和淘宝店铺二的独立配置），要用已有的、已登录千川的那个。

**这台机器的事实**。只有 Node v22.23.2（原开发机是 v24）。整套离线测试 10424 条：10331 通过、1 失败、91 被取消，逐文件单独重跑结果相同（稳定，不是负载）。被取消的全在 `capture-interrupt`、`capture-leave-page`、`capture-lifecycle`、`capture-script-budget`、`capture-script-stop`、`capture-truth`、`file-download`、`write-interrupt`，失败的一条是 `w0-tools-mutants` 的「挂住的测试运行按超时杀死」（`S1 KILLED` 后面少了 `timeout`）。最小复现：Node 22 的测试运行器里，一个测试等的若只剩定时器（ref 与 unref 都一样），测试被取消（`Promise resolution is still pending but the event loop has already resolved`），同文件其后的测试跟着取消。所以 README 的「Node 22 以上」对运行命令成立，对整套测试不成立；这一轮没有改它（要么让这些测试在 22 上也成立，要么把要求写成 24，待定）。

**日常 Chrome 的调试方式**。它在 `chrome://inspect/#remote-debugging` 打开了远程调试，监听 9222，但：`/json/version` 答 HTTP 404（`dy doctor` 报 `CDP_UNREACHABLE`）；浏览器连接 `ws://127.0.0.1:9222/devtools/browser` 能开，`/devtools/browser` 后面不带 id、带一个编造的 id 都能开；标签页自己的连接 `/devtools/page/<id>` 握手被拒；经浏览器连接 `Target.attachToTarget`（flatten）附着一个标签页后 `Runtime.evaluate` 答复正常。连续开三次浏览器连接各用 2797、1514、2164 毫秒（没有人点确认，看着是 Chrome 自己的延迟）。探针只印了计数与站点分类（6 个标签页，其中 1 个千川），没有印网址。

**改动（分支 `cdp-browser-socket`）**。`src/cdp.mjs`：`DY_CDP_ENDPOINT` 是 `ws://…` 时进入浏览器入口模式——`listPages` 用 `Target.getTargets`（只取 page），`browserInfo` 用 `Browser.getVersion`，它们给出的地址带一个片段（`#dy-shared`、`#dy-shared-target=<id>`），`CdpConnection.open` 见到它就返回共享连接上的一个句柄：浏览器本身（`SharedBrowser`）或一个标签页的会话（`TargetSession`：命令带会话 id，会话的事件以「没有会话 id」交给处理函数、它自动附着的子目标的事件带子目标 id，别的会话与浏览器自己的事件不交；`close()` 发 `Target.detachFromTarget`、Chrome 收回会话（标签页被关）或浏览器连接断开时，在途命令按「连接已关」结束（`CDP_CLOSED`），`ws` 发 `close`）。一次运行只开一条浏览器连接（`RawWebSocket`），没人用时 `unref()`，运行做完照旧自然退出；`src/ws-client.mjs` 为此加了 `ref()` / `unref()`。`/json/*` 答 404 时提示里写明该设的 `ws://…/devtools/browser`。`http://` 端点的行为一行没变。上层（`transport.mjs`、`doctor`、`session-chrome`、`capture`）没有改。新测试 `test/cdp-browser-socket.test.mjs`（9 条）对着 `test/fake-browser-socket.mjs`（只答浏览器连接、`/json/*` 404、拒绝标签页连接的假 Chrome）：列表与地址、一次运行一条连接、会话的命令与事件分流（含子目标）、`close()`、标签页被关、浏览器连接断开、附着不存在的标签页、404 的提示、子进程用完共享连接后自己退出、`PageTransport` 用已开的标签页并为没有标签页的站点后台新开一个且两者共用一条连接。整套 10433 条：10340 通过，失败与取消的仍是上面那 92 条（Node 22），没有新的。

**真实运行**（日常 Chrome，Chrome 154.0.8037.57，`DY_CDP_ENDPOINT=ws://127.0.0.1:9222/devtools/browser`）：`dy doctor --site qianchuan,compass,fxg`——千川 `on-site`（全域推广页，`bdms`、`glue`、`fetchPatched` 都真），罗盘、抖店 `none`；没有开标签页，没有平台请求，进程自己退出，用时 5.9 秒。`dy session identity --site qianchuan`——1 个只读 GET（`/ad/api/v1/account/user/info`），`pageSignature: true`，平台答了店铺、广告账户、用户三个 ID（判词 `OBSERVED`：没有给期望），广告账户与标签页地址里的相同；ID 不入库。

**没有验的**：别的读命令、任何写命令、`capture`（拦截与页面驱动）在这种模式下的真实运行；`Target.getTargets` 的顺序与 `/json/list` 是否相同；dy 在这个窗口里后台新开标签页（罗盘、抖店还没有标签页，这一轮没有让它开）；Chrome 会不会对某些连接弹出确认。

**更正与续（同日 16:44–17:08）**。上面「没有人点确认，看着是 Chrome 自己的延迟」是**错的**：每开一条浏览器连接，Chrome 都弹窗问操作者「允许远程调试？」，那 1.5–2.8 秒是用户在点允许（用户 17 点前说「为什么每次都要我点击 allow」）。16:53 三条只读命令各在 10 秒内没开成连接、一个请求都没发出（`CDP_UNREACHABLE`），就是弹窗没人点。这是 Chrome 的设计：每个新连接都问，没有「总是允许」（chrome-devtools-mcp 的 issue #825 请求过，以「不计划做」关闭；#1794 是同时多条连接叠出多个弹窗）。每条 dy 命令是一个新进程，所以每条命令一个弹窗。

**常驻中继**（`src/cdp-relay.mjs`、`tools/cdp-relay.mjs`）：只向 Chrome 开一条连接（点一次允许），在 `127.0.0.1:9223` 上给每次运行一条「自己的」浏览器连接，dy 设 `DY_CDP_ENDPOINT=ws://127.0.0.1:9223/devtools/browser`（浏览器入口模式不用改）。命令 id 按客户端各自独立；会话属于附着它的客户端（别的客户端对它的命令在 Chrome 看到之前就被拒，它和它的子目标的事件只给它，浏览器自己的事件给所有客户端）；客户端走了（含进程直接退出、没有关闭帧）就分离它的会话；与 Chrome 的连接断了就关掉所有客户端、新的答 503，一次只重连一次（不叠弹窗），Chrome 不在时每 30 秒再试。离线测试 `test/cdp-relay.test.mjs` 7 条。**线上**：17:03 起中继（用户点一次允许），经中继 `doctor` 两次各 0.28、0.16 秒，没有弹窗；随后发现中继在两条命令结束后仍记着 2 个客户端——`http.Server` 对端结束时把套接字留在半关闭，dy 进程退出只发 FIN、不发关闭帧，`close` 不触发；改成收到 `end` 就算客户端走了（新测试在去掉修复时是红的），17:06 重启中继（用户又点一次允许）。经中继只读：`plan-edit-detail`（一条全域控成本计划：一个商品，自选视频 / 图片 / 标题都是 0，只开智能优选，AIGC 关）、`materials --type video`（素材库 1 条视频）、`--type image`（227 张），14 个请求，跑完中继的客户端与会话都回到 0。上午直连读了 `uni-campaigns --scene all` 两次（当天、近 7 天，22 个请求）。这一节全部是只读，业务写 0。

## 五十四、新电脑上的第一次真实写入：一条测试计划从新建、暂停、改预算、改 ROI 到删除（2026-10-10 17:3x，经中继；业务写 5 个，全在一条工具自建的测试计划上）

**约定**（仓库外 `~/dy-work/agreement-newmachine-20261010.md`，用户当轮确认）：新建「DY测试-新电脑-1010」——aweme-accounts 的第 1 个抖音号（长期授权、能投商城），商品 3843024105465053623（没有任何计划占用、不在全店托管计划里、30 天销量 0），控成本、日预算 300、净成交 ROI 8、投放 2026-10-25 至 10-26、智能优惠券关、AIGC 关、建后立即暂停；然后日预算 300→400、ROI 8→8.2、删除。其余计划不动。身份期望来自用户截图（千川「千川ID」、抖店「店铺ID」），每条命令前核对，全部 `MATCH`。

**权限**：Claude Code 的自动审批把建计划命令（连同不带 `--execute` 的预览）判成「真实交易」拒绝；用户同意后在 `~/.claude/settings.json` 永久加了 4 条放行规则（`node <克隆目录的绝对路径>/bin/dy.mjs qianchuan plan-create-uni-product|plan-budget|plan-roi|plan-delete:*`，绝对路径）。规则放在用户级设置里，因为会话是从主目录起的，项目目录下的设置这次会话读不到。

**结果**（每条写命令先预览、预览没有阻断才执行）：`plan-create-uni-product --pause-after-create` 两个写都是 `VERIFIED_SUCCESS`，新计划 `1878654666025763`；暂停在建成应答后 383 毫秒被平台答复，1440 毫秒时读到计划是关（建成到暂停之间计划是开的，这段时间有没有投放不能排除，开始日在 15 天后）。`plan-budget` 300→400、`plan-roi` 8→8.2、`plan-delete` 各 `VERIFIED_SUCCESS`。执行前后各读一遍 `uni-campaigns --scene all`：前后都是 98 条、完整，按场景 / 视图 / 名称 / 开关 / 投放状态 / 预算 / ROI / 起止日 / 商品逐条比较，变 0、少 0、多 0，测试计划之后不在表里。整轮 71 个平台请求（含 5 个写）。

**意义与边界**：原开发机上验证过的写入链路在这台机器（日常 Chrome + 浏览器入口模式 + 常驻中继）上同样走通。没有验的：这台机器上的其余写命令（开关、日期、商品增删、乘方、批量建）；开着的计划上的写；工具建的计划真的投出量。
## 五十五、并入同事的分支：日常 Chrome 的浏览器入口模式与常驻中继；中继补上对网页连接的拒绝（2026-10-11 晚；离线，平台请求 0）

用户 2026-10-11 20:35 前后：「同事修改了并推了个分支，你看看会不会冲突，合并下main」。分支 `cdp-relay-on-latest`（PR #1）是一个提交 `4481cef`，基于快照 `49f1c8c`（＝本地 main `e26b090`），内容是第五十三、五十四节。

**冲突**：只有 `docs/VALIDATION.md` 一处——两边都在文末加了「第五十二节」。README、PLAYBOOK、REFERENCE 自动合上；它改的代码文件（`src/cdp.mjs`、`src/ws-client.mjs`）主线在这期间没有动过。处理：两边都留，同事的两节顺延为五十三、五十四，三处引用跟着改；一处本机用户目录的绝对路径换成占位。同事的提交按原作者进了本地 main。

**读了什么**：`src/cdp.mjs` 的新行为都在 `DY_CDP_ENDPOINT` 是 `ws://…` 时才走；`http://` 端点（单独开的调试 Chrome，默认）只多了一句 `/json/*` 答 404 时的提示。

**补的一处（要紧）**：中继在 `127.0.0.1:9223` 上把日常 Chrome 的浏览器连接**不经弹窗**交给来连的人，握手时不看 `Origin`、不看 `Host`。网页里的脚本可以向本机端口开 WebSocket（同源策略不拦），所以中继开着时，**这台机器上任何浏览器里打开的任何网页都能经它操纵日常 Chrome 的全部标签页和登录**。Chrome 自己的调试端口拒绝带 `Origin` 的握手，这种模式下每条新连接还弹窗；中继把弹窗省了，这道拒绝没有补上。改成：带 `Origin` 头的握手、`Host` 不是本机的请求一律 403（dy 自己的连接不带 `Origin`），`/relay/status` 也只答本机 `Host`。四条新测试，其中三条在分支原来的代码上是红的。**挡不住的**：本机上的其他程序（任何本机用户的）照样能连 9223——Chrome 的弹窗原本挡的是它们，中继替它们都点了「允许」；所以不用时停掉中继。**第二台 Mac 上正在跑的中继是分支的旧版，要换成这一版。**

**测试**：整套离线测试在这一轮集成的干净导出上 10562 条（10561 通过、0 失败、1 跳过，467 个测试文件）（Node 24；同事在 Node 22 上记的 91 条取消、1 条失败在这里没有）。

**推送**：按用户「合并下main」，这一节所在的文件树作为一个合并提交（第二个父提交是 `4481cef`，PR #1 因此显示为已合并）推到 GitHub main（之后有没有再推，看 GitHub 上最新提交的说明）。

## 五十六、已是长期的乘方计划上的编辑、长期改回日期：真实执行（2026-10-11 20:39–20:42，真实平台；业务写 6 个，全在一条工具自建的测试计划上）

第五十二节第 5 部分「没验过的」头两项——账户的 72 条乘方计划都是长期。用户 2026-10-11 20:35 前后：「做第一条」。约定写在写之前（证据目录 `goal-2026-10-08/overall-edit-run2/agreement.md`）。代码是本地 main `0ee5cf0`（并入同事分支之前）；单独的调试 Chrome，不经中继；运行在 `caffeinate -i` 之下，用户在电脑前。

测试计划 P3 `1878757072702634`「DY验收乘方编辑3」：一个组合（测试商品 `3844494081787035693`），开始 10-20、结束 10-21，建后暂停，**全程读作暂停**。每一步先预览、再 `--execute` 一次，之后 `plan-edit-detail --raw` 与上一次逐路径比较。

| 步骤 | 判词 | 看到的 |
|---|---|---|
| 新建并暂停（2 写） | 两行 `VERIFIED_SUCCESS` | |
| `plan-edit-schedule --to long-term` | `CHANGED_WITH_SIDE_EFFECT`（退出 1） | 与第五十二节相同：改成了长期，平台把开始日挪到当天 0 点，命令只点名 `adDetailInfo.startTime`。这是计划的第一次表单保存，平台加的三个键（含 `goodsPaymentQcpxMode`）这次都按派生键放过——第五十二节之后的那处声明在线上生效 |
| `plan-edit-qcpx --to on`（计划已是长期） | `VERIFIED_SUCCESS` | 只有 `qcpxMode` 1→2 与修改时间变了 |
| `plan-edit-schedule --to 2026-10-25`（长期改回日期） | `VERIFIED_SUCCESS` | `scheduleType` 1→2，结束时间读回是 10-25 的 23:59:59，开始时间没动（平台先前挪过去的当天 0 点） |
| `plan-delete` | `VERIFIED_SUCCESS` | |

6 个业务写，三分钟，没有超时。结束时六个计划列表完整，98 条计划与这次运行开始前逐条相同，没有名字带「DY验收」的计划，两个测试商品在选品器里都空闲。

**仍然没验过的**：页面建的计划（创意里存着抖音号昵称）上的真实保存——只做过预览；编辑之前就有两个以上组合的计划、`--pair`、`--to`；AIGC 被锁的抖音号。帮助里说这两种情形「没有真实执行过」的两句已改，有测试钉着。

整套离线测试在这一轮集成的干净导出上 10562 条（10561 通过、0 失败、1 跳过，467 个测试文件）。按用户 2026-10-11 晚的「推」，这一节连同它所在的提交作为下一个快照推到 GitHub（之后有没有再推，看 GitHub 上最新提交的说明）；同时按用户的同意在 PR #1 下留言，告诉同事中继的修复、旧版中继要重启换新，以及节号的顺延。

## 五十七、商品乘方计划的「开」第一次真实执行（2026-10-11 23:27–23:30，真实平台；业务写 5 个，全在一条工具自建的测试计划上）

`plan-switch --to on` 此前从没对乘方计划发过（只有建后暂停发过「关」）。用户 2026-10-11 21:10 前后：「新建个测试计划做个开」。约定写在写之前（证据目录 `goal-2026-10-08/overall-switch-run/agreement.md`）；用户 2026-10-10 17:30「让工具建的计划真的投出量先不用做」的决定照旧——测试计划的开始日放在两周之后，开着只有一分钟左右。代码是本地 main `981b019`，单独的调试 Chrome。

测试计划 P4 `1878767684933112`「DY验收乘方开关1」：一个组合（测试商品 `3844494081787035693`，没有别的计划占用它），开始 10-25、结束 10-26，建后暂停。

| 步骤 | 判词 | 看到的 |
|---|---|---|
| 新建并暂停（2 写） | 两行 `VERIFIED_SUCCESS` | |
| `plan-switch --to on` | `VERIFIED_SUCCESS` | 运行先问平台的启动预检（通过）再发一个写。计划详情里只有三处变了：开关 `adOptType` 1→0、投放状态 5→13（「已暂停」→「不在投放时段」）、修改时间。计划表里这一行读作开、「不在投放时段」、消耗 0。**另外 98 条计划逐条没变**——启动没有暂停、删除或改动任何别的计划（测试商品上本来就没有互斥的计划，页面对启动的那句提示在这里没有对象） |
| `plan-switch --to off` | `VERIFIED_SUCCESS` | 开关 0→1，状态回到「已暂停」 |
| `plan-delete` | `VERIFIED_SUCCESS` | |

5 个业务写，不到三分钟。结束时六个计划列表完整，98 条计划与运行开始前逐条相同，没有名字带「DY验收」的计划，测试商品在选品器里空闲。

**没验过的**：商品上有互斥计划（同商品同抖音号的全域放量 / 标准计划）时启动乘方计划——页面说它们会被暂停，这一点没见过；开始日已到、会真的投放的计划的启动（用户说先不做）；一次开 / 关两条以上乘方计划。

`plan-switch` 和乘方表说明里「对乘方计划从没发过开」的几句已改，有测试钉着。整套离线测试在这一轮集成的干净导出上 10562 条（10561 通过、0 失败、1 跳过，467 个测试文件）。这一节写下时还没有推到 GitHub（推要用户当轮说；之后有没有推，看 GitHub 上最新提交的说明）。

## 五十八、乘方表带上页面自己的列（成交、ROI）；`plan-edit-detail` 读得了全店托管的放量计划（2026-10-12，真实平台只读；业务写 0）

用户 2026-10-12 把第二台 Mac 上真实读平台时发现的两个小问题交来：「修复这个问题并推送」。第二台 Mac 的读都是只读的；这里的核对也全是只读的（没有一个业务写）。

### 1. `uni-campaigns --scene overall|all` 读不到乘方计划的成交和 ROI

**原因**：乘方表的读请求（第三十六节从页面代码取来的）用数据集 `overall_roi_promotion_list_for_product`，`Metrics` 只有 `stat_cost_for_roi2` 一个，所以每行 `stats` 只有消耗。**用页面自己的请求核对**：用 `capture --with-values --block-writes` 在后台标签页里打开乘方页 `/overall-prom`（要带 `?aavid=`，不带的话页面回到首页），录下它自己发的列表请求（结果文件在仓库外）：页面不用这个数据集，而是 `overall_roi_promotion_list_for_product_v2`（商品自选，30 个 metric＝15 列各带一个 `_primary`）和 `overall_roi_unishop_promotion_list_for_product_v2`（全店托管，14 个 metric）；`AdFilter` 多一个 `IsOverallRoi: 1`，`Params` 多 `NeedRequestOptional: true` 和 `Dimensions: ["dynamic_external_action"]`；键的顺序也记下了。两份 metric 清单与第二台 Mac 的同事报告一致，已逐项、连顺序一起对过。

**改动**：`overallBody` / `readOverallListing` 多一个参数 `columns`（`'cost'` 是原来的一个 metric 的请求，`'page'` 是页面自己的那一份）；`uni-campaigns` 多一个选项 `--overall-columns page|cost`，**默认 `page`**；每个乘方列表在结果里写明它要的 metric（`statsMetrics`）和数据集（`statsDataset`）。**别处读乘方表的代码**（新建乘方计划的读回、写命令）仍用原来的请求，一个字节没变——`IsOverallRoi` 这个页面自己的数据范围选择曾被怀疑会藏计划，所以安全相关的读回不跟着变。口径：`total_prepay_and_pay_settle_overall_roi2_1h`＝综合营销ROI，`stat_cost_for_overall_roi2`＝综合成本，`total_order_settle_amount_for_roi2_1h`＝净成交金额（平台列配置里的中文名）；乘方计划的目标（成本项 [3, 4]、`deepExternalAction` 576）是和综合营销ROI 比的。

**线上只读核对**（本机，页面传输，用这一版的代码）：近 3 天与近 30 天两个窗口，商品自选 72 行（＝`list-summary` 的总数，`complete` 真）、全店托管 0 行；新旧两种请求的 72 个计划 ID 相同，除 `stats` 外每一行每个字段相同，消耗数逐行相同，没有空格子。30 天窗口里 15 个计划有消耗、3 个有净成交：**综合营销ROI ＝ 净成交金额 ÷ 综合成本，三个相对差都是 0**（与同事报告一致）。`IsOverallRoi: 1` 在这个账户上没有藏计划（`list-summary` 不带它，藏了就会读成「不完整」）。

**没验过**：乘方表不是这个 React 页的账户上，平台是否答 v2 数据集（答不了时读会报错，`--overall-columns cost` 是退路）；HTTP 传输下的这个请求；`NeedRequestOptional: true` 之后页面接着发的 `list-optional`（工具不问，诊断标签仍是空）。

### 2. `plan-edit-detail` 读全店托管 › 放量计划报 SCHEMA_MISMATCH

**原因**：读表单详情的读取器（`formFacts`）要求每个创意条目的 `isUserEdit` 是布尔值；这条计划的 14 个条目（只读，一次 `adDetail` GET）只有 `productId` 和 `createCreativeInfo`，没有 `isUserEdit`。`--raw` 也失败，因为它先读出再校验才输出。（同事说的）

**改动**：读命令 `plan-edit-detail` 容忍**缺失**的 `isUserEdit`（读作 null＝不知道）并在 `editForm.reasons` 里写明「N 个条目里有 M 个缺 `isUserEdit`，这个答案不是表单重建所依据的形状」，加上本来就有的放量、全店托管两条理由；存在但不是布尔值的仍是 SCHEMA_MISMATCH。`--raw` 改成不校验就输出平台的答案（乘方计划两个答案都在），读取器读不了时在旁边多一个 `formReader { rebuildable: false, problem }`（只有字段名和类型）。**写命令一个字没变**：它们照旧严格读，这个计划上 `plan-edit-qcpx` 等仍是 SCHEMA_MISMATCH、什么都不发（测试钉着）。线上只读：这条计划不带 `--raw` 读得出（放量、14 个商品、14 个条目 `isUserEdit` 为 null、三条理由），带 `--raw` 返回全部 67 个键。

### 3. 记一笔、没修

同一天连续读了大约 50 个计划详情之后，`uni-campaigns` 读「全店托管 › 放量投放」第 1 页报过一次 `status_code 2001 获取绑定抖音号信息失败`，紧接着重跑就正常了。这里没有复现（本机的普查是 72 个详情，没有碰到）；工具不重试，按平台原话报错。

整套离线测试在这一轮集成的干净导出上 10579 条（10578 通过、0 失败、1 跳过，469 个测试文件）；变异表 `tools/qc-overall-scene-mutants.mjs` 一份 193 条（新加 10 条），受影响的 7 条原有条目改指新的行，全被杀死。这一节连同它所在的提交，按用户「修复这个问题并推送」的话作为下一个快照推到 GitHub（之后有没有再推，看 GitHub 上最新提交的说明）。

## 五十九、批量新建商品乘方计划：第一次真实批量、新建读回等新计划出现的等待修复（2026-10-12，真实平台；业务写 9 个：第一次尝试 3 个（新建、暂停、手工删除），第二次 6 个（批量的 4 个、删除 2 个）；全在工具自建的测试计划上）

用户 2026-10-11 夜：「做批量这个，然后新建个测试计划做个开」（「开」是第五十七节）。用户 2026-10-12 的「合并，继续」之后收尾并合并。约定写在写之前（证据目录 `goal-2026-10-08/overall-batch-run/agreement.md` 与第二次的补充 `overall-batch-run2/`）。

### 1. 做了什么

`qianchuan plan-create-batch --scene overall`：每个目标就是 `plan-create-overall-product` 原样跑一遍（同样的读、同样的页面规则、同样的请求、同样的读回，什么都不加不改），批量只管顺序、节奏和停止——和 `--scene uni` 的批量是同一份实现（`SCENES` 表只放不同之处）。目标两种写法：`--agreement` 文件（每个目标就是单条命令自己的 `--agreement` 目标：`pairs` 或 `product`＋`aweme`）和紧凑形式 `--products-each`＋`--aweme`（每个商品一条计划、一个组合）；至多 20 个；名称不重复，同一个（商品，抖音号）组合不能出现在两个目标里；`--pause-after-create` 是每个目标各自的。配额：全域批量读的是标准推广（信息流）的计划配额，没有证据覆盖乘方计划，单条乘方新建命令也不读任何计划上限，所以乘方批量不读（`batch.quota` 为 `NOT_ASKED` 并写明原因）。`--scene uni`（默认）与分支之前逐字节相同：190 个场景的对照测试钉着。

**复审**（独立一路，只看会不会发错）：1、2、3、20 个目标、两种写法，预览 0 写，任何一个目标的预览被挡则全部目标都不发，执行时每个到达的目标恰好一次新建（加一次暂停），顺序同目标顺序；目标 2（共 3 个）以 41 种方式结束（新建或暂停被拒、受理但未读回、`sentAsDescribed` 假、异常、76 / 77 / 79、抛错），目标 3 都没发，目标 1 在输出里被点名；52 种错误调用都在打开传输之前退出 2；SIGINT / SIGTERM 之后 0 个请求；新建体与单条命令逐字节相同（90 种选项组合）。没有发现会发错的问题；提了 8 条「停下时输出说得不够」的改进，BR-1 到 BR-8 全部做完：另一个计划被暂停时批量自己的结果就说是哪个、怎么重新开；可能在开着的计划没有 ID 时说「可能开着、按名字到 `uni-campaigns --scene all` 找、找到先暂停」；创建应答点名的 ID 给出读命令；帮助分 `--scene` 写清可用性与花费；另一个计划被删或被改时点名它。每一条先写红色测试。

### 2. 第一次真实批量（01:00–01:05，停在目标 1）

紧凑形式，两个目标（两个已批准的测试商品，各配已批准的抖音号），开始 10-25、结束 10-26，`--pause-after-create`。目标 1 新建受理、暂停 `VERIFIED_SUCCESS`，但新建一行是 `ACCEPTED_UNVERIFIED`：读回看了四次、共等 12.5 秒，每个列表都读完整（72 行＝72），**新计划不在乘方表里**（计划已经在平台上了，只是那个列表还没列出它）；批量按规则在目标 1 停下，目标 2 没发。约半分钟后独立读还没有，约一分钟后有了（73 行对总数 72，总数滞后）。也就是说**新计划的那一行本身可以晚到 30 到 60 秒**（第四十九、五十一节见过的是行立刻在、总数晚）。那条计划读作暂停、开始日 10-25，已手工删除（`VERIFIED_SUCCESS`），之后 98 条计划逐条与基线相同。我的验收脚本第一次还在预览之后因为在单条命令的位置找身份核对结果、没找到（批量的结果是每一段各有一份、全是 MATCH）而保守地没有执行，一个写都没发——脚本已改。

### 3. 读回的等待修复

`create-listings-overall.mjs` 的耐心读回原来对「所有列表都读完整、只有新计划没被列出」只等共用的几次（四次读、12.5 秒），理由是「没被列出不是等更久就知道会好的滞后」——现在知道了。改成：新计划没被列出时和某个列表没读完时一样，等完整的时间表（2.5、4、6、10、15、20、30 秒，至多 8 次读、87.5 秒），等满了仍没列出就还是 `ACCEPTED_UNVERIFIED`（不会误报成功）；等待超过 12.5 秒时 stderr 的提示说清在等什么（新计划还没出现、列表总数滞后、或两者）。合并进 main 的是 `8f7b1eb`；变异表 `L36`、`L37`、`L43`～`L45` 改指新条件，`L118` 新加，全被杀死。

### 4. 第二次真实批量（15:47–15:50，通过）

同样的两个目标，同样的选项。批量 `VERIFIED`：四行（两次新建、两次暂停）全是 `VERIFIED_SUCCESS`，`batchSummary` 是 created 2、paused 2、complete。新计划的读回：目标 1 读了 4 次、等 12.5 秒，目标 2 读了 6 次、等 37.5 秒；**两个计划在每一轮读里都已列出，等的是总数追上来**（行立刻在、总数晚的那一种）——所以这次**没有走到「新计划迟迟不出现」那条新加的等待路径**，那条路径只有离线测试验过。结束时：另外 98 条计划逐条没变，多出来的两条都在乘方表里、读作暂停、开始日 10-25；随后两次 `plan-delete` 各 `VERIFIED_SUCCESS`；等总数追上后重读，98 条与基线逐条相同，没有名字带「DY验收」的计划，两个测试商品在选品器里都空闲。

### 5. 没验过的

计划文件（`--agreement`）形式的批量、两个以上目标、一个目标多个组合；批量中途因平台拒绝而停下（第一次尝试停在读回，不是平台拒绝）；中断；「新计划迟迟不出现」的新等待路径的线上情形；同一个商品在两个抖音号下各一个目标（批量不拦，由单条命令的选品器检查在各自的时刻判）。

`plan-switch` 在乘方计划上的说明（`pause-after-create.mjs`、`plan-create-overall-product.mjs` 的帮助和证据块）里「没跑过」「开从没发过」的句子，第五十七节之后还留着，这一轮改正，测试与变异条目跟着改。整套离线测试在这一轮集成的干净导出上 10757 条（10756 通过、0 失败、1 跳过，480 个测试文件）。这一节连同它所在的提交，按用户 2026-10-12 下午的「推送」作为下一个快照推到 GitHub（之后有没有再推，看 GitHub 上最新提交的说明）。

## 六十、乘方批量里第五十九节没验过的三种情形真实验证：计划文件、一个目标两个组合、中断（2026-10-12 16:06–16:17，真实平台；业务写 12 个，全在工具自建的测试计划上）

用户 2026-10-12 下午：「推送，你说的这个还没验过的也可以验」（推送已做，GitHub `ffef453`）。约定写在写之前（证据目录 `goal-2026-10-08/overall-batch-run3/agreement.md`）。代码是本地 main `7240497`，单独的调试 Chrome，用户在电脑前。**只用两个已批准的测试商品和已批准的抖音号**：发布乘方计划会终止同商品同抖音号的小店随心推订单（不可恢复、工具读不到），这份风险只对这两个商品接受过。开始前读了基线：98 条计划、六个列表完整、没有名字带「DY验收」的计划、两个商品在选品器里都空闲。

| 情形 | 做法 | 结果 |
|---|---|---|
| A 计划文件 | `--agreement` 文件两个目标：一个写 `pairs`，一个写 `product`＋`aweme`；`--pause-after-create` | 批量 `VERIFIED`：四行（两次新建、两次暂停）全 `VERIFIED_SUCCESS`，`complete` 真；两条计划各在乘方表里、读作暂停、开始日 10-25、各持一个商品；各删一次 `VERIFIED_SUCCESS`；98 条与基线逐条相同 |
| B 一个目标两个组合 | 计划文件里一个目标，`pairs` 是两个商品各配同一个抖音号 | **第一次真实发出两个组合的乘方新建体**：新建与暂停都是 `VERIFIED_SUCCESS`；乘方表里这一行持有两个商品；`plan-edit-detail` 读到 `scene: overall`、2 个商品、2 个组合、1 个抖音号、暂停、`rebuildable` 真；删除 `VERIFIED_SUCCESS`；基线逐条相同 |
| C 中断 | 紧凑形式两个目标、`--wait-between 30`；目标 1 的行 `CREATED_AND_PAUSED` 一出现（第 98.6 秒，这时批量在两个目标之间等）就对 `dy` 进程发 SIGINT | **0.1 秒内退出 130**；批量自己的一行：「stopped between targets (target 1 of 2 is done; the next has not started). Made by this batch before that (1): 1 plan … off. Not attempted, nothing sent for them (1): 2 …. This tool made no retry and cleans nothing up」；标准输出没有结果；列表里只有目标 1 的计划（暂停），没有第二条；手工删除 `VERIFIED_SUCCESS`；基线逐条相同 |

12 个业务写，与约定的上限相同（A 6、B 3、C 3）；六次删除各先预览。

**没做、以及为什么**：两个以上目标——需要第三个空闲商品，而别的商品没有被批准承受小店随心推订单被终止的风险；批量因平台拒绝而在中途停下——没有办法在不发有害请求的情况下让平台拒绝一个已通过预览的目标（第五十九节凌晨的那次真实尝试停在读回，不是平台拒绝，那次停下的报告是对的）；创建正在进行时的中断——结果未知，不拿真实计划去试。这三条在帮助和注释里仍写作没跑过。

**随这一节改的说明**：批量的文件头与帮助（`plan-create-batch.mjs`）、`plan-create-overall-product.mjs` 的头、帮助和 `notKnown`（「两个以上组合从没发过」改为：两个组合在 2026-10-12 发过一次，更多的没有）、`create-readback-overall.mjs` 的头（两个组合的详情读到过一次），连同钉住它们的测试。整套离线测试在这一轮集成的干净导出上 10757 条（10756 通过、0 失败、1 跳过，480 个测试文件）。这一节连同它所在的提交，按用户 2026-10-12 傍晚的「推」作为下一个快照推到 GitHub（之后有没有再推，看 GitHub 上最新提交的说明）。

## 六十一、视频和音频上传补进素材库：第一次真实运行（2026-10-14 14:36–15:05，真实平台；业务写 14 个，对象是脚本自己的合成文件）

用户 2026-10-13：「把视频和音频这个缺口补完，需要这些命令」；2026-10-14：「继续」，被自动模式拦下之后「允许」「允许v2」。

**命令**（分支 `media-upload`，并入 main；登记见 `d64896a`：**385 条平台命令，261 读、124 写，千川 110**）：`qianchuan asset-upload-video`（视频库「上传视频」抽屉的流程：取上传令牌 → ByteDance VOD 的申请 / 数据 / 提交 → 公开 → 读播放信息 → `bind-video-to-owner` → 读视频库找到新行）、`qianchuan asset-upload-audio`（图文库「上传图文 › 选择音频 › 背景音 › 本地上传」：同一个上传器，`bind-audio-to-owner`，读「我的音频」）、`qianchuan materials --type audio`（读「我的音频」）；`material-detail` / `-rename` / `-tags-set` / `-delete` 原来就有视频，对音频一律是用法错误（保存的页面代码里没有改名、打标签、删除、解绑音频的请求）。页面传输新增 `requestMedia`（原始字节体、主机白名单、一个 DevTools 调用一个请求）：VOD 与存储的请求在千川标签页里一个新 iframe 的原生 XHR 里发出，不带 cookie、不经页面签名。**页面真正加载的 VOD SDK 副本没有保存**，读到的是旧副本（2.1.5），所以第一次真实运行就是拿结果里的 `requests` 块去对规格。构建经过：两份独立读保存页面代码的规格 → 离线构建 → 安全与保真两次独立复审 → 修复轮 → 用复审员的脚本在修好的树上重跑，又收紧一处（音频的提交答没有 `VideoMeta.Size` 就不公开、不绑定）→ main `32b5d70`。

**约定**（写在发任何请求之前，证据目录 `goal-2026-10-08/media-upload-run/agreement.md`）：对象只用两个合成文件——6 秒 1280×720 的视频（1611380 字节，码率约 2.15 Mbit/s，一次直传）和 13 KB 的 m4a；库里的名字「DY验收视频1.mp4」「DY验收音频1.m4a」。**音频的绑定不发**（保存的页面代码里没有删音频的请求，用户也没说可以做），音频只做到提交；写请求上限 14 个。代码是 main 上的干净导出，页面传输、单独的调试 Chrome，用户在电脑前，`caffeinate`；每次运行前核对身份（店铺与广告主，全部 `MATCH`）。

**前置只读**：视频库 1 条（账号原有的，整个过程没动它）；音频库 0 条——`get-my-audio-list` 第一次真实读到，200、空列表、完整的一页，形状工具认得；预览什么都不发。

| 运行 | 做了什么 | 结果 |
|---|---|---|
| V1 第 1、2 次（14:36、14:41）`--until commit` | 取令牌（GET `auth-key`）、申请（GET `ApplyUploadInner`，SigV4） | 令牌与申请都与规格一致（查询键、头名、答的形状），申请答 200；但平台指定的**存储主机不在工具猜的后缀名单里**（第一次是 `douyin.com` 下的一个 `tos-…` 名，第二次是 `bytedancevod.com` 下的）；工具在传数据之前停住（`INDETERMINATE`，退 1，**没有任何文件发给任何主机**，申请可能各开了一个没传数据的上传会话）。每次把那个后缀加进名单（`8c12993`、`2400995`，带测试） |
| V1 第 3 次（14:42） | 令牌、申请（两个上传节点，选中 `snssdk.com` 下的主机）、数据（一个 POST，存储答 200 与 CRC32）、提交（POST，SigV4，答 `VideoMeta`） | 全部被平台接受，退 0 `STOPPED_ON_REQUEST`；平台量到的 1280×720、6 秒、1611380 字节（＝所发），码率 2148506——正好是页面的算法 floor(8×字节数/时长)，和本机算的一样；本机从 MP4 盒读到的宽、高、时长与平台量的相同；视频库不变；平台上留下 1 个已提交、未公开、不在任何库里的 VOD 视频；2 个业务写 |
| A1（14:44）音频 `--until commit` | 同上四步，13040 字节 | 全部被接受（这次选中 `bytedancevod.com` 下的主机，数据 200）；**提交答带 `VideoMeta`**（有 `Size`、`Duration`、`Bitrate`、`Format`、`Codec`），工具的「存的字节数＝所发」核对在 `--until commit` 之前做、没有拦下它——所以音频也能过这一关；音频库仍 0 条；平台上留下 1 个已提交、未公开、不在任何库里的 VOD 对象；2 个业务写 |
| V2（15:01）视频完整一次 | 令牌、申请、数据、提交、`set-video-status-to-public`、`get-video-play-info`、读库、`bind-video-to-owner`、读回 | 总判词 `VERIFIED`：上传 `VERIFIED_SUCCESS`（平台量的参数过了页面的规则；公开后播放信息一次读到就绪；读回两次后视频库里多出**一行**，带这个 Vid），入库 `VERIFIED_SUCCESS`；`set-video-status-to-public` 单看是 `ACCEPTED_UNVERIFIED`（应答没有记形状，它的效果由播放信息就绪看出）；11 个平台请求、4 个业务写；新行 `materialId` 7696414974794219574 |
| V3（15:02–15:04）这一行上的其余命令 | `material-detail` → `material-rename` → `material-tag-create` → `material-tags-set --set` → `--clear` → `material-tag-delete` → `material-delete` | **视频行上第一次真实执行**：详情读到该行；改名、新建标签、打上标签（`--from ''`）、取消标签（`--from` 当前标签）、删除标签各 `VERIFIED_SUCCESS`；`material-delete --type video`：读回视频库回到 1 条（那一行没了），但判词是 `OBSERVED_DESIRED_STATE`、退 1——见下 |
| 之后（15:05）| 视频库、音频库、标签库只读 | 视频库 1 条、音频库 0 条、标签库 0 条，没有「DY验收」开头的行，都回到基线 |

**一个修复（`6375f17`）**：`unbind-video` 的真实应答是 `data.failList` 为空列表、`data.successList` 是**一个对象的列表**（对象有一个键，键下是一个一元素的列表），而解析器把 `successList` 当「id 文本的列表」读，于是判成「应答与目标对不上」，只剩读回作证（`OBSERVED_DESIRED_STATE`）。现在一个元素可以是 id 文本，也可以是「键 → id 文本列表」的对象（像图片的应答那样读：列表里的文本是 id，键不是）；找不到请求的 id 仍然是原来的保守判词。**当时只记了形状（种类），没有记键和元素的值**，所以这个修法对元素内容的假定（键＝广告主 ID、元素＝视频 ID，和图片的应答一样）**没有在真实平台上证实**，修复也没有再真实跑——再跑需要再传一个视频进库；共享的假平台改成了真实的形状，钉住应答形状的那条测试跟着改，旧解析器在新测试上 19 条失败。

**平台上留下的东西**（工具和页面代码都列不出、删不掉）：V1 第 3 次的 1 个视频和 A1 的 1 个音频——已提交、未公开、不在任何库；V2 的视频——已公开、库里的行已解绑，存储的文件还在；以及 V1 前两次各开了一个没传数据的上传会话。业务写合计 14 个，正好是约定的上限（V1 2、A1 2、V2 4、V3 6）。没有碰任何计划。

**与规格的差别（两处）**：一是平台每次申请指定的存储主机都可能不同，几次运行里见到 `snssdk.com`、`douyin.com`、`bytedancevod.com` 三个后缀，名单从猜的八个加到十个；新的后缀出现时工具照旧在申请之后停住、什么都不发给它，要加就走评审。二是视频删除应答的 `successList`（上面）。其余的请求——查询键、头名、体的种类——和应答的形状都与规格一致，平台全部接受（应答里还有几个规格没提的键，工具只读它认识的）。

**没验、以及为什么**：大于 5 MiB 的分片路径（init + 逐片 + finish；样例只有 1.6 MB，一次直传）；mov；竖版文件（720×1280 的样例只预览过）；令牌错误 100026 之后重取、取令牌 5 分钟后再取；音频的公开、播放信息、绑定和绑定后读「我的音频」——绑定删不掉，用户也没说可以做；「我的音频」里一个真实的行（三次读都是空列表）；`set-video-status-to-public` 与绑定应答的形状这两条命令没有记；删除应答里键和元素的值（见上）。**用户问过网页里「选择音频 › 背景音 › 我的音频」有没有删除按钮——还没有答复；没有的话，音频的绑定就一直不发。**

**随这一节改的**：白名单（`src/media-hosts.mjs`）、视频删除应答的解析（`material-delete.mjs`）、命令的文件头 / 帮助 / 证据块里「从没运行」的说法（`asset-upload-video`、`asset-upload-audio`、`media-upload-common`、`audio-library`、`materials`、`vod-protocol`、`mp4-probe`），连同钉住它们的测试。整套离线测试在这一轮集成的干净导出上 11065 条（11063 通过、1 条计时测试在机器负载高时失败、单独重跑通过，1 跳过，510 个测试文件）。

**推送**：按用户 2026-10-14 的「推送」，这一节所在的提交（连同 `a8ed545` 之后的各提交）作为下一个快照推到 GitHub（快照提交的说明写着它对应的本地提交；之后有没有再推，看 GitHub 上最新提交的说明）；之后的每次推送仍要用户当轮同意。

## 六十二、自选素材命令 `plan-edit-materials` 和大于 5 MiB 的分片上传、竖屏文件：第一次真实运行（2026-10-15 08:53–09:32，真实平台；业务写 21 个，正好是约定的上限，全在工具自建的对象上）

同事经用户转来的请求（用户 2026-10-14：「要做完同事发的这个」「就是这个」）：补一条命令，把素材库里的视频作为自选素材加进计划里指定的商品（推商品控成本计划，乘方计划也要），对应页面计划编辑里的「添加自选素材」；另外 `asset-upload-video` 的分片上传路径和竖屏文件还没真跑过，用真实素材之前先验一下这两处。2026-10-15 用户说「允许」，约定写在发任何请求之前（证据目录 `goal-2026-10-08/media-upload-run/agreement-v5-self-select.md`，文末有批准记录和运行笔记）；停下报告之后用户说「继续」（接着用同一条测试计划，不删了重来）。

**命令**（分支 `self-select-saved-shape`，并入 main；登记见 `ac68aac`：**386 条平台命令，261 读、125 写，千川 111**）：`qianchuan plan-edit-materials --id <计划> --product <商品> [--aweme <抖音号>] [--add-video <素材库 materialId,…>] [--remove-video <materialId 或 Vid,…>] [--title <文本>]… [--remove-title <文本>]…`。整表更新：控成本计划按商品、乘方计划按（商品，抖音号），请求体照保存的页面代码（模块 89841 `K8`、9741、14866、14037，校验 5319 / 57298 / 98717）还原；页面自己的规则（有视频要有标题、有标题要有视频、标题 5–55 个字、不重复、数量上限、文字检查、抖音号最高授权是 5）发送前就判；别的整表命令仍拒绝带自选素材的计划（差分测试钉着）。离线做完时两轮独立审查（一轮对着页面代码跑页面自己的转换器，一轮查安全与读回），问题都修了。

**约定**：对象只用工具自建的、名叫「DY验收…」的——一个 720×1280、20 秒、20241605 字节的合成视频（三片），一条控成本测试计划（已批准的测试商品 3844494081787035693 加已批准的抖音号，日预算 300、ROI 2.5、10-25 至 10-26、智能优惠券关、AIGC 关，建后暂停）、一条乘方测试计划（测试商品 3844492653676855643，同样的设置），两个编出来的标题；写上限 21 个（V4 8、M1 6、M2 6、M3 1）。乘方计划发布会结束它的商品加抖音号的小店随心推订单（2026-10-12 已同意，只限这两个商品）。

**前置只读**（08:53）：`uni-campaigns --scene all` 6 个视图全部完整、98 行、没有「DY验收」；视频库 1 行（账号原有的）；两个测试商品在选品器里都可选（`available 1`）；已批准抖音号的 `highestAuthType` 读到 5（页面对不是 5 的号会丢掉素材库视频与标题，命令也会挡下）；身份 `MATCH`。

| 运行 | 做了什么 | 结果 |
|---|---|---|
| V4（08:55）视频完整一次 | 令牌、申请、**init + 三片数据 + finish**、提交、公开、播放信息、绑定、读库 | `VERIFIED`，8 个业务写。三片、20241605 字节，平台量到 720×1280、20 秒、码率 8096642、字节数＝所发（「存的字节数＝所发」的核对在 set-public 之前通过）；视频库多一行「DY验收视频2.mp4」（materialId 7696691375036203018）。**分片路径和竖屏文件第一次真实运行，全部被平台接受** |
| M1 create（08:56） | `plan-create-uni-product --pause-after-create` | `VERIFIED`，2 个写；计划 1879075217584147 读作暂停、开始日 2026-10-25、智能优选（`proceduralCreative` 没有键） |
| M1 add1（08:57）加一个视频和一个标题 | 预览：整表，只在 `createMultiProductsCreative` 与 `uniPromDeleteAllMaterials` 处与不变的表不同，往返无漂移；执行一次 | **平台受理了更新**（这个 B 级请求体第一次真的发出），计划里有了视频和标题；判词却是 `ACCEPTED_UNVERIFIED`（退 1），原因是代码对保存形状的两处假定不对（下面第 1、2 点），不是请求被拒；刚上传的视频审核状态 0，也挂上了；1 个写 |
| M1 add2 第一次（09:07） | 加第二个标题 | `STATE_CONFLICT`，**没有发任何写**：发送前的新鲜度检查拿重读的计划和第一次读比，保存的视频的封面地址和文件地址每次读都不一样（下面第 4 点）。已修（`8aa4496`） |
| M1 add2（09:13，修好后） | 加第二个标题：已保存的视频和第一个标题回到页面的加载和 K8，新标题接在后面 | `VERIFIED_SUCCESS`，读回无意外路径；视频的 `materialId` 与 `legoMid`、第一个标题的 `materialId` 都没变（第 5 点）；1 个写 |
| M1 remove | `--remove-video` 加 `--remove-title` 两个，把视频和两个标题全摘 | `VERIFIED_SUCCESS`；计划回到智能优选（`proceduralCreative` 没有键、`uniPromDeleteAllMaterials` 发真、`creativeCombineType` 回 0）；1 个写 |
| M1 delete | `plan-delete`（带名字） | `VERIFIED_SUCCESS`，1 个写；`uni-campaigns --scene all` 与基线一致（98 行，没有一行变，没有「DY验收」） |
| M2 create（09:24，第四次尝试） | `plan-create-overall-product --pause-after-create` | `VERIFIED`，2 个写；计划 1879076994515980。前三次尝试都停在发送之前（平台读接口偶发报错，下面第 8 点），没有写 |
| M2 add1 / add2 / remove / delete（09:25–09:27） | 乘方计划上同样四步：加视频与标题、加第二个标题（往返）、全摘、删计划 | **四步都一次 `VERIFIED_SUCCESS`**（`readBack.unexpected` 空），各 1 个写；乘方的保存形状与控成本一样 |
| M3（09:27）`material-delete --type video` | 把 V4 的行从视频库移除 | 平台受理，读回视频库回到原来那 1 行；判词 **`OBSERVED_DESIRED_STATE`**（退 1）：应答的 `successList` 元素有一个 `object(2 keys)` 的条目，解析器认不出（下面第 7 点）；1 个写 |
| 之后（09:32）只读 | 计划、视频库、选品器 | 98 行与基线逐条一致（只有表现数字格可以不同）、没有「DY验收」；视频库 1 行；两个测试商品又可选 |

**从真实运行学到的（名字与类型，不含值）**：

1. **保存形状**：一个视频存成 `{ awemeItemId '0'（文本）, materialId（平台为这个计划的引用新做的 19 位 id，不是素材库的）, videoDuration（文本）, legoMid（素材库的 materialId，也就是发出去的 `materialID`）, videoId, itemSource 0, coverImage { height, width（文本）, webUri, webUrl }, imageMode, playResource { imageMode 0, uri '', urlList [地址] } }`；一个标题存成 `{ isDynamic false, materialId（新 id）, title }`。控成本和乘方的条目形状相同。页面自己认保存的视频也是 `legoMid || materialId`（模块 89028）。**修复**：已保存的视频按 `legoMid`（再 `materialId`、再 Vid）认，`--remove-video` 认素材库 id、Vid 和保存的 `materialId` 三种名字。
2. **`creativeCombineType`**：计划里第一个自选素材加上去时平台自己把 `adDetailInfo.creativeCombineType` 从 0 改成 2，最后一个摘下时回 0（M1、M2 都见过）。读回现在把它当平台自己的后果放在一边，**只在计划「有没有自选素材」翻转的那一次**；别的时候它动了仍是 `CHANGED_WITH_SIDE_EFFECT`。控成本商品的 `isUserEdit` 随素材加上变真、摘光变回假。
3. **刚上传的视频（审核状态 0、投放状态 0）能挂进计划**，平台受理并保存；投放与否没看（测试计划都暂停、开始日在将来，用户 2026-10-10 的决定：让工具建的计划真的投出量先不做）。
4. **签名地址每次读都重签**：保存的视频的 `coverImage.webUrl` 和 `playResource.urlList[0]` 在同一计划的两次读里不同、别处都相同。这两条路径现在列为「自己会变」的（`SELF_CHANGING`），发送前的新鲜度检查和读回都不看它们；封面的 `webUri`、Vid、各个 id 和标题照旧比较，真的有设置在两次读之间动了（另一个写者）仍被拒。
5. **已保存的素材再发出去（往返）**：页面把保存的 `materialId` 当 `materialID` 发回去，平台受理且保持视频和标题的 id 不变；把一个素材从列表里去掉，它就从计划里没了。
6. **乘方**：同一个命令在乘方计划上用同一份保存形状，读回用 `adDetailSectional`，第一次尝试就全部 `VERIFIED_SUCCESS`。
7. **视频库删除应答**：`successList` 的元素里有一个条目是 `object(2 keys)`（异常里写的类型），形状里还能看到一个 `list(1)` 的条目——两个键都被打印成同名的 `<key>`，后一个盖住前一个，所以推断元素至少有两个条目——解析器（`6375f17`）按「键 → id 文本列表」读，认不出那个对象，于是只剩读回作证。形状打印器把每个不认识的键都写成 `<key>`、同名的互相盖住、又只深到第 4 层，所以结果里看不到那个对象的键名。**这一次改了诊断**（`f390f98`）：删除的应答形状显示普通字段名（只含字母、数字、下划线、字母开头的键；id、地址、文本一概不显示）、深到 7 层，没认出的对象在异常里报出它的键名；下一次真实的视频删除就能读出那个对象，再改解析器。没有改判词的规则（保守地不把认不出的条目当成功）。
8. **平台的「抖音号信息」读接口偶发报错**：09:13–09:23 之间有几次读在发送之前失败——`get-aweme-info-by-id` 的 `status_code 1604`、商品乘方多抖音号列表的 1604、全店托管放量视图第 1 页的 `status_code 2001「获取绑定抖音号信息失败」`（单独读那个视图是好的，整表读和建计划的发送前检查里时好时坏）。每次都在发送写请求之前、命令照规矩什么都没发（`REFUSED` 或没有结果，写数不变），隔一阵再跑就过了；不是墙（不是 76）。这是平台这一刻的状态，不是命令的问题。

**随这一节改的代码**：已保存视频的识别（`plan-materials-body.mjs` 的 `savedVideoModel` 带 `legoMid`、`plan-edit-materials.mjs` 的 `keyOf` / `matches`）；`creativeCombineType` 只在翻转时算意图内（`holdsAny`、两条分支的 `intended` 与 `effects`）；签名地址列入 `SELF_CHANGING`（`edit-form-body.mjs`）；删除应答的诊断（`material-write-common.mjs` 的 `shapeOf` 选项、`material-delete.mjs`）；还有命令和上传文件里「从没真实运行」的说法（`plan-edit-materials`、`plan-materials-body`、`asset-upload-video`、`vod-protocol`、`media-upload-common`）和 REFERENCE / MODULE-MAP / FEATURE-MAP 的行。测试的假平台改成真实看到的保存形状（文本数字的封面、平台自己的素材 id、重发时保持保存的条目、每次读重签地址、`creativeCombineType` 随素材 0↔2），期望的条目手写；撤掉任何一处修复，对应的测试都会变红（做过变异检查）。整套离线测试在这一轮集成的干净导出上 11103 条（11102 通过、0 失败、1 跳过，512 个测试文件；这一次没有计时测试掉链子）。

**平台上留下的东西**（工具和页面都列不出、删不掉）：V4 的 1 个已公开的视频文件（库里的行已移除），加上上一节留下的三个。两条测试计划已删除，没有计划被改动。业务写合计 21 个：V4 8、M1 6（建 2、加 1、加 1、摘 1、删 1）、M2 6、M3 1。

**没验、以及为什么**：一个计划里有两个以上商品或组合（两条测试计划都只有一个）；`--aweme`（一个商品有几个抖音号时选组合）；视频审核没过时计划真的开始投放会怎样（计划都是暂停的）；图片 / 图文、抖音号主页视频、带动态词的标题（命令都拒绝，没有发过）；mov；超过三片的上传；令牌错误 100026 之后重取；音频的公开 / 绑定；视频删除应答里 `object(2 keys)` 那个条目的内容（上面第 7 点）。

**推送**：按用户 2026-10-15 的「同事要求做的做完了吗，做完了就推」，这一节所在的提交（连同 `5fd492a` 之后的各提交）作为下一个快照推到 GitHub（快照提交的说明写着它对应的本地提交；之后有没有再推，看 GitHub 上最新提交的说明）；之后的每次推送仍要用户当轮同意。

## 六十三、批量新建乘方计划的提速与容错：读重试、预览不过的目标跳过、每批上限、整批只对比一次列表、总数滞后不干等（2026-10-16；只有离线验证，没有向平台发过任何请求）

同事（经用户转来，2026-10-16）在第二台 Mac 上给店里 762 个商品各建一个乘方计划（一品一计划、`--pause-after-create`、每批 20 个、共 39 批）。第一批的观察：第 1 个计划从建好到暂停只用了 1.6 秒，建后读回却等了约 87 秒——每个目标都要把 6 个计划列表读两遍，而 `list-summary` 的总数在刚建完时滞后，列表又随计划增多越来越慢，估计 762 个要 8 到 16 小时；第 2 个计划新建核验成功、暂停也被平台受理，读回暂停状态时平台返回 HTTP 515（空应答），判 `ACCEPTED_UNVERIFIED`，整批停下（补读 `campaign-detail` 计划确实是关着的）；剩下 18 个重跑时第 14 个预览阶段计划名称检查 `check-text` 返回 `status_code -1`（`Cannot read properties of undefined (reading 'status')`），整批 `BATCH_REFUSED`，一个都没建。他们请求：整批只对比一次列表、总数滞后不干等、读回遇到临时错误重试几次读、预览阶段的临时错误别拖垮整批、（可选）每批上限可调；**写请求只发一次、不重试，停下时不自动清理，76 / 77 / 79 立即停，这些规则不动。**

**改了什么**（分支 `batch-speed-tolerance`，并入 main）：
1. **读重试** `src/read-retry.mjs`：一个范围（`AsyncLocalStorage`），`readJson` 在范围里遇到平台自己的临时错误——没有应答、应答读不全、HTTP 500 及以上、空应答、以及**只有见过是平台自己小毛病的三个业务码**（`-1`＝名称检查那次的服务端异常，`1604`、`2001`＝抖音号信息读接口，第六十二节）——隔 2.5 秒、5 秒……再读一次，最多 `--read-retries` 次（0 至 5，乘方批量默认 2，全域批量默认 0＝从前）；**别的业务错误是应答，不重读**（页面规则；流程里本来就当作「不可用」接着往下走的读——重读它们每个目标要白等 7.5 秒；措辞是限流 / 风险的，哪怕码是上面三个）；墙 76、登录 77、身份 79、重定向、没发出去的请求、形状不对的应答**永远不再读**；写请求不经过 `readJson`，一次也不重发；每次重试在 stderr 说一行、计入结果的 `batch.readRetries`；仍然失败就把最后一个错误原样交出去，目标的判词和没有重试时一样。
2. **总数滞后不干等**：`readListingsPatiently` 多了 `expected`（每个列表应有的行数：发送前读到的行数，加上乘方表里本次新建的计划数）。一个列表正好有这么多行、总数只是比行数小（`totalExceeded`、没有重复行、翻页自己结束在短页上）就当读完整（快照写 `complete`，结果写 `settledByCount`）；行数**少于**预期：只有总数对得上**并且最后一页是短页**（平台已没有更多行可给）才算读完——被平台删掉的计划这样照旧立刻被点名；读停在满页上（总数滞后可以让翻页在一页的边界上少读一行；乘方表的行数是 100 的倍数或多一行时）则无论总数怎么说都不算，照旧走完整个等待表（**更正，第六十四节**：读取器自己改了——计划表的读取现在不再把满页当作结束，要下一页确认，这一类读停在满页上只剩页数上限；这里说的「走完整个等待表」不再会因为页边界出现）；行数**多于**预期保持老规则（总数对得上才算完整）。下一个目标的发送前基线同样按「上一个目标读回结束时的行数」认（`readPlanListings` 的 `expected`），所以批量不会停在「一分钟后再跑」。单条 `plan-create-overall-product` 自己跑时一字不变。
3. **`--compare-listings per-batch`**（只用于 `--scene overall`）：六个计划列表整批只在第一个发送前读一次（读不完整或有计划同时出现在两个表里，整批拒绝、什么都不发）、最后一个建完后再读一次（耐心读，按预期行数收），逐个计划对比，本批新建的计划不算「新增」；每个目标仍读自己计划的详情和暂停，但不再读列表（它的 `placement` 与 `otherPlans` 写 `{ deferred: true }`，对它们的预期不做）。结果多一个 `listingCheck`（每个新建计划列在哪、对比结果、读了几次、没通过的原因）和一行 `batch-listings`（`VERIFIED_SUCCESS`；别的计划少了或变了是 `CHANGED_WITH_SIDE_EFFECT`；其余没能证实的是 `INDETERMINATE`）；检查没通过整批就不是 `VERIFIED`、退出 1，批在中途停下时也对已建的计划做这一次对比，遇到墙或登录失效则不做。**代价**：批中间被别的计划删了、改了，要到批末才看得到——批会一直建到最后一个目标（或它自己的停止）；每个目标的选品器检查和别的检查照旧逐个做。默认（`per-target`）逐字节不变。
4. **`--skip-unpreviewable`**：预览不过的目标——页面规则或平台说它会被拒（`BLOCKED`），或预览报了读重试也没救回的错误（`PREVIEW_ERROR`）——单独列出（状态 `SKIPPED`，保留预览的原因，`batchSummary.skipped`，`goOn.skipped` 附给这些目标的计划文件），其余照常建；没有这个选项时一个这样的目标仍然让整批拒绝。跳过的目标什么都不发；一个目标都建不成、或配额拦下，仍和从前一样整批拒绝；墙、登录失效、身份不符仍立刻停；有目标被跳过的批永远不是 `VERIFIED`、不退出 0（`PARTIAL`）；节奏（`--wait-between`）跟着真的建了的目标走。
5. **`--max-targets <1..50>`**：每批上限默认仍是 20，可设到 50，两种场景都认，和别的参数一起在没有传输、没有请求时检查；计划文件与紧凑形式的目标合在一起算。上限的理由没变（`CEILING_WHY`），提高它的人把那个判断接过去；超限的用法错误提示与从前逐字节一样（全域批量的差分测试守着）。

**没变的**：每个写请求只发一次；76 / 77 / 79 立刻停（这一轮的审查之后，连整批模式下批自己的最后一次列表读取也不例外，见下）；停下时不自动清理；全域批量（`--scene uni`）在没有给新选项时与 main `981b019` 逐字节相同（190 个场景的差分测试仍然通过）；单条命令单独跑一模一样。乘方批量默认的变化有三处：读重试默认 2 次（结果的 `batch` 块多一个 `readRetries`）；总数滞后且行数正好等于预期时不再等总数；行数少于预期的读，读停在满页上时仍走完整个等待表（和以前一样，以前是任何一页都立刻认；第六十四节之后读取器不再停在满页上）。

**测试**：新增 `test/read-retry.test.mjs`、`qianchuan-create-batch-overall-retries.test.mjs`、`-max-targets`、`-skip`、`-settle`、`-perbatch`、`-wall`（墙与登录失效的各种遇法，含身份 79 和基线上的墙）、`-final`（整批对比的各条路：计划被改、被放进全域表、读持续失败、行来得晚、每一种创建结局、25 个目标）、`qianchuan-create-batch-uni-options.test.mjs`（全域批量上的新选项），并在列表与等待的测试里直接钉了 `lagOnlyOf` 的三个条件、`readPlanListings` 的 `expected`、`planIds` 与收尾那遍的记录；改了几条旧测试的前提（一次性的读错误现在被重读救回，所以注入的错误改为持续；「总数永不追上」现在一次读就完整，原来的「用完等待判 ACCEPTED_UNVERIFIED」改用「总数大于行数＝列表没读全」；一条「等总数追上」的测试改为「不等」；乘方批量的中断 / 停止行里「没有重试」改成「没有写被重发」）和选项个数的那条测试。

**两轮独立审查**（各一个新开的子代理，只在假平台和副本上跑，没有向平台发过任何请求；一轮看安全与正确性，一轮看测试、变异与文档准确性；各自带着自己的复现测试报告，我逐条核对、修了确认的，并把复现测试挑进了仓库）：
- **必须修的一条（两轮都报了）**：`--compare-listings per-batch` 时，目标经返回值带出的墙（76）或登录失效（77）——创建 / 暂停 / 读回遇到 429 或登录失效时，单条命令返回的是 `stop` 而不是抛错，批的 `urgent` 因此没有置位——之后，批仍然发了它自己最后那轮列表读取（8 个请求；做出的计划还没列出来时是 28 个、等满 87.5 秒），违反「墙立即停」；默认的逐目标模式在同样的墙之后一个请求也不发。修：最后一次读要求 `urgent === null && stop === null`；没有这一条时 5 个新测试变红（`-wall`），另有身份 79 和基线上的墙两条守着别的分支。
- **别的确认的缺陷，都修了并有测试**：最后那次读自己遇到墙 / 登录失效时，退出码对、却没有标准提示行也没有 `stop`，还说「batch done」；中断（Ctrl-C）落在最后那次读上时钩子报「某个目标正在被读：没有发出任何东西」，与同一行里列出的已建计划自相矛盾（`phase` 没映射 `listings`，`interruptLine` 的 `listings` 分支只被直接调用的单元测试走到）；基线读取经重试仍失败时批以崩溃收场（没有输出、`--out` 不写、预览丢失），改成带结果的拒绝；`[BATCH_SKIPS]`「其余照常建」之后基线又拒绝；最后对比里非 DyError 没有 `[INTERNAL]` 栈；收尾那遍读得不完整时，`settledByCount` 记录与 `stillIncomplete` 自相矛盾；跳过之后 `goOn.how` 指向空的 `goOn.agreement`；整批模式下 `[OTHER_PLANS_CHANGED]` 写「就在发送前」「创建之后」；乘方批量里「没有重试」的说法不再准确（读会被重读），改成「没有写被重发」；上限不是 20 时错误里的理由仍写「20」。
- **收窄**：读重试原来对任何 `PLATFORM_ERROR` 都重读，审查指出这会让没被墙检测认出的限流 / 风险措辞被问三次，也会让流程里本来就接受的拒绝每个目标白等 7.5 秒；改成只重读见过的三个码、并排除限流 / 风险措辞（上面第 1 条）。另一条：行数少于预期的读原来一律走满等待表，是没写明的默认行为变化（平台删了计划时，从立刻报警变成先等 87.5 秒）；改成总数对得上且最后一页短就立刻认（上面第 2 条）。
- **帮助、头注释与注释里不实的说法改了**：「什么都没有重复、改动或放宽」「批量不比单条多读」「nothing is retried」「每次读最多 87.5 秒」「每批至多 20 个」「只有每个目标都会建才往下走」、结果段漏了新的键、可用性段没说新增项只在离线跑过……都改成现在的样子，并有测试钉着。
- **记在案、没改**：`--compare-listings per-batch` 放弃了「第一次出损伤就停」——系统性的副作用（每次创建都删 / 停别的计划）要建到底才看得出，审查 A 建议每隔 K 个目标做一次便宜的检查点（例如六个列表的总数），这一轮没做；乘方表行数恰好是 100 的倍数或多一行时，总数滞后要等（约 16 个目标，平台的总数一般 40 到 60 秒内追上，只是慢；**更正，第六十四节**：同事 10-16 在第二台 Mac 上碰到的就是这个页边界，而且不只是慢——读取器停在满页上，最后一页没去要，对比把最老的计划说成被删了；已在读取器里修掉）；全域批量的配额对每个目标都算（含被 `--skip-unpreviewable` 跳过的）；平台宕机时每个预览白耗约 7.5 秒、没有断路器；基线与最后一读若跨北京时间零点，取数日期不同（对比用的字段不含按日期取的成绩，无害）。
- **两轮都查过、没问题的**：写请求不经 `readJson`（批的导入闭包里每个 `readJson` 调用都是读；带注入的 515 / -1 的批跑里，创建与暂停各一个、没有重发）；范围、嵌套与中断；按行数认定不会掩盖被删或被改的计划（指纹按 id 比，少行永不认，多行保持老规则）；跳过、`--max-targets`、`--read-retries` 的各种参数与停止组合；重试说的话不含敏感内容；全域批量逐字节不变。
- **变异检查**：手写变异表 `tools/qc-overall-create-mutants.mjs` 随这一轮的代码行移动更新了 20 个锚点（全部仍被杀死；其中 6 个第一次只是超时被判杀，加长超时重跑后 5 个是失败的测试杀的，一个靠超时——它让代码用真实时钟等、而不是用注入的暂停）；新增 L119–L142（按行数认定、整批只比一次）、T01–T09（批量命令的墙、中断与基线）、Y01–Y09（读重试范围），共 660 条；其中 10 条第一次幸存（`lagOnlyOf` 的三个条件、基线的期望、`planIds`、收尾记录、重试范围的两个守卫、少行加滞后），补了直接的测试后全部被杀。

**没验、以及为什么**：全部五项都没有在真实平台上跑过——离线对着假平台（含每一种读失败、每一种停止、跳过加停止、整批对比被墙拦下、读被重试救回）。真实验证由同事用小批量先做：建议 `--scene overall --products-each … --pause-after-create --compare-listings per-batch --skip-unpreviewable --max-targets 50 --execute`，先 3 到 5 个看一眼 `listingCheck` 和 `settledByCount`。**要留意的**：乘方表超过 2000 行时列表读取会到页数上限（20 页 × 100 行）而读不完整，批会在基线处拒绝；`--compare-listings per-batch` 的最后一次读耐心等待最多 87.5 秒、只一次，而且批在中间被别人对账户计划做的任何普通改动，都会让它到最后退出 1；平台的「抖音号信息」读接口偶发 1604 / 2001（第六十二节）现在会被读重试扛过去，持续超过两次重试的仍会让目标预览失败（加 `--skip-unpreviewable` 就跳过它）。整套离线测试在这一轮集成的干净导出上 11215 条（11211 通过、3 条计时测试在机器负载高时失败——`S2-05`、`F19`、`HttpTransport.halt`，都在没有碰过的页面驱动 / 抓取 / HTTP 传输的测试文件里，三个文件单独重跑都通过——，1 跳过，521 个测试文件）。

**推送**：按用户 2026-10-16 的「弄好了就直接推送」，这一节所在的提交作为下一个快照推到 GitHub（快照提交的说明写着它对应的本地提交；之后有没有再推，看 GitHub 上最新提交的说明）；之后的每次推送仍要用户当轮同意。

## 六十四、整页漏读最后一页：总数滞后、恰好是页大小的整数倍时，读到满页就停，最后一页没去要（2026-10-16 夜；同事报的；只有离线验证，没有向平台发过任何请求）

**现象**（同事 10-16 在第二台 Mac 上碰到两次）：刚建完计划时，乘方表 `list-summary` 的总数会滞后；总数恰好是每页条数的整数倍（实际 201 个、总数显示 200）时，读取器读满 2 页就停，第 3 页不去要，排在最后的原有计划（两次都是最早建的那个乘方计划，id 以 `9923` 结尾，直接要第 3 页它就在）被两次读的对比报成「被删了」，批停下。他们提的办法：读到「整页且行数 = 总数」时，多要一页确认是空的。

**原因**：`src/paging.mjs` 的 `lastPage` 对有总数的列表是「读到的行数 ≥ 总数就结束」，满页也一样。总数偏小、又恰好落在页边界上时，页后面的行从来没被问过；读得「完整」（行数 = 总数），所以对比拿它当整张表，说缺的计划是被删了。第六十三节的按行数认定只在批的读回里防了这一点（行数少于预期、停在满页上就不认，走完整个等待表），读取器本身还是会漏——而且等满等待表之后快照仍然「完整」，对比照样点名那个计划。这是同一个页边界隐患，第六十三节里「乘方表行数是 100 的倍数或多一行时总数滞后要等」那条记在案的限制也是它。

**改了什么**：共用读取器多一个选项 `confirmEnd`（`readNumberedPages` / `readList`，默认关，规则 5）：开着时，行数到了总数的那一页如果是满页（或比页大小还多），就再要下一页——空页确认到头，有行说明总数滞后（行数多于总数：读取不完整，但最后一行在里面，后面的按行数认定会接着处理）。额外的一页也算在 `maxPages` 里（恰好读满页数上限、又需要这一页时读取判不完整）。**只用来确认到头的那一页**如果只是重复了前面某一页（平台把超出末页的页码夹回已有的页——没见过，只是防着：不然总数对、行数恰好是整页倍数的表会因为规则 2「重复页拒绝」变成一个错误），就当到头：不报错、重复的行不收、交给 `onPage` 的是空页；别处的重复页仍然拒绝，总数在确认页之后变大时这个口子也跟着关上。没有总数的列表本来就是「满页不是最后一页」。**只有三个计划表读取器开着**：乘方表（`readOverallListing`：`uni-campaigns --scene overall|all` 与发送前后六个列表的读取都用它）、`uni-campaigns` 的全域四个视图、发送前后六个列表里的全域视图。别的约 80 个列表命令的请求一个都没变。读取的代价：计划表的行数恰好是页大小的整数倍时多一个空页请求（总数对的时候也是）。`lagOnlyOf` / `endedShortOf` 的判断原样保留，只是现在读取在满页上停下的情形只剩「页数上限」。

**为什么不是所有列表**：第一版就是在共用规则里直接改的，整套测试 64 条变红（含 3 条本来就会在负载高时抖的计时测试）——其中一批是故意钉着旧规则的（罗盘商品列表那条的标题就写着「总数是整页数时不多要一页」，差分对照里还抄着旧的结束规则）、一批是小页大小的假数据正好是整数倍；这些命令的总数没有滞后过。改成按读取器选择，不动那些命令的请求数。想让别的列表也这样：给那个命令的 `readList` 调用加 `confirmEnd: true`，并按它的测试改请求数。

**测试**：`paging.test.mjs` 里 `confirmEnd` 的行为（满页到总数再要一页、空页确认、总数滞后时最后一行读到、`readList` 报「行数多于总数」、并发读取同样、页数上限、没有页大小时照旧）和**默认不变**；`qianchuan-create-overall-listings.test.mjs` 里两个计划表读取器（乘方、全域）在 201 行 / 总数 200 时读出 201 行、总数对的 200 行时多一个空页；`qianchuan-uni-campaigns-page-size.test.mjs`（41 个计划、总数 40）；`qianchuan-uni-campaigns-overall.test.mjs` 里三条把旧规则写进去的测试改成新结果（总数恰好是页大小的整数倍时多一个空页；其中一条的注释原来写着「读到总数就停，表里可能有的第三行不去找」——就是这个隐患）；`qianchuan-create-batch-overall-settle.test.mjs` 里同事的整页：200 个计划（两整页）、建一个变 201、总数滞后在 200——批读到第 3 页、最老的计划在里面、批 `VERIFIED`、不报任何计划被删、不等待（没有这条规则时那个测试变红，复现了他们看到的现象），另有右边的总数时基线多要的空页，和平台真的删了最老的计划时仍然被点名；第六十三节里两条把旧限制写进去的测试改成了新结果（100 行整页 + 一个被删的计划：立刻点名；99 行变 100 行、总数滞后：按行数认定，不等待）。变异表 `tools/paging-mutants.mjs` 新增 Z01–Z15（规则本身、各读取器是否开着、确认页的重复）。整套离线测试在这一轮集成的干净导出上 11227 条（11225 通过、1 条真实进程的信号计时测试 `capture-own-tab` 在机器负载高时失败、单独重跑通过，1 跳过，521 个测试文件）。

**没验、以及为什么**：真实平台没有跑过——对**第 3 页之后的空页**平台怎么答，只有代码里的容错（`overallPage` 的 `exhausted`：空页可以没有 `adGoodsMap` 和 `pagination`、`adInfos` 可以缺或为 null）和同事「直接要第 3 页它就在」这一条观察；全域视图的空页走原来的 `planPage`。**要留意的**：平台若把页大小压得比请求的小（请求 100、只给 50），满页判断认不出，边界隐患仍在；别的列表命令没改。

**推送**：按用户 2026-10-19 的「推送」，这一节所在的提交作为下一个快照推到 GitHub（快照提交的说明写着它对应的本地提交；之后有没有再推，看 GitHub 上最新提交的说明）；之后的每次推送仍要用户当轮同意。

## 六十五、批量改乘方计划的 ROI 目标：学阿明查查，一个请求 10 条（2026-10-20；只有离线验证，没有向平台发过任何请求）

**起因**（用户 2026-10-20）：批量改乘方计划的 ROI 目标估计要 7 个小时，阿明查查插件一下子就好，要学它的做法优化这一步。

**慢在哪**：`plan-roi` 一次只改一条（页面行内的 ROI 格子），每次运行都要单独连页面、读账户、读账户的乘方表是哪张（白名单，必要时再读 `user/info`）、读计划详情、写、读回；几百条乘方计划就是几百次完整的运行。

**阿明怎么做的**（解混淆的扩展 v2.0.390，`~/Desktop/taobao运营/阿明查查CLI项目/阿明查查源码-解混淆/dy-ztc.js`，仓库外）：「首页-批量修改ROI」对话框 `formConfirm` 把要改的计划按 10 条一组（`arrToDimension(t, 10)`），一组发一个 `POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi`，体 `{ UpdateRoi2Infos: [{ ID, value, deepExternalAction }, …] }`，组与组之间串行（`updateUniPromotionRoiRecursion`），以应答里逐条的 `results[].error.errorMessage` 判成败，不读回；计划的现值、`deepExternalAction`、`roi2GoalOperation.editable` 都取自它已经读到的列表行。

**页面自己也有**：React 乘方表的「为 N 个计划修改综合ROI目标」对话框（保存的页面代码 qc-pmc `27.e82f7d4770.js`，`triggerType` `overall-batch-roi`，保存处理 `ep`）发 `{ ForceAsync: B.length > 10, OptType: 28, UpdateRoi2Infos: B.map(e => ({ value, ID, DeepExternalAction, OverallROICostItems })) }`——同一个接口；10 条以内同步应答、逐条给结果，超过 10 条是异步任务（`taskId`）。对话框只列 `operation.roi2GoalOperation.editable` 为真、`deepExternalAction` 不是 606 的计划。乘方表的列表行（`list-required` 的 `adInfos`）带着 `ecpRoi2Goal`、`deepExternalAction`、`overallRoiCostItems`、`operation.roi2GoalOperation`（证据目录里 2026-10-08 的乘方表应答看过）。

**改了什么**（分支 `qc-roi-batch`）：新写命令 **`qianchuan plan-roi-batch`**（**387 条平台命令：261 读、126 写；千川 112**）：
- 目标：`--agreement`（每条计划自己的目标和可选的 `from`）或 `--id` 列表加一个 `--to`，至多 1000 条，没有传输、没有请求时检查。
- 一次传输、一次账户、一次读账户的乘方表；不是 React 乘方表就整批拒绝（Vue 表的批量请求这次没读），什么都不读、不发。
- 按给定顺序每 10 条一组：组内四个一起读详情（`readPlanState`），每条照 `plan-roi` 的规则判（同样的格式与上下限、同样的阻断、已是目标值＝`NO_CHANGE_NEEDED`、`from` 对不上＝`STATE_CONFLICT`），再加对话框的过滤（不是乘方计划、`roi2GoalOperation.editable` 不是真、`deepExternalAction` 606 都挡下）；剩下的计划用**一个**请求发出（页面对话框的体，`ForceAsync` 恒为假、`OptType 28`、成本项是计划自己的列表），写后四个一起逐条读回详情，判词与 `plan-roi` 相同（`WATCH_FIELDS` / `EXPECT_FIELDS` 原样导入）。和 `plan-roi` 的一处不同：组内的读就是发送前的读，不再对每条计划在发送前再读一次（`conflictCheck`）。
- 停：一组遇到墙（76）、登录失效（77）、另一个登录（79）、结果不明（`INDETERMINATE`）、平台受理但读回没对上（`ACCEPTED_UNVERIFIED` / `OBSERVED_DESIRED_STATE` / `CHANGED_WITH_SIDE_EFFECT`）、异常、一组里发出的计划全被拒、或组的读取失败，批就停；后面的组不发，计划列在 `batch.notAttempted`；组的运行本身抛错（写入底座本不该如此）时这组的计划列在 `batch.unknown`、不算「没发」。平台按名字拒了其中几条、别的受理了，不停（页面对话框也是列出失败的几条）。不重试、不自动复原。
- 组与组之间停 `--wait-between`（默认 0.5 秒）；Ctrl-C 打一行，说在第几组、之前发出了几个请求。
- `plan-roi` 本身没变（只把两个字段表改成导出）。

**快多少**（估算，没有在真实平台上量过）：一组是 10 个详情读 + 1 个写 + 10 个读回，读四个一起；按页面传输一个请求约 0.3 至 0.5 秒算，一组约 3 秒，700 多条计划约 70 多组、四五分钟。阿明不读回、只看应答，约一分钟；这里多出来的是每条计划的读回——项目的规矩是写后读回再判，没有省。

**测试**：`test/qianchuan-plan-roi-batch.test.mjs`（假千川平台 + 真页面传输 + 真调度器）：请求体的键序与内容、目标与分组、预览（23 条三组、只读不写）、执行（三个请求 10 / 10 / 3，读—写—读回的请求顺序，全部 `VERIFIED_SUCCESS`、各有复原条目）、对话框过滤与 `plan-roi` 的阻断 / 不需改 / 冲突、Vue 表整批拒绝、按名字被拒不停、六种停法（整组被拒、墙、登录失效、受理没生效、副作用、后一组读不出）、后一组读到墙退出 76 且结果保留、组间暂停、中断提示行（组间与读回时各一）、发送前读不出目标值的组记为没发；`identity-guard` 的最小参数表加了这条命令。整套离线测试 **11241 条（11239 通过、1 失败、1 跳过，522 个测试文件）**：失败的是 `capture-leave-page` 的 R2（Ctrl-C 离开页面的计时测试），和本改动无关——单独重跑两次都通过，干净的 main 上也通过，是机器负载高时的计时抖动。

**一轮独立审查**（Sonnet 子代理，只读代码、只在假平台上跑，没有向平台发过任何请求）：没有找到会在墙 / 登录失效 / 结果不明 / 副作用之后再发请求的路径，`notAttempted` 从不列可能已写的计划，`platformWrites` 与退出码在各条路上都对，`--expect-shop-id` 不符在读任何计划之前就退出 79，预览零写，请求体与对话框逐键一致。确认的五处都改了：读回时按 Ctrl-C 说「0 个请求已发出」（改成按写入底座的计数，并说明这组的请求已发出、正在读回）；计划的目标值读不出（`SCHEMA_MISMATCH`）时整组被记成「可能已写」（改成判定放在发送前，没交出请求的组记为没发）；停下的批总标题仍读 `VERIFIED`（改成 `PARTIAL`，有不明的计划时 `UNCERTAIN`）；帮助与头注释没说页面对话框会按每条计划的建议上下限校验目标、发的是输入的文字（补上：这里不读建议、发数字，由平台逐条答）；`batch.unknown` 没写进帮助、`--wait-between` 说成「请求之间」（改了）。记在案、没改：`roiEditable` 取自详情里第一个布尔标志，若 `roi2GoalOperation` 没有 `editable` 却有别的布尔值会被读成可编辑（和 `plan-roi` 同一处读法，真实数据里没见过）。

**没验、以及为什么**：没有在真实平台上跑过——批量体（`OptType 28`、一个请求多条乘方计划）这个工具从没发过，平台对多条的应答（`results` 的顺序、`object.objectId` 的写法）只来自页面代码和阿明的读法；单条的形状（`plan-roi`）在乘方计划上真实读回过（第四十四节）。建议先在两三条工具自建、暂停着的乘方测试计划上跑一组，看 `batch.groupsDetail` 和每条的判词，再放开。**要留意的**：一个请求里的 10 条是平台一次处理的，部分成功是正常情况（页面也这么列，这里判 `PARTIAL`、退出 1，不停）。

**并入与推送**：分支 `qc-roi-batch` 已快进并入本地 main；按用户 2026-10-20 的「推送合并」，这一节所在的提交作为下一个快照推到 GitHub（快照提交的说明写着它对应的本地提交；之后有没有再推，看 GitHub 上最新提交的说明）；之后的每次推送仍要用户当轮同意。

## 六十六、用户截图里的两条链路：百应「指定达人佣金」（加公开分层佣金）与抖店「渠道品」（新建、绑达人、专属链接）（2026-10-20；只有离线验证，没有向平台发过任何请求）

**起因**（用户 2026-10-20，8 张截图）：「实现我图片中体现的两条链路，然后哪些参数是要能调整的你问我」。链路一：百应 推广管理 › 佣金推广 › 已推广商品 › 批量新增策略 › 创建策略页 › 佣金策略设置 ›「指定达人佣金」（添加达人：达人平台、达人 UID、开始识别、确定添加；佣金率：双佣金 / 固定佣金率 / 阶梯佣金，统一设置 / 分别设置；策略结束时间：长期有效 / 设置结束时间；提交）。链路二：抖店 商品管理 › 批量新建渠道品 › 抽屉「新建渠道品」（选择商品 → 设置专属商品信息 → 绑定达人 → 新建成功，发送链接给达人）› `/ffa/g/channel-goods-create`（价格与库存、生效时间、下一步 → 达人设置）。**用户定的可调参数**：百应——达人与平台、佣金方式（固定 / 阶梯 / 双佣金）、按商品分别设置、结束时间，另外顺带公开分层佣金；样品规则用页面默认（工具不保存样品规则）。抖店——渠道品价格、渠道品库存（增 / 库存共享）、生效时间；商家编码、规格图、规格备注、SKU 排序、标题、主图跟随主品；三步都做（新建、绑定达人、给出专属链接；把链接发给达人是用户自己的事）。**我加的一个参数**（用户没被问到）：抖店的「销售渠道」做成必填的 `kol`（达人带货）/ `kol-exclusive`（专属达人带货），没有默认——绑达人、给达人发链接的流程只在这两张卡上；商家自卖（绑店铺自己的账号）不在这次范围里。

**怎么做的**：先由两个只读的子代理从页面前端代码写规格（百应读本地包库；抖店渠道品页的代码有一半没存过，按页面自己的 webpack 运行时算出地址，从公开 CDN 用不带 Cookie 的普通 GET 下了 35 个 JS 文件，放在证据目录 `bundles-2026-10-20-channel-goods/`，只当文本读、从不执行；没有向抖店或百应发过任何请求）；再由两个实现子代理在各自的工作树里离线做命令和测试，每边至少两轮独立审查加修复；最后在集成工作树里合并、登记、改文档。

**百应**（分支 `by-strategy-orient`）：
- 新写命令 **`buyin promotion-strategy-create-designated`**（BY-04.30；BY-04.27 是 9 月 30 日台账里的「全店引流计划」，不能占）：层级创建页的提交（`481_ab448a41d8.js` 模块 161264 的构造器 `h`）——一个 `POST /pc/api/strategy/create`，`orient_kol_strategy` 只有一项：`user_info`（`user_id` 是输入的 UID 文本、`app_id` 1128 抖音火山 / 13 西瓜头条、`kol_source` 1）、按商品各一个的 `cos_ratio`（带 `ladder_bar`）与 `cos_ratio_info`、`end_time`（长期是 `3000-01-01 00:00:00`）。参数：`--id`、`--uid`（至多导航里的 `strategy_single_edit_limit`，0 读作 200，永不过 2000）、`--platform douyin|xigua`、`--to N` 固定 / `N/M` 双佣金 / `--ladder-bar`+`--ladder-to` 阶梯（西瓜头条不行、要结束时间）、`--ad-requirement`、`--end`（北京时间，至少晚于现在 3 分钟，发送前再判一次）、`--agreement`（分别设置）。发送前读：导航（`is_multi_level` 必须为真，旧版页的体没有规格；双佣金要 `is_ad_double_cos`；低佣金生效期按页面规则拦、预警期只提示）、主表行、getPromotionData（要签补充协议的商品拦下：**工具绝不替用户签协议**）、allKolCosLimit（页面的上下限；分别设置时没有限额条目的商品页面一律不让过，这里也拦）、check/user（页面的「开始识别」，一个只读的 POST，**预览也发**，帮助、stderr、结果都说了；不在 `user_success_result` 里的达人挡下整次运行，平台的「策略变更提醒」原样打印——它是平台唯一会说达人是否被从别的策略里移出的地方）、每个商品的策略抽屉（读回用的「之前」集合）。读回：抽屉里恰好一条新的指定达人策略、条款相符，且 getStrategyKolList 恰好是请求的这些 UID；名单读不全、UID 被遮蔽或形状对不上是 `ACCEPTED_UNVERIFIED`，不算成功。复原：工具里没有——`promotion-strategy-close` / `-delete` / `-cos-ratio` 照旧拒发指定达人策略（指定达人策略点名了达人，动它会触达达人），在页面的策略抽屉里关闭 / 删除；结果列出新策略的 ID。
- `buyin promotion-strategy-create` 加**公开分层佣金**（层级构造器 `v`）：`--to N/M` 双佣金默认（其余达人）、`--ad-requirement`、协议里的 `circles`（圈选达人，**至多 4 条**：页面 `$=o?30:4`；**不设结束时间**：页面在公开分层里禁用「设置结束时间」，提示「佣金策略为公开分层佣金时不允许设置结束时间」，圈选策略恒为长期）。圈选条件用平台筛选配置的字段名（`buyin author-filters --scene strategy`，req_scene 10007，新加的场景），按页面的换算（`3763_992ea173f7.js` 模块 513201）变成 `condition_circle_info`，每个字段和取值都先对着筛选配置校验，每条圈选至少收窄一项。页面的选择规则（模块 589878）：都没有公开佣金 → 默认佣金必填、圈选可选；都已有公开佣金 → 默认只读（`all_kol_strategy` 为空对象）、至少一条圈选；有商品已有圈选或混选 → 挡下。读回：默认看主表行（双佣金默认还要看抽屉里那条全部达人策略的投放内容要求），圈选看抽屉（逐条比对条件，读不出条件的最多 `ACCEPTED_UNVERIFIED`）。**今天的输入发出的字节不变**（审查用 41 个输入在新旧两棵树上逐字节对比过：35 个相同，6 个不同的正是新语法）。
- 共用部分的小改动（各自的测试没动）：`parseAnswer('strategy_create')` 读 `error_strategy` 条目的 `pro_error_reason`（HTML，去标签、解实体）；`readPromotionRows` 多返回一个 `matchSample`；`readStrategyRows` 可选的 `project`；`write-command.mjs` 只给 `findRepeatedKey` 加了 `export`。

**抖店**（分支 `fxg-channel-goods`，功能 FX-19，新的一行）：五条新命令，只新增文件、没改已有文件：
- **`fxg channel-goods-list`**（读）：渠道商品管理列表 `list_channel_product`（页面自己的额外键、`status` 缺省 -1＝全部、页码从 1 起是推断），投影里有**达人专属链接**（`product_url_for_copy || product_url`，只打到终端、不进仓库），不打名称和标题。
- **`fxg channel-goods-create`**（`POST /product/tproduct/add_channel_product`）：一个主商品一次；`--sale-channel` 必填；`--sku-id`（缺省是页面预选的那些）；`--price`（元，精确到分，按十进制换算、不走浮点；不给＝与主品一致）；`--stock`（增 n，不超过该 SKU 的可分配库存；不给＝库存共享，专属渠道品不能共享）；`--start`/`--end`（固定期间，北京时间）或长期；`--agreement` 逐 SKU。发送前读：店铺标志（`enable_sale_channel_shop`）、抽屉里的商品行（`sale_channel` 操作）、配置（标题规则按汉字计 2、`can_create_kol_channel`、SKU 与可分配库存）、价格校验（页面每次保存前的那个 POST，**预览也做**、在写之外做；`block` 停，`warn` 要 `--accept-price-warning`）；发送前再读一次配置。请求体与页面的 `_B` 逐键一致（第二轮审查把页面的构造器原样抽出来，随机 3771 组输入对比，零差异）。读回：列表行与详情（选中的 SKU 恰是所选、逐 SKU 的价格和库存、期间、共享与跟随标志），新渠道品先在审核中是预期的。结果给出渠道品 ID、**达人专属链接**、页面推出的主品链接、页面的三条提醒和下一步的绑定命令。
- **`fxg channel-goods-bind`**（`POST /product/tproduct/authors/bind`）：`--uid` 加、`--remove-uid` 减、`--all-creators`；先读行、authors/detail、已绑定列表（整个列表随请求发出，读不全不发）、authors/byIds（平台拒绝的 UID 带原话挡下）、联盟专属计划下的 authors/special；专属渠道品只收一个达人；在「全部达人」的渠道品上加 UID 要显式的 `--leave-all-creators`；`data.failed` 里的 UID 是 FAILED，其余看读回；复原是增减对调。
- **`fxg channel-goods-status`**（上 / 下架）与 **`fxg channel-goods-delete`**（删除，不可复原）：以平台自己行上的操作列表为前提，`channel_id` 照页面用 `Number()`（超过 2^53 的是用法错误），读回看行的状态 / 一次完整的列表里没有这一行。

**两条链路的关系**：抖店绑定达人时，页面说「以下达人已绑定该商品的其他渠道商品或暂无生效中的佣金策略，无法创建」——达人要先对这个商品有生效中的佣金策略；百应建完指定达人策略后，页面也弹「推广策略创建成功，继续设置达人专属渠道品」。所以真实使用的顺序是：先百应给达人建指定达人佣金，再抖店建渠道品、绑这个达人，最后把专属链接发给达人。

**测试**：百应两个新测试文件 74 条（`buyin-promo-designated` 43、`buyin-promo-layered` 31，假平台只答页面代码给出的形状，时钟经 `ctx.now` 固定，十一种时钟都过），变异表 `tools/by-orient-mutants.mjs` 144 个（141 个杀死、3 个解释过：一个不可达、一个与 `makeWriteTransport` 自己的 `--out` 检查等价、一个只在发送前被拒的商品上才有、到不了读回的差）；抖店七个新测试文件 185 条（含逐条核对 CITE 行与页面脚本的 `fxg-channel-goods-cites`，证据目录不在时跳过），变异表 `tools/fxg-channel-goods-mutants.mjs` 76 个（74 个杀死、2 个与写入底座的 `idInRequest` 等价）。这两个变异表都用仓库里已有的运行器。

**审查**：百应：一轮独立审查（Sonnet 子代理，只在假平台上跑、对着页面代码核）找到八处，都改了——公开分层能带结束日期（页面不让）、圈选条数不限（页面 4 条）、圈选读回不比条件、双佣金默认的投放内容要求不读回、分别设置时没有限额条目的商品给了 0–80 的兜底（页面没有）、低佣金生效期规则没照做、结束时间的 3 分钟只在解析时判、达人名单读不全时没有测试；复审逐条确认修好、没有新问题，并用 41 个输入在新旧两棵树上对比：今天的输入发出的字节不变。抖店：作者自己的一轮独立审查（读回没核 SKU 集合、配置自己的规格图开关、必填的标题前缀与运费模板等，都改了），我又找了第二轮：已绑定列表读不全时绑定请求可能把没看见的达人一并解绑（现在少于应答的 total 就不发）、在「全部达人」的渠道品上加 UID 会悄悄改成自定义名单（现在要 `--leave-all-creators`，复原是 `--all-creators`）、读回成功的六个条件各自没有测试钉住、没选的 SKU 的怪字段让整个配置读不出、被拒的达人也要等满 12.5 秒、没见过的价格校验词不提示、几处措辞；都改了；第二轮审查把页面的 `_B` 原样抽出来，随机 3771 组输入与命令的请求体对比，零差异；复审逐条确认修好（修后再比 3786 组仍零差异，没选的 SKU 的怪字段 2835 组进不了请求体），又报了四处低风险的，其中关系到「不误解绑」的两处我改了：已绑定列表的 total 是数字文本时也算数、用 UID 绑定时发送前也重读一次「全部达人」范围；另两处（库存是文本时发出去是数字、平台的「通过」若是个词每次都提示）记在交接里。

**没验、以及为什么**：真实平台一个请求都没发过——两个写的体、十来个读的应答（getPromotionData、allKolCosLimit、check/user、getStrategyKolList、策略抽屉、req_scene 10007 的筛选；get_channel_config、verify_channel_sku_price、list_channel_product、preview_channel_product、authors/*）都没在线上见过；check/user 和价格校验这两个只读的 POST 有没有副作用不知道；指定达人策略对达人是否可见、何时生效、平台怎么处理样品规则没设或协议没签的商品不知道；新渠道品的初始状态、链接在审核通过前能否用、`__token` / `_lid` / 页面头是否被要求不知道。**零风险的第一步**：在页面上手动走一遍，开着 `capture --block` 只拦这两个写（百应 `/pc/api/strategy/create`；抖店的创建页可以 `capture --block-writes`），看真实的请求体和读的应答。**第一次真实写入**要先书面约定对象、允许的变化和复原，再要用户当轮的「允许」：百应——一个测试商品、一个用户批准的达人、固定佣金，复原只能在页面策略抽屉里删；抖店——一个在售主商品、全部跟随主品、**开始时间在将来**的固定期间（不会卖出），先不绑达人，读回后下架、删除；页面自己的提醒照旧适用（主商品仍可能在商城里展示和售卖）。

**数**：**393 条平台命令（262 读、131 写）：千川 112、罗盘 114、抖店 71、百应 96**。整套离线测试在集成后的干净导出上 **11500 条（11499 通过、0 失败、1 跳过，531 个测试文件）**＝ main `9ffac4b` 的 11241 ＋ 百应 74 ＋ 抖店 185；十一种时钟的整套日期扫描这一轮没有跑（新测试各自在十一种 / 四种时钟下跑过）。分支 `by-strategy-orient`、`fxg-channel-goods` 并入本地 main；**没有推送**（推送要用户当轮同意）。

## 六十七、抖店渠道品的第一次真实运行，和工具能删指定达人策略（2026-10-20 下午；真实平台；业务写 3 个，全在工具自建的渠道品上；百应还没有真实写）

**用户的话**（第六十六节之后）：「2允许，3同意」——2 是第一次真实写入（百应：一个测试商品、一个用户批准的达人、固定佣金；抖店：一个在售主商品，生效期设成将来才开始，读回后下架、删除），3 是让工具也能删指定达人策略。

**第 3 项（离线，已并入 main）**：`buyin promotion-strategy-close`、`-recover`、`-delete` 加开关 `--designated`：不加照旧拒绝指定达人策略（拒绝的话里点出这个开关），加了就按行上平台给的操作去做，预览里写页面自己说的后果（关闭次日 0 点生效并通知达人、删除后合作达人信息不可再看）；改佣金的两条命令没有这个开关。`promotion-strategy-create-designated` 的帮助、头注释与结果里的复原改成这三条命令加 `--designated`。

**抖店：先只读，读出三处要改的**（主商品 3848063504275865783：在售、累计销量 0、库存 100；店里没有标题含「测试」的在售商品，按「累计销量 0、有库存」从 822 个候选里取第一个）：
1. 渠道品配置的第一个真实应答里 `freight_id` 是 `"0"`——这个主商品用「包邮」模板，配置的模板列表就写着 `{label: 包邮, value: "0"}`；读取器把它当成不合格的 ID 停了下来（只读了 3 个请求，什么都没写）。改成接受 `"0"` / `0`，原样放进请求体。
2. 同一张主图两次读给了不同的 CDN 主机（`p9-aio` 与 `p3-aio` …`.ecombdimg.com`）：创建前的「发送前再读一次」按请求体比对，只去掉了查询串，没去掉主机——**每次都会误判主商品变了、什么都不发**。改成按图片地址的路径比对（文件名里有哈希，换图路径一定变）。
3. 价格校验真实的「通过」是词 `pass`：加进已知的词，不再每次提示；没见过的词仍提示。
三处各有测试与变异（V08、G16；V07、G14 重新锚定），抖店测试与 78 个变异全部通过。

**约定**（写在发任何写请求之前，原文在证据目录 `live-2026-10-20/AGREEMENT-fxg-channel-goods.md`）：建一个达人带货渠道品，价格、库存、标题、主图、详情、运费都跟随主品，不绑达人，生效期 2026-11-20 10:00 至 11-21 10:00（一个月后才开始）；读回后下架、删除；业务写最多 3 个，结果不明就停。

**执行**（分支 `fxg-cg-live` 的代码）：

| 步 | 命令 | 判词 | 业务写 |
|---|---|---|---|
| 1 | `channel-goods-create … --sale-channel kol --start … --end … --execute` | `VERIFIED_SUCCESS`：渠道品 3386706827959589；列表行与详情（SKU 3384788909517093、价格与主品一致）读回相符；结果给出达人专属链接（`haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=<主商品>&origin_type=604&channel_id=<渠道品>&channel_type=4`）与主品链接 | 1 |
| 2 | `channel-goods-status … --to offline --execute` | `NO_CHANGE_NEEDED`：刚建好就读作已下架 | 0 |
| 3 | `channel-goods-delete … --execute` | 挡下、没发：平台在行上把「删除」标为 hidden（审核中） | 0 |
| — | 再读列表（约一分钟后） | 审核已过：售卖中、`check_status` 3；给「下架」、「删除」仍 hidden | 0 |
| 2′ | `channel-goods-status … --to offline --execute` | `VERIFIED_SUCCESS`（售卖中 → 已下架） | 1 |
| 3′ | `channel-goods-delete … --execute` | `VERIFIED_SUCCESS`：一次完整的列表应答里没有这一行（总数 0） | 1 |

店里另外 33 个渠道品总数不变、前几行逐条相同。**要记住的平台行为**：新渠道品刚建好读作「已下架 + 新版本审核中」，既不给上架也不给删除；约一分钟后审核通过变成「售卖中」，给下架；**删除只在下架之后给**。创建命令给出的复原步骤已按这个顺序改写（等审核、下架、删除）。渠道品列表对没有渠道品的主商品答总数 0、读取完整（删除的读回能用）。生效期之前的「售卖中」不会成交（期间未到，也没有绑达人）。

**没验**：带价格 / 库存的创建（这次都跟随主品）、专属达人带货、绑定达人（要先有一个对该商品有生效佣金策略的达人——百应的指定达人佣金那一步）。**百应**：只读确认了账户是分层创建页（`is_multi_level` 真）、开通双佣金、每次至多 200 个达人；已推广商品里没有标题含「测试」的，同一个主商品在百应是推广中、只有一条 5% 的全部达人公开佣金、近 7 天零订单；**真实写要用户给出达人 UID**，还没做。

## 六十八、百应指定达人佣金的第一次真实写入（2026-10-21 上午；真实平台；业务写 1 个，删除要等策略今晚结束后）

**用户的话**：问「能阅读以前的达人 id 吗，或者旧计划的 id」，读完之后「按你的建议来」——达人用店里合作最多的那位，固定佣金 6%，结束时间设在当晚。

**先只读找达人**（UID 与昵称只在证据目录和终端里，不进仓库）：旧的专属计划、定向计划列表都是空的（账户在新版推广模型上）；已推广商品全表里 20 个商品带指定达人策略，读它们的策略抽屉和每条指定达人策略的达人名单（`getStrategyKolList`，第一次真实读取），25 条策略一共 8 位达人，都在抖音平台、都在生效中。**看到的形状**：名单 `data` 是 `{ kol_info: { uid（明文数字）, u_name, img_url, level, add_time, source, app_id, del_time（在名单里的是 3000-01-01 00:00:00）, now_time, encrypt_uid, kol_source, operations } }` 的列表，`total` 在外层——和规格一致，读回能核对 UID。**生效中的指定达人策略平台只给「关闭」「编辑」，不给「删除」**（关闭次日 0 点生效并通知达人），所以测试策略的结束时间设在当晚，让它自己结束。

**读出两处要改的**（都改了，有测试）：
1. 已推广商品整表读取在 33 行（全是 status 3「策略关闭」、没有任何策略的行）上停下：这些行没有 `cos_info.cos_ratio_types` 和 `all_cos_ratio_data`，别的都不缺；行检查加「可缺省的列表」，两者用它（出现了仍须是列表）；整表 922 行读取完整。
2. 预览在 getPromotionData 上停下：真实的商品行没有 `need_show_subsidy_agreement`（不需要签协议的商品）；页面按真假读它（`some(e => e?.need_show_subsidy_agreement)`），缺省就是不需要；出现了仍须是真或假。

**约定**（写在发任何写请求之前，原文在证据目录 `live-2026-10-20/AGREEMENT-buyin-designated.md`）：商品 3848063504275865783（推广中，只有一条 5% 的全部达人公开佣金，近 7 天 0 单）、一位店里已有 10 条指定达人策略的合作达人（抖音火山）、固定 6%、结束 2026-10-21 23:59:59；结束后用 `promotion-strategy-delete --designated` 删；业务写 2 个；预览里达人不可加、提醒说会移动达人、要签协议或有挡下的项就不写。

**执行**：
- 预览（发了页面「开始识别」的 check/user）：达人**可添加**、没有「策略变更提醒」、没有错误；不要签协议；样品规则已设；店铺在低佣金生效期、最低 5%，6% 合规；请求体是层级页的构造器 `h`（`user_info` 一项、`cos_ratio` 带 `ladder_bar: 0`、`end_time` 当晚）。
- `--execute`：平台受理（1 个业务写），写完立刻读策略抽屉仍只有原来那条 → 判词 **`ACCEPTED_UNVERIFIED`**。约一分钟后独立读回：抽屉多了策略 **7698927156855832893**（指定达人、生效中、固定 6%、2026-10-21 09:29:25 至 23:59:59），达人名单恰好是请求的那一位（app_id 1128、kol_source 1、加入时间 09:29:25）——平台做到了要求的状态，是列表滞后。**这条带结束时间的策略平台只给「编辑」**，连「关闭」也不给。
- 由此改了读回：策略抽屉读全了还看不到新策略时，隔 3、6、10、15 秒只重读这些商品（只读，写不再发），有测试（第三次读到 → `VERIFIED_SUCCESS`；一直没有 → 等满四次 `ACCEPTED_UNVERIFIED`；立刻就有 → 不等），变异 R20。

**还没做**：删除（第 2 步）要等策略 2026-10-21 23:59:59 结束（页面说已结束的可删）：`buyin promotion-strategy-delete --product 3848063504275865783 --id 7698927156855832893 --designated --execute`。**不知道的**：达人是否收到了新策略的通知；结束后平台是否给「删除」。

## 六十九、整条链路：百应指定达人佣金之后，抖店渠道品绑定这位达人（2026-10-21 上午；真实平台；业务写 5 个，全在工具自建的渠道品上，渠道品已删）

**用户的话**：「允许，做」——我提议的整链测试（趁第六十八节的指定达人策略今天有效，测还没跑过的「绑定达人」），以及「编辑指定达人策略」的开发（另做，离线）。

**约定**（写在发任何写请求之前，原文在证据目录 `live-2026-10-20/AGREEMENT-e2e-bind.md`）：商品 3848063504275865783 建达人带货渠道品（全部跟随主品，期间 2026-11-20 10:00 至 11-21 10:00）、绑定第六十八节那位达人、读出链接、解绑、下架、删除；业务写最多 5 个；平台说绑定会牵动别的东西就停。

| 步 | 命令 | 判词 | 业务写 |
|---|---|---|---|
| 1 | `channel-goods-create … --sale-channel kol --start … --end … --execute` | `VERIFIED_SUCCESS`：渠道品 3386943692734501，先「已下架 + 新版本审核中」 | 1 |
| 2 | `channel-goods-bind … --uid <那位达人>`（预览）→ `--execute` | 预览：authors/detail 读作 isSpecial false、isCreated true、**scope 2**、channels 0（不是全部达人，不需要 `--leave-all-creators`），byIds 通过，请求体是页面的 block T；渠道品还在审核中，行上的 edit 是 disable（只提示，页面创建流程的绑定步骤不看它）。执行：`VERIFIED_SUCCESS`（已绑定名单里有她） | 1 |
| 3 | `channel-goods-list`（读） | 审核已过（售卖中、check_status 3），读出达人专属链接（`…detail/index.html?id=<主商品>&origin_type=604&channel_id=<渠道品>&channel_type=4`） | 0 |
| 4 | `channel-goods-bind … --remove-uid <那位达人> --execute` | `VERIFIED_SUCCESS`（名单里不再有她）；解绑之后 authors/detail 的 isCreated 读作 false | 1 |
| 5 | `channel-goods-status … --to offline --execute` | `VERIFIED_SUCCESS`（售卖中 → 已下架） | 1 |
| 6 | `channel-goods-delete … --execute` | `VERIFIED_SUCCESS`（这个主商品的列表总数 0、读取完整） | 1 |

**店里的其他渠道品**：删除后马上用 `--limit 1` 读，列表答的总数是 34（比之前多 1）；随即完整读一遍是 33 个、读取完整，两次测试建的渠道品都不在——是删除后列表总数滞后，其他渠道品没变。**要记住的**：绑定在渠道品审核中就可以做（页面的创建流程也是建完就绑）；达人对这个商品有生效中的指定达人佣金时绑定被受理（没有反例：没有佣金策略的达人被拒的样子仍没见过）。

**还没验**：没有佣金策略的达人被平台拒绝时 `data.failed` / `reasons` / `urls` 的样子；专属达人带货的绑定（只收一位）；全部达人；联盟专属计划下的 block w。

## 七十、编辑指定达人策略：加 / 删达人、改佣金与结束时间（2026-10-21；只有离线验证，没有向平台发过任何请求）

**用户的话**：第六十九节之前问「还要测什么、还有什么功能漏洞」，我列出的缺口里第一条是「已有的指定达人策略不能加删达人、不能改佣金（只能另建一条，`promotion-strategy-cos-ratio` 拒发指定达人策略）」，用户答「允许，做」。

**新写命令 `buyin promotion-strategy-edit-designated`**（BY-04.31）：层级创建页的编辑模式（StrategyEdit，`POST /pc/api/strategy/edit`，构造器 `g` = 模块 161264 的导出 Yr）。`--product` + `--id` 指一条指定达人策略（行上平台要给「编辑」：真实平台上生效中的指定达人策略只给关闭 / 编辑、带结束时间的只给编辑），`--add-uid`（`--platform`）、`--remove-uid`、`--to` / `--ad-requirement` / `--end` 改佣金与结束时间，`--agreement` 书面约定。发送前读导航、策略抽屉、达人名单（读不全不发）、带策略 ID 的 check/user（预览也发，已说明）、getPromotionData（编辑也要看补充协议）、改佣金时读 allKolCosLimit；发送前再读一次行与名单，变了就不发；读回会等（只读，3/6/10/15 秒，等的是还读作旧值、又没有矛盾、能比对的那几项）。

**照页面代码定的规矩**（头注释里有 CITE）：阶梯策略在编辑页只能加人——不能改成或改掉阶梯、不能改阶梯的值、不能移除（体里没有 `cos_ratio_info` / `cos_ratio` / `end_time`），所以给阶梯策略加人**不可复原**、结果里不给复原协议；一次加删人数合计不超过 `strategy_single_edit_limit`（不是策略的总人数）；「提交后次日0点生效」是移除的标签，加入的达人以名单里 `add_time` 晚于名单的 `now_time` 读作排期；改某一位达人的佣金在页面上是把他移到另一条策略（`promotion-strategy-create-designated --uid` 已经能做）；双佣金改成固定时 `ad_requirement` 发 `[]`（页面如此），预览与结果说明投放内容要求会被清掉、复原协议把它带回来。本工具比页面严格的地方（都写在帮助里）：不让把达人删光；不让重新加一个移除已排期的达人；只删人的编辑里沿用的结束时间不足 3 分钟也不发。`promotion-strategy-cos-ratio` 拒发指定达人策略时指向这条命令。

**测试与审查**：`test/buyin-promo-designated-edit.test.mjs` 58 条（请求体逐字：只加、只删、加删、固定↔双佣金、改结束时间、长期、阶梯只加；页面的拒绝；check/user 失败；没有「编辑」就挡下；发送前再读冲突；各种读回判词：成功、排期的加入 / 移除、时间字段缺失、部分滞后、待生效的调价标记消失；复原往返；帮助与头注释），变异表 `tools/by-designated-edit-mutants.mjs` 133 个（132 个杀死、1 个解释过）。一轮独立审查找到四处要改的（双佣金改固定时投放内容要求被清掉且复原带不回、给阶梯策略加人却给出注定被拒的复原、时间字段缺失时把排期的加入判成功、只要看到一部分变化就不等其余的）和几处小的，都改了；复审逐条确认修好（又写了 31 个变异全被杀死），只剩两处措辞，其一我改了（不给复原协议时提示里不再说有），另一处随登记成立。

**没验**：真实平台上一次都没跑过——带策略 ID 的 check/user、编辑的请求体与应答、加入的达人何时出现在名单里、移除是排期还是立刻消失、固定佣金不带 `ladder_cos_ratio` 平台怎么处理，都没见过。**它也是今天那条测试策略的另一条退路**：把结束时间改到几分钟后，策略到点结束，就能删（要用户另外同意，因为这是一次真实的编辑写）。

**数**：**394 条平台命令（262 读、132 写）：千川 112、罗盘 114、抖店 71、百应 97**。整套离线测试在登记后的干净导出上 **11564 条（11563 通过、0 失败、1 跳过，532 个测试文件）**。分支 `by-designated-edit` 并入本地 main；没有推送。

## 七十一、编辑指定达人策略的第一次真实写入：平台拒绝把结束时间提前到当天（2026-10-21 11:06；真实平台；业务写 1 个，被拒，没有变化）

**用户的话**：清理测试策略的两种办法里选「第二点」——用新编辑命令把第六十八节测试策略的结束时间提前，到点结束后马上删（顺带第一次真实验证编辑命令）。用户还问「佣金有哪几种」（回答：指定达人三种——固定、双佣金、阶梯；公开分层只有固定和双佣金）。

**约定**（写在发任何写请求之前，原文在证据目录 `live-2026-10-20/AGREEMENT-designated-edit-end.md`）：策略 7698927156855832893 只改结束时间，23:59:59 → 11:15:00；11:15 之后读抽屉、删除；业务写 2 个；判词不明或被拒就停。

**执行**：预览的请求体只改了结束时间（`{ is_check_swap, strategy_id, cos_ratio: 6, cos_ratio_info: { ad_requirement: [], cos_ratio_type: 1, cos_ratio: 6, ladder_bar: 0, ladder_cos_ratio: 0 }, add_users: [], del_users: [], end_time: "2026-10-21 11:15:00" }`），没有挡下的项。`--execute`：平台**拒绝**，`code -5154`「当前策略的结束时间需晚于次日零点」；读回（会等的读回读了 5 次）策略没变、仍到 23:59:59；判词 `FAILED`，没有重试。按约定停下，删除仍等策略今晚自己结束。

**学到的平台规矩**：新建指定达人策略可以设当天结束（第六十八节建的就是当天 23:59:59），**编辑时结束时间必须晚于次日 0 点**——而且编辑的请求体总带着结束时间，所以一条当天结束的策略任何编辑都会被拒，只能等它结束。命令已照此改：给出的或沿用的结束时间不晚于北京时间次日 0 点，发送前就挡下、引用平台原话（测试：给出的、恰好 0 点、沿用的、晚一秒；变异 N01、N02）；页面「3 分钟」规则的两条测试改在接近午夜的时钟下跑。**第一次见到的真实应答**：编辑请求体被平台按请求体本身判了（拒绝的原因说的是业务规则，不是格式），说明 StrategyEdit 的这个体形状平台认得。

**仍待**：2026-10-21 23:59:59 之后 `buyin promotion-strategy-delete --product 3848063504275865783 --id 7698927156855832893 --designated --execute`。

## 七十二、固定佣金的两项真实测试：公开佣金改价、编辑指定达人策略改价（2026-10-21 下午；真实平台；业务写 4 个）

**用户的话**：「选固定」（实际只用固定佣金，双佣金和阶梯不再做真实测试）；问今天的测试策略能不能删、全部达人 5% 是谁加的、能不能自己加或只用指定达人，然后「允许」（理解为两项测试；关闭自动推广是店铺经营设置，没点名，不做）。**查到的**：那条全部达人 5% 的来源是 7——页面枚举里的 AutoLaunchCreate（自动推广创建），商品 10-13 20:54:34 上架、10 秒后出现，店铺的「自动推广」开着；我们建的指定达人策略来源是 1（ShopCreate）。

**约定**（写在发任何写请求之前，原文在证据目录 `live-2026-10-20/AGREEMENT-fixed-commission-tests.md`）：A 把商品 3848063504275865783 的公开佣金 5% → 6% → 5%；B 在另一个从没卖出过的已推广商品 3844337536403112076 上建一条给同一位达人的指定达人策略（固定 6%，到 2026-10-22 23:59:59），再用编辑命令改成 7%；业务写 4 个。

| 步 | 命令 | 判词 | 说明 |
|---|---|---|---|
| A1 | `promotion-cos-ratio --id 3848063504275865783 --to 6 --execute` | `ACCEPTED_UNVERIFIED` | 写完立刻读主表仍是 5；之后 20 秒内三次重读都是 6（主表与抽屉）——表滞后 |
| A2 | `promotion-cos-ratio … --to 5 --execute` | `ACCEPTED_UNVERIFIED`（预期） | 降价次日 0 点生效：主表行 `cos_info.edit_cos` 与抽屉那条的 `edit_cos_text` 都读作 **"5%"**（第一次见到待生效标记的样子），值仍是 6 |
| B1 | `promotion-strategy-create-designated --id 3844337536403112076 --uid <那位达人> --to 6 --end "2026-10-22 23:59:59" --execute` | `VERIFIED_SUCCESS` | 预览：可添加、没有移动提醒；策略 7699017176518394127（会等的读回用上了） |
| B2 | `promotion-strategy-edit-designated --product 3844337536403112076 --id 7699017176518394127 --to 7 --execute` | `VERIFIED_SUCCESS` | **编辑命令第一次真实改佣金**：体只改佣金（`cos_ratio: 7` 与 `cos_ratio_info`，`end_time` 照旧、`add_users` / `del_users` 空），抽屉读回 7%，达人名单与结束时间不变 |

**要记住的平台行为**：到明天才结束的指定达人策略，行上给「关闭」与「编辑」；当天结束的只给「编辑」（第七十一节）。公开佣金涨价立即生效但主表要过十几秒才显示，降价排在次日 0 点、行上带待生效标记。**由此改了**：`promotion-cos-ratio` 的读回会等——涨价还没显示就隔 3、6、10、15 秒再读（只读，写不再发）；降价、带待生效标记的行不等（共用的 `runPromotionWrite` 多了可选的 `settled`；测试：第三次读到 → 成功、一直不显示 → 等满四次、降价与标记 → 不等、立即显示 → 不等）。

**待清理**：A2 的降价今晚 0 点生效（明天读回确认 5%）；第六十八节的策略 7698927156855832893 今晚结束、明天删；B1 的策略 7699017176518394127 明晚 23:59:59 结束、后天删（都用 `promotion-strategy-delete --designated`）。

## 七十三、渠道品改价与增库存的真实测试（2026-10-21 傍晚；真实平台；业务写 3 个，渠道品已删，主商品库存复原）

**用户的话**：问「约定的功能都实现了吗」——都实现了，主线真实跑通，可调参数里抖店「渠道品价格」「增库存」还没真实测过；用户「允许」（理解为这一项；百应「按商品分别设置」当时说的是「如果你会用」，用户没确认，不测）。

**写之前看到的**：主商品 3848063504275865783 的库存是 **97**（前一天读到 100），可分配 97、库存管理里已占用 0；累计销量 0、百应近 7 天 0 单、最近 100 个订单里没有它，商品资料没改过——3 件的去向这些读查不出（可能是店里改了库存或发了样品），**不是本工具的写**：此前两次测试的渠道品都是共享库存。记下给用户确认。

**约定**（原文在证据目录 `live-2026-10-20/AGREEMENT-channel-price-stock.md`）：建达人带货渠道品，渠道价 380 元（38000 分，高于主品原价，不破价），增 5 件（不共享），期间一个月后；读回后下架、删除；确认主商品可分配库存回到 97；业务写 3 个。

| 步 | 判词 | 说明 |
|---|---|---|
| 预览 | — | 价格校验答 `pass`；请求体 `sku_channel: [{ sku_id, price: 38000, stock_num: 0, code, incremental_stock_num: 5 }]`、`price_follow_main` 与 `share_main_stock` 都是 false |
| 建（渠道品 3387174017607973） | `ACCEPTED_UNVERIFIED` | 价格读回 38000 相符；**渠道库存读回 0**（行读作已下架 + 新版本审核中）。约一分钟后审核通过：列表行 `stock` 5、详情 `sku_channel.stock_num` 5（`on_sale_stock_num` 5、`total_stock_num` 5），主商品可分配 97 → 92 |
| 下架 | `VERIFIED_SUCCESS` | 售卖中 → 已下架 |
| 删除 | `VERIFIED_SUCCESS` | 列表总数 0；**主商品库存与可分配立刻回到 97**（两次读） |

**要记住的平台行为**：分配给渠道品的库存在审核期间读作 0，审核通过（这次不到一分钟）才显示；分配会从主商品的可分配库存里扣，删除渠道品立刻归还。**由此改了**：`channel-goods-create` 的读回在「增了库存、详情还不够、行在审核中」时隔 5、10、15、30 秒重读行与详情（只读，写不再发），等不到就在 `readBack.reviewNote` 说明是审核未过（测试与变异 R12）。

**至此用户选的抖店可调参数都真实测过**：渠道品价格、增库存、共享库存、固定生效期（长期有效与专属达人带货没测）。

**推送**：第六十六至七十三节的内容（两条链路的命令、编辑指定达人策略、真实运行与由此的修复）此前只在本地 main。按用户 2026-10-21 的「推送」，这一节所在的提交作为下一个快照推到 GitHub（快照提交的说明写着它对应的本地提交；之后有没有再推，看 GitHub 上最新提交的说明）；之后的每次推送仍要用户当轮同意。推送前另查过：主线里没有真实达人的 UID、昵称、加密 UID，没有测试商品的标题、品牌词与商家编码。

## 七十四、清理第一天：公开佣金回到 5%，第一次真实删除指定达人策略（2026-10-22 09:32；真实平台；业务写 1 个）

**用户的话**：前一天对清理安排「同意」（到时说一声就执行，不再另外确认；两步都已写进书面约定），今天「清理」。

**读回**：商品 3848063504275865783 的公开佣金 **5%**、待生效标记没了——第七十二节 A2 的降价按时在 0 点生效。第六十八节的测试策略 7698927156855832893 读作**已结束**，行上平台给「复制」「删除」（结束前只给「编辑」）。第七十二节 B1 的策略 7699017176518394127 读作生效中 7%、到今晚 23:59:59，**只给「编辑」**（结束日到了当天就只剩编辑，前一天它还给关闭和编辑）。

**删除**：`promotion-strategy-delete --product 3848063504275865783 --id 7698927156855832893 --designated --execute`——预览：已结束的指定达人策略、平台给删除、预览里写页面对删除的说法；请求体 `{ strategy_ids: "7698927156855832893" }`。平台受理（1 个业务写），写完立刻读抽屉仍列着它 → 判词 `ACCEPTED_UNVERIFIED`；15、30、45 秒后的三次完整读取都只剩全部达人那一条——**删掉了**，又是抽屉滞后。这是 `--designated` 删除第一次在真实平台上跑通。

**由此改了**：`promotion-strategy-delete` 的读回会等（共用的 `runStrategyWrite` 多了可选的 `settled`，删除以「从完整列表里消失」为准，隔 3、6、10、15 秒重读；只读，写不再发；测试：第三次读消失 → 成功、一直在 → 等满四次、立即消失 → 不等）。

**还剩**：明天删 7699017176518394127（今晚 23:59:59 结束）。另：本地 main 上另一个窗口今早加了一个交接文档提交（b5b22f5：按用户要求把去掉商品 ID 的副本放到另一个私有仓库），与本节无关。

## 七十五、达人广场「邀约带货」：新写命令 `buyin author-invite`（2026-10-26；只有离线验证，没有向平台发过任何请求）

**用户的话**：用户发来百应「达人广场」三张截图（达人列表、「本周向 LV0–LV1 的达人发起邀约带货次数上限为 0/2500」的提示、「邀约带货」抽屉），问这一块有没有接口；我答没有（FEATURE-MAP 里「招商邀约」是「未开始」，三个对外 / 扣额度的控件从来不点）。用户：「允许你补全接口，你来改，现在以我们这个项目为最中心，要接入进来」——这里的「我们这个项目」是公司的 webot（达人副驾驶的平台动作），本项目补命令，webot 接进去（webot 那边的记录在它自己的仓库）。

**先查清楚抽屉发的是什么**（证据目录里 2026-09-29 存的页面代码，离线读）：阿明表里的 `POST /api/kolSquare/invite/shopApply` **不是**这个抽屉发的。达人广场一行的「邀约带货」把行的 `author_base.uid` 当账号（`account_type` 1、应用 1128；小店的入口点 `CREATOR_SQUARE_SINGLE_INVITE` = 1）交给联系门槛：`GET /connection/pc/im/account_check`；门槛按 `popwindow_type` 决定——-1 直接、2 / 4 / 6 先弹确认（建联提醒、「本周还剩 N 次」）再继续，1 / 3 / 5 / 7 / 99 只报错；继续时 `connection_type` 是 1（ShopContactType）才打开邀约抽屉，否则打开 IM 聊天。抽屉打开时并行读上一张卡片当默认值（`GET /connection/pc/im/card/sender/msg`，失败页面吞掉）、示例文案、AB 参数（`GET /connection/pc/im/ab_param` 的 `cos_ratio`，失败抽屉打不开），自己再问一次门槛（`need_strong_template` 换成分类模板）。「添加商品」搜 `GET /connection/pc/im/promotion/list`（AB 关：`page/page_size 5/query`；AB 开：`page_size 20/query/cursor/uid`），选中的商品免费申样（`sample.apply_style` 1）的 `author_sample_status` 是 1，否则 0。「确定发送」是**一个** `POST /connection/pc/im/invite/card/send`：`{ account_id, account_type, invite_card: { content, rights: [{ right }], product_ids, product_setting: [{ product_id, author_sample_status, orient_cos_ratio_detail }], is_open_feed }, contact_info: { phone, wechat }, event_param: { client_form: "pc", …设备 ID }, entry_point }`。发完达人广场再读 `POST /connection/pc/im/chat/batch/status` 重画这一行的按钮：1「邀约带货」、2 / 3 / 4「继续沟通」、99 禁用、100「在线沟通」。表单规则：邀约信息必填、最多 150 字；专属权益四个（专属高佣 1、免费申样 2、视频素材支持 4、优质视频投放 3）；手机号 `^1[23456789]\d{9}$`、微信号 `^[a-zA-Z_-][a-zA-Z\d_-]{5,19}$`，至少一个；商品 1–5 个。

**新写命令 `buyin author-invite`**（BY-11.01，一次一位达人）：`--aweme-id`（像 `coop-crm-author-add` 一样当场按抖音号搜 `seekAuthor`，正好一行才用它的 uid）、`--product`（1–5 个）、`--content`、`--rights`、`--phone` / `--wechat`。预览读门槛、（门槛放行时）默认值的「使用平台推荐商品」开关、AB 参数、每个商品的「添加商品」搜索、达人现在的按钮；页面会拦的都拦（门槛只报错的类型、不认识的类型和 null、会打开聊天的连接类型、分类模板、按钮禁用（行上按钮的包装组件对 99 和 101 都禁用）、「添加商品」里没有或出现两次的商品、默认打开推荐商品而页面不给开关）；页面要确认的（2 / 4 / 6）印在预览里，批准这次写就是回答它。发送前再读一次门槛和按钮，变了就不发。**预览和执行绑在一起**：预览把目标的当前值印成「<按钮>（status n）; gate m」，执行带 `--expect-status n --expect-popwindow m`（webot 从它的预览带过来），计划时和发送前的复读都要相同，不同就 `STATE_CONFLICT`、什么都不发——审批人没看到的确认（门槛变成「本周还剩 N 次」）、别人在这期间发过的邀约都拦得住。只发一次。页面自己宽容的地方照页面：默认值的**读取**失败（平台拒绝、错误状态、不是 JSON）照页面吞掉、不带默认值继续（`is_open_feed` 不发），墙和登录失效照样停，读到的默认值形状不对照样停；`promotion_list` 为 null / 缺 = 空列表；AB 应答没有 data = 关；只用来显示的计数不合格就不显示。读回是按钮：发送前 1、发送后 2 / 3 / 4 才是 `VERIFIED_SUCCESS`；发送前就不是 1 的达人只能 `ACCEPTED_UNVERIFIED`。没有复原（卡片收不回）。**和页面有意不同的一处**：`event_param` 里的设备 ID（页面安全 SDK 给的 web_did / seraph_did / x_pigeon_did）发空，页面自己在 SDK 答复之前也是空的；帮助和状态说明里写明。没做：批量邀约（`BatchSendPcShangdaMessage`）、专属佣金列（要佣金用 `promotion-strategy-create-designated`）、免审申样开关、分类模板。**没证实的假设**（头注释里写明）：`seekAuthor` 给的 uid 和达人广场自己的列表（square_api）给的 token 能互换（达人库页面把 seekAuthor 的 uid 交给 square_api 的 ContactDetail，说明大概率可以）；`entry_point` 1 只在页面的 isSmallShop（商家小店）时成立。

**测试与审查**：`test/buyin-author-invite.test.mjs` 21 条（预览的读与顺序、请求体逐字与键序（原始请求体按字面比对）、AB 两种搜索、门槛的每种类型、连接类型、分类模板、按钮 99 与已在沟通、商品没有 / 两次 / 数字 ID / 没有样品、推荐商品开关五种情形、搜索不唯一、发送前复核两种、预览基线的绑定（计划时与发送前）、默认值读取失败吞掉 / 墙照样停、空商品列表、AB 无 data、显示用计数、各种应答、身份 79、改型变体全判不符、用法错误、请求构造器、帮助；引文 70 条逐字对照证据目录），变异表 `tools/author-invite-mutants.mjs` 54 个，全部杀死（第一版 42 个里漏了 2 个：同一达人两条状态、`sample_failed_reason` 形状不对的那条测试被读回失败掩盖，都补了测试）。**一轮独立审查**（只读、离线）确认了请求体、权益顺序、门槛与连接类型规则、只发一次、读回不会从「继续沟通」误判成功，找到要改的：状态 101 没拦（行上按钮的包装组件 wW 对 [99,101] 禁用，原来引的是同一模块里另一个钩子 x7 的 99）；预览和执行没绑在一起（上面的 `--expect-*`）；webot 侧没拦重复邀约（改在 webot：预览时按钮不是 1 就拦下；命令行照页面只提示）；`popwindow_type: null` 被当成 -1；几处读法比页面严（默认值读失败、空商品列表、AB 无 data、显示用计数）；原始请求体的键序没真测；以及 webot 的几处细节（命令行里的店铺手机号打码、按 UTF-16 计字数、`--names`、起草说明、联系方式格式不对要说出来）。都改了。**复审**（只读、离线，另用探针变异逐条验证）确认八处修复都对——预览基线在计划时和发送前复读两处都给 `STATE_CONFLICT`、0 个写请求；吞掉的范围只包住读取本身（墙、登录照样停，读到的答复形状不对照样停）；`_masked` 只动 `--phone=`——又找到几处小的：webot 里只有一个联系方式格式不对时被悄悄丢掉（改成预览与执行都停下说明）、默认值的外层容器照页面读成「没有默认值」、`is_passed` 页面不读（改成只显示）、吞掉范围的测试补了 HTTP 状态 / 不是 JSON / 空 200 / 登录失效、晚到的状态变化断言 `STATE_CONFLICT`、读失败的说明打码、帮助说明「漂到本身就被拦的状态时是 FAILED」。也都改了，变异表加到 54 个。

**没验**：真实平台上一次都没跑过——搜索、门槛、默认值、AB、添加商品搜索、按钮状态、发送的请求与应答都没见过；平台是否记录搜索不知道；设备 ID 为空时平台是否接受不知道。第一次真实使用先只读预览（不带 `--execute`），读出的应答形状不对就改读法；真实发送要先书面约定发给哪个抖音号、哪个商品、什么文案。

**数**：**395 条平台命令（262 读、133 写）：千川 112、罗盘 114、抖店 71、百应 98**。整套离线测试在这一轮的分支上 **11589 条（11588 通过、0 失败、1 跳过，533 个测试文件）**。分支 `author-invite` 并入本地 main；没有推送。webot 那边是分支 `dy-creator-invite`（公司仓库，本地提交，没有推送）。

## 七十六、商品列表带上主图与商品图：`fxg products` / `products-tab` 的行加 `img`、`pics`（2026-10-28；真实平台只读 1 个请求，业务写 0）

**为什么**：公司 webot 的达人副驾驶要在达人问款式时把商品图发过去，商品目录（webot 的 `--sync-products`）用的就是 `fxg products`，而行里没有图片。

**线上看到的**（2026-10-28，页面传输，`fxg products --page-size 1 --max-pages 1 --raw`，在售第一页一行，只读）：原始行 191 个字段里，`img` 是主图地址，`pics` 是商品图的地址列表（第一张就是 `img`）；地址在店铺的图片 CDN 上（`https://p3-aio.ecombdimg.com/obj/ecom-shop-material/…`、`p9-aio…`），不带会话直接 GET 得 200、`image/jpeg`、1440 × 1440。原始应答只在内存和会话临时目录里看过，看完删掉，没有进仓库。

**改了什么**：`productRow`（`fxg products` 与 `fxg products-tab` 共用）多两个字段 `img`（没有时 null）和 `pics`（不是列表时 null），原样照抄，不改地址、不下载。请求不变。

**测试**：`test/fxg-products-tab.test.mjs` 的逐字段断言加上这两项，另加一条：带图的行照抄、没有 `img` 和 `pics` 不是列表的行是 null。

**没验**：HTTP 传输下的这两个字段（第九节的对账是 14 个字段的时候做的）；`pics` 的顺序是否就是商品详情页的顺序；已下架、封禁中页签的行有没有图（只看了在售的一行）。

## 八十、渠道品标题前缀：`fxg channel-goods-create --title-prefix`；第一次真实建专属达人带货渠道品并绑定达人（2026-11-09；真实平台；业务写 16 个：8 个渠道品、8 次绑定，都留在店里给达人用）

**用户的话**：两位达人要「专属链接 + 前缀（某某专属）」，用户「a和b都做，命令行没有的就开发补充完整」（A 是百应指定达人佣金，已有命令；B 是抖店专属渠道品，缺前缀）；分库存选「每色 100 件（店里习惯）」。

**先读店里现有的做法**（`fxg channel-goods-list --raw`，只读 1 次）：59 个渠道品里 41 个是专属达人带货、库存不共享、各绑一位达人、带「【某某专属】」前缀；渠道价是日常价 9 折取整到元；库存多为每色 99–100 件。这次照这个做。

**页面代码**（证据目录 `bundles-2026-10-20-channel-goods`，没有新取）：标题前缀是单独一栏，上限 `title_rule.name_prefix_max_length`，配置没给时是模块 28435 的 `zR`＝12；计数和标题同一个函数（`\p{sc=Han}` 算 2，「【】」这类标点算 1）；标题自己的 60 只算平台固定前缀和标题，不算它；请求体里是 `name_prefix`（页面的 `_B` 原样带上）。引文三条在 `channel-goods-common.mjs`。

**命令改动**（分支 `channel-goods-title-prefix`，提交 `162c888`）：`--title-prefix`（约定文件的 `titlePrefix`）原样进 `name_prefix`，不给时照旧发空；超过上限是挡下项；配置要求必填时只挡没给的；两头有空格、控制字符、不是文字是用法错误；读回在给了前缀时核对行上的 `name_prefix`（不对或没有：`ACCEPTED_UNVERIFIED`）。测试 7 条、变异 7 个（G11 改写，G17、G18、V09、R13、B12、H13 新加），全部被抓住。

**执行**（这个分支的代码；每步在 `~/.claude-relay/platform/cli.lock` 下）：8 个主商品各一次 `channel-goods-create --agreement … --execute`（专属达人带货、长期有效、每个 SKU 设渠道价和增库存），全部 `VERIFIED_SUCCESS`；读回第一次就是「售卖中」（10-20 那次刚建好读作「已下架 + 新版本审核中」，这次没见到审核中）。之后各一次 `channel-goods-bind --uid <那位达人> --execute`：**专属达人带货的绑定第一次真实跑**，走页面的块 T（`isSpecial` true、`is_new` false、只加一位），8 次全部 `VERIFIED_SUCCESS`（读回名单里有她）。达人在百应已有这几款的指定达人佣金（同日先建）。价格校验对低于主品的渠道价答 `pass`，`exist_price_lower_than_main` 为真（页面另有软提示，文案来自远程配置，这里不读）。

| 主商品 | 渠道品 | SKU 数 | 判词（建 / 绑） |
|---|---|---|---|
| 3843021700182704552 | 3391943771578917 | 2 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3848062413446447344 | 3391959362440485 | 1 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3843033552354672978 | 3392005676136997 | 5 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3843000420909842714 | 3392041070888485 | 10 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3824675124590805229 | 3392005757275429 | 6 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3843034430541267132 | 3391924958479909 | 13 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3843024897794244740 | 3392005689590565 | 4 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |
| 3844281455102525801 | 3391925079503909 | 2 | `VERIFIED_SUCCESS` / `VERIFIED_SUCCESS` |

可分配库存不到 100 的 SKU（一款针织帽的 13 色，每色 9–32）按可分配数全分。

**没验**：达人那边从链接加进橱窗 / 直播间；前缀被平台审核拒绝时的样子；`name_prefix_required` 为真的配置（店里没见到）。

**数**：命令数不变（这个仓库 395 条；开发仓库 397 条）。

> 这一节和下一节（第八十一节）的编号跟着开发仓库：开发仓库的第七十七至七十九节（百应邀约卡专属佣金、达人广场筛选、精选联盟私信）还没推到这里。

## 八十一、修改渠道品：新写命令 `fxg channel-goods-update`（编辑库存的增 / 减与清空、编辑价格、编辑标题前缀；2026-11-09；真实平台只读：详情 2 次、配置 1 次、价格校验 3 次，另一次真实预览；业务写 0）

**用户的话**：第八十节按「每色 100 件」分了库存以后问「分好后还能修改吗，比如 100 改成五十」，答「补，是为了以后如果要修改能修改，现在先不管」——只开发，不改现有的渠道品。

**页面代码**（证据目录 `bundles-2026-10-20-channel-goods`，没有新取）：渠道商品管理列表每行的三个快捷编辑（库存、价格、标题，行的操作 `edit` 为 enable 时才画出编辑图标）都走 `POST /product/tproduct/partial_update_channel_product`（模块 45270 的 `Tu`）。库存弹窗的请求体 `b(n,1)`：`{ product_id, channel_id, channel_type, share_main_stock, sku_channel: [{ sku_id, incremental_stock_num }]（渠道品的每个 SKU，没改的是 0，减是负数）, incremental_stock_mode: true }`；「清空库存」按钮：`{ …, share_main_stock: false, incremental_stock_mode: false, sku_channel: [{ sku_id, stock_num: 0 }] }`（共享库存的渠道品没有这个按钮）；价格弹窗 `b(n,2)`：`{ …, price_follow_main, sku_channel: [{ sku_id, price }] }`；标题弹窗：`{ product_id, channel_id, channel_type, name, name_prefix, platform_prefix }`。保存前页面跑价格校验（库存和价格弹窗都跑；「低于主品价」与「同款信息」两项关掉），库存弹窗还有「达人可能正在带货使用」和「库存为 0」两个提醒；库存字段的规则：减完不能小于 0，增不能超过主商品还能分的数。页面写着改库存不用审核、改标题要审核。引文 8 条在 `channel-goods-update.mjs`。

**命令**（分支 `channel-goods-update`）：`--stock-to <n>`（改成 n：按差额增 / 减）、`--stock-add <n>`、`--stock-reduce <n>`、`--clear-stock`、`--price <元>`、`--title-prefix <前缀>`（"" 去掉），一次一种；`--sku-id` 选 SKU（默认渠道品的全部 SKU；清空和标题不带）；`--accept-price-warning`。前置读：列表行（`edit` 必须 enable）、主商品配置、编辑弹窗读的详情（不带 `preview_online`：最新版本；每个 SKU 的渠道库存、渠道价、`sku_main.remain_assignable_stock`）。挡下项：页面的库存规则、共享库存的渠道品改库存、价格校验 `block`（`warn` 要 `--accept-price-warning`）、前缀超长；已经是这样的 `NO_CHANGE_NEEDED`；发送前再读三样，要发的有变化（比如卖出一件）是 `STATE_CONFLICT`；只发一次；读回详情，所选 SKU 的库存 / 价格 / 前缀都对才 `VERIFIED_SUCCESS`。结果的 `wayBack` 给出改回去的命令行。

**真实只读**：先用 `dy api` 读了第八十节建的一个渠道品的详情（编辑弹窗的读法和预览页的读法各一次，部分都在：`channel_id` 是数、`channel_config` 3、`status` 2、`sku_main.remain_assignable_stock` 28 等）；再用新命令对它预览「每色改成 50」：读全对上，请求体如上。**第一次预览发现一个错**：库存改动的价格校验里把库存数（100 → 50）当成价格发了，平台答 `warn`「本次修改的价格低于此前价格60%…」；用正确的价格（原价 = 目标价 = 现在的渠道价）手工问两次（带 / 不带原价）都答 `pass`。改了以后再预览：价格校验 `pass`，没有挡下项，只有页面自己的「当前渠道品达人可能正在带货使用…」提醒；业务写 0。

**测试**：`test/fxg-channel-goods-update.test.mjs` 13 条（预览的读与请求体、只改一个 SKU、增 / 减与页面规则、运行与读回、卖出一件、平台不改、被拒、已经是这样、发送前的冲突、清空库存、改价与价格校验的四种判词、改前缀、`edit` 不可用 / 找不到 / SKU 不属于它、用法错误、详情读取器、帮助）；价格校验的请求体在库存改动里用价格（防止上面那个错再出现）。假平台加了详情的编辑部分和 `partial_update_channel_product`。引文测试、身份前置测试都加了这条命令。

**没验**：真实写（用户说先不改）；改价是否要审核；改标题审核的过程；`price_follow_main` 为真的渠道品改价（命令要求给全部 SKU）。

**数**（这个仓库）：**396 条平台命令（262 读、134 写）：千川 112、罗盘 114、抖店 72、百应 98**。开发仓库里是 398 条（还有没推过来的百应命令）。
## 八十三、推直播间：素材追投四条新命令（`heat-start` / `heat-tasks` / `heat-stop` / `heat-bid`）、直播计划的一键起量、建直播计划前的建议读（2026-11-25；真实平台只读；业务写 0）

**起因**：运营 2026-11-25 说，两天内要按合作方投手给的打法投一场直播专场——一条高 ROI 目标的全域「推直播间」计划，开播后不断新建小额的素材追投（控成本追投按成交出价、带达人 / 性别 / 年龄定向；放量追投小预算、拉长时长），花了二三十元不出单的就结束重建，一场三四十条——要工具能做这些，而且不想先在页面里手动建一条来抓包。此前工具对「推直播间」只有读计划列表和建计划两条命令，都没在线上跑过；素材追投和直播的一键调速没有命令。

**证据从哪来**：没有抓包（账户从没有过推直播间计划，追投的弹窗只在投放中的计划上能开）。全部来自页面自己的前端代码，2026-11-25 从公开 CDN 取下当天页面加载的脚本：计划表应用 uni-pmc（179 个）、计划详情「调控」页签的 28 个异步块 `async/AdDetailTabs~*`、创建页应用 uni-creation（122 个）。这一批放在仓库外 `~/.douyin-engineering/evidence-2026-11-25/`（`bundles/`、读法记录 `notes/A`–`F`、当天真实只读的结果 `live/`）——没有放进 `~/Desktop/douyin-engineering-evidence/`，因为那天这个目录在 VSCode 会话里读不了（见本节末）。代码里的引用都是「uni-pmc as served 2026-11-25」的 `<文件> @<字符偏移>`。请求的证据等级是 **B**（页面代码，线上未见）；只有任务列表的列配置读是 **A**（当天真实读到一次）。

**命令与请求**（账户都只在 query；写命令照旧只走页面传输、预览不写、只发一次不重试、读回再判）：

| 命令 | 请求 |
|---|---|
| `qianchuan heat-start`（写，**花钱**） | 计划表「调控工具 → 素材/人群追投 → 创建」：`POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task`。放量追投：`{ MarGoal: 2, PrimaryAID, Scene: 2, SmartBidType: 7, <素材>, Budget, Duration, Name }`；控成本追投 + 直播间成交：`{ …, SmartBidType: 0, <素材>, ExternalAction: 169, DeepExternalAction: 0, Budget, Bid, Name, [Audience] }`。素材：直播间画面 `AggregateCids: [行的 aggregateCid]`，或视频 `Mids` + `VideoLegoMids`（同一组 materialId，最多 20）。金额 × 100000，时长小时 × 3600。定向人群（性别、年龄段、抖音达人粉丝按账号 / 类目 + 行为 + 天数、排除本号粉丝）只在控成本追投、且账户开关 `roi2_live_add_assist_audience` 为真时可给。`--goal roi` 没做（拒绝） |
| `qianchuan heat-tasks`（读） | 计划详情「调控」页签、素材追投：先读列配置 `POST /ad/api/data/v1/common/getUserConfAndDataSet { ModuleId: "7396885770868359178" }`（数据集键与指标名），再 `POST /ad/api/pmc/v1/uni-promotion/ad/list-required`，体 `{ UseNewChain: true, Params: { SophonxDataSetKey, AdFilter: { MarGoal: 2, [筛选], DataTimeRange, AssistTaskFilter: { PrimaryAID, AssistTaskScene: 2 } }, OrderBy, PageParams, Metrics, ListAdsModules: [10, 31, 9, 30, 7, 36, 44], [HavingFilter] } }`（请求层的 origin 通道：体里另有 `_origin_ajax_` 与 `aavid`）。每条任务：状态、追投方式、预算、出价、起止时间、素材，和**当天**的数字（消耗、成交订单数、成交金额、支付 ROI、成交订单成本、展示、点击；取自 `adStatsMap[id].metrics.<camelCase>`） |
| `qianchuan heat-stop`（写，**不可恢复**） | 「结束调控」：一条任务发行对话框的 `POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 6 }`；2–10 条发批量栏「停止」的 `{ OptType: 6, Objects: [{ type: 1, objectID }, …] }` |
| `qianchuan heat-bid`（写） | 任务列表行内「出价」：`POST /ad/api/promotion/v1/batch_update_bid { updateBidInfos: [{ id, value: 元 × 100000 }] }` |
| `qianchuan boost-start` 接受推直播间计划 | 「一键调速」的起量模式：`{ MarGoal: 2, PrimaryAID, Scene: 1, InterfereType: 1, ExternalAction: 169 \| 492, DeepExternalAction: 0, Budget, Duration, Name }`，新选项 `--target buy\|popularity`（起量探索目标）。一键控量（另一个端点）不做；`boost-stop` / `boost-tasks` 说明了直播计划的情形 |
| `qianchuan plan-create-uni-live` 写前多两个读 | 创建页自己的两个建议读：`GET /ad/api/creation/v1/uni_prom/get-suggested-budget` 与 `POST /ad/api/creation/v1/roi2-goal/batch-get-suggestion`。ROI 目标高于平台给的 `roi2UpperBound`、预算在平台给的范围之外：按页面的原话拦下；高于建议值：警告。会话是从百应进来的（orderChannel 不是 Local）：拦。合作达人-直播的抖音号：响亮警告（页面可能多发两个空的屏蔽素材键，代码定不下来）。**发出的创建体一个字节没变**（原有的逐字对照测试没改） |

**页面的规矩，命令照做的几条**：控成本追投的预算是**日预算**、没有时长——任务不结束，开播的每一天都接着花（预览和帮助里写明）；放量追投是总预算 + 时长（0.5–24 小时，步长 0.5）。预算至少 100 元；账户开关 `live_r2_assist_task_material_heat_quota` 为真时预算不得低于 5 倍出价（页面用浮点算，命令照页面的算式）。建追投前读计划行的 `assistTaskInfoMap["2"]`（list-required 之后的 list-optional，页面的单元格读的就是它）：`showStatus` 2 或「创建」不可见 / 不可点就拦，带平台的原因；页面只在控成本视图里要这个模块，所以**放量的主计划建不了素材追投**（页面也不给「创建」）。页面的结束对话框在请求被拒时照样弹「操作成功」，行内改出价只看 `status_code`：命令两处都逐条看 `results[].flag`。页面从创建的应答里拿不到任务 id：`heat-start` 写前读一次任务列表作基线，写后（耐心）再读，名字相同的新任务逐字段对上才判 `VERIFIED_SUCCESS`，结果里给任务 id 和 `heat-stop` 的那一行。

**真实平台只读（2026-11-25，页面传输；业务写 0）**：

1. `qianchuan aweme-accounts --goal live`：推直播间的抖音号选择器只给一个官方号；合作达人的号要先授权进来才建得了它直播间的计划。
2. `qianchuan uni-live-campaigns`：这条命令第一次真实运行，两种出价方式都答了空表——账户没有推直播间计划，行的形状仍然没见过。
3. `qianchuan account-features --raw`：与本节有关的开关——`roi2_live_add_assist_audience`、`live_r2_assist_task_material_heat_quota`、`hitLiveNobidAllowList`、`uni_net_roi_nobid_adv`、`pureroi_full_cut_switch`、`default_open_material_type`、`overallMvpWhiteListValue` 为真；`inFrozenStarWhiteList`、`Hit24PurPayROI` 为假；`assist_pure_roi_allcut` 没有。
4. 列配置读（上表 `heat-tasks` 的第一个请求）一次：数据集键 `site_promotion_live_combine_heat`，三组 34 个指标；`heat-tasks` 用的指标名与单位取自这一次应答。
5. `qianchuan plan-create-uni-live` 预览一次（官方号、不带 `--execute`，`platformWrites` 0，退出 0）：账户事实、风控读、抖音号、orderChannel 都答了，**两个新读第一次在线上回答**——建议预算（没有给上下限）、两种 ROI 的建议值与上限，形状与命令读的一致。数值在仓库外的记录里。

**两轮独立复核**（两个复核各自从页面代码出发，不看实现者的结论）：

- **请求逐字段复核**：把七种写请求（追投三种、结束两种、改出价、直播一键起量）从页面代码重新推一遍，与命令和测试钉住的体逐键比对——**全部相同**；三条写路径都不走 origin 通道（只有列表读走）。补了页面有、命令没有的检查：直播计划的 `boost-start` 现在先读计划行（行在起量 / 控量中、`assistTaskInfoMap["1"]` 不给创建、预算高于行预算都拦）；`heat-bid` 的 5 倍规则改用页面的浮点算式。
- **误报与契约复核**：改了六处会说错话的地方——任务没有统计条目时数字是「未知」不是 0（`known: false`、`tasksWithoutStats`；要的指标缺、同时又有对不上的键则 `SCHEMA_MISMATCH`）；总数落后于行数不再让整条读失败（标 `complete: false`，行保留）；任务不在列表里的说法改成「现在读到的列表里没有（可能是别的计划的，也可能还没列出来）」；结束开关与页面一样要 `visible` 且 `editable`；一行要有自己的素材、追投方式是 0 / 7 才认作任务（否则不写）；直播 `boost-start` 读不回起量目标时不判 `VERIFIED_SUCCESS`。写入底座的一处小改动（拒绝应答的 `data` 留在 `WriteSendError.refusedData` 上，供命令报告每个视频被拒的原因；不可枚举、冻结、底座自己不读）补了底座层的测试。

**没验证的，和第一次真实执行之前要做的**：

- 没有一个写请求、也没有任务列表的应答在线上见过。第一次真实建追投之前，先在工具自己开的后台标签页里用页面驱动点一遍页面的「创建」并把写请求拦下（`capture --script --block-writes`），把页面自己的体与命令预览的体逐键比一次；合作达人抖音号的建计划同样先比。
- 任务行属于哪条计划，从应答里证明不了（应答里没有主计划字段；嵌套的 `AssistTaskFilter` 服务端是否照办没见过）：第一次真实 `heat-tasks` 的结果要和页面「调控」页签对一遍，之后才跑 `heat-stop`；工具建的任务用统一的名字前缀，只结束带前缀的。
- 仍未知：应答里有没有 `pagination.totalNum`、每页 100 是否被接受、`DataTimeRange` 会不会把当天没数据的任务排除、`valueStr` 的格式、任务行上带不带操作开关（不带时 `heat-stop` 只警告、照发行对话框的体）、结束后的状态码是否 51、创建应答的形状、平台的 ID 是文本还是数字（数字会被解析器拒掉，不会发错）。
- 追投视频的选择器没有做成读命令（它的指标列配置不在代码里）：`--videos` 的 materialId 要从页面拿，命令只用 list-optional 的 `canMaterialHeat` 逐个核对。
- 没做：一键控量、追投的暂停 / 开启 / 删除、整表编辑（`update-uni-prom-assist-task`）、ROI 目标的控成本追投。

**数**：平台请求只有上面的只读；业务写 0。这条分支上 399 条平台命令（263 读、136 写；千川 116）。离线测试：`test/qianchuan-heat-start.test.mjs` 30、`qianchuan-heat-tasks` 17、`qianchuan-heat-stop` 21、`qianchuan-heat-bid` 15、`qianchuan-boost-live` 21、`qianchuan-create-live-suggest` 16、`write-plan-refused-data` 4（七个新文件 124 条，全过）；直播计划建单的基线夹具重录了 `live/*` 十条（多两个读），`product/*`、`shop/*` 的摘要一字未变；变异检查表 `tools/qc-overall-scene-mutants.mjs` 的 B01、B03 跟着 `boost-start` 的新行改了，仍被杀死。这条分支上的整套离线测试 11694 条（11687 通过、6 失败、1 跳过，540 个测试文件；6 条失败是核对旧引用的测试读不了开发机桌面上的旧脚本库 `~/Desktop/douyin-engineering-evidence/`——当天被 macOS 隐私设置挡着，与这次改动无关，改动没有碰这些测试文件）。**在 GitHub 上的 main `4b70cbc` 之上重放（2026-11-26），推到分支 `live-heat`，等合并**（第七十七至八十二节在开发主线和别的分支上，这条分支没有）。

## 八十四、推直播间：素材追投的暂停 / 开启（`heat-switch`）与放量追投的预算、时长（`heat-edit`）；第一条真实直播计划上的只读（2026-12-02；真实平台只读；业务写 0）

**起因**：运营当天下午要投第一场达人专场。投手的打法里，短视频的控成本追投要「建好先暂停，等放量追投把素材测出来再开」，放量追投跑得好要加预算、加时长；第八十三节的四条命令能建、能读、能结束、能改出价，缺这两样。

**证据**：页面当天（2026-12-02）的前端代码，从已登录千川标签页的浏览器缓存里读出来（脚本是 CDN 上的静态文件，没有向平台发业务请求），引用到的六个文件存在仓库外 `~/.douyin-engineering/evidence-2026-12-02/`。与第八十三节的引用相比，分包编号挪了一位（当时的 index~160 现在是 index~161），模块号和代码没变。

1. **`qianchuan heat-switch`（写）**：一条任务的「暂停调控」/「继续调控」。任务行的图标（index~28 @31850、@32001）打开对话框模块 117122（@32930；「确定暂停所选的任务吗？」「确定要开启调控吗？」），提交把 Pause → OperationType.Pause、Start → OperationType.Enable（@33922、@33974；枚举在 index~104 @20656：Enable 1、Pause 2、Delete 3、Frozen 6），调模块 203714（index~161 @10196）发 `POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID: <任务 id>, type: 1 }], optType: 2 | 1 }`——与「结束调控」（optType 6，`heat-stop`）同一个对话框、同一个接口，也是 `plan-switch` 对计划发的那个请求。一次一条（批量栏的请求这次没读到）。开关依次从行的 `adOptType`（任务行带不带，线上未见）、行自己的图标标志（给「继续调控」是手动暂停、给「暂停调控」是没暂停）、状态文字读；因别的原因暂停（直播间未开播、预算）又什么都读不出的算未知、不猜，照发，只凭读回下结论。
2. **`qianchuan heat-edit`（写，预算调高会多花钱）**：只做**放量追投**任务的调控总预算和 / 或调控时长——任务行的「编辑任务」＝任务弹窗的编辑模式（index~161）。编辑模式的各字段从任务行取初值（预算 @12136，时长＝(endTime − startTime) / 3600 @12253，素材 @13716，方式 @14379，名称 @29472），提交 `eX`（@23658）在 `{ MarGoal, PrimaryAID }` 上加 `AssistTaskID`、换用 `update-uni-prom-assist-task`（@26481；index~146 @6601 → index~145 @58526），再按表单自己的顺序（@21612）把可见字段逐个格式化加进去（@24268 起）。放量任务发出的是 `{ MarGoal: 2, PrimaryAID, AssistTaskID, Scene: 2, SmartBidType: 7, Mids + VideoLegoMids | AggregateCids, Budget, Duration, Name }`：素材和名称照任务行原样再发。页面的规则写前判：预算不低于 100（@16114）、改动不小于 10 元（@16893）、不高于主计划预算（@16776），时长 0.5–24 小时且为 0.5 的倍数（@17422）。控成本任务的编辑还带目标、出价、定向，没有做。
3. **离线测试**：`test/qianchuan-heat-switch.test.mjs` 11 条、`test/qianchuan-heat-edit.test.mjs` 12 条（请求逐字对照、预览只读、成功、无需改动、各种拦截、被拒 / 平台不应用 / 丢答 / 墙）。假平台（`test/qianchuan-heat-tasks-helpers.mjs`）的 `batch_update_operation` 现在认 optType 2 / 1（别的仍按结束处理，原有测试不变），并多了 `update-uni-prom-assist-task`。`identity-guard` 的最小参数表、MODULE-MAP 第九 / 十二节、REFERENCE 的逐命令表、README 都加了这两条；README 的命令数改成注册表的 **403 条（264 读、139 写；千川 118、罗盘 114、抖店 72、百应 99）**——改之前 README 写的是 400 / 98，注册表已是 401 / 99（百应多一条读，那条计数测试当时就不过）。
4. **真实平台，只读**（账户当天上午由运营在页面上建了第一条推直播间计划，控成本）：`uni-live-campaigns` 第一次读到真实的直播计划行（1 条，开关开、状态「关联直播间未开播」）；`heat-tasks` 的任务列表请求第一次得到真实应答，是空表（0 条，`complete` 真）——**任务行的真实形状仍然没见过**；`dict-fan-targets --view search` 按昵称搜到账号；`heat-start` 的预览（控成本 + 直播间成交 + 直播间画面 + 性别 / 年龄 / 达人与八种互动行为）第一次在真实账户上走完全部写前读：两个账户开关都为真，计划行的「创建」可见可编辑，控成本预算上限、建议出价、当日配额、达人预检、名称两项检查都答了、都通过，预览里的金额换算与页面一致。业务写 0。
5. **没验的**：两条新命令和第八十三节四条写命令的真实执行；任务行的真实形状（`adOptType`、`assistTaskInfoMap[2].operation` 各标志、素材列表项里 `materialId` 的类型）；直播间未开播时手动暂停的任务显示什么状态；批量栏的暂停 / 开启；任务开始后改时长平台怎么算；控成本任务的编辑。第一次真实写仍按第八十三节的约定：直播间没开播时建的追投不花钱，先在这时建一条、到调控页签逐项对。

## 八十五、推直播间：素材追投第一次真实写——`heat-start` 建成一条控成本任务；直播间未开播时「继续调控」和放量追投被平台拒绝；任务行的真实形状（2026-12-02；真实平台；工具的业务写 8 个，生效 6 个；另有页面自己的添加视频 1 次）

**约定**（运营当轮同意；直播间未开播、追投不花钱时做）：对象是计划 （直播大计划） 下由工具新建的任务；写入上限 6 次，每次只发一遍、不重试；遇墙、登录失效、结果不明或读回不符即停，不自动清理。原定六步：建控成本 → 暂停 → 开启 → 建放量 → 改放量的预算与时长 → 结束放量。每步之前重读计划状态（始终是「关联直播间未开播」）。

1. **`heat-start` 控成本（真实写 1，`VERIFIED_SUCCESS`）**：直播间画面、直播间成交出价、性别与三个年龄段的定向（没有达人定向）；出价是当时建议出价的 1.05 倍，日预算是不低于 5 倍出价的整数。平台答 `{ data: { id }, status_code, message }`，任务 1883439570091272 随即出现在任务列表，方式、预算、出价、目标逐项相符。任务留在计划里给当天直播用。
2. **任务行的真实形状（第一次见到）**：`ad.adOptType` 带着，是整数（这条是 1）；`ad.adDeliveryType` 119、`adDeliveryName`「调控暂停（全域投放待投放）」——直播间未开播时建成的任务就是这个状态，即状态表里的「已暂停 · 全域主计划投放后自动开启」。`ad.assistTaskInfoMap[2].operation` 只带 `start`、`statistics`、`edit`、`delete` 四个键（都是 visible / editable 真），**没有 `pause`、没有 `finish`**：没开始投放的任务，页面给的是「继续调控」和「删除任务」，不给「暂停调控」「结束调控」。`materialList[0]` 是 `{ materialId, roomMaterial, videoType }`；`materialId` 是文本，等于主计划行的 `aggregateCid`（也等于 `roomMaterial.id`），**不等于**任务自己的 `ad.aggregateCid`——所以 `heat-edit` 拿 `materialList[].materialId` 当 `AggregateCids`，与创建时发的是同一个值。控成本任务的 `endTime − startTime` 约十年（没有时长）。`ad.audience` 带着定向（`gender` 是文本，`age` 是数组）。
3. **`heat-switch --to off`（预览，写 0）**：`NO_CHANGE_NEEDED`，`adOptType` 1 读作关。未开播时页面不给暂停键，这一步没有可测的东西。
4. **`heat-switch --to on`（真实写 1，`FAILED`，平台拒绝）**：行的「继续调控」可见可编辑，请求照发；平台答「全域投放计划暂停状态，暂不支持开启」，读回没变。`batch_update_operation` 带任务对象的请求第一次在线上发出，平台受理并按业务规则作答。**平台行为**：主计划没在投放时，追投任务手动开不了；按状态文字，主计划投放后自动开启（没见过，当天开播后看）。
5. **`heat-start` 放量（真实写 1，`FAILED`，平台拒绝）**：`status_code 3001`「全域项目已暂停，仅在投放中状态下支持开启调控」，没有建出任务（读回确认）。**平台行为**：放量追投只能在主计划投放中建，控成本追投可以提前建。预览的各项写前读都通过——页面自己也不在提交前拦这一条。
6. **没做的**：`heat-edit`、`heat-stop` 的真实执行（没有放量任务可改、可结束）；`heat-switch` 的暂停和暂停之后的开启（要任务在投放中）；带达人定向的真实创建（同日预览过三组各 30 个账号，达人预检没有无效项）；短视频素材的创建；`heat-bid`。
7. **该改还没改的**：`heat-stop` 对「行带着操作标志、却没有 `finish` 键」现在按未知处理、照发、让平台决定；真实的行说明键不在就是页面不给，应改成拦下（未投放的任务页面给的是删除，本项目没有删除任务的命令）。`heat-switch` 的预览可以在状态 119 时说明平台会拒绝开启。`heat-start`、`heat-switch` 源码头部的可用性分级和帮助里「真实执行没做过」的说法还没按这一节改。
8. **请求计数**（`DY_REQUEST_LOG`）：写接口共 3 个请求（创建 2、操作 1），其余是读。完整应答含账号标识，存在仓库外 `~/.douyin-engineering/evidence-2026-12-02/live-run/`。
9. **同日 13:28，页面自己的「添加视频」请求（不是工具命令；真实写 1，平台答成功）**：投手要求给这条直播计划再加一条抖音号主页视频，运营当轮让 Claude 代点。在 Claude 自己新开的标签页里（运营的标签页没动）走计划详情「素材 → 视频 → 添加视频」，在「我的视频」里选一条、确定，在「确认添加并开始投放 1 个素材吗？」里再确定。页面发的是 `POST /ad/api/pmc/v1/uni-promotion/material/add-uni-prom-materials { aggregateAID: <计划 id>, proceduralCreative: { videoMaterial: [{ coverImage: { webUrl, webUri, width, height }, videoId, awemeItemId, itemSource, imageMode, title, productId, teaParams }] } }`，平台答 `{ data: {}, status_code: 0, message: "success" }`，随后页面重读素材列表（`material/list-required`、`material/list-optional`）：视频从 4 条变 5 条，新的一条素材状态「未审核」。计划的开关、日预算、ROI 目标读回没变。这个请求第一次被看到（A 级，抓的是页面自己发的；原始记录在仓库外同一目录）；本项目还没有给直播计划加视频的命令。
10. **同日 13:35–13:37，第二批（运营转达投手同意后说「建」；真实写 5，全部 `VERIFIED_SUCCESS`）**：同一条计划下再建五条控成本任务，都是直播间画面、直播间成交出价、性别与三个年龄段。两条只有这些定向（出价各比上一档高 5%，预算为不低于 5 倍出价的整数）；三条另带 30 个抖音达人账号、八种互动行为、近 15 天（`--fan-accounts` / `--fan-behaviors` / `--fan-days`）——**带达人定向的创建第一次真实发出**。任务 1883441476284691、1883441485355063、1883441522758676、1883441527944455、1883441537584487。除命令自己比的方式 / 预算 / 出价 / 目标外，另从任务行的 `ad.audience` 逐条核对：`awemeFanAccounts` 30 项、与发出的名单逐个相同，`awemeFanBehaviors` 与发出的相同，`awemeFanTimeScope` 是文本 "1"，`gender` / `age` 相同。六条任务都是状态 119。三条未投放的任务存在时，控成本预算上限的读（`get-assist-task-total-budget`）仍答已用 0：没投放的任务不占当日额度。**没做**：达人定向在页面编辑弹窗里的显示没有核对（后台标签页里筛选下拉点不开，运营正在用前台标签页，没有去抢）。
11. **顺带看到的两个平台行为**：(a) 13:28 给计划加视频之后，已有那条任务的 `modifyTime` 变成加视频的时刻，`ad.audience` 里的 `qcLimitedRegion` 键不见了，其余没变——计划素材的变动会带着改任务记录；(b) 13:34 的一次任务列表读取里，这条任务的行没带素材列表，被判成「不是素材追投任务」、列表不完整，几秒后的三次读取都正常——列表偶尔会缺字段，写后读回遇到时先独立再读，不按一次读取下结论。

## 八十六、首场直播当晚：素材追投与一键起量在投放中的任务上真实执行；三件页面上做的事补成命令（2026-12-02 15:45–22:30；真实平台；工具的业务写 94 个；页面自己的写 11 个）

运营当天 15:45 开播、约 21:00 下播，投手逐条指挥，每一批写入都是运营当轮同意后执行。证据在仓库外 `~/.douyin-engineering/evidence-2026-12-02/live-run/`（每次运行的结果文件、`requests.jsonl`）。

1. **工具的真实执行（结果文件里 `executed: true` 的运行 98 次，业务写 94 个）**：

   | 命令 | 运行 | 写请求 | 判词 |
   |---|---|---|---|
   | `heat-start`（控成本与放量；直播间画面与视频；带与不带达人定向） | 40 | 40 | 35 `VERIFIED_SUCCESS`、5 `ACCEPTED_UNVERIFIED` |
   | `heat-switch --to off` | 23 | 22 | 22 `VERIFIED_SUCCESS`；1 次发送前拦下 |
   | `heat-stop`（一条和多条） | 13 | 13 | 24 个目标全部 `VERIFIED_SUCCESS` |
   | `heat-edit`（放量追投的预算 / 时长） | 14 | 12 | 12 `VERIFIED_SUCCESS`；2 次发送前拦下 |
   | `plan-roi`（直播计划：15.98→12.78、12.78→13.42） | 2 | 2 | 2 `VERIFIED_SUCCESS` |
   | `boost-start`（直播计划） | 5 | 4 | 4 `ACCEPTED_UNVERIFIED`（平台受理，读回读不到任务）；1 次因已有进行中的任务被拦下 |
   | `plan-switch --to off`（下播后暂停直播计划） | 1 | 1 | `VERIFIED_SUCCESS` |

2. **平台行为**：放量追投只有计划投放中才建得起来；投放中的控成本任务行没有 `finish`，只有暂停和删除；控成本追投有账户级的每日总额度（当天 2400 元，页面不能改，暂停的任务不占）；同一条直播计划同时只能有一条一键起量，起量任务建好后预算和时长不能改；任务列表偶尔返回缺素材列表的行，命令判成「不是素材追投任务」不发，再跑一次即可（当天五六次）；成交归因有延迟，任务关掉之后还会归进订单。
3. **页面上做的三件事（请求都录了）**：(a) 改控成本追投的预算和出价：编辑弹窗提交 `update-uni-prom-assist-task` 6 次（`220`、`280`、`290`、`292`、`293`、`341-edit-*.json`），应答 `{ data: { noticeInfos: [] }, status_code: 0 }`；(b) 结束直播计划的一键起量：`batch_update_operation` optType 6 共 4 次（`270`、`310`、`342`、`460-boost-stop*.json`），应答 flag true，随后一键调速列表里该任务读 `adDeliveryType 51`「已终止」；(c) 给计划加视频 1 次（第八十五节第 9 项）。
4. **补成命令（22:00 之后，离线 + 线上只读；业务写 0）**：
   - **`heat-edit` 加控成本分支**（`--bid`，预算可一起改）。用当天读到的真实任务行重建请求体，与 `290` / `292` / `293` / `341` 四次抓包逐字相同。`Audience` 的规则：任务行的 `audience` 去掉 `ecomGuestType`，键首字母大写、顺序不变。`qcLimitedRegion` 四次抓包里一次带、三次不带；任务行自己也在变（开播前每行都有，下播后每行都没有，第八十五节第 11 项见过它在加视频后消失），所以取「行里有就回传」的读法，三次不带的抓包当时的行里有没有无从核对。线上只读预览四种情形（视频任务改预算、画面任务改预算加出价、不带达人定向的任务、预算低于 5 倍出价被拦）。
   - **`boost-stop` 读直播计划的一键调速列表**。当天任务在跑时计划详情没有 `assistTaskInfoMap`，旧的读法读不到；列表的请求与应答在 `270-boost-stop-requests.json`。线上只读预览：列表 4 条、0 条在跑，判 `NO_CHANGE_NEEDED`，与实际一致。在跑的任务行没有抓到（每次都是结束之后才录的列表），是否在跑按状态码判。`boost-start` 的读回没有改，直播计划上仍是 `ACCEPTED_UNVERIFIED`。
   - **新命令 `plan-live-video-add`**。选视频弹窗的两个读请求是 22:05 在工具自己开的标签页里只读抓的（`500-video-picker-open.json`，没有点确认）；当天加的那条视频在列表里的封面 uri、宽高、videoId、标题与加视频的请求体逐项相同。封面与视频的签名地址每次读都变，页面取列表里的第几个没确定，命令取第一个。线上只读预览三种情形：已在计划（`NO_CHANGE_NEEDED`）、不在计划（预览出请求体）、两页里找不到（拦下）。
5. **没做**：三条新路径都没有由命令自己真实写过；`heat-stop` 对带操作标志但没有 `finish` 键的行仍没有拦（第八十五节第 7 项）；`boost-start` 在直播计划上的读回。
6. **数**：404 条平台命令（264 读、140 写；千川 119）。新增与改动的离线测试：`qianchuan-heat-edit` 15 条、`qianchuan-boost-*` 124 条、`qianchuan-plan-live-video-add` 8 条，全部通过；整套测试结果见 HANDOFF 页首。没有提交、没有推送。

## 八十七、千川补齐 11 条新命令与 4 项修复/升级（2026-12-03；全离线验证 + 严格串行线上只读预览；业务写 0）

本轮以 2026-12-03 页面抓包（仓库外 `~/.douyin-engineering/evidence-2026-12-03/live-run/`，脱敏参考、不入库）及同日只读抓包/打包 JS 为依据，补齐千川 11 条新命令（2 读、9 写）并完成 4 项修复/升级。**本轮未执行任何 `--execute`（业务写 0），未提交、未推送。**

1. **关键平台约束（务必遵守）**：
   - **平台不允许并发写**：同时发出多条写请求会报错误码 `8063 存在正在处理的全域投放项目, 请稍后重试`，一切批量操作（以及涉及两个接口的 `boost-edit` 同时改预算与时长）必须严格串行执行。
2. **新增与修复清单及证据核实**：
   - **任务 1（`boost-edit` + `boost-start` 直播读回修复）**：
     - `qianchuan boost-edit`（写，Evidence Grade A，`230-boost-edit-400-2h.json`、`boost-edit-*.json`）：支持单改预算（`POST /ad/api/pmc/v1/batch_update_budget`，`AdsData[].AdBudget = 元×100000`）、单改时长（`POST /ad/api/pmc/v1/batch_update_schedule_type`，`ScheduleType: 2` + `EndTime = startTime + 新时长`），或两者**严格串行**（先预算并经 `readLiveRaiseTasks` 读回确认，成功后再发时长，任何失败/76/77 立刻停）。
     - `qianchuan boost-start`（直播读回修复）：推直播间计划（`marGoal === 2`）改为复用 `readLiveRaiseTasks` 读回（优先匹配返回 `data.id`，否则基线+名称匹配，校验 name/budget/duration/externalAction），消除 2026-12-02 实盘中因读旧 `list-interfere` 导致 4 次全报 `ACCEPTED_UNVERIFIED` 的问题。
   - **任务 2（搜索抢首屏新命令组，4 条）**：
     - `qianchuan search-boost-tasks`（读，Evidence Grade A）：2026-12-03 临时标签页只读实证列配置 `POST /ad/api/data/v1/common/getUserConfAndDataSet`（`ModuleId: "7419092534330130459"`，`live_roi2_grab_first_screen_list`，50 项指标）与任务列表 `POST /ad/api/pmc/v1/uni-promotion/ad/list-required`（`AssistTaskScene: 3`，`ListAdsModules: [10, 31, 39, 36]`），临时页用完已关。
     - `qianchuan search-boost-start`（写，Evidence Grade A，`95-search-first-screen-create.json`）：`POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task`（`Scene: 3, ExternalAction: 169, DeepExternalAction: 576`），与素材追投-控成本（Scene 2）共用每日 2400 元调控额度、单计划限 1 条，写后优先按返回 `data.id` 读回。
     - `qianchuan search-boost-edit-roi`（写，Evidence Grade A，`470-search-roi-4.8.json`）：`POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi`（`UpdateRoi2Infos: [{ ID, Value, DeepExternalAction: 576 }]`），明确警告频繁修改 ROI 会失去保障资格，写后读回校验。
     - `qianchuan search-boost-switch`（写）：`POST /ad/api/pmc/v1/batch_update_operation`，暂停 `--to off`（`optType: 2`，Evidence Grade A，`490-search-pause.json`），继续 `--to on`（`optType: 1`，Evidence Grade B，前端 `index~28` module `117122` 确认，尚未抓到 Scene 3 线上开启写包）。
   - **任务 3（直播加热 · 品牌竞价 `feed-live-heating` 新命令组，5 条）**：
     - `qianchuan heating-list`（读，Evidence Grade A，`60`/`62`/`450` 证据及只读实测）：`POST /ad/brand_bid/api/v1/list_ads_required`（`campaign_scene: "8"`, `modules: "6,7,8,10,11"`, `discardTotalNum: 0`），返回状态/预算/出价与 8 项指标（消耗、展示、点击、点击率、千次展现、有效看播数、有效看播成本、有效看播率）。
     - `qianchuan heating-create`（写，请求体 Grade A `60`/`62` 抓包，响应解析 Grade B 因抓包响应体为 null）：`POST /ad/brand_bid/api/v1/ad/create`，支持控成本/放量与 `--spec`（绝不硬编码真实达人/视频 ID），写后通过 `list_ads_required` 读回校验。
     - `qianchuan heating-switch`（写，Evidence Grade A，`61`/`630`/`640` 抓包）：`POST /ad/brand_bid/api/v1/batch_update_operation`（`optType: 1` 开 / `2` 关），写后读回 `adOptType`。
     - `qianchuan heating-bid`（写，Evidence Grade A，`190-heating-bid-2.68.json`）：`POST /ad/ecom/marketing/api/v1/promotion/batch_update_bid`（`value = 元×100000`），帮助与输出明确提示平台规则「一天最多修改 2 次」。
     - `qianchuan heating-edit`（写，请求体与 `adDetail` 读均 Grade A `440-heating-edit.json`，响应解析 Grade B 因抓包响应体为 null）：`POST /ad/brand_bid/api/v1/ad/update`，写前读 `GET /ad/brand_bid/api/v1/ad/adDetail` 并仅替换指定视频/出价/预算/定向，其余字段与未换创意原样带回，写后重读 `adDetail` 验证。
     - **复制未独立成命令**：`450-heating-copy.json` 仅录到列表与响应、缺请求体，按约定暂不做（可用 `heating-create --spec` 重建）。
   - **任务 4（`plan-live-video-remove`）**：
     - `qianchuan plan-live-video-remove`（写，Evidence Grade A，`531-video-del-shipin.json`）：与 `plan-live-video-add` 成对，支持 `--item` 或 `--lego-mid`，先以正则从原始 JSON 提取 19 位 `AwemeItemId` 避免舍入；严格三步 `batch_get_uni_porm_material_delete_notice`（只读）→ `material/send-opt-log`（写 1）→ `uni-promotion/material/set-opt`（`optType: "delete"`, `UseLegoMid: true`，写 2），复用 `readInUse` 耐心读回确认 `false`。
   - **任务 5（两个已知毛病修复）**：
     - `heat-stop` 多 `--task` 偶发 `blocked (... its material list is empty ...)`：查实系平台 Module 30 瞬态返回空数组 `[]`（但任务行仍含 `assistTaskInfoMap["2"].operation` 且不含主计划 `create`）。修复 `unrecognisedBecause` 放行带任务操作块的瞬态空数组，并改用 `AssistTaskFilter.AssistTaskIDs` 精准查目标任务。
     - `heat-start` >50 行读回报 `ACCEPTED_UNVERIFIED`：查实主因为全表含瞬态空素材行拖成 `complete: false` 及 `settled` 未耐心等待短暂滞后。修复 `heatListBody`/`readHeatTasks` 支持 `AssistTaskIDs` 与 `SearchFilter`；`heat-start` 写前用 `SearchFilter` 查名称基线、写后优先按创建应答 `data.id` 走 `AssistTaskIDs` 单查（无 ID 时 `SearchFilter` 兜底）并修复 `settled` 耐心等待。
   - **任务 6（商品卡新版创建页 `plan-create-overall-product` 修复/升级）**：
     - 解禁 `create_ad_migrate_product`，按 2026-12-03 自开临时 `/create-ad/overall-product` 页面拉取的 31 份前端打包 JS（存仓库外 `~/.douyin-engineering/evidence-2026-12-03/create-ad-bundles/`，临时页已关闭）建模新版 `POST /ad/api/creation/v1/ad/create` 请求体（Evidence Grade B）；新增 `--alliance-cost auto|on|off`（控制 `overallROICostItems` `[2,3,4]`/`[3,4]` 并同步至 ROI 建议接口与读回），`creativeSource` 改填达人昵称；实证「为店铺开启货款直投升级版」仅为建单成功后的短信弹窗钩子、不在 `ad/create` 请求体中；`Hit24PurPayROI`（24h 净成交口径）与 `inGoodsPaymentQcpx`（货款 QCPX）继续阻断。同步更新 `tools/qc-overall-create-mutants.mjs` 5 处锚点（660/660 校验通过）。
3. **线上只读预览实测（2026-12-03，`DY_CDP_ENDPOINT=http://127.0.0.1:9333`，全部 `--no-open`、无 `--execute`、严格串行，业务写 0）**：
   - `boost-edit`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，读回当日 6 条起量任务（0 条在跑），准确安全拦截。
   - `boost-start`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，直播间未开播命中 `operation.create.editable=false`（「仅在投放中状态下支持开启一键起量」）准确拦截。
   - `search-boost-tasks`：退出 0，`total: 1, returned: 1, complete: true`，读回 1 条手动暂停任务（预算 200、ROI 4.8、11 项指标）。
   - `search-boost-start`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，命中 `operation.create.editable=false`（「您已为当前计划创建搜索抢首屏调控」）准确拦截。
   - `search-boost-edit-roi`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，产出 `POST update_uni_promotion_roi` 预览（4.8→5.2）并输出保障资格警告。
   - `search-boost-switch`：退出 0，`--to on` 产出 `POST batch_update_operation`（`optType: 1`）预览，`--to off` 判 `NO_CHANGE_NEEDED`（`platformWrites: 0`）。
   - `heating-list`：退出 0，`total: 3, returned: 3, complete: true`，3 行（2 控成本、1 放量）全部 8 项指标非空。
   - `heating-create`：退出 0，控成本（`--mode custom --budget 500 --bid 2.68`）与放量（`--mode nobid --budget 500`）均产出 `POST /ad/brand_bid/api/v1/ad/create` 完整预览（`platformWrites: 0`）。
   - `heating-switch`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，`off → on` 产出 `POST /ad/brand_bid/api/v1/batch_update_operation`（`optType: 1`）预览。
   - `heating-bid`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，4→3.5 产出 `POST batch_update_bid` 预览并附「一天最多修改 2 次」警告。
   - `heating-edit`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，预算 500→600 + 出价 4→3.8 产出 `POST /ad/brand_bid/api/v1/ad/update` 完整预览（原样保留未改字段与创意）。
   - `plan-live-video-remove`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，精确定位在投视频，完整跑通 4 步只读并产出两步写入（`send-opt-log` → `set-opt` delete）预览及删前提示警告。
   - `heat-stop`（4 任务一次传入，在 114 行素材追投计划上）：退出 0，`NO_CHANGE`，`platformWrites: 0`，经 `AssistTaskIDs` 精准查回 `total: 4, returned: 4, complete: true`，0 误拦。
   - `heat-start`：退出 0，`PREVIEW_ONLY`，`platformWrites: 0`，产出 `POST create-uni-prom-assist-task` 预览。
   - `plan-create-overall-product`：退出 0，`platformWrites: 0`，3 种场景全部通过——默认 `--alliance-cost auto`（`overallROICostItems: [2,3,4]`、`roi2UpperBound: 20`、`suggestedGoal: 4.63`、`goodsDirectPay.inCreateBody: false`）、显式 `--alliance-cost off`（`[3,4]`、`roi2UpperBound: 10000`、`suggestedGoal: 4.98`）、超上限 `--roi 25`（准确拦截，最大不超过 20）。
4. **离线测试与命令数**：
   - **415 条平台命令（266 读、149 写）：千川 130、罗盘 114、抖店 72、百应 99**，另加 `overview products`。
   - 本次相关离线测试全量通过（0 失败）：`boost*` 134、`heat*` 146、`plan-live-video*` 17、`search-boost*` 39、`heating*` 36、`create-overall*` + `create-batch-overall*` + `create-run2-statements` + `qc-overall-create-mutants` 548（660/660 变异体锚点校验通过），叠加跨命令守卫与文档一致性测试（`identity-guard`、`cli-usage`、`list-output-contract`、`http-unsupported`、`concurrency-option-guard`、`contracts`、`docs`、`playbook-commands`）全部通过。
5. **还缺什么**：
   - 以上 9 条新写命令及修复/升级后的 `boost-start`、`heat-stop`、`heat-start`、`plan-create-overall-product` 均尚未由本 CLI 实盘执行 `--execute`；
   - `search-boost-switch --to on` 缺 Scene 3 线上写包（Grade B）；`heating-create`/`heating-edit` 抓包未保留响应体（响应解析 Grade B）；直播加热复制（`450-heating-copy.json`）缺请求体暂未做；`plan-create-overall-product` 新版 `/create-ad/overall-product` 缺原生 `ad/create` 写包（Grade B），`Hit24PurPayROI` 与 `inGoodsPaymentQcpx` 尚未建模。

## 八十八、素材追投加净成交ROI与店铺新客；新读命令 `product-videos`（2026-12-04；离线 + 线上只读；业务写 0）

依据：2026-12-04 页面自己的请求（仓库外 `~/.douyin-engineering/evidence-2026-12-04/`，只读参考、不入库），同日自开后台标签页加载计划表、取页面当时的前端脚本（uni-pmc `1.0.1.1958`，标签页用完已关），以及同日几个只读请求。**本轮没有任何 `--execute`，业务写 0；未提交、未推送。**

1. **`heat-start --goal net-roi --roi <n>`（控成本 · 净成交ROI）与 `--new-customers shop [--guest-shop <id>]`（店铺新客）**，A 级：
   - 依据 `07-laxin-create.json`：页面真实建成一条（`status_code 0`，返回 `data.id`），请求体 `{ MarGoal 2, PrimaryAID, Scene 2, SmartBidType 0, Mids, VideoLegoMids, ExternalAction 169, DeepExternalAction 576, EcpRoi2Goal 4.68, Budget, Name, GuestShopID, Audience { District, QcLimitedRegion, Gender, Age, EcomGuestType 1, OwnAwemeNumber } }`。与 `--goal deal` 的差别：不带 `Bid`，带 `EcpRoi2Goal`（JSON 数字）、`DeepExternalAction 576`。`GuestShopID` 在请求体顶层、排在 `Audience` 之前（弹窗 Create 时的 format，`index~161 @25890`）。
   - 用证据里的真实 id 在本机让命令的构造函数重建请求体，与抓到的请求**逐字节相同**（只在本机比对，id 不入库）。
   - 页面规则照弹窗校验 `q`（`index~161 @17663`）：ROI 0.01–100、最多两位小数；`--bid` 与 `net-roi` 互斥；支付ROI、品牌新客、抖音号新客没见过，用法错误。
   - **ROI 建议值**：弹窗的 ROI 组件（`index~28 @26900`）POST `/ad/api/creation/v1/roi2-goal/batch-get-suggestion`，`getSuggestedRoiGoalInputs` 两项（`{ PrimaryAID, AssistTaskScene 2, AuthorId <抖音号>, MarGoal 2, DeepExternalAction 0 }` 与同样带 576 的一项），读第二项。线上只读：平台答 `status_code 3001「提示项场景错误」` 但带着两项输出，第二项 `ecpRoi2Goal 5.31`、`roi2UpperBound 8.32`——与页面当时显示的「建议不超过 5.31」相同；页面的封装不看业务码直接取数据。为此 `readJson` 加了窄选项 `returnCodes`（命中的业务码把应答原样交回调用方，墙 / 登录 / HTTP 错误照旧拦），有单测。另一个接口 `get-suggest-ecp-roi2-goal`（同参数 GET）答 6.06 / 9.5，不是页面显示的值，没用。命令把建议值放在 `checks.roiSuggestionHint`；超建议值只警告（页面的橙色提示）；只有应答 `whiteListMap.dualCommissionCreationDeliveryLogic` 为真时，超 `roi2UpperBound` 才拦（页面的 danger）。「下调单次建议不超过 10%」是改已有任务时的提示，本命令只建，写进帮助。
   - **店铺新客的店铺**：页面的店铺选择器（`index~8 @22500-23900`）读 GET `/ad/api/creation/v1/new-customer/get-shop-list-by-adv-id?page=`（`data.ecpShopAuthorications[].ecpShopInfo.shopId`）；线上只读：账户只有 1 家授权店铺，正是抓包里的 `GuestShopID`。命令：给了 `--guest-shop` 必须在列表里；没给且只有一家就用它；没有或多家拦下。
   - 读回多比对优化目标（169 / 576）和 ROI 目标（任务行的 `ecpRoi2Goal`）。
   - 离线：`test/qianchuan-heat-start.test.mjs` 35 条全过（新增 5 条：请求体逐键照 12-04 抓包、无定向时没有 Audience / GuestShopID、建议值警告 / 拦截 / 读不到、授权店铺的四种情形、读回 ROI 不符不算成功；用法错误表加 11 条）；`test/read-json.test.mjs` 7 条全过（新增 `returnCodes` 1 条）。
   - 线上只读预览（12-04 拉新任务所在的计划，`--goal net-roi --roi 4.68`、女、24–49 岁、店铺新客、排除抖音号粉丝；不加 `--execute`）：`PREVIEW_ONLY`、`platformWrites 0`；建议值 5.31、上限 8.32、平台码 3001；授权店铺 1 家并选中；控成本日预算余量 2400；打印的请求体键序与 12-04 抓包一致。
2. **`qianchuan product-videos`（新读命令）**，A 级：
   - 商品乘方编辑页「添加自选素材 → 添加视频」的列表：GET `/ad/api/creation/material/get-items-by-product?productId&userId=<抖音号 uid>&isAwemeSingleVideoAuth=0&orderBy=2&field=create_time&adlabMode=1&filteredAnalysisTypes=3,6,101&[originRoi2Goal]&onlyDualCommissionMaterial=false&pageSize=30&sortType=2`（`11-pc-addvideo-beilei.json`）。页面封装把 0 和 3001 都当有答复，命令同样（3001 时在结果里标出）。
   - 同日用同一请求逐款只读查了 12 个商品：4 个各有 1 条挂车视频，与交接里「只有 4 款有、且都已经加过」一致；视频行的键线上见过（`itemId`、`videoId`、`title`、`createTime`、`duration`、`width`、`height`、`statistics`、`commissionInfo`、一组布尔标记等），命令只投影识别和判断要用的字段，不输出封面和视频地址。
   - 只读第一页（`hasMore` 为真时 `complete: false`：下一页怎么带 cursor 没见过）。视频是否已在计划里没查：页面用 `check-ad-material-usage`，带视频 id 的参数在创建页的前端包里，这次没读到。
   - 离线 4 条全过；线上只读跑一次（1 个商品读回 1 条视频）。
   - **写命令（把视频加进商品乘方计划）没做**：保存请求没录到；现有 `plan-edit-materials` 不适用（要求视频带标题，且计划有自选素材后 `plan-edit-detail` 判 `rebuildable: false`）。下次有新挂车视频时在页面上加一次并录下保存请求。
3. **数**：416 条平台命令（267 读、149 写）：千川 131、罗盘 114、抖店 72、百应 99，另加 `overview products`。整套离线测试 11889 条：11788 通过、2 失败、91 取消、8 跳过；失败与取消全在 `capture-*`、`file-download`、`write-interrupt`、`w0-tools-mutants` 这几份与本轮无关的测试里，在 HEAD 的干净副本上同样失败 / 取消（本机 Node 22.23.2 环境问题，未处理）。

## 八十九、`heat-start --goal net-roi` + 店铺新客的第一次真实写（2026-12-04；真实平台）

**约定**（用户当轮同意「你来做吧」；在发任何写请求之前写好）：对象是推直播间计划 （直播大计划）。写入上限 2 次，每次只发一遍、不重试；遇墙（76）、登录失效（77）、身份不符（79）、结果不明或读回不符即停，不自动清理、不重发。
1. `heat-start`：在该计划上建 1 条控成本 · 净成交ROI 测试任务——素材是 12-04 拉新任务用的那条视频，日预算 100 元（页面最低），ROI 4.68，定向为女、24–49 岁、店铺新客、排除抖音号粉丝，名称以「工具测试」开头。预期：VERIFIED_SUCCESS，读回的名称、方式、预算、目标（169 / 576）、ROI 都与请求一致。
2. `heat-stop`：读回成功后立刻结束这条测试任务（不可恢复，只动这一条），不让它在开播后花钱。预期：VERIFIED_SUCCESS。
计划上其余任务（包括用户自己的 3 条控成本任务）不动；写前后各读一次任务列表，比对其余任务没变。

**结果（2026-12-04 14:20 前后）：没有执行，业务写 0。**带身份核对的预览（`--expect-aavid` + `--expect-shop-id`，身份 `MATCH`）被计划行的创建标志拦下：`operation.create` 可见但不可编辑，平台原话「当前状态暂不支持新建素材追投」。同时读 `uni-live-campaigns`：计划是「系统暂停」（`adOptType 4`，deliveryType 52），开关被锁，平台原话「暂无该抖音号的全域投放权限，不可开启」。同日中午的只读预览时创建还开着。计划上用户自己的 3 条控成本任务（含 12-04 的拉新任务）也都是「系统暂停」。推商品计划没受影响（956 条投放中）。原因（用户当天说明）：达人取消了抖音号授权。要等达人下次授权、权限恢复后再按上面的约定执行。

## 九十、千川四项功能补齐：开启系统暂停、直播全域授权申请、计划内视频打标签与严格读回、商品卡删达人主页视频（2026-12-07 晚；纯离线验证，业务写 0，未线上运行）

本轮基于仓库外 `~/.douyin-engineering/evidence-2026-12-07/` 中四份 `--block-writes` 抓包（真实点击写请求均被拦截未发至平台；仓库内不存任何真实账号/计划/达人/视频/商品数据），离线完成千川 4 项功能补齐并接线、同步文档；**全程零浏览器连接、零平台请求、零真实写入、未提交未推送**。命令数更新为 **418 条平台命令（268 读、150 写）：千川 133、罗盘 114、抖店 72、百应 99**，另加跨站 `overview products`。

1. **开启「系统暂停」（`adOptType: 4`）计划与追投（`plan-switch`、`heat-switch`、`search-boost-switch`）**：
   - **证据来源**（`rec-resume-system-paused.json`）：`blockedRaw[0]` 捕获真实点击 `POST /ad/api/pmc/v1/batch_update_operation`（头含 `Content-Type: application/json`、`X-CSRFToken`、`qc-date`/`qc-key`/`qc-auth`），体为 `{"objects":[{"objectID":"<taskId>","type":1}],"optType":1}`，与普通开启请求体逐字节一致；同录制 `list-required` 实测任务行状态为 `adOptType: 4`、`adDeliveryType: 52`、`adDeliveryName: "系统暂停"`、`assistTaskInfoMap["2"].operation` 含 `start: { visible: true, editable: true }` 且不含 `pause` 键。
   - **实现改动**（`plan-state.mjs`、`plan-switch.mjs`、`heat-switch.mjs`、`search-boost-switch.mjs`）：
     - `plan-state.mjs` 识别 `OPT_TYPE_SYSTEM_PAUSED = 4`（`SYSTEM_PAUSED_TEXT = "(系统暂停: adOptType 4)"`），仅在开启显式放行标记时允许 `4`；默认（如 `--to off`、`async-plan-pause`）给出清晰系统暂停拦阻说明，`-1/2/3/5/其他` 仍双向拦阻。
     - `plan-switch`、`heat-switch`、`search-boost-switch` 均允许对「系统暂停」（`adOptType: 4` / `adDeliveryType: 52`）执行 `--to on`（发 `optType: 1`，保留平台锁/操作标志/预检/写后读回/单发不重试/76·77·79），在 `currentValue`/状态对象/预览 `detail`/`notes` 中明确标明原状态为「系统暂停」且不产出恢复回系统暂停的 `restore`；`--to off` 明确拦截；`plan-switch` 同步支持 `--from system-paused`（`--to` 仍仅 `on|off`）；`heat-switch --to on` 请求体升为 A 级（响应体 B 级），`search-boost-switch --to on` 保持 B 级。
   - **离线测试**：`node --import ./test/hermetic.mjs --test test/qianchuan-plan-state.test.mjs test/qianchuan-plan-switch.test.mjs test/qianchuan-heat-switch.test.mjs test/qianchuan-search-boost-switch.test.mjs` → **96/96 通过**（`plan-state` 17、`plan-switch` 56、`heat-switch` 13、`search-boost-switch` 10）。

2. **新增写命令 `qianchuan aweme-auth-apply`（提交直播全域投放使用授权申请，QC-14）**：
   - **证据来源**（`rec-auth-apply.json`）：`blockedRaw[0]` 捕获真实点击 `POST /ad/api/v1/account/uni_prom/apply-uni-prom-auth?gfversion=...&aavid=...`（A 级，`qc-date`/`qc-key`/`qc-auth` 与 `plan-common.mjs` 公式完全吻合，`X-CSRFToken`），体精确为 `{"awemeUId":"<uid>","shopId":"","marGoal":2}`；同录制捕获两路写前只读接口（A 级）：`GET /ad/api/creation/v1/aweme/get-aweme-list-v2?entry=1&action=27&marGoal=2&authTypes=1,2,3,5` 与 `GET /ad/api/v1/account/uni_prom/get_list_uni_prom_auth`（非官方标签页）；写响应体与写后 `authStatus: 3`（待确认）行形态因拦截未实盘观察，按同录制前端包 `uni-aweme-auth/page.js` 建模（B 级）并在结果与帮助中如实标明。
   - **实现与安全设计**（`src/commands/qianchuan/aweme-auth-apply.mjs`，已接线 `src/cli.mjs` 与 `test/identity-guard.test.mjs`）：
     - 核心参数 `--aweme <uid>`（必填纯数字单值）与 `--goal live`（默认 `live` 即 `marGoal: 2`；传 `product`/`1` 因缺 `shopId` 且未录线包以 `usageError` 拒绝）。
     - **对外操作强警示**：在 `help`、预览 `detail`、`warnings`、`platformEffects`、`outwardAction: true` 与 `stderr` 中均明确提示「此操作会向达人发送站内信发起授权申请」（24 小时有效，发后不可撤回 `restorable: false`）；默认仅预览（0 写入），`--execute` 单发不重试，严守 76/77/79。
     - 写前双路只读校验：已「授权生效」（`authStatus: 1` / `hasAuthorized: true`）或已有「待确认」（`authStatus: 3` / `hasApplied: true`）直接判 `NO_CHANGE_NEEDED`（0 写入，防重复发站内信）；未绑定/列表不完整/未知状态码/官方抖音号/注销中/直播带货权限受限/`canControl: true` 均硬阻断；写后 2.5/4/6 秒耐心读回 `get_list_uni_prom_auth`（辅以 `get-aweme-list-v2` 兜底），未见到明确待确认/生效行时如实判 `ACCEPTED_UNVERIFIED`（exit 1），绝不伪造成功。
   - **离线测试**：`node --import ./test/hermetic.mjs --test test/qianchuan-aweme-auth-apply.test.mjs` → **13/13 通过**。

3. **`qianchuan material-tags-set` 支持计划内达人主页视频打标签并做严格读回校验**：
   - **证据来源**（`rec-video-tag.json`，并交叉核对 `rec-card-video.json`）：`blockedRaw` 捕获 `POST /ad/api/tool/v1/material/update-video-info`（A 级，`qc-auth` 与 `material-write-common.mjs` 吻合），请求体键序 `['video_update_list', 'aavid']`，元素键序 `['video_id', 'material_id', 'tags', 'skip_empty_tags']`（其中 `video_id` 为 VOD `VideoId`、`material_id` 为 19 位 `legoMid`）；同录制捕获 `ad-detail-plus` 与 `POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list`（直播 `DataSetKey: site_promotion_post_data_video`，推商品由 `rec-card-video.json` 核实为 `overall_roi_promotion_matrial_tab_video_product`），每行均返回 `dimensions.materialId`、`dimensions.roi2MaterialVideoPlayInfo` 与 `dimensions.materialTagList`（JSON 字符串数组）。
   - **实现改动**（`src/commands/qianchuan/material-tags-set.mjs`）：
     - 原素材库（`video`/`image`/`atlas`）路径与 `TAGS_READ_BACK_WAITS_MS`（9 次 / 117.5s）100% 兼容。
     - 新增计划内视频模式：`--plan <planId>` 配合 `--id`/`--material-id`/`--video-id` 或 `--agreement`（缺 `--plan` 仅传 `--video-id`/`--material-id` 在建传输层前即 `usageError` 拒绝，防止缺失读回源）；写前与写后均走 `ad-detail-plus` + `material/list-required`（支持推直播间 `marGoal: 2` 与推商品 `marGoal: 1`）。
     - **严格写后读回校验**：针对页面出现过“请求无报错但读回标签未存上”的现象，写请求返回 `status_code: 0` 后经计划素材列表读回核对，若视频行已读回但标签仍为旧值/空/不匹配，**绝不判 `VERIFIED_SUCCESS`**，如实判 `FAILED`（批量部分未落库判 `PARTIAL`，`exitCode: 1`，保留 `platformWrites: 1`、`wroteToPlatform: true`，清空该目标 `restore`，`detail` 写明平台未报错但读回未落库，绝不重试）。
   - **离线测试**：`node --import ./test/hermetic.mjs --test test/qianchuan-material-tags-set.test.mjs test/qianchuan-material-tags-set-signal.test.mjs` → **69/69 通过**（`material-tags-set` 63、`signal` 6）。

4. **`qianchuan plan-edit-materials` 补齐商品卡（乘方·商品）删达人主页视频路径**：
   - **证据来源**（`rec-card-video.json`）：页面为 `/overall-prom/detail`（`ad-detail-plus` 实测 `marGoal: 1, adlabScene: 1` 乘方·商品，创意为 `itemSource: 1` 达人主页视频）；列表读与读回为 `POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list`（`DataSetKey: overall_roi_promotion_matrial_tab_video_product`、`roi2_material_status: ["1"]`、`roi2_material_video_type: ["11"]`）；同录制删前仅发只读 `GET /ad/api/creation/uni-prom/is-gen-aigc-material?LegoMid=<legoMid>&AdID=<planId>&MarGoal=1`（0 次 `delete_notice`、0 次 `send-opt-log`）；`blockedRaw[0]` 捕获 `POST /ad/api/pmc/v1/uni-promotion/material/set-opt`（A 级，签名头 + `X-CSRFToken`），体精确为 `{"optType":"delete","params":{"AdID":"<planId>","Vids":["<videoId>"],"LegoMids":["<legoMid>"],"UseLegoMid":true}}`（响应体因拦截为 `null`，解析沿用 2026-12-03 同接口实抓形状）。
   - **实现改动**（`src/commands/qianchuan/plan-materials-body.mjs`、`src/commands/qianchuan/plan-edit-materials.mjs`）：
     - 原素材库视频 + 普通标题整表更新路径 100% 回归保留。
     - 补齐商品卡删达人主页视频路径：支持显式 `--card-video --remove-video <id>[,…]`、省略 `--product` 仅传 `--remove-video`、以及带 `--product` 仅传 `--remove-video` 且乘方·商品计划持有 `itemSource: 1` 达人视频且未命中素材库视频时自动路由；严格串行、默认预览、`--execute` 单发不重试、遇 76/77/79 立即停发后续视频；写前校验 `marGoal: 1` + `adlabScene: 1` + 未删除 + `itemSource: 1` 并做 `is-gen-aigc-material` 只读预检（`isGenTopAigcMaterial: true` 发告警）；写后经同一商品卡素材列表 2.5/4/6 秒耐心读回确认移除（列表截断不误报成功）。
     - **明确不开放商品卡「加」达人视频**：传 `--card-video --add-video` 或 `--card-video --title/--remove-title` 在建传输层前即 `usageError`（exit 2）拒绝，含 `itemSource: 1` 的计划传 `--add-video` 写前阻断并写明尚未录到保存请求。
   - **离线测试**：`node --import ./test/hermetic.mjs --test test/qianchuan-plan-edit-materials.test.mjs test/qianchuan-plan-edit-materials-card-video.test.mjs test/qianchuan-plan-materials-body.test.mjs` → **46/46 通过**（`plan-edit-materials` 28、`card-video` 9、`plan-materials-body` 9）。

5. **跨命令守卫与文档测试（纯离线）**：
   - `node --import ./test/hermetic.mjs --test test/cli-usage.test.mjs test/identity-guard.test.mjs test/list-output-contract.test.mjs test/docs.test.mjs test/docs-tags-read-back.test.mjs test/playbook-commands.test.mjs test/live-sample.test.mjs test/concurrency-option-guard.test.mjs test/write-structure.test.mjs test/write-reference.test.mjs test/write-invocation.test.mjs test/write-plan-guards.test.mjs` → **166/166 通过**（0 失败）。

6. **待到真实平台验证一次的事项**：
   - **系统暂停开启**：在真实 `adOptType: 4` / `adDeliveryType: 52` 任务上执行 `heat-switch --to on --execute`（核实响应体与未开播时 `adOptType` 4→0、`adDeliveryType` →114 的读回），在真实 `adOptType: 4` 主计划上执行 `plan-switch --to on --execute`（核实 `preCheckOperation` 与 `ad-detail-plus` 读回）；如遇系统暂停搜索抢首屏任务需实测一次 `search-boost-switch --to on --execute`。
   - **直播全域授权申请**：先只读预览 `aweme-auth-apply --aweme <测试合作达人uid> --goal live` 核实两路写前读无 `SCHEMA_MISMATCH`；经测试达人事先知情同意后实盘 `--execute` 一次，核实响应 `data` 结构与 `get_list_uni_prom_auth` 新增 `authStatus: 3`（待确认）行形态及读回滞后。
   - **计划内达人主页视频打标签**：在已稳定入库的老达人视频上执行 `material-tags-set --plan <直播计划id> --id <legoMid> --add <标签> --execute` 核实落库与 `tagsSeen` 滞后；在刚新加入计划的视频上实测确认平台无报错但未落库时如实报 `FAILED`；另对推商品计划（`marGoal: 1`）做一次预览与实测。
   - **商品卡删达人主页视频**：先只读预览 `plan-edit-materials --id <商品卡乘方计划id> --card-video --remove-video <legoMid|videoId>` 核实 `list-required` 与 `is-gen-aigc-material` 返回契约；再在允许删视频的测试商品卡乘方计划上实删一次 `--execute`，核实 `set-opt` 响应体、不发 `delete_notice`/`send-opt-log` 是否被平台受理、以及 `list-required` 移除读回滞后时间。

<<<<<<< HEAD

## 九十一、全域控成本推商品计划加抖音号主页视频：页面保存实抓 + `plan-edit-materials --add-aweme-video`（2026-12-14；真实平台：页面自己的写 2 个；工具业务写 0）

- **页面实抓（A 级）**：在调试浏览器（9333）里自己开的标签页，对两条投放中的全域控成本推商品计划（1883823396385980、1883536223229242）走「编辑 → 素材设置 → 添加视频 → 选今天发的达人主页视频 → 确定 → 保存」，各加 1 条主页视频。编辑链接打开的是 `/uni-creation/product?aavid&adId&smartBidType=0&type=edit`（不是代码里推断的 `/creation/uni-prom-product`）。保存只发一个 `POST /ad/api/creation/v1/ad/update`，应答 `status_code 0`、`batchUpdateNotices: []`；`plan-edit-detail` 读回视频数 1→2、2→3，预算与 ROI 未变。原始请求存在仓库外 `~/Desktop/douyin-engineering-evidence/rec-card-video-add-2026-12-14.jsonl`。
- **请求体要点**：`orderInfo.adUpdateInfo.uniPromDeleteAllMaterials: false`，商品条目 `isUserEdit: true`、`creativeSetting { iesCoreUserId, creativeSource, hideInAweme }`，`proceduralCreative` 带五个列表（图片、标题、排除均为空）。
  - 新选的主页视频：`{ coverImage { webUrl, webUri, width, height }, videoId, awemeItemId, itemSource: 1, imageMode, title, productId, teaParams { uri } }`，没有 `materialID`；封面、文件地址、标题取自挂车视频列表 `GET /ad/api/creation/material/get-items-by-product`（同页同时读，`adlabMode=1`、`originRoi2Goal`=计划 ROI）。
  - 已存的主页视频原样带回：`{ coverImage（已存的，文本宽高，加 disabled: true）, videoId, awemeItemId, itemSource: 1, imageMode, materialID（计划里的 materialId）, title, teaParams { uri } }`，没有 `productId`。
  - 计划详情里已存的主页视频：`{ awemeItemId, materialId, videoDuration, legoMid（平台另做，≠作品 ID）, videoId, itemSource: 1, coverImage, imageMode, playResource, title }`；主页视频不配普通标题，页面写着「抖音主页视频 & 抖音主页图文标题不支持更改」。
- **命令**：`plan-edit-materials` 新增 `--add-aweme-video <作品 ID>[,…]`（只在全域控成本推商品表单上；乘方 pair 与 `--card-video` 拒绝）。全域表单从此能带回已存的主页视频（`savedMaterialsOf(c, { homepage: true })`），乘方表单照旧拒绝；标题规则只看非主页视频；`--remove-video <作品 ID>` 可摘主页视频。
- **验证**：离线 `test/qianchuan-plan-edit-materials-aweme-video.test.mjs` 5 条（条目与实抓逐键一致、预览、执行与读回、已在计划不发、按作品 ID 摘下、不在列表与乘方拒绝），整表编辑相关 404 条全过，含全域命令输出的逐字差分守卫。线上只读预览：短檐计划加 12-10 的作品 7717538802251664667，`bodyDiff` 只有 `orderInfo.createMultiProductsCreative`，3 条已存主页视频与新条目的键与键序和实抓一致；未 `--execute`。
- **未做**：工具本身的第一次真实写；乘方·商品计划加主页视频（保存请求不同，未录）；挂车视频列表只读第一页（30 条）。


## 九十二、直播全流程审核后的修复：素材追投、一键起量、搜索抢首屏、直播加热、直播计划视频与读回（2026-12-14；纯离线，业务写 0，未向平台发任何请求）

一份外部只读审核报告列了 4 项 P0、28 项 P1、20 多项 P2。本节是逐条对照源码核实后的处理：成立的修掉并补单测，证伪的不动，要真实平台证据才能定的保持原样并列在最后。**全部只有离线测试，命令没有因此在真实平台上跑过；未提交、未推送。**

**一、止损与误报成功（报告的 4 项 P0）**
- `heat-edit`：`runWritePlan` 接上 `watched` / `watchFields`。写后名称、模式、目标被改，未传 `--videos` 时素材被换，控成本任务的定向被改，都判 `CHANGED_WITH_SIDE_EFFECT`（退出 1），以前是 `VERIFIED_SUCCESS`。定向指纹只取弹窗会发的键、排序、把 `ecomGuestType 0` / `customCrowdEnabled 0` / 空值当作不存在——这套归一规则没在真机读回上核对过，偏向 fail-closed。
- `boost-stop`：乘方推直播间计划（`marGoal 2` 且乘方）直接 BLOCKED，不读列表、不发 `optType 6`；以前可能读到空列表判 `NO_CHANGE_NEEDED`。商品乘方的 scene note 只加在非直播计划上（`tools/qc-overall-scene-mutants.mjs` 的 B08 锚点同步）。
- `boost-stop` / `boost-edit`：一键调速列表改用 `readAllLiveRaiseTasks`（沿用抓包的 `PageSize 10`，最多 5 页）。没读完又找不到在跑任务时 BLOCKED，文案写「只读了 M/N 条」，不再说「没有在跑」。读回用 `untilId`，读到目标任务那一页就停。`boost-start` 的同类指控核实为不成立，未改。
- `boost-stop`：从列表选出的任务也查 `finish` 标志——不可见或不可点 → BLOCKED；行带 `operation` 块但没有 `finish` 键 → BLOCKED；行完全没有 `operation` → 只 warning、照发。`adDeliveryType 41` 记为失败、不算在跑（`boost-tasks` 每行 `status` 多 `failed`，`boost-edit` 遇到 41 的任务 BLOCKED）。119 仍算在跑（它是「已暂停、主计划开投后自动开启」，见第八十五节），靠 `finish` 检查拦住。

**二、素材追投 `heat-*`**
- `heat-edit --videos`：含计划 id 或任务 id 报用法错误；任务原来没有的视频，写前问一次视频选择器（同 `heat-start`），不能追投或选择器答业务错误 → BLOCKED；应答与拒单里的 `failedReason` 输出为 `failedVideos`；和行里全部视频比较，所以能用它去掉调控失效的视频。
- `heat-edit` 5 倍出价规则只在白名单开关 `live_r2_assist_task_material_heat_quota` 为 true 时生效，用页面的浮点算式；「出价不能高于预算」始终检查。
- `heat-edit`：`restore` 始终为空（`restorable: false`）；有 `operation` 块但缺 `edit` 键 → BLOCKED；读回只同步了一部分时接着只读等（2.5 / 4 / 6 秒，不重发）；换视频、`Audience` 带 `CustomCrowdEnabled`、净成交ROI 用直播间画面这三种请求的 evidence 降为 B 级。
- `heat-stop`：有 `operation` 块但缺 `finish` 键 → BLOCKED（依据第八十五节第 2 项、第八十六节第 2 项的真机行形状；文案按状态给出路：119 的说明它没开投不花钱，带可用 `pause` 的指向 `heat-switch --to off`）；批量时被平台点名拒绝的任务不再空等读回。
- `heat-switch` / `heat-bid` / `heat-edit` 的写前读与读回改为按任务 id 单查（`AssistTaskIDs`，1 页）；`heat-start` 按名称搜索的基线与读回改为每页 100 行、最多 3 页，新任务行还没被识别时继续只读等待。
- 五条写命令的列表读只请求消耗指标（`WRITE_READ_METRICS`），账户列配置缺净成交 ROI 指标不再让 `heat-stop` 报 `SCHEMA_MISMATCH`。
- `heat-switch`、`search-boost-switch`：原状态未知时值写成 `(unknown; …)`，不再产出不可执行的 `restore`。
- `heat-tasks`：空对象单元格算 unknown；带 `--limit` 时统计只算返回的行。`heat-start` 店铺新客列表总页数未知时判不完整，`shopId "0"` 报 `SCHEMA_MISMATCH`。

**三、一键起量与搜索抢首屏**
- `boost-start`：直播读回的行缺 name / budget / 起止时间，或读出已结束、已删除、41，判 `ACCEPTED_UNVERIFIED`（以前 `VERIFIED_SUCCESS`）；读回没找到时 `taskId` 退回用创建应答的 `data.id`，新增 `taskIdSource`。
- `boost-stop`：直播读回耐心等 2.5 / 4 / 6 秒；`next` 指向 `boost-tasks`。
- `boost-edit`：每一步的读回挂在 `steps.<step>.readBack`，第 2 步没读回时顶层不给旧快照；值与 `restore` 改成 `--budget` / `--duration` 能直接接受的裸值；锁只拦要变的字段；新 `EndTime` 不晚于现在 → BLOCKED；改一个字段时另一个也变了判 `CHANGED_WITH_SIDE_EFFECT`。
- `search-boost-start`：新任务行缺 `externalAction` / `deepExternalAction`、没被识别或读成已删除，判 `ACCEPTED_UNVERIFIED`；应答没带 `data.id` 且列表总数滞后时照旧耐心读。`search-boost-edit-roi` 的 help 不再提不存在的 `--agreement`。

**四、品牌竞价 · 直播加热 `heating-*`**
- `heating-edit` 新增拦截（什么都不发）：`creativeType` 不是 1 或缺失、带程序化创意（零值壳不算）、托管；抖音号三处来源（`boundUser` / `iesCoreUserId` / `roomMaterial.anchor`）有不合法值（`""`、`"0"`）或互相不一致；创意里混着视频和直推画面；直推画面的 `enableComment` 读到 false；改出价时 `bidEditOperation` 不可改。空的 `roomMaterial: {}` 不再把短视频计划误判成直推画面。
- `heating-edit`：`spec.audience` 先并进详情的定向再统一规范化，动了 tags 没给 `customCrowdEnabled` 时重算；`--spec` 未知键、`videos` 与 `creatives` 同给或与 `--add-videos` / `--remove-videos` 混用、规范化不了的定向值，报用法错误。直推画面的指纹加 anchor 与创意条数；读回创意 id 变了出 warning。
- `heating-create`：应答带 `adId` 时按 `ad_iDs` 精确读那一行并核对计划名（历史计划超过 500 条也能核验；名字不符的 id 不进 `createdAdId` 与 `undo`，退回基线差分）；定位到新计划后补读一次 `adDetail`，直推画面要读成直推画面且 anchor 等于请求的抖音号，短视频的作品 id 要一致，不符不判 `VERIFIED_SUCCESS`。`--spec` 未知键、`--audience-type smart` 加自定义定向报用法错误。
- `heating-switch` 新增 `--from on|off`（发送前重读，对不上判 `STATE_CONFLICT`）；`adOptType 4` 的拦截文案写明是系统暂停。`heating-list` 放量计划的 `bid` / `bidYuan` 读到 `"0"` 输出 null；列表分不出直推画面，要看用 `heating-edit` 预览的 `planBefore.material`。

**五、直播计划、视频与授权**
- `plan-live-videos`：基础消耗读只把 `PLATFORM_ERROR` / `SCHEMA_MISMATCH` / `HTTP_STATUS` 降级成 `basicCostCheck.error`，断连、超时、墙、登出一律上抛（以前检查的三个错误码全仓不存在，真实断连被吞成退出 0）。
- `plan-live-video-candidates`：短页加 `hasMore` 不再让后面的满页提前停；游标不前进报 `SCHEMA_MISMATCH`；13 位毫秒时间戳按无效处理。
- `plan-live-video-add`：已删除计划拦截；打印的请求里签名封面 / 视频地址写占位符（发送用原值）；读回缺键或仍是旧状态时接着等。`plan-live-video-remove`：预览 `steps` 里的 uid 写占位符；等待规则同 add。
- `aweme-auth-apply`：新增 `--max-pages`（1–99，默认 20）；写后授权列表不完整时先查弹窗兜底，仍无答案继续等。
- `plan-edit-schedule`、`material-tags-set --plan`：乘方推直播间计划直接 BLOCKED，不再误进商品乘方表单或发列表读。`material-tags-set` 计划模式的 `restoreNote` 写明要带 `--plan`。
- `uni-live-campaigns` 等直播列表：结尾多读一页确认（算进 `--max-pages`）；总数滞后时保留多出的行并标 `complete: false`。`plan-switch`：系统暂停计划被预检拦下或没发出时，notes 不再说「本次按开启投放」。
- 建直播计划后的读回：`planFacts` 读抖音号加上 `boundUser[i].id`。罗盘直播复盘的可选字段为 null 时输出 null。

**六、传输**：`src/transport.mjs` 的 `logId`（`x-tt-logid` 的值，供 `fxg sku-list` / `stock-set` 的 `req_token` 用）保留；`http-transport.mjs` 的结果同步带 `logId`。`page-transport-differential` 不重录基线：按去掉这一行的源码算摘要，另有用例钉住这一行恰好出现一次；测试沙盒的 `getResponseHeader` 按头名分流。

**七、核实为不成立、未改**：`boost-start` 写路径只读第一页导致认错任务；`search-boost-start` 缺预算静默跳过上限（缺预算在写前就是 `SCHEMA_MISMATCH`）；`plan-live-video-candidates` 误报 `totalExceeded`；`plan-live-videos` 的 AwemeItemId 正则受标题引号干扰、`readAllPlanLiveVideos` 短页未停。

**八、没有仓库内证据、保持原样（下次真实只读时顺带核对）**
- `heating-*` 四条写命令改用 `qianchuanWriteContext`（`X-CSRFToken`）、`heating-bid` 补 `readSdkProtection`：要看一次真实请求带没带这个头。
- 直播 ROI 建议读（`create-reads-live`）是否也答 3001 带数据。
- 一键调速任务行 `adDeliveryType 100` 的语义；搜索抢首屏失败任务（41）行给不给操作标志。
- `heating-list` 无数据单元格是否为 `{ value: 0, valueStr: "-" }`（跑一次 `heating-list --raw` 即可定）。
- `aweme-auth-apply` 的 `canApply === false` 该不该阻断；品牌竞价对系统暂停计划的 `--to on`；`ecpRoi2Goal === ""`。
- `heat-edit` 新视频的可追投检查在抖音号读不到时以 `ObjectID "0"` 问选择器，选择器对此怎么答没有真机证据。

**九、留给使用者定的两项**：`common.mjs` 把 `adOptType 4` 读成 `status.switch: "unknown"`（改了会动千川全部列表与详情的输出，原值仍在行里）；`material-tags-set --plan` 对 `marGoal 1` 是否只放行乘方（会收紧在用的全域推商品路径）。

**十、验证**：离线分组——`qianchuan-heating-*` 65 条、`qianchuan-heat-*` 151 条、`qianchuan-boost-*` 157 条（含新文件 `qianchuan-boost-guards.test.mjs`）、`qianchuan-search-boost-*` 46 条、直播视频与授权 63 条、传输 73 条，全过。整套 `npm test` 12075 条：11975 通过、8 跳过、1 失败、91 取消；动手前同一工作区是 11973 条：11870 通过、4 失败、91 取消。剩下的 1 个失败（`w0-tools-mutants`）与 91 个取消（`capture-*`、`file-download`、`write-interrupt` 等 8 个文件）在动手前的快照上原样复现，与本次改动无关。修复经独立复审，关键修复逐个还原后确认有测试守着。

**十一、下一场直播前先做**：这些命令的新拦截都没在真实平台上见过。第一次用 `heat-edit`（尤其控成本任务只改预算）、`boost-stop`、`heating-edit` 时先预览；若 `heat-edit` 对一条没人动过的任务报 `CHANGED_WITH_SIDE_EFFECT`，多半是定向归一规则与平台读回不一致，把预览里的 `watched` 与读回对一眼再定。

## 九十三、直播全域 NO_BID 创建与同抖音号控本/放量开关（2026-12-15；离线 + 真实只读，业务写 0）

1. **原始页面证据**：通过工具自己的后台 `/uni-creation/live` 标签只读取得当前 chunk；未点击、未提交、未导航操作者标签。`index~109.9ae33b96.js` module 78798 明确创建体 `dailyDeliverySeconds: String(hours × 3600)`，0.5–24 小时、0.5 步长；`index~107.7f85721d.js` 明确直播 NO_BID `get-suggested-estimate` query（预算与每日秒数为 number）；`index~108.755badd3.js` module 67013 明确五项 `deliveryExtra`；`index~100.79dfe732.js` modules 84393/70247 明确 NO_BID 预算下限 30、CUSTOM 300；`index~109` module 71826 明确 `hitLiveNobidAllowList` 入口。证据在仓库外 `~/.douyin-engineering/evidence-2026-12-15-live-nobid/`。
2. **创建实现**：`plan-create-uni-live --mode nobid` 禁用 `--roi`、要求 `--daily-hours`，预算建议带 `smartBidType 7`，跳过 `roi2-goal/batch-get-suggestion`，读取直播权益预估并构建 NO_BID 体；默认 CUSTOM 请求体、读顺序、错误码与 `PREVIEW_ONLY` 保持。NO_BID 新预览按本轮合同输出 `overall: "PREVIEW"`。`tc` / `noBid` 分模式判重，已有 CUSTOM 不再误拦 NO_BID，第二条同模式仍拦截；fake 写后核对 `smartBidTypeName: "NO_BID"`、预算与每日秒数，`--pause-after-create` 走原有两次写入与读回。
3. **开关实现与真实只读预检**：直播表格行真实调用链不做推商品 pre-check，因此 `plan-switch` 仅对推商品保留预检，直播 CUSTOM / NO_BID 按原生行确认后单发并读回；无效素材和锁仍拦。真实 `preCheckOperation` 只读探测 CUSTOM / NO_BID 各一次均返回 `availableType: 1`、`authTypeChange.hasChanged: false` 与 `operationAdInfoMap`，没有发开关写请求。
4. **离线验收**：指定命令 `node --test test/qianchuan-create-live.test.mjs test/qianchuan-create-live-suggest.test.mjs test/qianchuan-plan-switch.test.mjs` → **114/114 通过**；相关 `pause-after-create`、直播生命周期、共享 create reads 与推商品创建回归 → **140/140 通过**。新增覆盖 usage、NO_BID preview/fake execute/read-back/pause、双向判重和两种模式 off/on 切换。
5. **真实只读 preview**：按本轮指定对象与参数运行，不带 `--execute`；结果 `executed: false`、`overall: "PREVIEW"`、条目 `PREVIEW`、`platformWrites: 0`、`blocked: []`，请求含 `smartBidType: 7`、正确预算单位、`dailyDeliverySeconds: "21600"`、DEA 与 `deliveryExtra`，ROI 建议未调用。**全程真实业务写 0，未提交、未推送。**
6. **边界**：创建请求与应答尚无真实 wire capture，真实 NO_BID `ad-detail-plus` 是否携带 `smartBidTypeName` / `dailyDeliverySeconds` 未实证；结果 `evidence / warnings` 明示。真实创建和开关 `--execute` 留待另行人工授权，不由本轮验证推定可用。

## 九十四、千川乘方 · 推直播间（adlabScene 1）读写适配（2026-12-15 夜；真实只读 + 拦截下的页面写，业务写 0）

1. **对象**：计划 1883430945123383（当日 22:13 升级为乘方，直播间未开播）。对照地图见 [OVERALL_LIVE_MAP.md](OVERALL_LIVE_MAP.md)。
2. **只读实抓**（A）：乘方列表 `list-summary` + `list-required`（`overall_roi_promotion_list_for_live_v2`）；详情「调控」三个子页签：素材追投 `overall_live_combine_heat`（模块 7600300037932597298）、一键调速 `overall_live_roi2_onekeyspeed`（7664692111421243402）、搜索抢首屏 `overall_live_roi2_grab_first_screen_list`（7661915318016770074）；「素材」页签 `overall_roi_promotion_matrial_tab_live`（7580267836992487462，未建模）。三个调控列表与全域逐键同构，只换数据集，React 页的请求体不带 `_origin_ajax_` 和 aavid。
3. **写请求实抓**（A(req)，全部在工具自开的后台标签页里截下并让它失败）：追投开启 optType 1、追投编辑 `update-uni-prom-assist-task`、追投改出价 `batch_update_bid`、计划 ROI、计划预算、计划开关（optType 2）。用 `capture --block-writes --script` 时，武装后读 POST 也被拦，编辑抽屉加载不出来，所以后几项改用自开标签页 + 千川读接口白名单的一次性脚本完成（未进仓库）。逃逸：只有埋点主机。
4. **读回**：计划 ROI 17.8、预算 300000、开关开；任务 1884633056947335 出价 55、手动暂停；任务 1884638882438428 出价 60。均与抓包前相同。
5. **实跑**：`uni-live-campaigns --scene overall` 读出该计划（adlabScene 1、roi2Goal 17.8、stats 齐全）；`heat-tasks` 441 个任务、`boost-tasks` 10 个、`search-boost-tasks` 1 个，均为 complete。预览（未带 `--execute`）：heat-switch on、heat-bid 与实抓逐字一致；heat-edit 键序结构一致；plan-roi 逐字一致；plan-budget / plan-switch 同构；heat-stop 因任务无「结束调控」标志判 blocked。
6. **离线**：新增 `test/qianchuan-live-overall-campaigns.test.mjs`，并在 heat-tasks / heat-bid / heat-stop / boost-tasks / search-boost-tasks 测试里补了乘方用例；全量 `npm test` 的剩余失败全部是原有失败（见 HANDOFF 页首）。

## 九十五、乘方推直播间：剩余写命令补抓与推断（2026-12-15 深夜；拦截下的页面写 + 真实只读，业务写 0）

1. **实抓**（工具自开标签页，千川读接口白名单拦截，其余非 GET 全部截下并失败）：heat-start 三种组合（放量 / 综合营销ROI / 直播间成交）、搜索抢首屏开关与改 ROI、视频删除三步、「素材 → 视频」列表（A）。均与全域构造逐键一致。
2. **前端代码**（qc-pmc async-main / 调控 chunk，只读下载到 `~/.douyin-engineering/bundles-2026-12-15/`）：乘方列表「调控工具」新建弹窗对场景 1/2/3 渲染远程 Vue 组件 `UniAssistTask`（`inVueVmok: true`），只有场景 6（看后搜）是 React 自己拼的。
3. **推断放开**：boost-start / stop / edit、search-boost-start、plan-live-video-add，结果带 `INFERRED…` 警告（boost-edit / add 的 evidence.grade 为 `inferred`）。
4. **实跑**：plan-live-videos 15 条、plan-live-video-candidates 210 个；heat-start 三种预览与实抓一致；search-boost-edit-roi、plan-live-video-remove 预览与实抓一致；boost-start / search-boost-start / boost-stop / boost-edit 按平台标志拦下或无任务。
5. **读回**：见 OVERALL_LIVE_MAP 第 5 节，均未变化。
6. **离线**：heat-start 新增乘方三种请求体用例；boost / search-boost / 视频测试改为断言乘方读取路径；全量只剩原有 3 个失败。

## 九十六、乘方推直播间：直播间画面行接入、添加视频补抓（2026-12-16；拦截下的页面写 + 真实只读，业务写 0）

1. **直播间画面**：「素材」页签的 `overall_roi_promotion_matrial_tab_live`（2026-12-15 已实抓，A）接入 `plan-live-videos`：同一接口、同样 6 个过滤和 5 个维度，只换数据集和 14 个指标。乘方计划的结果里 `liveRoom` 不再是 null，`liveRoomDataSetKey` 是乘方数据集；乘方没有基础口径，`basic` 都是 null，基础消耗对账照旧跳过。实跑计划 1883430945123383（2026-12-15）：视频 15 条 + 画面一行，整体消耗、含券成交额、净成交单数等有值；全域计划 1884431876150379 读法不变。
2. **添加视频**（A(req)）：工具自开的后台标签页里点「素材 → 视频 → 添加视频」，勾一条计划里没有的竖版视频 →「确定」→ 二次确认「确认添加并开始投放 1 个素材吗？」→「确定」。`add-uni-prom-materials` 被截下（页面提示「添加失败」），请求体 `{aggregateAID, proceduralCreative:{videoMaterial:[…]}}`，和命令对同一条视频的预览逐键一致（签名地址除外）。`plan-live-video-add` 去掉 `INFERRED` 警告，evidence 改为 A；乘方计划上平台的应答仍未见过。
3. **读回**：抓包后对同一条视频跑预览，`inPlanBefore: false`，计划里没有多出视频。
4. **离线**：`plan-live-videos` 乘方用例改为断言画面行的请求体与解析；`plan-live-video-add` 新增乘方预览用例。相关测试全过。
5. **基线重录**：`qianchuan-overall-upgrade-differential` 的 2 条失败，来自 `51cbdca`（2026-12-15）对 plan-switch 的有意改动：推直播间开启跟页面行一样不再做预检，「暂停后怎么恢复」的提示也改了说法。按新行为只重录 plan-switch 的 69 条：68 条只是输出文字变了；`switch/on-live` 请求从 4 个变成 3 个，少的正是那次预检，仍然只写 1 次，结论仍是 VERIFIED。其余条目没动。全量 `npm test` 12095 条，只有 `capture-interrupt` 一个文件没过：它在不带改动的 HEAD 上单独跑也是 22 条一条都起不来，是运行环境的问题。
