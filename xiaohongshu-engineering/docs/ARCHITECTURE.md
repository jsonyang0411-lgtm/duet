# 架构与传输选择

本项目是小红书千帆后台的平台工具层，与 `~/Desktop/campaign-engineering`（淘系）、`~/Desktop/douyin-engineering`（抖音系）分开维护，不共用代码、不共用 Git 仓库。设计思路参考那两个项目，代码不依赖它们。

## 一、覆盖范围

范围是整个千帆后台：`ark.xiaohongshu.com` 的 85 个菜单入口（`reference/ark-menu.json`），分属约 20 个业务前端。每个前端是一个独立的微前端应用，自带签名库，调用同源的 `/api/edith/*` 等接口。已接入的前端：

| 路由前缀 | 前端应用 | 模块 | 签名格式 |
|---|---|---|---|
| `/app-item` | `itemark`（商品列表、库存、商品机会、素材）、`ark-app-item`（评价管理，第十八轮新增档案） | 商品 | `itemark` xys；`ark-app-item` md5，带 X-S-Common；`/api/edith/review/` 与晒单有礼共用，路径档案逐个列出评价管理的接口 |
| `/app-order` | `fulfillmentorderark`（订单管理、发货管理、发货异常、订单工具）、`fulfillmentlogisticsark`（仓库管理、仓库优先级、物流异常、电子面单）、`fulfillmentaftersaleark`（售后工作台与详情） | 订单、仓库、售后 | md5，三个应用同一 launcher，X-S-Common 的应用号与版本各不相同，各有档案 |
| `/app-merchant` | `app-merchant-ticket`（入口页在 `ark-app-merchant-ticket`） | 投诉纠纷（我被投诉、售后纠纷） | md5，X-S-Common 只在工单请求上（第十二轮新增档案） |
| `/app-datacenter` | `datacenterark` | 数据中心 | md5 |
| `/app-ad` | `ads-cf` | 乘风推广 | md5 |
| `/app-system` | `systemark` | 首页 | xys（关键数据的两个接口强制签名，HTTP 无签名 406；其余只带 Cookie 即可，第十八轮） |
| `/app-promotion`（营销活动） | `activityark` | 营销活动、活动报名管理 | md5，带 X-S-Common |
| `/app-promotion`（其余页面） | `promotionark` | 优惠券（列表组件是远程微前端 `ark-app-circle`）、营销工具聚合页、单品特价、直播间秒杀、优惠风险、价格优惠查询、营销数据、混资活动 | md5，**无 X-S-Common** |
| `/app-promotion/share`（晒单有礼） | `ark-app-promotion` | 晒单有礼 | md5，带 X-S-Common |
| `/ark/promotion`（老版营销） | `ark` | 满减/打折、赠品、分期免息 | md5，带 X-S-Common；接口目录未收录（bundle 结构不同） |
| `/app-merchant`（资金） | `ark-app-merchant` | 货款资金、国补订单结算 | md5，带 X-S-Common（第十六轮新增档案） |
| `/app-finance`、`/ark/finance`（旧入口，跳转） | `biz-finance` | 店铺保证金、结算账单（结算明细、日账单、月度汇总单）、待结算订单 | xys（launcher 4.3.1，载荷无 `x5`） |
| `/app-promotion`（用户资产、购物粉丝团） | `promotionark` | 用户资产、购物粉丝团 | md5，业务请求无 X-S-Common |
| `/app-circle` | `ark-app-circle` | 人群运营、运营计划 | md5，带 X-S-Common（第十七轮新增档案） |
| `/ark/ecrm` | `ark`（老前端） | 短信管理 | md5，带 X-S-Common |
| `/app-violation` | `themisark` | 店铺体检、举报用户、发货负反馈 | md5，带 X-S-Common（第十八轮新增档案；第二十轮命令 `shop-health`） |
| `/app-note` | `noteark` | 搜索运营 | md5，带 X-S-Common（第十八轮新增档案；第二十轮命令 `search-ops`；`category/` 前缀会被路径档案归给 `itemark`，命令显式给 `app`） |
| `/app-seller` | `sellerark` | 买点洞察、出海领航的协议页 | md5，launcher 4.1.5-2、lite，无 `/api` 前缀的 `/edith/api/seller/*`（第二十轮新增档案与命令 `demand-insight`；目录 384 个，大头是店铺入驻与管理，不做命令） |
| `/app-order`（运费宝、安心购、假一赔四） | `fulfillmentserviceark` | 运费险 / 安心购 / 假一赔四 / 极速退款页 | md5，launcher 4.1.5-2、lite，X-S-Common 带 x11；订单路由下的第四个前端（订单、仓库、售后之外），第二十轮发现并建档案（`reference/sign-audit-pages.json` 有它的落地页）；命令 `freight-insurance`、`fulfillment-programs` 读的接口与订单前端共用 `/api/edith/fulfillment-data/*` |
| `/app-barley` | `ark-app-barley` | 店铺装修 | md5，launcher 4.1.5-2、lite，X-S-Common 带 x11（第二十轮新增档案与命令 `store-decoration`；页面在特定条件下打开分类页签会自己发 AI 分类的写，不能点击探查） |
| `/app-distribution` | `ark-distribution` | 买手数据、合作管理、买手广场、商品合作 | md5，带 X-S-Common，**launcher 4.1.3**（其余 md5 应用是 4.1.5-2）；第十八轮新增档案；命令 `buyer-coop`（第二十轮）：同一主机两个基路径 `/api/edith/` 与 `/app_api/edith/`，后者页面不带 `Authorization`，读守卫按各自的基路径登记 |
| `/app-chatgroup`、`/message` | `ark-app-chatgroup`、`share-modules` | 群聊经营、私信组件 | md5，带 X-S-Common；业务请求在 `edith.xiaohongshu.com`，站点表还不允许，没有命令 |

其余前端与各入口的状态见 [FEATURE-MAP.md](FEATURE-MAP.md)，推进顺序见 [ROADMAP.md](ROADMAP.md)。

站点表里只有 `ark` 一个站点。顶栏链接的乘风独立站（chengfeng，前缀 `/api/wind`）、蒲公英（pgy）、专业号（pro）是别的站点，聚光（ad.xiaohongshu.com）是另一个广告平台，都不在当前范围内。

与淘系项目的对照：万相台适配器 ↔ 乘风；生意参谋 ↔ 数据中心；创意中心 ↔ 乘风素材与商品素材；达摩盘人群 ↔ 乘风定向。淘系的红线、审批、自动续跑属于调用方，本项目不做。

## 二、为什么请求在页面里发、签名在本进程里算

**证据（2026-09-28，登录态，平台写 0，详见 VALIDATION.md（内部文档））**：

- 千帆页面的 `window.fetch` 与 `XMLHttpRequest.prototype.send` 都被安全 SDK 改写，但改写**不补任何签名**：页面 XHR 与 iframe 原生 XHR 发同一请求，线上都没有 `x-s`、`authorization`。
- 原生请求的签名来自每个前端自带的 launcher 库（axios 请求拦截器）。launcher 版本不同，格式有两种：4.1.x 的 md5 格式（乘风、订单、数据中心、货款资金等），4.3.x / 4.4.x 的 `XYS_` 格式（商品、首页、保证金与结算账单；4.3.1 的载荷没有 `x5`），后者的 `x3` 字段是安全 SDK 里 VM 函数 `window.mnsv2` 的输出。
- `X-S-Common` 各前端结构相同、常量不同（launcher 版本、应用名、应用版本，4.4.x 多 `x12`）；`Authorization` 是 localStorage 的 `ark-access-token`。
- 这些头在 Node 里复现（XYS 的 `x3` 由页面算），与抓到的原生请求逐字节一致；算法与核对数字见 [REVERSE-ENGINEERING.md §二](REVERSE-ENGINEERING.md)。

**所以**：

1. 默认（`page` 传输）请求在千帆标签页里用页面 XHR 发——Cookie、Referer、Origin、sec-fetch-* 与原生一致；两条传输都不读取、不解密 Chrome 磁盘上的 Cookie 数据库。
2. 签名在本进程里算：每次请求前从标签页读出输入（`a1` Cookie、`b1`/`b1b1`/`dsllt`、`ark-access-token`、签名计数、平台），读进本进程内存、只用于这次请求，不打印、不写盘（操作者显式运行的 `session-export` 和含凭据/买家信息的 `--out` 除外，见 §六）。XYS 前端的 `x3` 在标签页里调 `window.mnsv2` 得到。命令按模块选签名档案；`api` 按路径前缀选（`PATH_PROFILES`），也可 `--app` 指定。
3. 第一、二轮没有走纯 HTTP：那需要读 Cookie 数据库、自己维护 access token、在 Node 里跑 `mnsv2` 的 VM，而服务端是否校验签名只有读接口的 sign-check 证据。第三轮起**读命令**支持 `--transport http`（§六：md5 应用本地签名，XYS 应用免签名发送，会话来自调试端口、操作者导出的会话文件或环境变量，不解密磁盘）。**写命令仍只走页面**：写接口的原生签名没抓到过，HTTP 的写路径没验证过，没有必要冒这个险——`trial-create`、`campaign-status` 指定 `--transport http`（或 `XHS_TRANSPORT=http`）在发送前就被拒。

代价：需要 Chrome-Debug 在跑并登录千帆；前端发版改了签名时要跟进。`capture` 每次都拿原生请求比对本工具的签名，差异报 `[SIGNATURE_DRIFT]` 并退出 1；它只能覆盖抓到的请求，边界见 [REVERSE-ENGINEERING.md §二](REVERSE-ENGINEERING.md)。

## 三、分层

| 层 | 文件 | 说明 |
|---|---|---|
| CDP 客户端 | `src/cdp.mjs` | Node 内置 WebSocket 与 fetch，无第三方依赖 |
| 签名 | `src/sign.mjs` | 按应用的档案（`SIGN_PROFILES`）；md5 与 XYS 两种 X-s、X-S-Common（档案 `common:false` 的应用不发，如 promotionark）、Authorization、trace id；纯函数 |
| 页面传输 | `src/transport.mjs` | 找到或新建千帆标签页、登录页/验证码页检测、读签名输入、XYS 时在页面里调 `mnsv2`（当前标签页没有加载安全 SDK 时改用同站另一个已加载的标签页：只在同站、非登录与验证码页之间换，不导航、不打开、不关闭；`x3` 先算，其余输入从实际发送的标签页读；候选与判定是 `src/sites.mjs` 的纯函数 `otherSiteTabs`、`canSignXys`）、用页面 XHR 发请求；`exportSession()` 经调试端口读运行中浏览器的 Cookie 供 HTTP 传输用（不解密磁盘） |
| HTTP 传输 | `src/http.mjs` | 本进程用 `node:https` 直发；md5 应用本地签名、XYS 应用免签名发送并标注；应答整形成与页面传输相同的结果结构 |
| 会话来源 | `src/session.mjs` | HTTP 传输的登录态：cdp（读运行中浏览器）/ inline（文件或 `XHS_COOKIE` env）；磁盘配置自动解密**不实现** |
| 站点表 | `src/sites.mjs` | 源、首页、接口前缀别名、登录页与验证码页判定 |
| 请求构造 | `src/request.mjs` | 路径、查询、JSON/表单体、请求头；JSON 体统一 `JSON.stringify`，线上字节就是签名覆盖的字节；手写签名头会被拒绝 |
| 应答信封 | `src/envelope.mjs` | `success` 为准、成功码 0/200（资金的 suez 接口只有 `success`、话在 `errorMsg`）；内层 `data.response.success`（结算账单的 `settleBillBaseResponse.success` 由读取方核对）；401 / verifytype 判登录，461/471 判风控 |
| 一次请求 | `src/platform.mjs` | 发一次并解读：未发出、没拿到应答、风控、登录、有应答。三个发送函数：`callPlatform`（写命令，无守卫）、`readPlatform`（读命令：过读守卫，要求 ok）、`probeRead`（探查：过读守卫，错误应答照实报告不抛）；`answerReport` 是 `api` 与 `probe` 共用的应答报告 |
| 判定词 | `src/outcome.mjs` | 与淘系项目同一套 |
| 敏感文件 | `src/secure-file.mjs`、`src/redact.mjs` | 含凭据/个人信息的文件同目录建 0600 临时文件、核对后 rename 覆盖（覆盖已有 0644 文件也是 0600；做不到就报错不落盘）；错误/提示按模式与**已装载会话的精确值**脱敏 |
| 写入流程 | `src/write-plan.mjs` | 预览 → 发送前复核 → 只发一次 → 写后读回 → 逐字段判定；发送了却读不回的字段（`cannotVerify`）让行结果不可能是 `VERIFIED_SUCCESS`；停止条件终止后续行。**平台答 `success: true` 配没见过的码（页面把 code 100 读作带原话的成功）不是「不」**：读回再判（`OBSERVED_DESIRED_STATE` / `INDETERMINATE`），明确的「不」（`success: false`、内层失败）才 `FAILED` 且不读回；`readAfter` 可返回 `refused`（长任务以失败结束，按失败行处理）；`failure` 钩子在平台说「不」或失败行时把话之外的内容（二次确认弹框）显示在行上，不改结局 |
| 长任务与字段转换（第二十轮第三批） | `src/ark/long-task.mjs`、`src/ark/wire-case.mjs`；`src/write-guard.mjs` 的 `longTaskCheck`、`LONG_TASK_SUBMIT_PATH` | 促销组、直播间秒杀 V3、活动报名、托管这类批量写是任务：`POST long_task/task/submit`（头 `x-subsystem: ark`）只证明被接受，`GET long_task/task/detail` 每秒轮询（0/1/2 在跑、3 完成、4 超时、5 异常）；每个任务一个登记条目、`check` 钉死任务名 / 模块 / 别名；`wire-case` 是页面请求层 `by()` / `or()` 的原样移植（`sNCode → s_n_code`）。完成任务的真实答案没见过，解析严格按页面代码 |
| 点击式抓包（第二十一轮 F56） | `src/capture-click.mjs`；`src/commands/capture.mjs` 的 `--click` | 安全不靠挑对按钮，靠网络层：点击开始后页面的每个请求（任何类型，含 sendBeacon、keepalive、Worker 里的 fetch、同标签页的表单提交）经 CDP `Fetch` 在浏览器里先暂停，`guardDecision` 只放行 GET / HEAD / OPTIONS（覆盖站点上路径以改变动词开头的 GET 除外）与读守卫登记过的 POST（条件读要恰为登记的体），其余 `failRequest BlockedByClient`、在结果里按方法 / 主机 / 路径 / 原因列名字；判不了（体读不出、URL 不解析、处理里抛错）一律拦。另：确认框取消、`WebSocket.send` 与 `window.open` 在页面里换成计数器（要先 `Page.enable` 再注册，否则新标签页接受脚本却从不运行）。只在 `--url` 的新标签页；没覆盖：另一源的 iframe 与 service worker。真实浏览器上逐个通道验证过（F56） |
| 新客口径的复算（第二十一轮 F55） | `src/ark/user-assets-reconcile.mjs`（纯）、`src/commands/user-assets-reconcile.mjs`（读订单与售后单）、`user-assets --reconcile` | 订单页 `POST fulfillment/order/page`（按下单时间的 180 天一窗，统计日往前 409 天）与售后单列表在内存里裁成八个字段，复算新客的 7 项数字并逐项对比；规则五条是推断（F12），写在结果里；不一致 `unexplained`、不判；数字字段不可读（不当 0）、没有买家 ID 的支付订单、没读完的读都进 `inputProblems` → `problems`，判定不再说「复现」；两种「当日全额退款」边界各跑一遍，`boundaryNote` 说分不分得开；账号上没见过的情形（当日部分退款、运费、零实付、同一买家两个支付日、定金尾款）数着、列在 `unverifiedHere` |
| 从没见过有数据的读命令的重新探查（第二十一轮 F54） | `tools/recheck-empty-reads.mjs` | 只读：经 CLI 入口逐个重问（读守卫在命令那里），只打印条数；`--full` 直播榜 18 个组合；行一旦出现就能核对形状、单位与筛选 |
| 乘风账户余额的单位（第二十一轮 F53） | `src/commands/account.mjs` `balanceInYuan` | `advertiser/balance` 里名字含 Balance / Budget / Spend（`scheduledLimitBudget`、`limitDayBudget` 除外）的字段是分，页面 `accountFund` store 除以 100 显示元；结果 `balanceYuan` 同一规则、`units` 写明来源只有页面代码 |
| 写命令的整条实机跑法（第二十轮第三批） | `tools/dry-execute.mjs` | 带 `--execute` 整条跑一个写命令，传输只放行读（读守卫 `assertReadRequest` 逐个判）：真实读、真实判断，走到发送前写被拒并报告它要发的请求；按源码拒绝自建传输的命令（`api`、`capture`、`session-export`）；带 `--transport http`（或 `XHS_TRANSPORT=http`）时读从本进程发出，被拒的写另列直连 HTTP 会放到线上的方法、路径、请求体、请求头名字与签名方式（不含值）——HTTP 写入验收的预检（第二十一轮）。不需要书面约定，因为什么都改不了 |
| 写入守卫与登记（第十九轮） | `src/write-guard.mjs` | 写命令的发送口 `writePlatform` 发送前查登记表：方法、路径、查询键、页面的体键与体形（`check`）都要对得上，否则 `WRITE_GUARD`（退出 2、什么都没发，行记 FAILED / notSent）；每条登记带影响范围（internal / config / buyer-visible / buyer-contact / money）、撤销、读回命令、证据、真实验证记录（`live`）；`writes` 命令与功能地图的「写入登记」由它生成；静态测试逐个文件核对「谁在发变更」 |
| 共用写流程（第十九轮） | `src/commands/write-run.mjs` | 预览不读不发不连浏览器；执行默认只走页面传输（`--transport http` 在公布任何东西之前就被拒，除非该写在登记表里记录为已在 HTTP 上验收，或是它的验收那一次 `--http-acceptance`，且 XYS 应用永远不行：`requireWriteTransport`）；钩子：`readBefore / atDesired / conflict / refusal / failure / readAfter / sideEffects / report`；`settle`（读设置的缓存滞后写入几秒：读回在不等于要求时等一等再读，只重读，绝不重写）；`undo` 与 `recheck` 给出撤销与读回的命令 |
| 商品写入（第十九轮） | `src/ark/item-write.mjs`、`price-write.mjs`、`shelf-write.mjs`、`stock-write.mjs`、`stock-settings-write.mjs`；`src/commands/item-price.mjs`、`item-shelf.mjs`、`stock-adjust.mjs`、`stock-alarm-set.mjs`、`stock-rollback-set.mjs` | 纯模块：页面的请求体与判定——页面自己的校验（店铺 / 商品冻结、定金预售、营销活动、平台的 PRICE / ON_SHELF / OFF_SHELF 锁、审核驳回与处罚、组合品、同步 / 异步分界）照列表行与 SKU 行复现；读行严格（缺字段、没见过的锁形状是 `SCHEMA_MISMATCH`，不凭猜测判定）；元 ↔ 分；改价一个 SKU 一个请求 |
| 评价与用户写入（第十九轮） | `src/ark/review-templates.mjs`、`crowd-write.mjs`；`src/commands/review-template.mjs`、`custom-crowd.mjs` | 回复模板（页面限制 20 条 / 300 字，列表行的账号标识不输出）、自定义人群（页面的规则构造器、标签号表、选择规则；只做店铺标签） |
| 筛选报告 | `src/filter-report.mjs` | 带筛选的列表怎么说明自己的筛选：每个被问到的筛选一条（规则、核对了几行、`verified/partial/unverified`、没核对的原因）。平台会静默丢弃不认识的筛选，所以空答案、缺字段的行、只知道一半的规则都不算「核验过」；券、活动、促销、库存的列表共用 |
| 分页 | `src/paging.mjs`、`src/commands/named.mjs` `readPages` | `paging.mjs` 与淘系项目同一套规则：没有总数不当 0、重复页拒绝、短页不提前结束；命令层 `readPages` 默认要求每页带可用的总数（已确认的接口都有），缺失即 `SCHEMA_MISMATCH`，只有确认没有总数的接口显式 `totalless: true` 才走「短页/空页即读完」那套 |
| 读防护 | `src/read-guard.mjs` | 读命令的发送口 `readPlatform` 在发送前检查：请求只发往覆盖站点的 origin；GET 放行，除非路径最后一段以「改变」动词开头（create / delete / cancel / save / submit / export …，误伤的读用 `GET_READ_EXEMPT` 豁免）或属已知会改状态的 GET（消息置已读）；PUT/PATCH/DELETE 永远不是读；POST 只放行 `READ_POSTS` 里登记的（每条附页面抓包或页面代码出处），或 `CONDITIONAL_READ_POSTS` 里登记、且体**恰好**是登记的体（体文本必须是自己解析结果的紧凑 JSON，不许查询串，GET 不算）的（同一个 POST 由体决定读写，如粉丝团 `switch_type` 只有 `{group_type:3, source:5, is_query:true}` 是查询、首页 `checkinpool` 只有页面的池号常量），其余抛 `READ_GUARD`（退出 2，不发送）。原因：`POST coupon/templates/v2` 看起来像列表、实际是创建优惠券（VALIDATION §二十二）。`readPlatform`、`probeRead`、`sign-check` 都在发送前过它；**`api`（通用读写工具）与写命令不经过它**。静态测试（`test/read-guard.test.mjs`）列明 `src/commands` 里直接发送的只有 `api`、`probe`、`sign-check` 与两个写命令，`src/ark`、`src/ad` 不发送 |
| 数据中心（第十三、十四轮） | `src/ark/datacenter-views.mjs`、`datacenter-block.mjs`、`datacenter-semantics.mjs`、`datacenter-endpoints.mjs`、`download-center.mjs`、`metric-dictionary.mjs`；`src/commands/data-view.mjs` | 四层，各自纯（不发送）：**视图**（`datacenter-views.mjs`：每个页面 / 标签是一个声明式视图，由若干 section 组成，每个 section 是页面加载时发的一个请求；`planRequests` 生成请求，测试逐个对照 24 页的抓包）、**块检查**（`datacenter-block.mjs`：一个应答块 → 被拒绝的变形、被报告的不符、带单位与缺失计数的结果）、**语义**（`datacenter-semantics.mjs`：统计日期与窗口、北京时区、单位与来源、比较周期、缺失与零，每条写着证据与没证明的部分）、**运行器**（`data-view.mjs`：逐个 section 经 `readPlatform` 发送，分页、`--check-comparison`、`--raw` 的敏感标记）。十二个命令 `trade-data`、`traffic-data`、`search-data`、`service-data`（第十三轮）、`goods-data`、`note-data`、`live-data`、`fair-data`、`store-data`、`market-data`（第十四轮）与 `shop-data`、`item-data`（第十五轮重做）只是声明；页面自有的接口（实时商品的 GET、店铺主页与市场的查询型 POST）是视图里的 endpoint section，请求与读取在 `datacenter-endpoints.mjs`（同样纯，文本数字读成数字、`"null"` 读成缺失）；视图还能声明固定日期的块（`fixedDate`）、只在实时或只在某些日期可用（`dates: 'now' | 'none'`、`dateModes`）、筛选里重复分页（`pagingInFilter`）、逐个元素各发一个请求（`split`）、选中一行后带出筛选字段（`select.bind`，主播类型取自主播列表行）、页面的聚合请求（`aggregate`：几个块一个请求、`requestBody.conditions` 指定答回的合成块，总览的服务雷达）与逐行单位（`rowUnits`：一张表的行是不同的度量）；`download-records`（下载记录）与 `metric-notes`（指标词典）各有自己的纯模块。单位表 `reference/datacenter-metrics.json`（由 `tools/extract-metrics.mjs` 从页面 bundle 生成）与 `reference/datacenter-verified-units.json`（对账得到的单位，手写、每条带证据） |
| 资金（第十六轮） | `src/ark/finance.mjs`；`src/commands/funds.mjs`、`deposit.mjs`、`settle-bills.mjs` | 纯模块：页面的请求（动账明细的体按页面的 `omitBy` 去掉空值、各页的默认窗口按页面的筛选配置与 transformer 算）与严格读取——金额字段缺失是 `SCHEMA_MISMATCH`、为 null 是缺失（不当 0）；每个对象按平台自己的关系逐项核对（冻结 = 退款 + 物流、余额链、各部分之和、元与分、日/月账单的收支与费用项），对不上的进 `problems`、`complete: false`；收款身份、卖家与账户 ID、凭证与文件链接、店铺与公司标识默认不输出。命令只发 GET 与登记过的查询型 POST，提现、充值、绑卡、导出、下载、发票、提现资格检查一律不发（测试断言发送的端点正好是 `PATHS` 全集）。两个前端：`ark-app-merchant`（md5）与 `biz-finance`（XYS 4.3.1，载荷无 x5；HTTP 下免签名发送） |
| 用户（第十七轮） | `src/ark/users.mjs`；`src/commands/user-assets.mjs`、`fan-group.mjs`、`crowds.mjs`、`operation-plans.mjs`、`sms-templates.mjs` | 纯模块：页面的请求（用户资产按页面逐类型的写法发，不带页面混进体里的 Vue 对象——实测平台不读）与严格读取：每个应答核对是所问的类型、周期、统计日；卡片值是数字或数字串、缺失（`-`、空）不当 0，变化量分人数、百分比、无可比（含平台字面的 `"undefined"`）；总览不答的类型报未答；各部分的窗口（趋势至少 30 天、支付卡片固定近 365 天）写进结果；人群核对属于所问的标签。内容作者、卖家 ID、人群的创建与更新人、没见过行结构的列表的行默认不输出。三个前端：`promotionark`、`ark-app-circle`、老 `ark`，`/api/edith/crm/*` 按接口分档案 |
| 评价管理、首页（第十八轮） | `src/ark/reviews.mjs`、`home.mjs`；`src/commands/reviews.mjs`、`home.mjs` | 纯模块：页面的请求与严格读取。评价：筛选键 snake_case（驼峰被平台静默忽略）、毫秒半开时间窗与四舍五入的显示时间、价格分、四张卡片的页面定义、8 项内部检查；首页：卡片的页面标签 / 定义 / 单位来源，值的三种非数字写法（无权限、文本 null、缺失）、累计时段序列、固定 30 天序列、全角冒号标题里的计数、店铺级 ID 的遮盖。命令层只拼装与核对 |
| 千帆领域 | `src/ark/` | 商品、订单、数据中心、营销（活动、优惠券、营销工具：`marketing.mjs`、`promotion-tools.mjs`）：请求体、字段白名单（订单不输出买家信息）、数据块展开、列表缺失/总数/单位的纯判定 |
| 乘风领域 | `src/ad/` | 枚举；全域推广新建与逐键读回核验；计划、报表、启停 |
| 命令 | `src/commands/` | 通用（api、probe、sign-check、capture、session-export、doctor、endpoints、sites）；千帆商品/订单/售后/数据中心（items、item、stock、stock-settings、stock-log、warehouses、orders、order、aftersales、aftersale、data-blocks、data、shop-data、item-data、trade-data、traffic-data、search-data、service-data、goods-data、note-data、live-data、fair-data、store-data、market-data、download-records、metric-notes）；营销（activities、activity、activity-signup、activity-todos、long-term-signup、coupons、coupon、promotion-tools、promotions、promotion-groups、live-flash、share-gift、pricing-risk、marketing-tools、marketing-data、mixed-coupons）；乘风（campaigns、campaign、ad-report、campaign-status、account、trial-*） |
| 工具 | `tools/` | 接口目录抽取（多应用、含异步分块）；功能地图生成（四项分开统计） |

## 四、沿用的工具层原则（来自淘系项目）

- 调用方负责业务决策；工具不加预算/ROI 阈值、白名单、重复确认。结构上不成立或与原生请求有实质差异的输入在发送前拒绝（ROI 三位小数、结束早于开始、新建缺 `r2MaterialSetting`），不替调用方四舍五入或补值。
- 写入必须带 `--execute`；不带时只打印将要发出的请求，不连浏览器。
- 写命令只能发登记过的写（`src/write-guard.mjs`）；应答里的失败行（`failData`）之后也读回——失败行不代表什么都没变；读设置的缓存会滞后，读回会等一等再读（第十九轮，VALIDATION §三十三 H）。
- 每个写请求只发一次，不自动重试；发出后拿不到或读不懂应答是 `INDETERMINATE`，不是失败。回执不可信时先独立读回再决定，**不按回执重发**。
- 写后读回才下结论；读回里找不到的字段是「未核实」，发送了但没有读回字段的是「无法核验」，两者都不是「相符」。
- HTTP 200 不等于业务成功；平台的原话原样返回。
- 退出码的码值与淘系相同，但**写命令的用法不同**：淘系部分写命令在行结果 `FAILED` / `INDETERMINATE` / `STATE_CONFLICT` 时退出 0；本项目任何一行不是完整成功都退出 1。调用方应同时读退出码与每行 `outcome`（[COMMANDS.md](COMMANDS.md#退出码)）。
- 记录脱敏：计划/SPU/商品/笔记/包裹等平台 ID 可以明文；账号标识、店铺名、商品标题、品牌、余额与经营数字、买家信息不入库。

## 五、真实平台操作的约定

- 抓包与只读探查：已获授权，可以直接做。抓包用 `capture --url`（新开后台标签页，做完关掉），不刷新、不导航操作者的标签页；要点击页面上的页签 / 筛选看它发什么，用 `capture --url … --click`（点击只在这个新标签页里，网络层拦截，见 F56）。
- 个人信息：订单与售后接口的应答含买家姓名、电话、地址、证件字段。命令默认不输出；`--raw` 的结果只给操作者本人看，不入库、不进共享日志。买家信息解密接口（`work_order/user_info_plaintext`、`fulfillment-data/decrypt/*`）不做。
- 真实写入：先书面约定对象（ID）、允许的变化、预期读回与复原方式，再在该范围内执行；超出范围才再问。
- 乘风的新建**建成即投放**，没有「新建即暂停」。启停/删除命令已离线测试，首次真实新建仍按具体对象与预算另行约定。
- 改价、改库存、营销活动、资金（充值、支付、提现、保证金）、授权与子账号、代投登录属于高风险或对外动作，必须逐项约定。

## 六、传输：页面 vs HTTP，会话来源

两条传输，命令层不关心用哪条（`src/platform.mjs` 与命令按同一结果结构工作）：

| 传输 | 谁发请求 | 登录态 | 签名 | 独立性 |
|---|---|---|---|---|
| `page`（默认） | 千帆标签页的页面 XHR | 浏览器自带 | 页面 SDK/本工具（XYS 由页面 `mnsv2`） | 依赖 Chrome-Debug |
| `http` | 本进程 `node:https` | 见下「会话来源」 | md5 本地签名；XYS **免签名发送**并标注 | 见下 |

`--transport http`（或 `XHS_TRANSPORT=http`）用在读命令上；`api`、`sign-check`、`capture` 仍只走 `page`（`sign-check` 必须在页面内对比签/不签）。**写命令**默认只走 `page`。门有两层（第二十轮把「写死拒绝」改成「有明确条件才放行」，默认行为不变）：仍用 `requirePageTransport`（`src/commands/named.mjs`）的写命令（订单发货、活动报名、评价等）在打印任何提示、发送任何请求之前拒绝 `--transport http` 与 `XHS_TRANSPORT=http`（退出 2）；经 `runWriteCommand` 的写命令（含 `standard-create`，第二十一轮起）、`campaign-status`（第二十一轮起）与 `trial-create`（2026-10-16 起）走 `requireWriteTransport`，由纯函数 `httpWriteGate`（`src/write-guard.mjs`）决定：**XYS 应用的写默认只走页面**（`x3` 来自页面自己的 `window.mnsv2`，HTTP 下那个请求是未签名的）；第二十三轮起（2026-10-19，你授权）XYS 应用的验收运行（`--http-acceptance` 并 `--transport http`）也放行，但只能是**无签名发送**（只带页面写请求带的 `Authorization`，结果行标 `unsigned`）：实测平台拒绝（`product-draft` 创建草稿，itemark，答 code −1、success false，什么都没创建），本进程用浏览器算的 x3 直发则得到 HTTP 461（风控，VALIDATION F62，已停、不再试），所以 XYS 应用的写实际只走页面；md5 应用的写，登记表有 `http: { date, section }` 验收记录才放行，没有记录时只有操作者显式 `--http-acceptance`（并 `--transport http`）的那一次验收运行放行，结果写进 VALIDATION，成立后由人补登记（第二十一轮 F50 / F51 / F52：乘风的 `ad.campaign.budget.set`、`ad.campaign.time_type.set`、`ad.campaign.rename`、`ad.campaign.status`、`ad.standard.create` 已补记，F60 / F61（2026-10-16）又补记了 `ad.r2.create` 与 `ad.campaign.bid.set`，其余没有）；`--http-acceptance` 不带 `--transport http` 是用法错误。`withPage(…, { writes: true, write, app })` 走同一个门，只传 `writes: true` 的仍只收页面传输。结果行在走 HTTP 时多 `transport: "http"` 与 `httpAcceptanceRun`；无应答是未知结果（`HttpTransport` 对网络失败与超时本来就报 `outcomeUnknown`），先读回再决定是否重发。**这是当前实现的状态，不是最终架构**：HTTP 写入逐个写验收。2026-10-15 验收了乘风的五个写（F50 / F51 / F52，登记表有 `http` 记录），其余每一个——写接口的签名、请求体、只发一次、异常后先读回而不按回执重发、逐字段核验、复原——都还要逐个另行约定后做。`ad.r2.create`（`trial-create`）的门 2026-10-16 接上，当天验收（WRITE-AGREEMENTS W39，F60：创建 + 暂停 + 删除全程用会话文件、调试端口不可达）并补记了 `http`；目标 ROI 修改（`ad.campaign.bid.set`）当天也验收了（W40，F61：暂停状态下 4.56 → 4.60，同样全程用会话文件、调试端口不可达）；新客快投、qcpx 等其余写还没有。

**读防护**（`src/read-guard.mjs`）：读命令经 `readPlatform` 发送，GET 放行；其余方法只放行登记过的查询型 POST，创建/编辑/结束类请求在发送前抛 `READ_GUARD`（退出 2），传输层根本不会被调用。新增读 POST 要在同一次改动里登记并写明它复制的页面抓包出处。它约束的是读命令，不替代写命令自己的 `--execute`、只发一次与写后读回。写守卫（`src/write-guard.mjs`）同样先核对 origin，拒绝重复的查询键，每个带体的写必须有页面形状的 `check`（体不是 JSON 对象的一律拒绝），已不再发送的写标 `retired`。第二十轮的守卫审计（VALIDATION §三十四 F15）逐条复核了 121 条读登记（没有一条是写）并据此收紧；登记 POST 的体 / 查询串约束与 GET 白名单化还没做。

**探查入口**：要看候选接口或页面见过的请求，用 `xhs probe`（`src/commands/probe.mjs`）或在脚本里 `import { probeRead } from 'src/platform.mjs'`——同一道守卫，命令在预览与执行之前、建任何传输之前就拒绝非读请求，**没有关掉守卫的旗标**（没有 `--read-only`、没有 `--no-sign`），页面与 `--transport http` 都行。**`api` 不是探查入口**：它是通用读写工具，POST/PUT/DELETE 照发（帮助里写明 NOT read-only）。`sign-check` 要把同一个请求发两次，所以发送前同样先过守卫，且在检查 `--read-only` 之前——`--read-only` 是调用方的声明，不是证据，放不过守卫。

**「已签名」按档案判断**：两条传输都把发出的请求头**名字**与该应用的签名档案对照（`src/sign.mjs` `wireSigning`）——`wire.signed` 表示档案要求的头都发了（promotionark 的业务请求不带 X-S-Common，`X-s` + `X-t` 就是已签名；`unsigned` 档案永远不是已签名），`wire.signingHeaders` 列出实际发出的 X-s / X-t / X-S-Common / Authorization。`sign-check` 据此判断，并且只在**签名那次成功**时才比较两份应答：登录失效、风控、业务错误、无验证的应答一律 `INCONCLUSIVE`；签名那次遇到登录失效（77）、风控（1）或根本没有应答，就不再发第二个请求。

**会话来源**（HTTP 传输从哪拿登录态，`loadHttpSession`）：

1. `--session-file <f>`：操作者用 `xhs session-export --file <f>` 导出的 JSON。**完全独立**，Chrome 可关闭。
2. `XHS_COOKIE`（配 `XHS_A1` / `XHS_ACCESS_TOKEN` 等）：同样完全独立。
3. cdp（缺省）：经调试端口读运行中浏览器的 Cookie 与 localStorage。HTTP 发送，但会话读取依赖浏览器，**不完全独立**。

`session-export` 只用已授权的调试端口读（`Network.getCookies` + localStorage），**不解密磁盘上的 Chrome 配置**。导出的文件含 Cookie 与 access token，只写到显式 `--file` 路径、带警告，已在 `.gitignore` 忽略。

传输层未显式指定应用时，按请求路径 `profileForPath` 选签名档案（例如 `/api/edith/logistics/` → fulfillmentlogisticsark、`/api/edith/after-sales/` 与单数的 `/api/edith/after-sale/`（轨迹、纠纷记录）→ fulfillmentaftersaleark、`/api/edith/cs/ticket/` 与 `/api/edith/ticket_center/` → app-merchant-ticket（客服组件自己的 `cs/im_token` 等不是它签的）、没有服务段的 `/api/edith/low_inventory_alarm`、`/api/edith/query_inventory_log` → itemark；`/api/edith/campaign/` → activityark；`/api/edith/coupon/`、`pricing/`、`marketing-center/`、`mkt/`、`live-flash/`、`campaign/data_analyze/` → promotionark，签 X-s/X-t/Authorization、不发 X-S-Common；`review/` → ark-app-promotion；更具体的前缀排在前面。`promotion/`（`promotion/groups`）两个前端都用——单品特价走 promotionark、满减/赠品走老 `ark`——路径表只放 promotionark，各命令显式传 `app`，不靠路径猜），命令漏传 `app` 也不会误用默认档案。会话文件（`session-export`）与敏感 `--out`（`capture --with-values`、`orders/order --raw`）经 `src/secure-file.mjs` 写成 `0600`，覆盖已有文件同样如此；所有错误/提示在打印前经 `src/redact.mjs` 脱敏（已知形状的 token/cookie/签名头，加上已装载会话里每个值的精确匹配），会话文件解析失败的报错不带文件内容。

**不实现**：自动读取并解密 Chrome 磁盘配置（Cookies SQLite + 系统钥匙串密钥，即淘系项目 `browser_cookie3` 那条路）。这属于凭据外泄，被安全策略拦截，本项目不实现、不绕行。因此「Chrome 关闭仍能只读」这条只在操作者自备会话（来源 1/2）时成立。

**三类清楚区分**（不混为一谈）：

- **完全独立 HTTP**：本进程直发 + md5 本地签名或免签名，配合来源 1/2。乘风、订单、仓库与售后、投诉纠纷（fulfillmentorderark、fulfillmentlogisticsark、fulfillmentaftersaleark、app-merchant-ticket，均本地 md5 签名）、数据中心、营销（activityark、promotionark、ark-app-promotion、老 ark，均本地 md5 签名）的只读命令，以及商品/首页免签名可读的只读命令，都属此类；实测 Chrome 不可达（调试端口打死）时 `items` / `orders` / `shop-data` / `campaigns` / `item` 仍返回真实数据（VALIDATION 第十五节（内部文档）），营销命令在「有效会话文件 + 调试端口不可达」下的页面与 HTTP 对账见 第二十二节（内部文档）：没有会话来源时报 `CDP_UNREACHABLE`、会话被平台拒绝时报 77，都不会静默改用浏览器。
- **HTTP 发送、浏览器辅助签名 / 只能页面**：XYS 应用的某接口若强制签名，`x3` 需页面 `mnsv2`。商品与保证金、结算账单的读接口免签名即可；**第十八轮实测了第一个强制的**：首页的 `key_metric_realtime`、`key_metric` 对无签名请求答 HTTP 406 / code −1（假会话同样 406，签名检查先于登录检查），同一页的待办、建议、消息中心只带 Cookie 就接受。所以 `home --view metrics` 只走页面传输，HTTP 下命令把 406 改写成明确的话；「XYS 应用免签名发送」是逐接口的事实，不是整个应用的。「HTTP 发送、浏览器辅助签名」（用页面算 `x3` 再由本进程发）仍没有做。
- **仍依赖浏览器**：默认 `page`；`sign-check`、`api`；以及 cdp 会话来源（HTTP 发送但会话经浏览器）。

**请求头与「ok 的空答案」（第十二轮）**：签名头之外，页面有时还带业务头。新版电子面单的店铺，页面在电子面单请求上带 `bill-type: xhs`（由 `v1/electronic_bill/switchgray` 的 `new_ebill` 决定），不带它 `delivery_company` 答 **ok 的空列表**——一个不报错的错答。发现方法是把同一批请求带头与不带头各问一遍、键排序后逐字节比：9 个接口里只有它不同。命令层的 `req(site, path, { headers })` 的头是 `[名, 值]` 对（`buildRequest` 拒绝裸字符串：一个 `'bill-type: xhs'` 会被拆成前两个字符、悄悄发出一个自造的头）。同理，业务上合法的「否」由 `readPlatform` 的 `refusals` 接住：只认已见过的形式（code 0、success false、逐字相同的话，如售后轨迹的「无需获取轨迹」），其余非 ok 仍是 `PLATFORM_ERROR`，登录与风控照样停。

服务端是否校验签名：实测的 5 个只读接口在外部 HTTP、免签名时也返回 200（VALIDATION 第十五节（内部文档）），与浏览器内 `sign-check` 一致——但这次是**外部 `node:https` 请求**，不是页面 XHR；2026-09-29 起另有 promotionark、activityark 的读接口的 `sign-check`（第二十一节（内部文档））。写接口只验证过带本进程算的签名的写（乘风的七个写，F50–F52、F60 与 F61，平台都接受）；服务端是否校验写接口的签名没有测过。
